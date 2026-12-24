// Relay mode: a reverse proxy in front of the user's real server. The host
// connects to the relay's address; every request is passed on, and the order
// of requests and answers shows which side stopped.
//
// Recording is by allowlist: no tokens, codes, form fields, tool arguments,
// tool results or client addresses are ever stored. Some are compared in memory
// while the relay runs, to tell which requests belong together.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { pipeline, type Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { DECODERS, parseSse } from '../check/http.ts';
import { formActionBlocks, policiesOf } from '../consent.ts';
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
  /** The answer did not arrive whole: who ended the connection, and after how long. */
  brokenOff?: { by: 'server' | 'client'; ms: number };
  /** Requests of one sign-in, or of one MCP session, share a number. */
  attempt?: number;
  /** The server sent the browser back to the host with a code. */
  codeIssued?: boolean;
  /** What else is known about the redirect back to the host. */
  callback?: Callback;
  /** The server sent the browser on to another sign-in server, which answers to the host or to this server. */
  signInAt?: { host: string; answersTo: 'host' | 'server' };
  /** The relay could not reach the server. */
  relayError?: string;
  /** The error code (RFC 6749) in the answer. */
  oauthError?: string;
  /** OAuth request fields that are not secret. */
  oauth?: Record<string, unknown>;
  tokenResponse?: { token_type: unknown; expires_in: unknown; scope: unknown; refresh_token: boolean; /** No access_token, or no JSON. */ missing?: boolean };
}

export interface Callback {
  host: string;
  error?: string;
  /** The state the host sent did not come back. */
  state?: 'missing' | 'changed';
  /** The answer names another issuer than the metadata, or none although the metadata promises one (RFC 9207). */
  issuer?: { sent?: string; metadata: string };
  /** The consent page's form-action, which does not allow this redirect. `sure` when a form led here, not perhaps a link. */
  formAction?: { directive: string; sure: boolean };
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
/** The most of one answer that is kept in memory. More is passed on unread. */
const MAX_ANSWER = 10_000_000;
const KEEP_HEADERS = ['user-agent', 'accept', 'content-type', 'mcp-protocol-version', 'mcp-method'];
const OAUTH_FIELDS = ['grant_type', 'client_id', 'redirect_uri', 'redirect_uris', 'resource', 'scope', 'response_type', 'code_challenge_method', 'token_endpoint_auth_method', 'grant_types'];
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'accept-encoding', 'expect']);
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

/** Text from a client or server, fit for a terminal and a report. */
const clean = (v: unknown, max = 300) => redactText(String(v)).replace(/[\x00-\x1f\x7f-\x9f]/g, '?').slice(0, max);
/** A value that should be a short word or a number. Anything else is named by its type. */
const plain = (v: unknown) => (typeof v === 'string' ? clean(v, 40) : v === null || typeof v !== 'object' ? v : Array.isArray(v) ? '(a list)' : '(an object)');

function pick(o: Record<string, unknown>): Record<string, unknown> | undefined {
  const kept = Object.entries(o).filter(([k]) => OAUTH_FIELDS.includes(k));
  return kept.length ? Object.fromEntries(kept.map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, 20).map((x) => clean(x)) : typeof v === 'string' ? clean(v) : plain(v)])) : undefined;
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

const isAnswer = (m: Record<string, unknown> | undefined, id: unknown) => !!m && ('result' in m || 'error' in m) && (m.id === id || m.id === null);

