// Relay mode: a reverse proxy in front of the user's real server. The host
// connects to the relay's address; every request is passed on, and the order
// of requests and answers shows which side stopped.
//
// Recording is by allowlist: no tokens, codes, form fields, tool arguments,
// tool results or client addresses are ever stored.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { ANTHROPIC_EGRESS } from '../hosts.ts';
import { redactText } from '../share.ts';

export type RelayKind = 'mcp' | 'resource-metadata' | 'server-metadata' | 'register' | 'authorize' | 'token' | 'other';

export interface RelayEntry {
  seq: number;
  time: string;
  /** Time until the server's response headers. */
  ms: number;
  method: string;
  path: string;
  kind: RelayKind;
  headers: Record<string, string>;
  /** The request carried an Authorization header. */
  authenticated: boolean;
  /** The request came from Anthropic's published range. */
  fromAnthropic?: boolean;
  /** 0 while the server has not answered. */
  status: number;
  rpc?: string;
  rpcError?: number;
  /** The response ended without the JSON-RPC answer. */
  noReply?: boolean;
  /** The server sent the browser back to the host with a code. */
  codeIssued?: boolean;
  /** The relay could not reach the server. */
  relayError?: string;
  /** OAuth request fields that are not secret. */
  oauth?: Record<string, unknown>;
  tokenResponse?: { token_type: unknown; expires_in: unknown; scope: unknown; refresh_token: boolean };
}

export interface RelayOptions {
  upstream: string;
  port?: number;
  /** Address the host will use, when the relay is behind a tunnel or proxy. */
  publicBase?: string;
  onEntry?: (e: RelayEntry) => void;
}

export interface Relay {
  url: string;
  base: string;
  entries: RelayEntry[];
  /** The sign-in server is on another host, so its requests do not pass through here. */
  externalAuth(): boolean;
  close(): Promise<void>;
}

const MAX_BODY = 10_000_000;
const SNIFF = 1_000_000;
const KEEP_HEADERS = ['user-agent', 'accept', 'content-type', 'mcp-protocol-version', 'mcp-method'];
const OAUTH_FIELDS = ['grant_type', 'client_id', 'redirect_uri', 'redirect_uris', 'resource', 'scope', 'response_type', 'code_challenge_method', 'token_endpoint_auth_method', 'grant_types'];
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'accept-encoding']);
// Added by the tunnel in front of the relay. A CDN in front of the server rejects some of them.
const TUNNEL = /^(cf-|x-forwarded-|x-real-ip$|forwarded$|cdn-loop$|true-client-ip$)/;

const anthropic = new net.BlockList();
for (const range of ANTHROPIC_EGRESS.split(' and ')) {
  const [ip, bits] = range.split('/');
  anthropic.addSubnet(ip, Number(bits));
}

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Replace one origin with another in plain, URL-encoded and JSON-escaped form. */
function swapper(from: string, to: string): (s: string) => string {
  const forms: ((s: string) => string)[] = [(s) => s, encodeURIComponent, (s) => s.replaceAll('/', '\\/')];
  const rules = forms.map((f) => ({ re: new RegExp(reEscape(f(from)) + '(?![\\w.:-]|%3A)', 'gi'), to: f(to) }));
  return (s) => rules.reduce((acc, r) => acc.replace(r.re, () => r.to), s);
}

function pick(o: Record<string, unknown>): Record<string, unknown> | undefined {
  const kept = Object.entries(o).filter(([k]) => OAUTH_FIELDS.includes(k));
  return kept.length ? Object.fromEntries(kept.map(([k, v]) => [k, typeof v === 'string' ? redactText(v) : v])) : undefined;
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Find the answer to JSON-RPC request `id` in a JSON or SSE body. */
function findAnswer(text: string, sse: boolean, id: unknown): Record<string, unknown> | undefined {
  const docs = sse ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)) : [text];
  return docs.map(parseObject).find((m) => m && ('result' in m || 'error' in m) && (m.id === id || m.id === null));
}

