// Minimal HTTP helpers for check mode. Built on fetch; never follows
// redirects on its own, so every hop is visible to the checks.

import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { carriesSecret, type Secrets } from '../safe.ts';
import { safeForSecret } from './client.ts';
import { guardedLookup, literalIp, refusalFor, refuseUrl, systemNames, type Guard, type Resolve } from './guard.ts';

export const NEUTRAL_UA = 'mcp-connect-check/0.3';
export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export interface HttpResult {
  ok: boolean; // a response arrived (any status)
  status: number;
  headers: Headers;
  contentType: string;
  text: string;
  ms: number;
  /** Headers arrived but the body did not finish before the timeout. */
  bodyTimedOut?: boolean;
  error?: { code: string; message: string };
}

export interface ReqOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  userAgent?: string;
  timeoutMs: number;
  /** Stop reading an SSE body once a JSON-RPC response with this id has arrived. */
  rpcId?: number | string;
  /** Stop reading after this many bytes or ms (for open-ended SSE GETs). */
  peekMs?: number;
  /** Stop reading after this many characters (default MAX_BODY). */
  maxBody?: number;
  /** Send this over the agent's connections, for requests that must share one. */
  agent?: Agent;
  /** Give up after this long if not even a connection was made, however long `timeoutMs` is. */
  connectMs?: number;
  /** Called with each piece of the body as it arrives, for a stream that stays open. */
  onText?: (text: string) => void;
  /** Ends the request, and the body with it. */
  signal?: AbortSignal;
}

export type Agent = http.Agent;

/** An agent that takes the same way as fetch does: through the proxy of the environment, if Node was told to use it. */
const agentFor = (url: URL, o: https.AgentOptions = {}): Agent => new (url.protocol === 'https:' ? https : http).Agent({ ...o, ...(viaProxy() ? { proxyEnv: process.env } : {}) });

/** One connection, used again for the next request as long as the server keeps it open. */
export function oneConnection(url: URL): Agent {
  return agentFor(url, { keepAlive: true, maxSockets: 1 });
}

function errCode(e: unknown): { code: string; message: string } {
  const err = e as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return { code: 'TIMEOUT', message: 'no response before the timeout' };
  const code = err?.cause?.code ?? err?.code ?? err?.name ?? 'ERROR';
  return { code, message: err?.cause?.message ?? (err?.message || code) };
}

const MAX_BODY = 2_000_000;
/** For OAuth metadata, which is a few kB. */
export const MAX_METADATA = 256_000;

export const DECODERS: Record<string, () => zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress> = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

let guard: Guard | undefined;

/** From now on, refuse every request in this process or worker that the guard does not allow. */
export function guardRequests(g: Guard | undefined): void {
  guard = g;
}

/** What holds for every request of one check, whichever step sends it. */
export interface RunRules {
  /** Learns what is secret from each request and answer. */
  secrets: Secrets;
  /** Plain http is fine everywhere (--allow-local). */
  allowLocal: boolean;
  /** Which addresses a request to this URL may connect to. Undefined: any. */
  guardFor(url: string): Promise<Guard | undefined>;
}
export const currentRun = new AsyncLocalStorage<RunRules>();

/** The addresses of a name, asked in the same way as for a request. */
export const resolveName: Resolve = (hostname) => (guard?.resolve ?? systemNames)(hostname);

/**
 * One request without fetch, which retries a 421 by itself and can fail on its
 * own retry, and which cannot be told what addresses it may connect to.
 */