/** Read a JSON or SSE body piece by piece until the answer to JSON-RPC request `id` is in it. */
function answerFinder(sse: boolean, id: unknown): { add(c: Buffer, last?: boolean): Record<string, unknown> | undefined; tooLong(): boolean } {
  const decoder = new StringDecoder('utf8');
  let unread = '';
  let size = 0;
  return {
    tooLong: () => size > MAX_ANSWER,
    add(c, last = false) {
      size += c.length;
      if (size > MAX_ANSWER) unread = '';
      if (size > MAX_ANSWER) return undefined;
      unread += decoder.write(c);
      if (!sse) {
        // A small answer is reported as soon as it is whole, even if the connection stays open.
        const m = last || (size < 1_000_000 && /\}\s*$/.test(unread.slice(-20))) ? parseObject(unread) : undefined;
        return isAnswer(m, id) ? m : undefined;
      }
      if (!last && !/\n\r?\n/.test(unread.slice(-c.length - 3))) return undefined;
      const end = last ? unread.length : Math.max(unread.lastIndexOf('\n\n') + 2, unread.lastIndexOf('\n\r\n') + 3);
      const events = parseSse(unread.slice(0, end));
      unread = unread.slice(end);
      return events.map((e) => parseObject(e.data)).find((m) => isAnswer(m, id));
    },
  };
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

  let closing = false;
  /** The state goes back to the host as it came, so it must not be changed on the way in. */
  const fieldsToUpstream = (s: string) => s.split('&').map((kv) => (kv.startsWith('state=') ? kv : toUpstream(kv))).join('&');

  // In memory only. What the host and the server said, to compare later answers with.
  let issuer: { names: Set<string>; promised: boolean } | undefined;
  const callbacks = new Set<string>();
  const states = new Set<string>();
  /** A state, code, token or session ID to the number of its connection attempt. */
  const attempts = new Map<string, number>();
  let attemptCount = 0;
  /** Per browser: the attempt it is signing in for. */
  const signingIn = new Map<string, number>();
  /** Per browser: the CSPs of the pages it was given, by path, and of the last one under ''. */
  const pages = new Map<string, string[]>();
  /** Per browser: the next address of a redirect that a form started, with the CSPs of the form's page. */
  const formHops = new Map<string, string[]>();

  /** Put the entry with the attempt that any of these belongs to, or else with a new one. */
  const link = (entry: RelayEntry, ...keys: (string | false | undefined)[]) => {
    const known = keys.filter((k): k is string => !!k);
    if (!known.length) return;
    entry.attempt ??= known.map((k) => attempts.get(k)).find((n) => n !== undefined) ?? ++attemptCount;
    for (const k of known) attempts.set(k, entry.attempt);
  };
  const key = (kind: string, v: unknown) => typeof v === 'string' && v !== '' && `${kind} ${v}`;

  const classify = (u: URL): RelayKind => {
    const known = endpoints.get(u.pathname + u.search) ?? endpoints.get(u.pathname);
    if (known) return known;
    if (u.pathname === up.pathname || u.pathname === up.pathname + '/') return 'mcp';
    let where = u.search + u.pathname;
    try {
      where = decodeURIComponent(u.search) + u.pathname;
    } catch {
      // Not valid encoding: that is for the server to judge.
    }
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

  const server = http.createServer((req, res) => {
    // One request must never end the relay, and with it the recording.
    handle(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { 'content-type': 'text/plain' }).end('The relay could not pass this on.');
    });
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!URL.canParse('http://relay' + req.url)) {
      res.writeHead(400).end();
      return;
    }
    const u = new URL('http://relay' + req.url);
    const t0 = Date.now();
    const kind = classify(u);
    const client = String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const entry: RelayEntry = {
      seq: ++seq,
      time: new Date(t0).toISOString(),
      ms: 0,
      method: req.method ?? '',
      // Brackets would end the address for redactText, and leave what follows them readable.
      path: redactText(`http://relay${u.pathname}${u.search}`.replace(/[()\]]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)).slice('http://relay'.length, 500),
      kind,
      headers: Object.fromEntries(KEEP_HEADERS.filter((k) => req.headers[k]).map((k) => [k, clean(req.headers[k])])),
      authenticated: !!req.headers.authorization,
      ...(net.isIPv4(client) && anthropic.check(client) ? { fromAnthropic: true } : {}),
      status: 0,
    };
    entries.push(entry); // on arrival, so a request that is never answered is still recorded
    let reported = false;
    const report = () => {
      if (!reported && !closing) o.onEntry?.(entry);
      reported = true;
    };
    /** Called once the answer is known, or known to be missing. What happens to the connection after that is normal. */
    const finish = (brokenBy?: 'server' | 'client') => {
      if (brokenBy && !reported && !closing) entry.brokenOff = { by: brokenBy, ms: Date.now() - t0 };
      report();
    };
    const browser = `${client} ${req.headers['user-agent'] ?? ''} `;

    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY) {
          entry.status = 413;
          entry.relayError = 'it is larger than the 10 MB the relay accepts';
          res.writeHead(413, { connection: 'close' }).end();
          return report();
        }
        chunks.push(c as Buffer);
      }
    } catch {
      entry.relayError = 'the other side closed the connection while sending it';
      return report();
    }
    let body = Buffer.concat(chunks);
    let rpcId: unknown;
    const type = String(req.headers['content-type'] ?? '');
    if (kind === 'mcp') {
      const m = parseObject(body.toString('utf8'));
      if (typeof m?.method === 'string') entry.rpc = clean(m.method, 60);
      rpcId = m?.id;
      link(entry, key('bearer', /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]), key('session', req.headers['mcp-session-id']));
    } else if (/json|x-www-form-urlencoded/.test(type)) {
      const text = /json/.test(type) ? toUpstream(body.toString('utf8')) : fieldsToUpstream(body.toString('utf8'));
      body = Buffer.from(text);
      if (kind === 'token' || kind === 'register') {
        const fields = parseObject(text) ?? Object.fromEntries(new URLSearchParams(text));
        entry.oauth = pick(fields);
        if (kind === 'token') link(entry, key('code', fields.code), key('refresh', fields.refresh_token));
      }
    }
    if (kind === 'authorize') {
      const q = new URLSearchParams(fieldsToUpstream(u.search.slice(1)));
      entry.oauth = pick(Object.fromEntries(q));
      const state = q.get('state');
      if (q.has('redirect_uri')) {
        callbacks.add(q.get('redirect_uri')!);
        if (state) states.add(state);
        link(entry, key('state', state) || key('challenge', q.get('code_challenge')));
      }
    }
    // Which page's form led here, and what does that page's CSP allow?
    const hop = browser + u.pathname + u.search;
    const referer = String(req.headers.referer ?? '');
    const from = URL.canParse(referer) && new URL(referer).origin === base ? pages.get(browser + new URL(referer).pathname + new URL(referer).search) : undefined;
    // A form on another site, such as an identity provider's, has that site's CSP. A script's request has none.
    const byBrowser = [undefined, 'null', base].includes(req.headers.origin) && /^(navigate|)$/.test(String(req.headers['sec-fetch-mode'] ?? ''));
    const byForm = formHops.get(hop) ?? (byBrowser && req.method === 'POST' ? (from ?? pages.get(browser)) : undefined);
    formHops.delete(hop);
    if (kind === 'authorize' && entry.attempt !== undefined) signingIn.set(browser, entry.attempt);
    if (kind === 'authorize' || kind === 'other') entry.attempt ??= signingIn.get(browser);
    const way = { browser, byForm, byLink: byBrowser && req.method === 'GET' ? from : undefined };

    const headers: http.OutgoingHttpHeaders = { host: up.host, 'accept-encoding': 'identity' };
    for (const [k, v] of Object.entries(req.headers)) {
      if (HOP.has(k) || TUNNEL.test(k) || v === undefined) continue;
      headers[k] = k === 'origin' || k === 'referer' ? toUpstream(String(v)) : v;
    }
    if (body.length || (req.method !== 'GET' && req.method !== 'HEAD')) headers['content-length'] = body.length;

    const failed = (why: string) => {
      entry.status = 502;
      entry.relayError = why;
      if (!res.destroyed) res.writeHead(502, { 'content-type': 'text/plain' }).end('The relay could not reach the server.');
      report();
    };
    const out = (up.protocol === 'https:' ? https : http).request(
      { protocol: up.protocol, hostname: up.hostname.replace(/^\[|\]$/g, ''), port: up.port || undefined, method: req.method, path: u.pathname + (u.search && `?${fieldsToUpstream(u.search.slice(1))}`), headers },
      (r) => {
        entry.status = r.statusCode ?? 0;
        entry.ms = Date.now() - t0;
        const h: http.OutgoingHttpHeaders = {};
        for (const [k, v] of Object.entries(r.headers)) {
          if (v === undefined || HOP.has(k)) continue;
          if (k === 'set-cookie') h[k] = (v as string[]).map((c) => c.replace(/;\s*domain=[^;]*/i, ''));
          else if (k === 'location') h[k] = rewriteLocation(String(v), entry, way);
          else if (k.startsWith('content-security-policy')) h[k] = policyToPublic(String(v));
          else h[k] = Array.isArray(v) ? v.map(toPublic) : toPublic(String(v));
        }
        const pointer = /resource_metadata="?([^",\s]+)/.exec(String(r.headers['www-authenticate'] ?? ''));
        if (pointer) learn(pointer[1], 'resource-metadata');
        const ct = String(r.headers['content-type'] ?? '');
        const sse = ct.includes('text/event-stream');

        // Some servers compress although they were asked not to. The relay has to read
        // the answer, and to put its own address in it, so it passes it on unpacked.
        const decoder = req.method === 'HEAD' || entry.status === 204 || entry.status === 304 ? undefined : DECODERS[String(r.headers['content-encoding'] ?? '').trim().toLowerCase()]?.();
        if (decoder) delete h['content-encoding'];
        const answer: Readable = decoder ? pipeline(r, decoder, () => {}) : r;
        const readable = !h['content-encoding'];
        answer.on('error', () => {
          finish('server');
          res.destroy();
        });
        const passOn = () => {
          if (r.headers['content-length'] && !decoder) h['content-length'] = r.headers['content-length'];
          res.writeHead(entry.status, h);
          res.flushHeaders();
        };

        if (kind !== 'mcp' && !sse && (kind === 'token' || /json|html/.test(ct)) && readable && req.method !== 'HEAD') {
          const parts: Buffer[] = [];
          let length = 0;
          answer.on('data', function collect(c: Buffer) {
            parts.push(c);
            length += c.length;
            if (length <= MAX_ANSWER) return;
            // No sign-in document is this long. Stop collecting and pass it on as it is.
            answer.off('data', collect).off('end', send);
            passOn();
            for (const p of parts) res.write(p);
            answer.on('end', () => finish()).pipe(res);
          });
          const send = () => {
            const text = Buffer.concat(parts).toString('utf8');
            inspect(entry, text);
            if (ct.includes('html') && entry.status < 400) {
              const page = policiesOf(r.headers['content-security-policy'] as string | undefined, text);
              pages.set(browser, page).set(hop, page);
            }
            const sent = Buffer.from(toPublic(text));
            res.writeHead(entry.status, { ...h, 'content-length': sent.length });
            res.end(sent);
            finish();
          };
          answer.on('end', send);
          return;
        }

        passOn();
        if (kind === 'mcp') link(entry, key('session', r.headers['mcp-session-id']));
        const wanted = kind === 'mcp' && rpcId !== undefined && rpcId !== null && entry.status === 200 && readable;
        if (kind === 'mcp' && !wanted) finish(); // nothing more to learn from the body
        const finder = answerFinder(sse, rpcId);
        let answered = !wanted;
        const look = (c: Buffer, last?: boolean) => {
          if (answered) return;
          const m = finder.add(c, last);
          if (!m) return;
          answered = true;
          const code = (m.error as { code?: unknown } | undefined)?.code;
          if (m.error) entry.rpcError = typeof code === 'number' ? code : 0;
          finish();
        };
        answer.on('data', (c: Buffer) => look(c));
        answer.on('end', () => {
          look(Buffer.alloc(0), true);
          if (!answered && !finder.tooLong()) entry.noReply = true;
          finish();
        });
        answer.pipe(res);
      },
    );
    out.on('error', (e) => {
      if (entry.brokenOff || res.destroyed) return;
      if (res.headersSent) return void res.destroy();
      failed((e as { code?: string }).code ?? 'the request failed');
    });
    res.on('close', () => {
      if (res.writableFinished) return;
      finish('client');
      out.destroy();
    });
    out.end(body);
  }

  /** A CSP can name this server without a scheme. Then the page's own form would be blocked at the relay's address. */
  function policyToPublic(v: string): string {
    const bare = new RegExp(`(^|[\\s;,])${reEscape(up.host)}(?=[\\s;,/]|$)`, 'gi');
    return toPublic(v).replace(bare, (_, before) => before + new URL(base).host);
  }

  interface Way {
    browser: string;
    byForm?: string[];
    byLink?: string[];
  }

  function rewriteLocation(v: string, entry: RelayEntry, way: Way): string {
    if (!URL.canParse(v, up)) return v;
    const target = new URL(v, up);
    const q = target.searchParams;
    const toHost = [...callbacks].some((c) => URL.canParse(c) && new URL(c).protocol === target.protocol && new URL(c).host === target.host && new URL(c).pathname === target.pathname);
    if (target.origin === up.origin && !toHost) {
      if (way.byForm) formHops.set(way.browser + target.pathname + target.search, way.byForm);
      return toPublic(v);
    }
    if ((toHost && (q.has('code') || q.has('error'))) || (q.has('code') && q.has('state'))) {
      const state = q.get('state');
      if (q.has('code')) entry.codeIssued = true;
      if (state) entry.attempt = attempts.get(`state ${state}`) ?? entry.attempt;
      link(entry, key('state', state), key('code', q.get('code')));
      const back: Callback = { host: target.host || target.protocol };
      if (q.has('error')) back.error = clean(q.get('error'), 60);
      if (states.size && !state) back.state = 'missing';
      else if (states.size && !states.has(state!)) back.state = 'changed';
      const iss = q.get('iss');
      if (issuer && (iss === null ? issuer.promised : !issuer.names.has(iss))) back.issuer = { ...(iss === null ? {} : { sent: clean(iss) }), metadata: clean([...issuer.names].join(' or ')) };
      const directive = formActionBlocks(way.byForm ?? way.byLink ?? [], target, up.origin);
      if (directive) back.formAction = { directive: clean(directive), sure: !!way.byForm };
      entry.callback = back;
    } else if (q.has('redirect_uri') && !toHost) {
      const answersTo = q.get('redirect_uri')!;
      // A sign-in server that the metadata names itself may answer to the host.
      const named = [...(issuer?.names ?? [])].some((i) => URL.canParse(i) && new URL(i).origin === target.origin);
      if (callbacks.has(answersTo) && !named) entry.signInAt = { host: target.host, answersTo: 'host' };
      else if (URL.canParse(answersTo) && new URL(answersTo).origin === up.origin) entry.signInAt = { host: target.host, answersTo: 'server' };
    }
    // Leaving this server: only the issuer has to match the metadata the host saw.
    return v.replace(/([?&]iss=)([^&#]*)/, (_, k, iss) => k + toPublic(iss));
  }

  function inspect(entry: RelayEntry, text: string): void {
    const j = parseObject(text) ?? {};
    if ((entry.kind === 'token' || entry.kind === 'register') && typeof j.error === 'string' && /^[a-z_]{1,40}$/.test(j.error)) entry.oauthError = j.error;
    if (entry.status < 200 || entry.status > 299) return;
    if (entry.kind === 'server-metadata') {
      if (typeof j.issuer === 'string') {
        issuer ??= { names: new Set(), promised: false };
        issuer.names.add(j.issuer);
        issuer.promised ||= j.authorization_response_iss_parameter_supported === true;
      }
      learn(j.registration_endpoint, 'register');
      learn(j.authorization_endpoint, 'authorize');
      learn(j.token_endpoint, 'token');
      external = typeof j.token_endpoint === 'string' && URL.canParse(j.token_endpoint) && new URL(j.token_endpoint).origin !== up.origin;
    } else if (entry.kind === 'resource-metadata' && Array.isArray(j.authorization_servers)) {
      external = j.authorization_servers.length > 0 && j.authorization_servers.every((s) => typeof s === 'string' && URL.canParse(s) && new URL(s).origin !== up.origin);
    } else if (entry.kind === 'token') {
      link(entry, key('bearer', j.access_token), key('refresh', j.refresh_token));
      entry.tokenResponse = { token_type: plain(j.token_type), expires_in: plain(j.expires_in), scope: plain(j.scope), refresh_token: typeof j.refresh_token === 'string', ...(typeof j.access_token === 'string' ? {} : { missing: true }) };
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
        closing = true;
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