export async function startRelay(o: RelayOptions): Promise<Relay> {
  const up = new URL(o.upstream);
  const entries: RelayEntry[] = [];
  const endpoints = new Map<string, RelayKind>();
  let external = false;
  let seq = 0;
  let base = '';
  let toPublic = (s: string) => s;
  let toUpstream = (s: string) => s;

  const classify = (u: URL): RelayKind => {
    const known = endpoints.get(u.pathname + u.search) ?? endpoints.get(u.pathname);
    if (known) return known;
    if (u.pathname === up.pathname || u.pathname === up.pathname + '/') return 'mcp';
    const where = decodeURIComponent(u.search) + u.pathname;
    if (where.includes('/.well-known/oauth-protected-resource')) return 'resource-metadata';
    if (/\/\.well-known\/(oauth-authorization-server|openid-configuration)/.test(where) || u.pathname.endsWith('/openid-configuration')) return 'server-metadata';
    const m = /\/(register|authorize|token)$/.exec(u.pathname);
    return m ? (m[1] as RelayKind) : 'other';
  };

  /** Remember where this server keeps an endpoint, if it is on this server. */
  const learn = (value: unknown, kind: RelayKind) => {
    if (typeof value !== 'string' || !URL.canParse(value)) return;
    const u = new URL(value);
    if (u.origin === up.origin) endpoints.set(u.pathname + u.search, kind);
  };

  const server = http.createServer(async (req, res) => {
    let u: URL;
    try {
      u = new URL(req.url ?? '/', 'http://relay');
      decodeURIComponent(u.search);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const t0 = Date.now();
    const kind = classify(u);
    const client = String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const entry: RelayEntry = {
      seq: ++seq,
      time: new Date(t0).toISOString(),
      ms: 0,
      method: req.method ?? '',
      path: redactText(`http://relay${u.pathname}${u.search}`).slice('http://relay'.length),
      kind,
      headers: Object.fromEntries(KEEP_HEADERS.filter((k) => req.headers[k]).map((k) => [k, String(req.headers[k])])),
      authenticated: !!req.headers.authorization,
      ...(net.isIPv4(client) && anthropic.check(client) ? { fromAnthropic: true } : {}),
      status: 0,
    };
    entries.push(entry); // on arrival, so a request that is never answered is still recorded
    let reported = false;
    const report = () => {
      if (!reported) o.onEntry?.(entry);
      reported = true;
    };

    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY) {
          entry.status = 413;
          entry.relayError = 'request larger than the relay accepts';
          res.writeHead(413, { connection: 'close' }).end();
          return report();
        }
        chunks.push(c as Buffer);
      }
    } catch {
      entry.relayError = 'the client closed the connection while sending';
      return report();
    }
    let body = Buffer.concat(chunks);
    let rpcId: unknown;
    const type = String(req.headers['content-type'] ?? '');
    if (kind === 'mcp') {
      const m = parseObject(body.toString('utf8'));
      if (typeof m?.method === 'string') entry.rpc = m.method;
      rpcId = m?.id;
    } else if (/json|x-www-form-urlencoded/.test(type)) {
      const text = toUpstream(body.toString('utf8'));
      body = Buffer.from(text);
      if (kind === 'token' || kind === 'register') entry.oauth = pick(parseObject(text) ?? Object.fromEntries(new URLSearchParams(text)));
    }
    if (kind === 'authorize') entry.oauth = pick(Object.fromEntries(new URLSearchParams(toUpstream(u.search))));

    const headers: http.OutgoingHttpHeaders = { host: up.host, 'accept-encoding': 'identity' };
    for (const [k, v] of Object.entries(req.headers)) {
      if (HOP.has(k) || TUNNEL.test(k) || v === undefined) continue;
      headers[k] = k === 'origin' || k === 'referer' ? toUpstream(String(v)) : v;
    }
    if (body.length || (req.method !== 'GET' && req.method !== 'HEAD')) headers['content-length'] = body.length;

    const out = (up.protocol === 'https:' ? https : http).request(
      { protocol: up.protocol, hostname: up.hostname.replace(/^\[|\]$/g, ''), port: up.port || undefined, method: req.method, path: u.pathname + toUpstream(u.search), headers },
      (r) => {
        entry.status = r.statusCode ?? 0;
        entry.ms = Date.now() - t0;
        const h: http.OutgoingHttpHeaders = {};
        for (const [k, v] of Object.entries(r.headers)) {
          if (v === undefined || HOP.has(k)) continue;
          if (k === 'set-cookie') h[k] = (v as string[]).map((c) => c.replace(/;\s*domain=[^;]*/i, ''));
          else if (k === 'location') h[k] = rewriteLocation(String(v), entry);
          else h[k] = Array.isArray(v) ? v.map(toPublic) : toPublic(String(v));
        }
        const pointer = /resource_metadata="?([^",\s]+)/.exec(String(r.headers['www-authenticate'] ?? ''));
        if (pointer) learn(pointer[1], 'resource-metadata');
        const ct = String(r.headers['content-type'] ?? '');
        const sse = ct.includes('text/event-stream');

        if (kind !== 'mcp' && !sse && /json|html/.test(ct) && !r.headers['content-encoding']) {
          const parts: Buffer[] = [];
          r.on('data', (c) => parts.push(c));
          r.on('end', () => {
            const text = Buffer.concat(parts).toString('utf8');
            inspect(entry, text);
            const sent = Buffer.from(toPublic(text));
            res.writeHead(entry.status, { ...h, ...(req.method === 'HEAD' ? {} : { 'content-length': sent.length }) });
            res.end(sent);
            report();
          });
          r.on('error', () => res.destroy());
          return;
        }

        if (r.headers['content-length']) h['content-length'] = r.headers['content-length'];
        res.writeHead(entry.status, h);
        res.flushHeaders();
        const wanted = kind === 'mcp' && rpcId !== undefined && rpcId !== null && entry.status === 200;
        let seen = '';
        let answered = !wanted;
        r.on('data', (c: Buffer) => {
          if (!answered && seen.length < SNIFF) {
            seen += c.toString('utf8');
            // JSON can only be read once complete; events are complete at a blank line.
            const m = sse && !/\n\r?\n/.test(seen) ? undefined : findAnswer(seen, sse, rpcId);
            if (m) {
              answered = true;
              const code = (m.error as { code?: unknown } | undefined)?.code;
              if (m.error) entry.rpcError = typeof code === 'number' ? code : 0;
              seen = '';
              report();
            }
          }
        });
        r.pipe(res);
        r.on('close', () => {
          if (!answered && seen.length < SNIFF) entry.noReply = true;
          report();
        });
        r.on('error', () => res.destroy());
      },
    );
    out.on('error', (e) => {
      if (res.headersSent || res.destroyed) return res.destroy();
      entry.status = 502;
      entry.relayError = (e as { code?: string }).code ?? e.message;
      res.writeHead(502, { 'content-type': 'text/plain' }).end('The relay could not reach the server.');
      report();
    });
    res.on('close', () => {
      if (!res.writableFinished) out.destroy();
      report();
    });
    out.end(body);
  });

  function rewriteLocation(v: string, entry: RelayEntry): string {
    if (!URL.canParse(v, up)) return v;
    const target = new URL(v, up);
    if (target.origin === up.origin) return toPublic(v);
    if (target.searchParams.has('code') && target.searchParams.has('state')) entry.codeIssued = true;
    // Leaving this server: only the issuer has to match the metadata the host saw.
    return v.replace(/([?&]iss=)([^&#]*)/, (_, k, iss) => k + toPublic(iss));
  }

  function inspect(entry: RelayEntry, text: string): void {
    if (entry.status < 200 || entry.status > 299) return;
    const j = parseObject(text);
    if (!j) return;
    if (entry.kind === 'server-metadata') {
      learn(j.registration_endpoint, 'register');
      learn(j.authorization_endpoint, 'authorize');
      learn(j.token_endpoint, 'token');
      external = typeof j.token_endpoint === 'string' && URL.canParse(j.token_endpoint) && new URL(j.token_endpoint).origin !== up.origin;
    } else if (entry.kind === 'resource-metadata' && Array.isArray(j.authorization_servers)) {
      external = j.authorization_servers.length > 0 && j.authorization_servers.every((s) => typeof s === 'string' && URL.canParse(s) && new URL(s).origin !== up.origin);
    } else if (entry.kind === 'token') {
      entry.tokenResponse = { token_type: j.token_type, expires_in: j.expires_in, scope: j.scope, refresh_token: typeof j.refresh_token === 'string' };
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? 0, '127.0.0.1', resolve);
  });
  base = o.publicBase ? new URL(o.publicBase).origin : `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  toPublic = swapper(up.origin, base);
  toUpstream = swapper(base, up.origin);
  return {
    url: base + up.pathname + up.search,
    base,
    entries,
    externalAuth: () => external,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

// ---------------------------------------------------------------- diagnosis

export interface Diagnosis {
  /** Where the connection stopped. */
  side: 'none' | 'server' | 'host' | 'before-relay' | 'unknown';
  summary: string;
  next: string;
}

const clock = (e: RelayEntry) => `${e.time.slice(11, 19)} UTC`;
const RUN_CHECK = 'Run the check against your server for details: npx mcp-connect-check <server-url> --login';
const WHAT: Record<RelayKind, string> = {
  mcp: 'MCP request',
  'resource-metadata': 'resource metadata',
  'server-metadata': 'sign-in server metadata',
  register: 'client registration',
  authorize: 'sign-in page',
  token: 'token request',
  other: 'request',
};
const nameOf = (e: RelayEntry) => (e.kind === 'mcp' ? `${e.rpc ?? e.method}${e.authenticated ? ' with a token' : ''}` : WHAT[e.kind]);

export function diagnose(entries: RelayEntry[], o: { externalAuth?: boolean } = {}): Diagnosis {
  if (!entries.length) {
    return {
      side: 'before-relay',
      summary: 'No request reached the relay.',
      next: 'Check the address you gave the host and the tunnel in front of the relay. If your own browser can open that address, the host never sent anything, or its network cannot reach yours.',
    };
  }
  const latest = entries.at(-1)!;
  if (latest.relayError && latest.status === 502) {
    return { side: 'server', summary: `Your server did not answer the relay (${latest.relayError}) at ${clock(latest)}.`, next: 'Check that the server is running and that the relay was given the right URL.' };
  }

  const good = (e: RelayEntry) => e.status >= 200 && e.status < 400 && e.rpcError === undefined && !e.noReply;
  const listed = entries.find((e) => (e.rpc === 'tools/list' || e.rpc === 'tools/call') && good(e));
  if (listed) {
    return { side: 'none', summary: `The host connected: ${listed.rpc} worked at ${clock(listed)}.`, next: 'If tools are still missing in the host, the problem is after the connection: look at the host’s own settings for this server.' };
  }

  // Leave out what is normal: the 401 that starts sign-in, optional metadata
  // addresses, and the optional GET and DELETE on the MCP endpoint.
  const steps = entries.filter(
    (e) =>
      (e.kind !== 'other' || e.codeIssued) &&
      !(e.kind.endsWith('-metadata') && e.status >= 400) &&
      !(e.kind === 'mcp' && (!e.rpc || (e.status === 401 && !e.authenticated))),
  );
  const last = steps.at(-1);
  if (!last) {
    const missing = entries.filter((e) => e.kind.endsWith('-metadata')).length;
    return {
      side: missing ? 'server' : 'unknown',
      summary: missing
        ? 'The host was asked to sign in, but none of the metadata addresses it tried exist on your server.'
        : `The host sent ${entries.length} request${entries.length === 1 ? '' : 's'} and stopped before signing in.`,
      next: RUN_CHECK,
    };
  }
  if (last.status === 0 || last.noReply) {
    return { side: 'server', summary: `Your server did not finish answering ${nameOf(last)}, sent at ${clock(last)}.`, next: 'Look for a handler that never returns, or a proxy that holds the response back.' };
  }
  if (!good(last)) {
    const error = last.rpcError !== undefined ? `JSON-RPC error ${last.rpcError}` : `HTTP ${last.status}`;
    return {
      side: 'server',
      summary: `Your server answered the ${nameOf(last)} with ${error} at ${clock(last)}.`,
      next:
        last.kind === 'mcp' && last.authenticated && last.status === 401
          ? 'It refused a token the host sent. Check the audience, issuer and expiry your server expects.'
          : last.status === 403
            ? 'If your application log does not show this request, a firewall or CDN in front of the server answered it.'
            : RUN_CHECK,
    };
  }

  const silent = `The host sent nothing more before the recording ended.`;
  if (last.kind === 'token') {
    const t = last.tokenResponse;
    const odd = [
      t && String(t.token_type).toLowerCase() !== 'bearer' ? `token_type is ${JSON.stringify(t.token_type)}, not "Bearer"` : '',
      t && t.expires_in !== undefined && typeof t.expires_in !== 'number' ? 'expires_in is not a number' : '',
    ].filter(Boolean);
    if (odd.length) return { side: 'server', summary: `The host got a token at ${clock(last)} and did not use it: ${odd.join(', and ')}.`, next: 'Correct the token response and try again.' };
    return { side: 'host', summary: `The host got a token at ${clock(last)} and never used it. ${silent}`, next: 'Your server answered every request. Report it to the host with this recording and any reference ID it showed.' };
  }
  if (last.codeIssued) {
    return { side: 'host', summary: `Your server sent the browser back with a code at ${clock(last)}, but the host never asked for a token.`, next: 'Your server answered every request. Report it to the host with this recording and any reference ID it showed.' };
  }
  if (last.kind === 'mcp') {
    return { side: 'host', summary: `Your server answered ${nameOf(last)} at ${clock(last)}. ${silent}`, next: 'Your server answered every request. To rule out something in the answer itself, run the check too. Then report it to the host with this recording and any reference ID it showed.' };
  }
  if (last.kind === 'authorize') {
    return { side: 'unknown', summary: `The sign-in page opened at ${clock(last)}, but sign-in did not finish.`, next: 'If you did approve, look at what your sign-in page does after that: it must send the browser back to the host with a code.' };
  }
  return {
    side: 'unknown',
    summary: `The host read the ${nameOf(last)} at ${clock(last)} and stopped there.`,
    next: o.externalAuth
      ? 'Your sign-in server is on another host, so its requests do not pass through the relay. Look in its own logs for what came next.'
      : `The host may not accept what the metadata says, or could not reach the sign-in server it names. ${RUN_CHECK}`,
  };
}