async function plainRequest(url: string, o: ReqOptions, guard?: Guard): Promise<HttpResult> {
  const t0 = Date.now();
  const failed = (error: HttpResult['error']) => noAnswer(error, Date.now() - t0);
  const refused = guard && refuseUrl(url, guard);
  if (refused) return failed(refused);
  const g = guard;
  // For a new connection to a name, the lookup asks. An address in the URL, or a connection that is still open, has none.
  const kept = Object.values(o.agent?.freeSockets ?? {}).flat()[0]?.remoteAddress;
  const known = literalIp(url) ?? kept;
  if (g && known) {
    await g.admit?.(new URL(url).hostname.replace(/^\[|\]$/g, ''), [known]);
    g.contacted?.(known);
  }
  const stop = new AbortController();
  const connecting = o.connectMs ? setTimeout(() => stop.abort(), o.connectMs) : undefined;
  return new Promise((resolve) => {
    let answered = false;
    const req = (new URL(url).protocol === 'https:' ? https : http).request(
      url,
      {
        method: o.method ?? 'GET',
        headers: { 'user-agent': o.userAgent ?? NEUTRAL_UA, ...(o.headers ?? {}) },
        agent: o.agent ?? (viaProxy() ? agentFor(new URL(url)) : false),
        signal: AbortSignal.any([AbortSignal.timeout(o.timeoutMs), stop.signal, ...(o.signal ? [o.signal] : [])]),
        lookup: guard && guardedLookup(url, guard),
      },
      (res) => {
        answered = true;
        let text = '';
        let unread = ''; // SSE not yet searched for the answer
        let settled = false;
        const done = (bodyTimedOut = false) => {
          if (settled) return;
          settled = true;
          clearTimeout(peek);
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, String(v));
          resolve({ ok: true, status: res.statusCode ?? 0, headers, contentType: headers.get('content-type') ?? '', text, ms: Date.now() - t0, bodyTimedOut });
          if (o.agent && res.complete) return; // leave the connection to the next request
          body.destroy();
          req.destroy();
        };
        // As fetch does. MAX_BODY counts what comes out, so a small answer cannot unpack into a huge one.
        const decoder = DECODERS[(res.headers['content-encoding'] ?? '').trim().toLowerCase()]?.();
        const body = decoder ? pipeline(res, decoder, (e) => e && done(true)) : res;
        const peek = o.peekMs ? setTimeout(done, o.peekMs) : undefined;
        const sse = o.rpcId !== undefined && (res.headers['content-type'] ?? '').includes('text/event-stream');
        body.setEncoding('utf8');
        body.on('data', (d: string) => {
          text += d;
          o.onText?.(d);
          if (text.length > (o.maxBody ?? MAX_BODY)) return done();
          if (!sse) return;
          unread += d;
          if (!/\n\r?\n/.test(unread.slice(-d.length - 2))) return;
          if (findRpc(parseSse(unread), o.rpcId!)) return done();
          unread = unread.slice(unread.lastIndexOf('\n\n') + 1 || unread.lastIndexOf('\n\r\n') + 1);
        });
        body.on('end', () => done());
        body.on('error', () => done(true));
        body.on('close', () => done(true));
      },
    );
    req.on('socket', (s) => s.once(new URL(url).protocol === 'https:' ? 'secureConnect' : 'connect', () => clearTimeout(connecting)));
    req.on('close', () => clearTimeout(connecting));
    // A connection tries the addresses of a name one after the other, until one answers.
    if (g?.contacted && !known) req.on('socket', (s) => s.on('connectionAttempt', (address: string) => g.contacted!(address)));
    req.on('error', (e) => answered || resolve(failed(errCode(e))));
    req.on('close', () => answered || resolve(failed({ code: 'ECONNRESET', message: 'the connection closed without an answer' })));
    req.end(o.body);
  });
}

const noAnswer = (error: HttpResult['error'], ms = 0): HttpResult => ({ ok: false, status: 0, headers: new Headers(), contentType: '', text: '', ms, error });

export async function request(url: string, o: ReqOptions): Promise<HttpResult> {
  const run = currentRun.getStore();
  if (!run) return send(url, o, guard);
  if (carriesSecret(o.headers, o.body) && !(URL.canParse(url) && safeForSecret(new URL(url), run.allowLocal))) return noAnswer({ code: 'NOT_HTTPS', message: 'the address does not use https, so nothing secret was sent to it' });
  run.secrets.sent(o.headers, o.body);
  const r = await send(url, o, guard ?? (await run.guardFor(url)));
  run.secrets.received(r.headers, r.text);
  return r;
}

/** Node was told to use the proxy of the environment, which looks up names itself. The web page never does. */
const viaProxy = () => !guard && (process.env.NODE_USE_ENV_PROXY === '1' || [...process.execArgv, process.env.NODE_OPTIONS ?? ''].some((a) => a.includes('--use-env-proxy')));

async function send(url: string, o: ReqOptions, guard: Guard | undefined): Promise<HttpResult> {
  const direct = o.agent || o.connectMs || o.onText;
  if (!viaProxy() && (direct || guard)) return plainRequest(url, o, guard);
  const refused = guard && (await refusalFor(url, guard));
  if (refused) return noAnswer(refused);
  if (direct) return plainRequest(url, o); // the proxy connects, so a guard would check the address of the proxy
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), o.timeoutMs);
  try {
    const res = await fetch(url, {
      method: o.method ?? 'GET',
      headers: { 'user-agent': o.userAgent ?? NEUTRAL_UA, ...(o.headers ?? {}) },
      body: o.body,
      redirect: 'manual',
      signal: ctl.signal,
    });
    const contentType = res.headers.get('content-type') ?? '';
    let text = '';
    let bodyTimedOut = false;
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      const peekUntil = o.peekMs ? Date.now() + o.peekMs : Infinity;
      try {
        for (;;) {
          const remaining = peekUntil - Date.now();
          if (remaining <= 0) break;
          const next = reader.read();
          const r =
            remaining === Infinity
              ? await next
              : await Promise.race([next, new Promise<null>((r) => setTimeout(() => r(null), remaining))]);
          if (r === null) break;
          if (r.done) break;
          text += dec.decode(r.value, { stream: true });
          if (contentType.includes('text/event-stream') && o.rpcId !== undefined && findRpc(parseSse(text), o.rpcId)) break;
          if (text.length > (o.maxBody ?? MAX_BODY)) break;
        }
      } catch {
        bodyTimedOut = true;
      } finally {
        reader.cancel().catch(() => {});
      }
    }
    return { ok: true, status: res.status, headers: res.headers, contentType, text, ms: Date.now() - t0, bodyTimedOut };
  } catch (e) {
    if (/body length does not match/i.test(errCode(e).message)) return plainRequest(url, o, viaProxy() ? undefined : guard);
    return noAnswer(errCode(e), Date.now() - t0);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * No answer, or a gateway saying that the server behind it gave none. The same
 * request may work a moment later, so this alone proves nothing. A refused
 * name or certificate is not one of these.
 */
export function oneOff(r: HttpResult): boolean {
  if (r.ok) return !!r.bodyTimedOut || ([502, 503, 504].includes(r.status) && !looksBlocked(r) && !botChallenge(r));
  return /^(TIMEOUT|ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT)$/.test(r.error?.code ?? '');
}

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

export function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
    if (!block.trim()) continue;
    let event = 'message';
    const data: string[] = [];
    let id: string | undefined;
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i === -1 ? line : line.slice(0, i);
      const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id') id = value;
    }
    out.push({ event, data: data.join('\n'), id });
  }
  return out;
}

export interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

function findRpc(events: SseEvent[], id: string | number): RpcMessage | undefined {
  for (const e of events) {
    if (!e.data) continue; // priming events carry no message
    try {
      const m = JSON.parse(e.data) as RpcMessage;
      if (m && m.id === id && (m.result || m.error)) return m;
    } catch {
      /* not JSON */
    }
  }
  return undefined;
}

/** Pull the JSON-RPC response for `id` out of a JSON or SSE body. */
export function rpcFromResponse(r: HttpResult, id: string | number): RpcMessage | undefined {
  if (r.contentType.includes('text/event-stream')) return findRpc(parseSse(r.text), id);
  try {
    const m = JSON.parse(r.text) as RpcMessage | RpcMessage[];
    if (Array.isArray(m)) return m.find((x) => x.id === id);
    // Gateways and hosting platforms answer with JSON errors of their own shape.
    return m?.result || typeof m?.error?.code === 'number' ? m : undefined;
  } catch {
    return undefined;
  }
}

export function tryJson(text: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Parse a WWW-Authenticate header into scheme + params (first challenge only). */
export function parseWwwAuthenticate(h: string | null): { scheme: string; params: Record<string, string> } | undefined {
  if (!h) return undefined;
  const m = /^\s*([A-Za-z][\w-]*)\s*(.*)$/s.exec(h);
  if (!m) return undefined;
  const params: Record<string, string> = {};
  const re = /([A-Za-z_][\w-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
  let p: RegExpExecArray | null;
  while ((p = re.exec(m[2]))) params[p[1].toLowerCase()] = p[2] ?? p[3];
  return { scheme: m[1], params };
}

export function initializeBody(id: number, protocolVersion: string, clientInfo: { name: string; version: string }): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id,
    method: 'initialize',
    params: { protocolVersion, capabilities: {}, clientInfo },
  });
}

/** The first protocol version without `initialize`: every request says for itself which version it is. */
export const MODERN = '2026-07-28';

export function modernRequest(id: number | string, method: string, clientInfo: { name: string; version: string }): { headers: Record<string, string>; body: string } {
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': MODERN,
    'io.modelcontextprotocol/clientInfo': clientInfo,
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  return { headers: { 'mcp-protocol-version': MODERN, 'mcp-method': method }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params: { _meta } }) };
}

export const MCP_POST_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

/** True when a response looks like an edge/WAF block rather than the app. */
export function looksBlocked(r: HttpResult): boolean {
  if (!r.ok) return false;
  if (r.status === 403 || r.status === 429) return true;
  if (r.status === 503 && /cf-chl|captcha|challenge/i.test(r.text)) return true;
  return false;
}

export type ChallengeVendor = 'litespeed' | 'cloudflare' | 'aws' | 'other';

/** Which bot check answered in place of the server, if one did. It can come with any status, 200 included. */
export function botChallenge(r: HttpResult): ChallengeVendor | undefined {
  if (!r.ok) return undefined;
  if (r.headers.get('cf-mitigated') === 'challenge') return 'cloudflare';
  if (/^(challenge|captcha)$/i.test(r.headers.get('x-amzn-waf-action') ?? '')) return 'aws';
  if (!r.contentType.includes('text/html')) return undefined;
  if (/\/\.lsrecap\/|lsrecaptcha-form/.test(r.text)) return 'litespeed';
  const title = /<title[^<>]*>([^<]*)/i.exec(r.text)?.[1] ?? '';
  return /captcha|(bot|human) verification|security checkpoint|not a (ro)?bot|you('re| are)? (a )?human/i.test(title) ? 'other' : undefined;
}
