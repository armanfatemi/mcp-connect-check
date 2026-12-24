// Check mode: walk the connect sequence a host performs, in order, and stop
// at the first step that fails.
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { ANTHROPIC_EGRESS, HOSTS, callbackFor, codexAcceptsEndpoints, loopbackVariants, typedCallback, type Callback, type HostId, type HostProfile } from '../hosts.ts';
import { findEndpoint } from './endpoint.ts';
import { NO_PUBLIC_ADDRESS, networkRules, type Network } from './guard.ts';
import {
  BROWSER_UA,
  MAX_METADATA,
  MCP_POST_HEADERS,
  MODERN,
  NEUTRAL_UA,
  botChallenge,
  currentRun,
  initializeBody,
  looksBlocked,
  modernRequest,
  oneConnection,
  oneOff,
  parseSse,
  parseWwwAuthenticate,
  request,
  resolveName,
  rpcFromResponse,
  tryJson,
  type Agent,
  type ChallengeVendor,
  type HttpResult,
  type ReqOptions,
  type RpcMessage,
} from './http.ts';
import { GOOGLE_AGENT, SECRET_ENV, clientAuth, explainRefusal, googleError, isGoogleApi, isJwt, isMicrosoft, providerName, safeForSecret, secretForms, type ManualClient, type Refusal } from './client.ts';
import { CLOUD_FIX, cloudFinding, cloudReach, type CloudOptions } from './cloud.ts';
import { isLoopback, listenForCallback, parsePasted, type LoginOptions } from '../login.ts';
import { formActionBlocks, policiesOf } from '../consent.ts';
import { OWN_FIELDS, Secrets, mapStrings } from '../safe.ts';
import { DOCS, SOURCES, type SourceKey } from './sources.ts';
import { openSse, type SseStream } from './sse.ts';
import { oddSchemas } from './tools.ts';

/** need: nothing is broken, but the host cannot connect until a person enters a client ID. */
export type Status = 'pass' | 'fail' | 'warn' | 'skip' | 'stop' | 'need';

export const STEP_IDS = [
  'reach',
  'network',
  'firewall',
  'transport',
  'auth.challenge',
  'auth.resource',
  'auth.server',
  'register',
  'redirect',
  'authorize',
  'token',
  'refresh',
  'initialize',
  'tools.list',
  'capabilities',
] as const;
/** What went wrong, for choosing a fix recipe (src/fix/recipes.ts). */
export const CAUSES = [
  'https',
  'port',
  'quick-tunnel',
  'dns',
  'tls',
  'unreachable',
  'asleep',
  'url-redirect',
  'redirect-to-http',
  'cloud-blocked',
  'ua-blocked',
  'bot-challenge',
  'host-check',
  'modern-only',
  'modern-broken',
  'discover-spoils',
  'discover-slow',
  'initialize-error',
  'reply-unreadable',
  'legacy-sse',
  'sse-endpoint',
  'blocked',
  'not-mcp',
  'sign-in-forced',
  'no-challenge',
  'resource-metadata',
  'resource-mismatch',
  'server-metadata',
  'issuer-mismatch',
  'issuer-origin',
  'no-pkce',
  'scopes',
  'no-registration',
  'needs-client-id',
  'client-refused',
  'client-grant',
  'registration-error',
  'method-refused',
  'redirect-refused',
  'loopback-refused',
  'authorize-error',
  'token-form',
  'token-error',
  'no-refresh',
  'refresh-refused',
  'token-refused',
  'blocked-after-sign-in',
  'tools-hang',
  'tools-error',
  'tool-schema',
  'capability',
] as const;
export type Cause = (typeof CAUSES)[number];
export type StepId = (typeof STEP_IDS)[number];

export interface Finding {
  step: StepId;
  status: Status;
  /** Set on failures, on 'need', and on warnings that have a recipe. */
  cause?: Cause;
  /** Whose bot check answered, for cause 'bot-challenge'. */
  challenge?: ChallengeVendor;
  /** The address that has to move, for cause 'port'. */
  address?: string;
  /** Where an MCP server did answer, when the entered address is not one. */
  endpoint?: string;
  summary: string;
  why?: string;
  fix?: string;
  hosts?: HostId[];
  sources?: string[];
  docs?: string[];
  /** True when the host behaviour behind this finding is not documented by the host. */
  inferred?: boolean;
  /** This page can stop the host after the person approves, which this check cannot see happen. */
  suspect?: boolean;
  evidence?: string[];
}

export interface Report {
  url: string;
  host: HostId;
  hostName: string;
  verdict: 'fail' | 'pass' | 'stopped' | 'needs-client-id';
  failedStep?: StepId;
  findings: Finding[];
  notes: string[];
  /** What the server showed about its own setup. */
  facts?: { headers: Record<string, string>; issuer?: string; redirectUri?: string };
}

export interface CheckOptions {
  host?: HostId;
  timeoutMs?: number;
  /** Allow loopback/private addresses and plain http (fixtures, local dev). */
  allowLocal?: boolean;
  /** Skip dynamic client registration (it creates a client on your server). */
  noRegister?: boolean;
  /** Use a client that was registered by hand, as a host does when a person types its ID in. Nothing is registered then. */
  client?: ManualClient;
  /** Let a person sign in when the server shows a sign-in page. */
  login?: LoginOptions;
  /** Also test from cloud networks through Globalping (sends the hostname to it). */
  cloud?: CloudOptions;
  /** How long a server that accepts the connection may take to wake up (default 45 s, or `timeoutMs` if longer). */
  wakeMs?: number;
  /** For tests, where every address is this computer's. */
  network?: Network;
  /** Called with each finding as soon as it is known. A step that comes again replaces it and all after it. */
  onFinding?: (f: Finding) => void;
}

interface Ctx {
  url: URL;
  /** The URL as the user typed it (no normalisation), used for resource matching. */
  entered: string;
  /** The RFC 8707 resource to ask tokens for. */
  resource: string;
  host: HostProfile;
  timeoutMs: number;
  allowLocal: boolean;
  noRegister: boolean;
  authRequired?: boolean;
  wwwAuth?: { scheme: string; params: Record<string, string> };
  prm?: Record<string, unknown>;
  prmUrl?: string;
  as?: Record<string, unknown>;
  asUrl?: string;
  clientId?: string;
  clientMode?: 'cimd' | 'dcr' | 'manual';
  client?: ManualClient;
  /** What must not be shown. */
  secrets: Secrets;
  /** Names that a server gave and that lead to a private address, seen in the current step. */
  refused: Map<string, string[]>;
  /** The scope asked for at the authorization endpoint. */
  scope?: string;
  /** What the host uses with this server; `redirectUri` can differ during --login. */
  callback?: Callback;
  redirectUri?: string;
  code?: string;
  verifier?: string;
  tokens?: Record<string, unknown>;
  accessToken?: string;
  initResult?: Record<string, unknown>;
  sessionId?: string;
  negotiatedVersion?: string;
  /** The host ends up on 2026-07-28 with this server: no `initialize`, no session. */
  modern?: boolean;
  /** What `initialize` gave, when the host uses 2026-07-28 but others of its connections do not. */
  legacy?: Pick<Ctx, 'initResult' | 'sessionId' | 'negotiatedVersion'>;
  /** The host uses the old HTTP+SSE transport with this server. */
  usesSse?: boolean;
  /** Its event stream, while it is open. */
  sse?: SseStream;
  wakeMs: number;
  /** How many more requests may be sent a second time, so that a slow server cannot double the length of a run. */
  retries: number;
  /** Requests that got an answer only the second time. */
  flaky: string[];
  /** The opening was already warned about, before sign-in. */
  openingWarned?: boolean;
  authorizeResult?: Finding;
  /** What the sign-in page shows about the way back to the host. */
  wayBack?: Pick<Finding, 'summary' | 'why' | 'fix' | 'sources' | 'docs'>;
  login?: LoginOptions;
  /** The person was told where the client secret goes. */
  announced?: boolean;
  cloud?: CloudOptions;
  /** Tokens obtained through a person's sign-in, revoked when the run ends. */
  issued: string[];
  headers: Record<string, string>;
  notes: string[];
}

const src = (...k: SourceKey[]) => k.map((x) => SOURCES[x].url);
const b64url = (b: Buffer) => b.toString('base64url');
const ALL_HOSTS: HostId[] = ['claude', 'claude-code', 'chatgpt', 'cursor', 'vscode', 'codex'];
const HOSTED: HostId[] = ['claude', 'chatgpt'];
let rpcSeq = 1;

function isPrivateIp(ip: string): boolean {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:')) return isPrivateIp(l.slice(7));
    return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l === '::';
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function authHeaders(c: Ctx): Record<string, string> {
  const h: Record<string, string> = { ...MCP_POST_HEADERS };
  if (c.accessToken) h.authorization = `Bearer ${c.accessToken}`;
  if (c.sessionId) h['mcp-session-id'] = c.sessionId;
  if (c.negotiatedVersion) h['mcp-protocol-version'] = c.negotiatedVersion;
  return h;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Send a request that changes nothing, and once more if it got no answer: one lost request is not a verdict. */
async function steady(c: Ctx, what: string, send: () => Promise<HttpResult>): Promise<HttpResult> {
  const first = await send();
  if (!oneOff(first) || c.retries <= 0) return first;
  c.retries--;
  await pause(500);
  const second = await send();
  if (!oneOff(second)) c.flaky.push(`${what} (${first.error?.code ?? (first.bodyTimedOut ? 'the answer was cut off' : `HTTP ${first.status}`)})`);
  return second;
}

/** To the MCP endpoint, over the transport the host uses. */
const send = (c: Ctx, o: ReqOptions): Promise<HttpResult> => (c.sse ? c.sse.send(o) : request(c.url.toString(), o));

const isWebPage = (r: HttpResult): boolean => r.status === 200 && !r.bodyTimedOut && r.contentType.includes('text/html');

/** Look for the MCP server on the same site, and where a redirect leads. */
async function lookAround(c: Ctx, evidence: string[], to?: URL): Promise<{ endpoint?: string; target?: HttpResult }> {
  // What the host itself could not use is no better address.
  const usable = to && !to.username && (c.allowLocal || (to.protocol === 'https:' && !(c.host.id === 'claude' && to.port)));
  const { found, target, tried } = await findEndpoint({ url: c.url, redirect: usable ? to : undefined, host: c.host, sse: !['no', 'unknown'].includes(c.host.legacySse), timeoutMs: c.timeoutMs });
  evidence.push(tried);
  return { endpoint: found, target };
}

/** The two texts of a failure whose cause is the address, once the right one is known. */
const rightAddress = (c: Ctx, endpoint: string) => ({
  endpoint,
  why: `The address has to be that of the MCP endpoint itself. ${c.host.short} does not look for it elsewhere on the site, and often reports a sign-in or registration problem instead.`,
  fix: `If that is the server you mean, enter this address in ${c.host.short}: ${endpoint}`,
});

/** Response headers that show what runs in front of the server. */
function noteHeaders(c: Ctx, r: HttpResult): void {
  for (const [k, v] of r.headers) if (/^(server|via|link|x-powered-by|cf-ray|x-vercel-|x-amz|x-cache)/.test(k)) c.headers[k] = v;
}

function describe(r: HttpResult): string {
  if (!r.ok) return `${r.error?.code}: ${r.error?.message}`;
  const text = r.text.slice(0, 20_000).replace(/\s+/g, ' ');
  const body = (currentRun.getStore()?.secrets.hide(text) ?? text).slice(0, 160); // hidden before the cut, which could leave half a secret
  return `HTTP ${r.status}${r.contentType ? ` (${r.contentType.split(';')[0]})` : ''}${body ? ` ${body}` : ''}`;
}

const CHALLENGE_NAME: Record<ChallengeVendor, string> = { litespeed: "LiteSpeed's CAPTCHA", cloudflare: 'a Cloudflare challenge', aws: 'an AWS WAF challenge', other: 'a bot check' };

/** The answer was a page asking the visitor to prove they are human. */
function challenged(c: Ctx, step: StepId, what: string, r: HttpResult, vendor: ChallengeVendor, evidence: string[]): Finding {
  return {
    step,
    status: 'fail',
    cause: 'bot-challenge',
    challenge: vendor,
    summary: `${what} is answered with ${CHALLENGE_NAME[vendor]} (HTTP ${r.status}), not by your server.`,
    why: `${c.host.short} is a program and cannot pass a bot check. The request stops there, so your app logs show nothing. A visitor who passes is often let through for a while, so your own tests can work from an address where a browser passed.`,
    fix: `Turn the bot check off for your MCP path and /.well-known/${c.host.id === 'claude' ? `, or exempt Anthropic's ranges ${ANTHROPIC_EGRESS}` : c.host.egressUrl ? `, or exempt ${c.host.short}'s addresses (${c.host.egressUrl})` : ''}.`,
    hosts: ALL_HOSTS,
    sources: src('botChallenge'),
    docs: [DOCS.claudeTroubleshooting],
    evidence,
  };
}

/** Claude's servers connect to port 443 only. The sign-in page is opened by the browser, so it may be elsewhere. */
function wrongPort(c: Ctx, step: StepId, what: string, address: string, source: SourceKey): Finding | undefined {
  if (c.host.id !== 'claude' || c.allowLocal || !URL.canParse(address)) return undefined;
  const { port } = new URL(address);
  if (!port || port === '443') return undefined;
  return {
    step,
    status: 'fail',
    cause: 'port',
    address,
    summary: `${what} is on port ${port}, and Claude connects to port 443 only: ${address}.`,
    why: 'Claude never opens the connection, so your logs show nothing and Claude reports the server as unreachable. Other clients work, because they can use any port.',
    fix: 'Serve it on port 443, for example through a reverse proxy, and take the port out of every URL in your metadata.',
    hosts: ['claude'],
    sources: src(source),
    docs: [DOCS.claudeAddUnlisted],
  };
}

// ---------------------------------------------------------------- steps

async function stepReach(c: Ctx): Promise<Finding> {
  const step: StepId = 'reach';
  const u = c.url;
  const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  const localOk = c.allowLocal || (!c.host.hosted && loopback);
  if (u.protocol !== 'https:' && !(localOk && u.protocol === 'http:')) {
    return {
      step,
      status: 'fail',
      cause: 'https',
      summary: `The URL uses ${u.protocol.replace(':', '')}, not https.`,
      why: loopback ? `This address works only on your own computer. ${c.host.short} connects from the internet, and only over HTTPS on port 443.` : `${c.host.short} connects only over HTTPS, on port 443.`,
      fix: `${loopback ? 'To test the server on your computer first, run the same command with --allow-local. Then serve' : 'Serve'} the MCP endpoint at a public address over HTTPS, with a certificate from a public CA, and enter that https:// URL.`,
      hosts: HOSTED,
      docs: [DOCS.claudeTroubleshooting],
    };
  }
  const port = wrongPort(c, step, 'The MCP server', u.toString(), 'port443');
  if (port) return port;
  const evidence: string[] = [];
  if (!net.isIP(u.hostname)) {
    let addrs: { address: string; family: number }[] = [];
    let timer: NodeJS.Timeout | undefined;
    // Once more, unless the page for strangers asked: it makes every failed lookup take the same time.
    const lookup = () => resolveName(u.hostname).catch((e) => (e.code === NO_PUBLIC_ADDRESS ? Promise.reject(e) : pause(300).then(() => resolveName(u.hostname))));
    try {
      addrs = await Promise.race([
        lookup(),
        new Promise<never>((_, rej) => (timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), c.timeoutMs))),
      ]);
    } catch (e) {
      const code = (e as { code?: string }).code;
      return {
        step,
        status: 'fail',
        cause: 'dns',
        summary: code === NO_PUBLIC_ADDRESS ? `No public address was found for ${u.hostname}.` : `DNS lookup for ${u.hostname} failed (${code ?? e}).`,
        why: code === NO_PUBLIC_ADDRESS ? 'The name does not exist, its DNS server did not answer in time, or it leads to a private address or one in the same network as this page.' : undefined,
        fix: 'Publish a public A record for the hostname.',
        hosts: ALL_HOSTS,
        docs: [DOCS.claudeTroubleshooting],
      };
    } finally {
      clearTimeout(timer);
    }
    evidence.push(`DNS: ${addrs.map((a) => a.address).join(', ')}`);
    const v4 = addrs.filter((a) => a.family === 4);
    const priv = addrs.filter((a) => isPrivateIp(a.address));
    if (c.host.hosted && !c.allowLocal) {
      if (priv.length) {
        return {
          step,
          status: 'fail',
          cause: 'dns',
          summary: `${u.hostname} resolves to a non-public address (${priv.map((a) => a.address).join(', ')}).`,
          why: `${c.host.short} connects from the host's own servers over the public internet and rejects any hostname with a private, loopback or carrier-grade NAT address. Your logs will show nothing.`,
          fix: 'Expose the server on a publicly routable address (cloud host, public reverse proxy or tunnel). If you use split-horizon DNS, check what public DNS returns.',
          hosts: HOSTED,
          sources: src('ipv4Only'),
          docs: [DOCS.claudeTroubleshooting],
          evidence,
        };
      }
      if (v4.length === 0 && c.host.id === 'claude') {
        return {
          step,
          status: 'fail',
          cause: 'dns',
          summary: `${u.hostname} has no IPv4 (A) record.`,
          why: 'Claude connectors are IPv4-only; an AAAA-only hostname cannot be reached.',
          fix: 'Publish an A record.',
          hosts: ['claude'],
          sources: src('ipv4Only'),
          docs: [DOCS.claudeTroubleshooting],
          evidence,
        };
      }
    }
  } else if (c.host.hosted && !c.allowLocal && isPrivateIp(u.hostname)) {
    return {
      step,
      status: 'fail',
      cause: 'dns',
      summary: `${u.hostname} is not a public address.`,
      fix: 'Expose the server on a public address.',
      hosts: HOSTED,
      docs: [DOCS.claudeTroubleshooting],
    };
  }

  const reachId = rpcSeq++;
  const first: ReqOptions = {
    method: 'POST',
    headers: MCP_POST_HEADERS,
    body: initializeBody(reachId, c.host.protocolVersion, c.host.clientInfo),
    timeoutMs: c.timeoutMs,
    rpcId: reachId,
  };
  const t0 = Date.now();
  let r = await request(u.toString(), first);
  let asleep: Finding | undefined;
  if (!r.ok && oneOff(r)) {
    const { code } = r.error!;
    evidence.push(`POST ${u.pathname}, first try: ${describe(r)}`);
    if (code !== 'TIMEOUT') await pause(500);
    // A hosting platform takes the connection and holds it while it starts the server. A dead server takes none.
    r = await request(u.toString(), code === 'TIMEOUT' ? { ...first, timeoutMs: c.wakeMs, connectMs: c.timeoutMs } : first);
    if (r.ok && code === 'TIMEOUT') {
      const ms = Date.now() - t0;
      evidence.push(`POST ${u.pathname}, second try, answered after ${Math.round(ms / 1000)} s in all: ${describe(r)}`);
      // A gateway can say after a while that the server behind it is gone. And one late answer is not yet a server that is awake.
      const next = oneOff(r) ? undefined : await request(u.toString(), first);
      if (!next || oneOff(next)) return neverAwake(c, step, ms, next ? undefined : r.status, next ? [...evidence, `POST ${u.pathname}, third try: ${describe(next)}`] : evidence);
      r = next;
      asleep = slowStart(c, step, ms, evidence);
    }
    else if (r.ok) c.flaky.push(`POST ${u.pathname} (${code})`);
  }
  if (!r.ok) {
    const code = r.error?.code ?? '';
    const tls = /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/i.test(code + (r.error?.message ?? ''));
    const finding: Finding = {
      step,
      status: 'fail',
      cause: tls ? 'tls' : 'unreachable',
      summary: tls ? `TLS failed: ${r.error?.message} (${code}).` : `No HTTP response${evidence.some((e) => e.includes('first try')) ? ' in two tries' : ''}: ${r.error?.message} (${code}).`,
      why: tls
        ? 'Hosts verify the certificate chain against public CAs. A self-signed, expired, wrong-host or incomplete chain fails before any MCP traffic.'
        : 'The server did not answer from here. If it does not answer from the public internet either, no host can connect.',
      fix: tls
        ? 'Install a certificate from a public CA covering this hostname, and serve the full chain (leaf plus intermediates).'
        : 'Check the server is running, listening on the public interface and port, and that a firewall allows inbound HTTPS.',
      hosts: ALL_HOSTS,
      docs: [DOCS.claudeTroubleshooting],
      evidence: [...evidence, describe(r)],
    };
    return tls || !c.cloud || c.host.id !== 'claude' ? finding : compareWithCloud(c, finding);
  }
  evidence.push(`POST ${u.pathname}: ${describe(r)}`);
  noteHeaders(c, r);
  if (r.status >= 300 && r.status < 400) {
    const loc = r.headers.get('location') ?? '';
    let target: URL | undefined;
    try {
      target = new URL(loc, u);
    } catch {
      /* ignore */
    }
    if (target && u.protocol === 'https:' && target.protocol === 'http:') return leavesHttps(c, step, r.status, target, evidence);
    if (target && target.host !== u.host) {
      const { endpoint, target: there } = await lookAround(c, evidence, target);
      const nothing = there && (isWebPage(there) || [404, 405].includes(there.status) || (there.status >= 300 && there.status < 400));
      return {
        step,
        status: 'fail',
        cause: 'url-redirect',
        endpoint,
        summary: `The URL redirects to another host: ${target.origin}.${endpoint ? ` An MCP server answers at ${endpoint}.` : ''}`,
        why: 'Clients drop the Authorization header when a redirect changes host, so the target answers 401 and the connection fails with "Authorization with the MCP server failed". Local clients fail fast; claude.ai follows the redirect and fails later.',
        fix: endpoint
          ? rightAddress(c, endpoint).fix
          : nothing
            ? `Enter the URL the MCP server itself answers on. The redirect leads to ${target.toString()}, and that is not one: it answers POST with ${isWebPage(there) ? 'a web page' : `HTTP ${there.status}`}. Look for the right one in the server's documentation or settings.`
            : `Register the URL the server really answers on (${target.toString()}), not one that redirects to it.`,
        hosts: ALL_HOSTS,
        docs: [DOCS.claudeTroubleshooting],
        evidence,
      };
    }
    if (target && (r.status === 307 || r.status === 308)) {
      // Same host, method-preserving: fetch-based clients follow it with the token intact.
      c.url = target; // keep c.entered: the host still matches resource against what the user typed
      return {
        step,
        status: 'warn',
        cause: 'url-redirect',
        summary: `The URL redirects (${r.status}) to ${target.toString()} on the same host. The checks below use that URL.`,
        why: 'Most clients follow a same-host 307/308 and keep the method, body and token, but every request costs an extra round trip, and the resource in your metadata must match the URL users enter.',
        fix: `Tell users to enter ${target.toString()}, or serve the endpoint at both paths without a redirect.`,
        hosts: ALL_HOSTS,
        docs: [DOCS.claudeTroubleshooting],
        evidence,
      };
    }
    const { endpoint } = await lookAround(c, evidence, target);
    return {
      step,
      status: 'fail',
      cause: 'url-redirect',
      endpoint,
      summary: `The URL answers POST with a redirect (${r.status}) to ${loc}.${endpoint ? ` An MCP server answers at ${endpoint}.` : ''}`,
      why: 'A 301, 302 or 303 lets clients turn the POST into a GET and drop its body, so the MCP request never arrives.',
      fix: endpoint ? rightAddress(c, endpoint).fix : 'Register the final URL (watch for a missing or extra trailing slash), or use 307/308 if you must redirect.',
      hosts: ALL_HOSTS,
      evidence,
    };
  }
  if (asleep) return asleep;
  if (c.host.id === 'claude' && u.hostname.endsWith('.trycloudflare.com')) {
    return {
      step,
      status: 'warn',
      cause: 'quick-tunnel',
      summary: 'Reachable, but this is a Cloudflare quick tunnel (trycloudflare.com), and some people report that Claude fails to connect to those.',
      why: 'In several reports Claude signs in or sends initialize, gets a good answer, and then sends nothing more. One of these servers connected at once on its own domain. The reason is not known, and it does not always happen: in our own test claude.ai connected through one. Cloudflare says quick tunnels are for testing only and do not support Server-Sent Events.',
      fix: 'Use a hostname of your own, for example with a named Cloudflare Tunnel.',
      hosts: ['claude'],
      sources: src('quickTunnel', 'toolsListNeverSent'),
      docs: [DOCS.quickTunnels],
      inferred: true,
      evidence,
    };
  }
  return {
    step,
    status: 'pass',
    summary: `Reachable (${u.protocol === 'https:' ? 'TLS valid, ' : ''}HTTP ${r.status} in ${r.ms} ms).`,
    evidence,
  };
}

/** A redirect from https to http. Never followed: the next request could carry a token. */
function leavesHttps(c: Ctx, step: StepId, status: number, target: URL, evidence: string[]): Finding {
  const same = target.hostname === c.url.hostname;
  const secure = new URL(target);
  secure.protocol = 'https:';
  return {
    step,
    status: 'fail',
    cause: 'redirect-to-http',
    summary: `The URL uses https, but redirects (${status}) to an address without it: ${target}.`,
    why: `Everything sent there, the sign-in token included, could be read on the way. This check did not follow it, and a host should not either.${same ? ' Usually the app sits behind a proxy that takes care of https, and does not know that visitors use https.' : ''}`,
    fix: same
      ? `Make the app build https addresses: let the proxy send X-Forwarded-Proto and let the app trust it (uvicorn: --proxy-headers and --forwarded-allow-ips). If the redirect only adds or removes a slash, enter the final address with https: ${secure}`
      : 'Let the redirect lead to an https address, or enter the https address of the MCP server itself.',
    hosts: ALL_HOSTS,
    docs: [DOCS.specAuth],
    evidence,
  };
}

/** Still no use after the long wait. `gateway` is the error that something in front of the server gave. */
function neverAwake(c: Ctx, step: StepId, ms: number, gateway: number | undefined, evidence: string[]): Finding {
  const s = Math.round(ms / 1000);
  return {
    step,
    status: 'fail',
    cause: 'unreachable',
    summary: gateway ? `The MCP server does not answer. After ${s} s, the gateway in front of it gave up with HTTP ${gateway}.` : `The server is too slow: its first answer took ${s} s, and the next request got none within ${c.timeoutMs / 1000} s.`,
    why: gateway ? 'The name and the certificate work, but the app behind them is stopped, crashed or listening on another port.' : `${c.host.short} gives up long before that.`,
    fix: gateway ? "Look at the app's log at your hosting provider, and check that it is running and listens on the port the provider expects." : 'Find out what the server waits for. Its log, or the metrics of your hosting provider, show whether it is out of memory or CPU.',
    hosts: ALL_HOSTS,
    docs: [DOCS.claudeTroubleshooting],
    evidence,
  };
}

/** The first request timed out, and the next ones were answered. */
function slowStart(c: Ctx, step: StepId, ms: number, evidence: string[]): Finding {
  const wait = c.host.oauthTimeoutMs;
  return {
    step,
    status: 'warn',
    cause: 'asleep',
    summary: `The server took ${Math.round(ms / 1000)} s to answer the first request${wait && ms > wait ? `, and ${c.host.short} waits only ${wait / 1000} s for the documents it asks for when you connect` : ''}. After that it answered.`,
    why: `This is how a server looks that was asleep: free hosting plans stop a server that nobody uses, and start it again at the next request. ${c.host.short} may give up before it is awake. The steps below were tested with the server awake.`,
    fix: 'Use a plan that keeps the server running, or have something request it every few minutes. For now, open the address in a browser, wait until it answers, and connect right after.',
    hosts: ALL_HOSTS,
    sources: src('asleep'),
    docs: c.host.id === 'claude' ? [DOCS.claudeAuth] : undefined,
    evidence,
  };
}

/** No answer here: ask the cloud networks too, to tell a dead server from a block on this computer. */
async function compareWithCloud(c: Ctx, f: Finding): Promise<Finding> {
  const [cloud, root] = await Promise.all([
    cloudReach(c.url, c.cloud),
    request(new URL('/', c.url).toString(), { method: 'HEAD', timeoutMs: c.timeoutMs }),
  ]);
  if ('skipped' in cloud) return { ...f, evidence: [...f.evidence!, `Not tested from other networks: ${cloud.skipped}.`] };
  const { google: g, rest, evidence: seen } = cloud;
  const evidence = [...f.evidence!, `HEAD / from here: ${describe(root)}`, ...seen];
  const answered = g.ok + rest.ok;
  if (answered === 0) {
    return { ...f, evidence, summary: `${f.summary} No cloud network gets an answer either (0 of ${g.all + rest.all} probes).`, why: 'The server looks down, or closed to everyone. No host can connect.' };
  }
  if (root.ok) {
    return {
      ...f,
      evidence,
      summary: `The server answers at /, but not a POST to ${c.url.pathname}: ${f.evidence!.at(-1)}.`,
      why: 'The web server is up, but the MCP endpoint does not answer. Usually the app behind the proxy is stopped, stuck or not reachable from it.',
      fix: 'Check that the MCP app is running, that the proxy sends this path to it, and what the proxy\'s error log says.',
    };
  }
  if (g.ok === g.all) {
    return {
      ...f,
      evidence,
      summary: `The server does not answer this computer, but does answer Google Cloud, the network Claude connects from (${g.ok} of ${g.all} probes).`,
      why: 'The server is up, so something between this computer and it blocks the connection. Claude may well be able to connect. The other steps cannot be tested from here.',
      fix: 'Run this check from another network. If the server has a firewall, see whether it blocked your address, for example after many requests.',
    };
  }
  return {
    ...f,
    evidence,
    summary: `The server answers some networks only: not this computer, ${g.ok} of ${g.all} Google Cloud probes, ${rest.ok} of ${rest.all} from other clouds.`,
    why: 'A firewall that filters by address, or an overloaded server, looks like this. Claude connects from Google Cloud, so it may fail too.',
    fix: CLOUD_FIX,
    sources: src('cloudBlocked'),
    docs: [DOCS.claudeIps],
  };
}

async function stepNetwork(c: Ctx): Promise<Finding> {
  if (c.host.id === 'claude') return cloudFinding(c.url, c.cloud);
  return { step: 'network', status: 'skip', summary: `Only tested for Claude: ${c.host.hosted ? `${c.host.short} connects from many networks (${c.host.egressUrl}), so no one cloud can stand in for it` : `${c.host.short} connects from your own machine`}.` };
}

async function stepFirewall(c: Ctx): Promise<Finding> {
  const step: StepId = 'firewall';
  const uas = [c.host.mcpUserAgent, c.host.oauthUserAgent].filter((x): x is string => !!x);
  if (uas.length === 0) {
    return {
      step,
      status: 'skip',
      summary: `${c.host.short} connects from your own machine with no published user agent; nothing host-specific to test.`,
    };
  }
  const fwId = rpcSeq++;
  const body = initializeBody(fwId, c.host.protocolVersion, c.host.clientInfo);
  const targets: { label: string; url: string; method: string; uas: string[] }[] = [
    { label: `POST ${c.url.pathname}`, url: c.url.toString(), method: 'POST', uas }, // Claude opens with its sign-in user agent (claude-ai-mcp#1385)
    {
      label: 'GET /.well-known/oauth-protected-resource',
      url: new URL('/.well-known/oauth-protected-resource' + (c.url.pathname === '/' ? '' : c.url.pathname), c.url).toString(),
      method: 'GET',
      uas: c.host.oauthUserAgent ? [c.host.oauthUserAgent] : [],
    },
  ];
  const evidence: string[] = [];
  for (const t of targets) {
    const opts = {
      method: t.method,
      headers: t.method === 'POST' ? MCP_POST_HEADERS : { accept: 'application/json' },
      body: t.method === 'POST' ? body : undefined,
      timeoutMs: c.timeoutMs,
      rpcId: t.method === 'POST' ? fwId : undefined,
    };
    const path = new URL(t.url).pathname;
    let neutral = await steady(c, `${t.method} ${path}`, () => request(t.url, { ...opts, userAgent: NEUTRAL_UA }));
    evidence.push(`${t.label} as "${NEUTRAL_UA}": ${describe(neutral)}`);
    for (const ua of t.uas) {
      let host = await steady(c, `${t.method} ${path}`, () => request(t.url, { ...opts, userAgent: ua }));
      evidence.push(`${t.label} as "${ua}": ${describe(host)}`);
      noteHeaders(c, host);
      const vendor = botChallenge(host);
      if (vendor) return challenged(c, step, t.label, host, vendor, evidence);
      // Not when the neutral one is blocked: then the host is let further in, not less.
      const differs = () => !looksBlocked(neutral) && (looksBlocked(host) || (neutral.ok && host.ok && neutral.status !== host.status && host.status >= 400 && neutral.status < 500 && host.status !== 401));
      if (differs()) {
        // One odd answer can be a deploy or a busy server. A rule gives the same one again.
        const [once, usual] = [host.status, neutral.status];
        await pause(500);
        host = await request(t.url, { ...opts, userAgent: ua });
        neutral = await request(t.url, { ...opts, userAgent: NEUTRAL_UA });
        evidence.push(`Again: ${host.ok ? host.status : host.error?.code} as "${ua}", ${neutral.ok ? neutral.status : neutral.error?.code} as "${NEUTRAL_UA}"`);
        if (t.method === 'POST' && host.status === usual) c.flaky.push(`${t.method} ${path} (HTTP ${once})`);
      }
      if (differs()) {
        return {
          step,
          status: 'fail',
          cause: 'ua-blocked',
          summary: `A firewall blocks the user agent ${c.host.short} sends ("${ua}"): ${t.label} returns ${host.status} to it and ${neutral.status} to a neutral one.`,
          why: `The user agent is the name a program gives itself in each request. A rule against bots or AI crawlers (AWS WAF Bot Control "CategoryAI", Cloudflare bot rules, ModSecurity) stops requests with this name before your app sees them, so your app's log shows nothing.${c.host.oauthUserAgent && ua !== c.host.oauthUserAgent ? ` Sign-in can still work, because ${c.host.short} uses another user agent for it.` : ''}`,
          fix: `Exempt your MCP path and /.well-known/* from that rule, or allow ${c.host.id === 'claude' ? `the addresses Anthropic sends from, ${ANTHROPIC_EGRESS}` : 'the addresses the host publishes'}. Look for the refused requests in the log of your firewall or CDN, not in your app's log.`,
          hosts: [c.host.id],
          sources: t.method === 'POST' && ua === c.host.oauthUserAgent ? src('mcpAsHttpx', 'wafClaudeUser') : src('wafClaudeUser', 'wafMozilla'),
          docs: [DOCS.claudeTroubleshooting, DOCS.claudeIps],
          inferred: true,
          evidence,
        };
      }
    }
  }
  return {
    step,
    status: 'pass',
    summary: `No user-agent block: requests as ${uas.map((u) => `"${u}"`).join(' and ')} get the same answer as a neutral client.`,
    evidence: [...evidence, 'Not tested: blocks by source IP. Hosted connectors come from the host\'s egress range, which this tool cannot send from.'],
  };
}

/** How long to wait for an answer to `server/discover`. Claude Code gives up after 5 s; Claude's docs ask for "a second or two". */
const DISCOVER_TIMEOUT_MS = 5000;

interface Opened {
  /** The answer that decides how it goes on: to `server/discover` if the host uses 2026-07-28, else to `initialize`. */
  r: HttpResult;
  rpc?: RpcMessage;
  evidence: string[];
  /** Something about the opening itself. A failure ends the step; a warning replaces its pass. */
  finding?: Finding;
}

function useLegacy(c: Ctx, r: HttpResult, result: Record<string, unknown>): void {
  c.modern = false;
  c.initResult = result;
  c.sessionId = r.headers.get('mcp-session-id') ?? undefined;
  c.negotiatedVersion = String(result.protocolVersion ?? '');
}

function useModern(c: Ctx, result: Record<string, unknown>): void {
  const meta = result._meta as Record<string, unknown> | undefined;
  c.modern = true;
  c.initResult = { protocolVersion: MODERN, capabilities: result.capabilities, serverInfo: meta?.['io.modelcontextprotocol/serverInfo'] };
  c.sessionId = undefined;
  c.negotiatedVersion = MODERN;
}

/** Ask with `server/discover`. The rules are those of the official client SDK, which Claude Code uses. */
async function discover(c: Ctx, evidence: string[], agent?: Agent): Promise<{ says: 'modern' | 'legacy' | 'slow' | 'contradicts'; r: HttpResult; result?: Record<string, unknown> }> {
  for (let again = false; ; again = true) {
    const id = `server-discover-${rpcSeq++}`;
    const { headers, body } = modernRequest(id, 'server/discover', c.host.clientInfo);
    const r = await request(c.url.toString(), {
      method: 'POST',
      headers: { ...MCP_POST_HEADERS, ...(c.accessToken ? { authorization: `Bearer ${c.accessToken}` } : {}), ...headers },
      body,
      userAgent: c.host.mcpUserAgent,
      timeoutMs: Math.min(c.timeoutMs, DISCOVER_TIMEOUT_MS),
      rpcId: id,
      agent,
    });
    evidence.push(`POST server/discover (${MODERN}): ${describe(r)}`);
    if (r.error?.code === 'TIMEOUT' || r.bodyTimedOut) return { says: 'slow', r };
    const msg = rpcFromResponse(r, id);
    const versions = msg?.result?.supportedVersions;
    if (r.status === 200 && msg?.id === id && msg.result?.capabilities && Array.isArray(versions) && versions.includes(MODERN)) return { says: 'modern', r, result: msg.result };
    const offered = msg?.error?.code === -32022 ? namedVersions(msg) : [];
    if (!offered.some((v) => v >= MODERN)) return { says: 'legacy', r };
    if (again || !offered.includes(MODERN)) return { says: 'contradicts', r };
  }
}

function namedVersions(m: RpcMessage | undefined): string[] {
  const v = (m?.error?.data as { supported?: unknown } | undefined)?.supported;
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

async function sendInitialize(c: Ctx, evidence: string[], agent?: Agent, note = ''): Promise<{ r: HttpResult; rpc?: RpcMessage; good: boolean }> {
  const id = rpcSeq++;
  const o: ReqOptions = {
    method: 'POST',
    headers: authHeaders(c),
    body: initializeBody(id, c.host.protocolVersion, c.host.clientInfo),
    userAgent: c.host.mcpUserAgent,
    timeoutMs: c.timeoutMs,
    rpcId: id,
    agent,
  };
  // On a shared connection the first answer is what counts, and open() asks again on a new one.
  const r = agent ? await send(c, o) : await steady(c, 'POST initialize', () => send(c, o));
  evidence.push(`POST initialize (${c.host.protocolVersion})${note}: ${describe(r)}`);
  const rpc = r.ok ? rpcFromResponse(r, id) : undefined;
  return { r, rpc, good: r.status === 401 || (r.status === 200 && !!rpc?.result) };
}

/** Only a server without the older versions answers `initialize` like this. -32020 is its error for a request without the new headers. */
const refusesOldVersions = (m: RpcMessage | undefined): boolean => m?.error?.code === -32022 || m?.error?.code === -32020;

/** Open the connection the way the host does, and leave `c` on the protocol the host ends up with. */
async function open(c: Ctx, step: StepId): Promise<Opened> {
  const evidence: string[] = [];
  if (c.usesSse) return (await openOverSse(c, step, evidence))!;
  const opened = await openStreamable(c, step, evidence);
  const { r, rpc, finding } = opened;
  const refused = isWebPage(r) || [400, 404, 405].includes(r.status);
  if (finding?.status === 'fail' || rpc || !refused || botChallenge(r) || !takesSse(c)) return opened;
  return (await openOverSse(c, step, evidence)) ?? opened;
}

/** Would the host use the old transport at this address, if the new one gets no answer? */
function takesSse(c: Ctx): boolean {
  const { legacySse } = c.host;
  return legacySse === 'yes' || legacySse === 'fallback' || (legacySse === 'by-url-suffix' && c.url.pathname.endsWith('/sse'));
}

/** Open the old HTTP+SSE transport (2024-11-05). Undefined if nothing here speaks it. */
async function openOverSse(c: Ctx, step: StepId, evidence: string[]): Promise<Opened | undefined> {
  const known = c.usesSse;
  const { stream, r, url } = await openSse(c.url, { headers: c.accessToken ? { authorization: `Bearer ${c.accessToken}` } : {}, userAgent: c.host.mcpUserAgent, timeoutMs: c.timeoutMs });
  evidence.push(`GET ${url.pathname} (Accept: text/event-stream): ${describe(r)}`);
  if (!stream) {
    // Claude goes by the address, so there a plain 401 is enough. Elsewhere it has to look like MCP.
    const signIn = r.status === 401 && (c.host.legacySse === 'by-url-suffix' || /^bearer/i.test(r.headers.get('www-authenticate') ?? ''));
    c.usesSse = known || signIn;
    return c.usesSse ? { r, evidence } : undefined;
  }
  c.usesSse = true;
  const { endpoint } = stream;
  if (endpoint.origin !== stream.url.origin) {
    stream.close();
    return { r, evidence, finding: strayEndpoint(c, step, `The event stream opens, but it tells ${c.host.short} to send its messages to another address: ${endpoint.origin}${endpoint.pathname}.`, evidence) };
  }
  c.sse = stream;
  const sent = await sendInitialize(c, evidence, undefined, ` to ${endpoint.pathname}`);
  if (sent.good) return { ...sent, evidence };
  closeStream(c);
  if (c.accessToken) return { ...sent, evidence }; // the initialize step says what it means after sign-in
  return { ...sent, evidence, finding: strayEndpoint(c, step, `The event stream opens, but initialize gets no usable answer. It was sent to ${endpoint.pathname}, as the stream says: ${describe(sent.r)}.`, evidence) };
}

function closeStream(c: Ctx): void {
  c.sse?.close();
  c.sse = undefined;
}

/** Reached the stream, but not the address for messages. */
function strayEndpoint(c: Ctx, step: StepId, summary: string, evidence: string[]): Finding {
  return {
    step,
    status: 'fail',
    cause: 'sse-endpoint',
    summary,
    why: 'With the old HTTP+SSE transport, the first event on the stream names the address for all messages. The official SDKs refuse one on another origin, and one that a proxy does not pass on gets no answer. The server then sees streams that open and close, and no message.',
    fix: `Make the server name an address on ${c.url.origin}, such as /messages. Behind a proxy this is usually a setting for the public address or the path prefix (supergateway: --baseUrl). Pass that path on to the server too, without a sign-in page in front. Better: move to Streamable HTTP.`,
    hosts: [c.host.id],
    sources: src('legacySse'),
    docs: [DOCS.specOldTransport],
    inferred: c.host.id === 'claude',
    evidence,
  };
}

async function openStreamable(c: Ctx, step: StepId, evidence: string[]): Promise<Opened> {
  const { first, modernOnly } = c.host.opens;
  if (first === 'initialize') {
    const old = await sendInitialize(c, evidence);
    if (!refusesOldVersions(old.rpc)) return { ...old, evidence };
    if (modernOnly === 'if-refused-by-name' && namedVersions(old.rpc).includes(MODERN)) {
      const d = await discover(c, evidence);
      if (d.says === 'modern') {
        useModern(c, d.result!);
        return { r: d.r, evidence };
      }
      if (d.r.status === 401) return { r: d.r, evidence };
    }
    return { ...old, evidence, finding: onlyModern(c, step, old.rpc!, evidence) };
  }

  // The host sends both over one connection, and that can matter: see spoils().
  const agent = oneConnection(c.url);
  let d, old;
  try {
    d = await discover(c, evidence, agent);
    if (d.says === 'modern' && modernOnly === 'works') {
      useModern(c, d.result!);
      return { r: d.r, evidence };
    }
    if (d.says === 'contradicts' && modernOnly === 'works') return { r: d.r, evidence, finding: contradicts(c, step, 'fail', evidence) };
    old = await sendInitialize(c, evidence, agent);
  } finally {
    agent.destroy();
  }
  let finding: Finding | undefined;
  if (!old.good && !refusesOldVersions(old.rpc)) {
    const alone = await sendInitialize(c, evidence, undefined, ' on a new connection');
    if (alone.good && (await spoils(c, evidence))) finding = spoiled(c, step, old.r, evidence);
    old = alone;
  }
  if (d.says === 'modern') {
    if (refusesOldVersions(old.rpc)) {
      finding = onlyModern(c, step, old.rpc!, evidence);
      if (finding.status === 'fail') return { ...old, evidence, finding };
    } else if (!old.good || old.r.status === 401) return { ...old, evidence }; // server/discover may be open to everyone, and the rest not
    if (old.rpc?.result) {
      useLegacy(c, old.r, old.rpc.result);
      c.legacy = { initResult: c.initResult, sessionId: c.sessionId, negotiatedVersion: c.negotiatedVersion };
    }
    useModern(c, d.result!);
    return { r: d.r, evidence, finding };
  }
  if (refusesOldVersions(old.rpc)) {
    // It wants a sign-in before it says more. Claude Code then offers to sign in; it does not try initialize.
    if (d.r.status === 401 && modernOnly !== 'fails') return { r: d.r, evidence };
    return { ...old, evidence, finding: onlyModern(c, step, old.rpc!, evidence, d.r.status === 401 ? undefined : d.r) };
  }
  if (d.says === 'contradicts') finding ??= contradicts(c, step, 'warn', evidence);
  if (d.says === 'slow') finding ??= slowDiscover(c, step, evidence);
  return { ...old, evidence, finding };
}

/** Once more, so that one bad answer from a busy server is not taken for a pattern. */
async function spoils(c: Ctx, evidence: string[]): Promise<boolean> {
  const agent = oneConnection(c.url);
  try {
    await discover(c, evidence, agent);
    // A server may close the connection after an error. That is fine, and by now the close has arrived.
    await new Promise((ok) => setTimeout(ok, 200));
    return !(await sendInitialize(c, evidence, agent)).good;
  } finally {
    agent.destroy();
  }
}

function spoiled(c: Ctx, step: StepId, r: HttpResult, evidence: string[]): Finding {
  const shown = c.host.id === 'claude-code';
  return {
    step,
    status: shown ? 'fail' : 'warn',
    cause: 'discover-spoils',
    summary: `The server refuses server/discover, and then the next request on the same connection fails too: initialize got ${r.ok ? `HTTP ${r.status}` : r.error?.message}. On a new connection, initialize works.`,
    why: `${c.host.short} first asks for the newest protocol version with server/discover. A refusal is fine, but the request that follows on that connection has to work. The usual reason that it does not: the server or a proxy sends the error without reading the rest of the request, and takes what is left for the start of the next one.${shown ? '' : ` Claude Code fails on this. Whether ${c.host.short} does depends on how it uses connections, which is not documented.`}`,
    fix: 'Read the whole request body before you answer with an error, or close the connection after that answer (Connection: close). Look first at whatever rejects an unknown MCP-Protocol-Version header: a proxy rule, or code that runs before your MCP server.',
    hosts: ['claude-code', 'claude', 'chatgpt'],
    sources: src('probeSpoilsConnection'),
    docs: [DOCS.specModernTransport],
    inferred: !shown,
    evidence,
  };
}

function contradicts(c: Ctx, step: StepId, status: 'fail' | 'warn', evidence: string[]): Finding {
  return {
    step,
    status,
    cause: 'modern-broken',
    summary: 'The server refuses server/discover with "Unsupported protocol version", but the versions it names do not lead to one that works.',
    why: `${c.host.short} takes this answer as a sign of a server that speaks ${MODERN} or newer. ${status === 'fail' ? 'It asks again with a version from the list, if it knows one, and gives up when that is refused. It does not go back to initialize.' : 'initialize works here, but a client may not get that far.'}`,
    fix: `Answer server/discover with a result that has ${MODERN} in supportedVersions. If your server does not speak that version, name only the versions it does speak in the error's data.supported.`,
    hosts: ['claude-code', 'claude', 'chatgpt'],
    docs: [DOCS.specVersioning],
    inferred: status === 'warn',
    evidence,
  };
}

function slowDiscover(c: Ctx, step: StepId, evidence: string[]): Finding {
  return {
    step,
    status: 'warn',
    cause: 'discover-slow',
    summary: `The server never answers server/discover, only initialize. ${c.host.short} waits for that answer each time it connects.`,
    why: `${c.host.short} asks for the newest protocol version first, and goes on with initialize when no answer comes.${c.host.id === 'claude-code' ? ' Claude Code waits 5 seconds.' : ''}`,
    fix: 'Answer methods you do not know at once, with the JSON-RPC error -32601 (Method not found).',
    hosts: ['claude-code', 'claude', 'chatgpt'],
    docs: [c.host.id === 'claude' ? DOCS.claudeVersions : DOCS.specVersioning],
    inferred: c.host.id === 'chatgpt',
    evidence,
  };
}

/** `probe` is the answer to server/discover, when the host asked and it was no use. */
function onlyModern(c: Ctx, step: StepId, refusal: RpcMessage, evidence: string[], probe?: HttpResult): Finding {
  const { modernOnly, first } = c.host.opens;
  const { short, protocolVersion, id } = c.host;
  const versions = namedVersions(refusal);
  const common = {
    step,
    cause: 'modern-only' as const,
    summary: `The server rejects protocol version ${protocolVersion}${versions.length ? `; it supports only ${versions.join(', ')}` : ` (${refusal.error!.code} ${refusal.error!.message ?? ''})`}.`,
    fix: 'Run the server in dual-era mode (answer initialize as well as per-request metadata). Most SDKs have a legacy or stateless-compat switch.',
    hosts: ALL_HOSTS,
    evidence,
  };
  if (probe) {
    return {
      ...common,
      status: 'fail',
      summary: `${common.summary} It does not answer server/discover either (${probe.ok ? `HTTP ${probe.status}` : probe.error?.message}).`,
      why: `${short} asks with server/discover first. Without a usable answer it goes on with initialize, which this server refuses. The ${MODERN} specification requires servers to answer server/discover.`,
      fix: `Answer server/discover with supportedVersions and capabilities. If your server does have it, look for something in between that changes the request: a filter that drops JSON keys with a dot in them removes the version from _meta.`,
      docs: [DOCS.specVersioning],
    };
  }
  if (modernOnly === 'unknown') {
    return {
      ...common,
      status: 'warn',
      why: `${short} asks with server/discover and can use ${MODERN}, so this may well work. Whether all its connections ask first is not documented, and hosts such as VS Code and Codex cannot connect.`,
      docs: [DOCS.specVersioning],
      inferred: true,
    };
  }
  if (modernOnly === 'if-refused-by-name') {
    return {
      ...common,
      status: 'fail',
      why: `${short} opens with initialize. It moves on to ${MODERN} only when the server refuses that with error -32022, names ${MODERN} in data.supported, and then answers server/discover.`,
      fix: `Refuse initialize with HTTP 400 and error -32022, with "data": {"supported": ["${MODERN}"]}. Or answer initialize too, which older clients need.`,
      docs: [DOCS.cursorModern, DOCS.specVersioning],
      inferred: true,
    };
  }
  return {
    ...common,
    status: 'fail',
    why:
      first === 'server/discover'
        ? `${short} asks with server/discover and can use ${MODERN}, but its docs say that some of its connections send initialize without asking, and that a server with only ${MODERN} cannot answer them.`
        : `${short} opens with a legacy initialize at ${protocolVersion}. A server that speaks only the ${MODERN} revision rejects it, and legacy clients have no way to move forward.`,
    docs: id === 'claude' ? [DOCS.claudeVersions, DOCS.specVersioning] : [DOCS.specVersioning],
  };
}

async function stepTransport(c: Ctx): Promise<Finding> {
  const step: StepId = 'transport';
  const { r, rpc, evidence, finding } = await open(c, step);
  if (finding?.status === 'fail') return finding;
  c.openingWarned = !!finding;
  const vendor = botChallenge(r);
  if (vendor) return challenged(c, step, 'POST initialize', r, vendor, evidence);
  if (c.usesSse) {
    c.authRequired = r.status === 401;
    if (c.authRequired) c.wwwAuth = parseWwwAuthenticate(r.headers.get('www-authenticate'));
    else useLegacy(c, r, rpc!.result!);
    return {
      step,
      status: 'warn',
      cause: 'legacy-sse',
      summary: `Legacy HTTP+SSE server (2024-11-05 transport)${c.authRequired ? '; it asks for sign-in (401)' : ''}. ${c.host.short} still uses that transport${c.host.legacySse === 'by-url-suffix' ? ' when the URL ends in /sse' : ''}, but it is deprecated.`,
      why: 'Newer hosts, such as ChatGPT and Codex, cannot connect to it. The steps below use the old transport, as this host does.',
      fix: 'Move to Streamable HTTP when you can.',
      hosts: ['chatgpt', 'codex'],
      docs: c.host.id === 'claude' ? [DOCS.claudeAddUnlisted] : c.host.id === 'claude-code' ? [DOCS.claudeCodeMcp] : c.host.docs,
      evidence,
    };
  }
  if (r.status === 401) {
    c.authRequired = true;
    c.wwwAuth = parseWwwAuthenticate(r.headers.get('www-authenticate'));
    return finding ?? { step, status: 'pass', summary: 'Streamable HTTP endpoint; it asks for sign-in (401).', evidence };
  }
  if (c.modern) {
    c.authRequired = false;
    return finding ?? { step, status: 'pass', summary: `Streamable HTTP endpoint, no sign-in required (protocol ${MODERN}).`, evidence };
  }
  if (r.status === 421 || (r.status === 403 && /invalid host/i.test(r.text))) {
    return {
      step,
      status: 'fail',
      cause: 'host-check',
      summary: `The server refuses requests for the hostname ${c.url.host} (HTTP ${r.status}).`,
      why: 'MCP SDKs accept only localhost as the hostname until you name others, to protect local servers from DNS rebinding. Behind a proxy, tunnel or public domain the hostname is a different one, so every request is refused.',
      fix: `Add ${c.url.host} to the allowed hosts in your server's settings.`,
      hosts: ALL_HOSTS,
      docs: [DOCS.specTransport],
      evidence,
    };
  }
  if (rpc?.error) {
    const e = rpc.error;
    return {
      step,
      status: 'fail',
      cause: 'initialize-error',
      summary: `initialize returned a JSON-RPC error (HTTP ${r.status}): ${e.code} ${e.message ?? ''}.`,
      why: `${c.host.short} sends initialize with protocolVersion ${c.host.protocolVersion}, empty capabilities and clientInfo ${JSON.stringify(c.host.clientInfo)}. The server must accept it before anything else works.`,
      fix: 'Accept this initialize request (check protocol version handling and any validation of clientInfo or capabilities).',
      hosts: ALL_HOSTS,
      docs: [DOCS.specTransport],
      evidence,
    };
  }
  const webPage = isWebPage(r);
  if (r.status === 200 && !webPage) {
    const msg = rpc;
    if (msg?.result) {
      c.authRequired = false;
      useLegacy(c, r, msg.result);
      return finding ?? { step, status: 'pass', summary: `Streamable HTTP endpoint, no sign-in required (${r.contentType.split(';')[0]}).`, evidence };
    }
    return {
      step,
      status: 'fail',
      cause: 'reply-unreadable',
      summary: r.bodyTimedOut
        ? `POST initialize returned 200 (${r.contentType.split(';')[0] || 'no content type'}) but the body never arrived within ${c.timeoutMs / 1000} s.`
        : 'POST initialize returned 200 but no JSON-RPC result could be read from the body.',
      why: 'A Streamable HTTP server must answer a request with application/json or text/event-stream carrying the JSON-RPC response. Proxies that buffer or truncate SSE, or a missing Content-Type, cause this.',
      fix: 'Return Content-Type: application/json with the full JSON-RPC response, or an SSE stream whose data: line holds it. Behind nginx, send X-Accel-Buffering: no.',
      hosts: ALL_HOSTS,
      sources: src('toolsListNeverSent'),
      docs: [DOCS.specTransport],
      evidence,
    };
  }
  const nothingHere = webPage || r.status === 404 || r.status === 405;
  if ((nothingHere || r.status === 400) && !takesSse(c)) {
    const g = await steady(c, `GET ${c.url.pathname}`, () => request(c.url.toString(), { headers: { accept: 'text/event-stream' }, userAgent: c.host.mcpUserAgent, timeoutMs: c.timeoutMs, peekMs: 1500 }));
    evidence.push(`GET (Accept: text/event-stream): ${describe(g)}`);
    if (g.contentType.includes('text/event-stream') && parseSse(g.text).some((e) => e.event === 'endpoint')) {
      const bySuffix = c.host.legacySse === 'by-url-suffix';
      const { endpoint } = await lookAround(c, evidence);
      return {
        step,
        status: 'fail',
        cause: 'legacy-sse',
        endpoint,
        summary: `This is a legacy HTTP+SSE server (2024-11-05 transport), and ${c.host.short} will speak Streamable HTTP to this URL.${endpoint ? ` An MCP server that ${c.host.short} can use answers at ${endpoint}.` : ''}`,
        why: bySuffix
          ? 'Claude picks the old SSE transport only when the URL ends in /sse. For any other URL it POSTs to the endpoint, gets 404/405, and reports a generic failure, often "Couldn\'t register with … sign-in service".'
          : `${c.host.short} supports only Streamable HTTP.`,
        fix: endpoint
          ? rightAddress(c, endpoint).fix
          : bySuffix
            ? 'Serve Streamable HTTP (one POST endpoint answering JSON or SSE). As a stopgap for Claude, serve the stream at an address ending in /sse and enter that.'
            : 'Serve Streamable HTTP (one POST endpoint answering JSON or SSE).',
        hosts: [c.host.id],
        sources: src('legacySse'),
        docs: [bySuffix ? DOCS.claudeAddUnlisted : DOCS.chatgptServer, DOCS.specTransport],
        evidence,
      };
    }
  }
  if (looksBlocked(r)) {
    return {
      step,
      status: 'fail',
      cause: 'blocked',
      summary: `The endpoint answers ${r.status} to every client tried, before any sign-in.`,
      why: 'A 403 or 429 before authentication usually comes from an edge rule (WAF, bot control, rate limit), not from MCP.',
      fix: 'Check your edge or CDN logs and exempt the MCP path and /.well-known/* from the rule.',
      hosts: ALL_HOSTS,
      sources: src('wafClaudeUser'),
      docs: [DOCS.claudeTroubleshooting],
      evidence,
    };
  }
  const { endpoint } = nothingHere ? await lookAround(c, evidence) : {};
  if (endpoint) {
    return {
      step,
      status: 'fail',
      cause: 'not-mcp',
      ...rightAddress(c, endpoint),
      summary: `${c.url.toString()} is not an MCP endpoint (it answers POST with ${webPage ? 'a web page' : `HTTP ${r.status}`}), but an MCP server answers at ${endpoint}.`,
      hosts: ALL_HOSTS,
      sources: src('wrongPath'),
      docs: [DOCS.specTransport],
      evidence,
    };
  }
  if (webPage) {
    return {
      step,
      status: 'fail',
      cause: 'not-mcp',
      summary: `${c.url.toString()} answers POST with a web page, not with MCP.`,
      why: 'The request reached a website or a catch-all route instead of the MCP server.',
      fix: 'Check the path of the URL, and that your proxy or router sends it to the MCP server.',
      hosts: ALL_HOSTS,
      docs: [DOCS.specTransport],
      evidence,
    };
  }
  return {
    step,
    status: 'fail',
    cause: 'not-mcp',
    summary: `POST initialize got ${r.ok ? `HTTP ${r.status}` : r.error?.message}; expected 200 (MCP response) or 401 (sign-in).`,
    why: 'Hosts start with a POST to the URL you give them. A sign-in must start with 401; any other status ends the connection.',
    fix: (r.status === 404 ? `Check the path first: nothing answers at ${c.url.pathname}. ` : '') + 'Make the MCP endpoint accept POST with Accept: application/json, text/event-stream, and answer 401 with WWW-Authenticate when a token is needed.',
    hosts: ALL_HOSTS,
    docs: [DOCS.specTransport, DOCS.claudeAuth],
    evidence,
  };
}

/** claude.ai looks for sign-in metadata even when the server is open, and then insists on a sign-in. */
async function stepOpen(c: Ctx): Promise<Finding> {
  const step: StepId = 'auth.challenge';
  if (c.host.id === 'claude') {
    for (const u of asMetadataUrls(c.url.origin)) {
      const { r, j } = await getJson(c, u, step);
      if (typeof j?.authorization_endpoint !== 'string') continue;
      return {
        step,
        status: 'warn',
        cause: 'sign-in-forced',
        summary: `The server needs no sign-in, but ${c.url.origin} offers one (${new URL(u).pathname}). Claude may insist on it.`,
        why: 'People report that Claude asks for a sign-in, or fails, when an open MCP server shares its hostname with a sign-in server. n8n documents the same.',
        fix: 'Ask for sign-in on the MCP endpoint too, or serve it on a hostname of its own, without sign-in metadata under /.well-known/.',
        hosts: ['claude'],
        inferred: true,
        sources: src('forcedSignIn'),
        docs: [DOCS.claudeAuth],
        evidence: [`GET ${u}: ${describe(r)}`],
      };
    }
  }
  return { step, status: 'skip', summary: 'No sign-in required.' };
}

async function stepChallenge(c: Ctx): Promise<Finding> {
  const step: StepId = 'auth.challenge';
  const w = c.wwwAuth;
  if (!w || w.scheme.toLowerCase() !== 'bearer') {
    c.notes.push('No Bearer challenge on the 401; probing well-known paths instead.');
    return {
      step,
      status: 'warn',
      cause: 'no-challenge',
      summary: `The 401 has ${w ? `a ${w.scheme} challenge` : 'no WWW-Authenticate header'}, not Bearer with resource_metadata.`,
      why: 'Hosts read resource_metadata from WWW-Authenticate to find your OAuth metadata. Without it they guess well-known paths, and some hosts get that wrong.',
      fix: 'Answer unauthenticated requests with: WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource<path>".',
      hosts: ALL_HOSTS,
      sources: src('pathSpecificPrm'),
      docs: [DOCS.claudeAuth, DOCS.rfc9728],
    };
  }
  if (!w.params.resource_metadata) {
    return {
      step,
      status: 'warn',
      cause: 'no-challenge',
      summary: 'The 401 Bearer challenge has no resource_metadata parameter.',
      why: "Claude's docs say it then probes /.well-known/oauth-protected-resource/<path> and the root, but a report shows the claude.ai connector skipping the path-specific URI and sending users to <host>/authorize, which 404s.",
      fix: 'Add resource_metadata="<absolute URL of your protected resource metadata>" to the WWW-Authenticate header.',
      hosts: ['claude'],
      sources: src('pathSpecificPrm'),
      docs: [DOCS.claudeAuth],
      inferred: true,
    };
  }
  return { step, status: 'pass', summary: `Bearer challenge points at ${w.params.resource_metadata}.` };
}

function prmCandidates(c: Ctx): string[] {
  const out: string[] = [];
  if (c.wwwAuth?.params.resource_metadata) out.push(c.wwwAuth.params.resource_metadata);
  const path = c.url.pathname.replace(/\/$/, '');
  if (path) out.push(new URL(`/.well-known/oauth-protected-resource${path}`, c.url).toString());
  out.push(new URL('/.well-known/oauth-protected-resource', c.url).toString());
  return [...new Set(out)];
}

async function stepResource(c: Ctx): Promise<Finding> {
  const step: StepId = 'auth.resource';
  const evidence: string[] = [];
  const pointer = c.wwwAuth?.params.resource_metadata;
  const port = pointer && wrongPort(c, step, 'The resource metadata', pointer, 'port443SignIn');
  if (port) return port;
  for (const u of prmCandidates(c)) {
    const { r, j, blocked } = await getJson(c, u, 'auth.resource');
    evidence.push(`GET ${u}: ${describe(r)}`);
    if (blocked) return blocked;
    if (j) {
      c.prm = j;
      c.prmUrl = u;
      break;
    }
    if (u === pointer) {
      return {
        step,
        status: 'fail',
        cause: 'resource-metadata',
        summary: `The 401 points resource_metadata at ${u}, which ${r.ok ? `answers HTTP ${r.status} instead of JSON` : `cannot be reached (${r.error?.message || r.error?.code})`}.`,
        why: 'When the challenge names a metadata URL, clients use only that URL and do not try the well-known paths. With nothing there, they treat your MCP origin as the authorization server, and sign-in opens <host>/authorize, which usually 404s.',
        fix: `Serve the protected resource metadata at ${u}, or point resource_metadata at the URL where it is served.`,
        hosts: ALL_HOSTS,
        sources: src('pathSpecificPrm', 'hardcodedAuthorize'),
        docs: [DOCS.claudeAuth, DOCS.rfc9728],
        evidence,
      };
    }
  }
  if (!c.prm) {
    // Servers from the 2025-03-26 revision are their own authorization server. Hosts still look there.
    const origin = c.url.origin;
    for (const u of asMetadataUrls(origin)) {
      const { r, j, blocked } = await getJson(c, u, step);
      evidence.push(`GET ${u}: ${describe(r)}`);
      if (blocked) return blocked;
      if (!j) continue;
      c.prm = { authorization_servers: [j.issuer === `${origin}/` ? j.issuer : origin] };
      return {
        step,
        status: 'warn',
        cause: 'resource-metadata',
        summary: `No protected resource metadata (RFC 9728), but ${origin} has authorization server metadata, which hosts fall back to.`,
        why: "Claude's docs and the official MCP SDKs treat the MCP server's origin as the authorization server when there is no resource metadata, as the 2025-03-26 spec did. Newer specs require the resource metadata, and a stricter client may stop here.",
        fix: `Serve JSON at /.well-known/oauth-protected-resource${c.url.pathname === '/' ? '' : c.url.pathname} with "resource": "${c.entered}" and "authorization_servers": [${JSON.stringify(j.issuer ?? origin)}], and point to it from WWW-Authenticate.`,
        hosts: ALL_HOSTS,
        docs: [DOCS.claudeTroubleshooting, DOCS.rfc9728],
        evidence,
      };
    }
    return {
      step,
      status: 'fail',
      cause: 'resource-metadata',
      summary: 'No protected resource metadata (RFC 9728) found.',
      why: 'Without it the host cannot learn where your authorization server is. Claude then treats your MCP origin as the authorization server and opens <host>/authorize, which usually 404s, or reports "Couldn\'t reach the MCP server".',
      fix: `Serve JSON at /.well-known/oauth-protected-resource${c.url.pathname === '/' ? '' : c.url.pathname} with "resource": "${c.entered}" and "authorization_servers": ["<issuer>"], and point to it from WWW-Authenticate.`,
      hosts: ALL_HOSTS,
      sources: src('pathSpecificPrm', 'hardcodedAuthorize'),
      docs: [DOCS.claudeTroubleshooting, DOCS.rfc9728],
      evidence,
    };
  }
  const resource = String(c.prm.resource ?? '');
  const servers = c.prm.authorization_servers;
  if (!Array.isArray(servers) || servers.length === 0) {
    return {
      step,
      status: 'fail',
      cause: 'resource-metadata',
      summary: 'The protected resource metadata has no authorization_servers.',
      fix: 'Add "authorization_servers": ["<your authorization server issuer URL>"].',
      hosts: ALL_HOSTS,
      docs: [DOCS.rfc9728],
      evidence,
    };
  }
  const entered = c.entered;
  if (resource !== entered) {
    // Not /\/+$/, which takes quadratic time on a long run of slashes.
    const trim = (x: string) => {
      let end = x.length;
      while (x[end - 1] === '/') end--;
      return x.slice(0, end);
    };
    const slash = trim(resource) === trim(entered);
    let prefix = false;
    try {
      const a = new URL(resource);
      const b = new URL(entered);
      prefix = a.origin === b.origin && (trim(b.pathname) + '/').startsWith(trim(a.pathname) + '/');
    } catch {
      /* not a URL */
    }
    // Claude documents an exact match, but its own directory lists servers with a shorter path, and the
    // official SDKs accept both differences.
    const claude = c.host.id === 'claude';
    const lenient = slash || prefix;
    if (lenient && !claude) c.resource = resource; // as the official SDK does
    return {
      step,
      status: lenient ? 'warn' : 'fail',
      cause: 'resource-mismatch',
      summary: `"resource" is ${JSON.stringify(resource)}, but the URL is ${JSON.stringify(entered)}${slash ? ' (they differ only by a trailing slash)' : prefix ? ' (same origin, shorter path)' : ''}.`,
      why: claude
        ? `Claude's docs say "resource" must equal the URL exactly as the user enters it, including the path (RFC 9728 section 3.3 says the same). ${lenient ? `${slash ? 'The official MCP SDKs accept a trailing slash; whether Claude does is not confirmed.' : "In practice, connectors in Claude's own directory have this same difference, so it is probably not what stops a connection."} Identity providers that check the resource parameter (Entra AADSTS9010010) can still reject it.` : 'This one names a different server.'}`
        : lenient
          ? `Clients built on the official MCP SDK accept this, but RFC 9728 section 3.3 asks for an exact match, and identity providers that check the resource parameter (Entra AADSTS9010010) can reject it.`
          : 'RFC 9728 section 3.3: "resource" MUST identify this server. Clients reject metadata for a different resource.',
      fix: `Set "resource" to exactly ${JSON.stringify(entered)}, or tell users to enter ${JSON.stringify(resource)}.`,
      hosts: claude ? ['claude'] : ALL_HOSTS,
      sources: slash ? src('resourceTrailingSlash') : lenient ? src('resourceOriginOnly', 'resourceTrailingSlash') : undefined,
      inferred: claude && lenient,
      docs: [DOCS.claudeAuth, DOCS.rfc9728],
      evidence,
    };
  }
  return { step, status: 'pass', summary: `Protected resource metadata OK; authorization server ${String(servers[0])}.`, evidence };
}

/** GET a JSON document with the host's OAuth user agent; name a user-agent block if that is what failed. */
async function getJson(c: Ctx, u: string, step: StepId = 'auth.server'): Promise<{ r: HttpResult; j?: Record<string, unknown>; blocked?: Finding }> {
  const opts = { headers: { accept: 'application/json' }, timeoutMs: c.timeoutMs, maxBody: MAX_METADATA };
  const r = await steady(c, `GET ${u}`, () => request(u, { ...opts, userAgent: c.host.oauthUserAgent }));
  const vendor = botChallenge(r);
  if (vendor) return { r, blocked: challenged(c, step, `GET ${u}`, r, vendor, [`GET ${u}: ${describe(r)}`]) };
  const j = r.status === 200 ? tryJson(r.text) : undefined;
  if (!j && c.host.oauthUserAgent && looksBlocked(r)) {
    const n = await request(u, { ...opts, userAgent: NEUTRAL_UA });
    if (n.status === 200 && tryJson(n.text)) {
      const host = new URL(u).host;
      return {
        r,
        blocked: {
          step,
          status: 'fail',
          cause: 'ua-blocked',
          summary: `A firewall in front of ${host} blocks the user agent ${c.host.short} uses for sign-in ("${c.host.oauthUserAgent}"): ${u} returns ${r.status} to it and 200 to a neutral client.`,
          why: `The user agent is the name a program gives itself in each request. ${c.host.short} uses this one to read the sign-in documents, to register and to get a token. A bot rule there stops sign-in before it starts, even when the MCP server itself can be reached.`,
          fix: `Exempt /.well-known/*, the registration endpoint and the token endpoint on ${host} from bot and user-agent rules${c.host.id === 'claude' ? `, or allow Anthropic's egress ranges ${ANTHROPIC_EGRESS}` : ''}.`,
          hosts: [c.host.id],
          sources: src('wafClaudeUser', 'wafMozilla'),
          docs: [DOCS.claudeAuth, DOCS.claudeTroubleshooting],
          inferred: true,
          evidence: [`GET ${u} as "${c.host.oauthUserAgent}": ${describe(r)}`, `GET ${u} as "${NEUTRAL_UA}": ${describe(n)}`],
        },
      };
    }
  }
  return { r, j };
}

function asMetadataUrls(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/$/, '');
  const out = [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/openid-configuration${path}`,
  ];
  if (path) out.push(`${u.origin}${path}/.well-known/openid-configuration`);
  return out;
}

async function stepServer(c: Ctx): Promise<Finding> {
  const step: StepId = 'auth.server';
  const issuer = String((c.prm!.authorization_servers as unknown[])[0]);
  const port = wrongPort(c, step, 'The authorization server', issuer, 'port443SignIn');
  if (port) return port;
  const evidence: string[] = [];
  for (const u of asMetadataUrls(issuer)) {
    const { r, j, blocked } = await getJson(c, u, 'auth.server');
    evidence.push(`GET ${u}: ${describe(r)}`);
    if (blocked) return blocked;
    if (j) {
      c.as = j;
      c.asUrl = u;
      break;
    }
  }
  if (!c.as) {
    return {
      step,
      status: 'fail',
      cause: 'server-metadata',
      summary: `No authorization server metadata found for issuer ${issuer}.`,
      why: 'Hosts read RFC 8414 (/.well-known/oauth-authorization-server) or OpenID discovery (/.well-known/openid-configuration). For an issuer with a path, the well-known part goes between the host and the path.',
      fix: `Serve one of: ${asMetadataUrls(issuer).slice(0, 2).join(' or ')}. If the authorization server is on another host, it must be reachable from the host's egress range too.`,
      hosts: ALL_HOSTS,
      sources: src('asPathMetadata'),
      docs: [DOCS.claudeTroubleshooting, DOCS.rfc8414],
      evidence,
    };
  }
  const got = String(c.as.issuer ?? '');
  const named = c.prmUrl ? 'authorization_servers says' : 'The MCP server is at';
  let slashWarn: Finding | undefined;
  if (got !== issuer && (got === `${issuer}/` || issuer === `${got}/`)) {
    slashWarn = {
      step,
      status: 'warn',
      cause: 'issuer-mismatch',
      summary: `${named} ${JSON.stringify(issuer)}, the metadata's issuer is ${JSON.stringify(got)}. They differ only by a trailing slash.`,
      why: 'The official MCP SDKs accept this difference, but RFC 8414 asks for identical strings, and a stricter client may refuse. Python servers often add the slash without meaning to.',
      fix: `Make them identical if you can: put ${JSON.stringify(got)} in authorization_servers.`,
      hosts: ALL_HOSTS,
      docs: [DOCS.rfc8414],
      evidence,
    };
  } else if (got !== issuer) {
    return {
      step,
      status: 'fail',
      cause: 'issuer-mismatch',
      summary: `Issuer mismatch: ${named} ${JSON.stringify(issuer)}, the metadata's issuer is ${JSON.stringify(got)}.`,
      why: 'RFC 8414 section 3.3 requires the issuer in the metadata to be identical to the issuer used to find it. Codex and other strict clients reject the server with "Authorization server issuer mismatch"; ChatGPT needs them identical for its stable redirect URI.',
      fix: `Make them identical, character for character (scheme, host, path, trailing slash). Usually: put ${JSON.stringify(got)} in authorization_servers.`,
      hosts: ['codex', 'chatgpt', 'vscode', 'claude', 'cursor', 'claude-code'],
      sources: src('issuerMismatchCodex', 'issuerMismatchMeta'),
      docs: [DOCS.rfc8414, DOCS.codexMcp, DOCS.chatgptAuth],
      evidence,
    };
  }
  const pkce = c.as.code_challenge_methods_supported;
  let pkceWarn: Finding | undefined;
  if (Array.isArray(pkce) && !pkce.includes('S256')) {
    return {
      step,
      status: 'fail',
      cause: 'no-pkce',
      summary: `The authorization server lists code_challenge_methods_supported ${JSON.stringify(pkce)}, without S256.`,
      why: 'Every host sends S256 PKCE, and spec-compliant clients refuse an authorization server that advertises PKCE methods without S256.',
      fix: 'Implement S256 PKCE and list it: "code_challenge_methods_supported": ["S256"].',
      hosts: ALL_HOSTS,
      docs: [DOCS.specAuth, DOCS.claudeTroubleshooting],
      evidence,
    };
  }
  if (!Array.isArray(pkce)) {
    const refuses = c.host.id === 'chatgpt';
    const f: Finding = {
      step,
      status: refuses ? 'fail' : 'warn',
      cause: 'no-pkce',
      summary: 'The authorization server metadata does not include code_challenge_methods_supported.',
      why: refuses
        ? 'ChatGPT documents that servers whose authorization server metadata omits this field are unsupported.'
        : `${c.host.short} sends S256 PKCE regardless and fails at the token endpoint only if S256 is not implemented. Some identity providers (for example Microsoft Entra) omit the field. The MCP spec asks for it, and ChatGPT refuses servers without it.`,
      fix: 'Add "code_challenge_methods_supported": ["S256"] to the metadata if you control it; otherwise make sure the provider supports S256.',
      hosts: refuses ? ['chatgpt'] : ['chatgpt', 'codex', 'vscode'],
      docs: [DOCS.chatgptAuth, DOCS.specAuth],
      evidence,
    };
    if (refuses) return f;
    pkceWarn = f;
  }
  for (const k of ['authorization_endpoint', 'token_endpoint']) {
    if (typeof c.as[k] !== 'string') {
      return { step, status: 'fail', cause: 'server-metadata', summary: `The authorization server metadata has no ${k}.`, hosts: ALL_HOSTS, docs: [DOCS.rfc8414], evidence };
    }
  }
  for (const k of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) {
    const v = c.as[k];
    if (typeof v === 'string' && !/^https?:\/\/[^/]/i.test(v)) {
      return {
        step,
        status: 'fail',
        cause: 'server-metadata',
        summary: `The authorization server metadata gives an incomplete address for ${k}: "${v.slice(0, 200)}".`,
        fix: `Write the whole address, starting with https://. This usually means that the server's own public address is not set in its configuration.`,
        hosts: ALL_HOSTS,
        docs: [DOCS.rfc8414],
        evidence,
      };
    }
  }
  const tokenPort = wrongPort(c, step, 'The token endpoint', String(c.as.token_endpoint), 'port443SignIn');
  if (tokenPort) return { ...tokenPort, evidence };
  if (c.host.id === 'codex' && !codexAcceptsEndpoints(c.as)) {
    return {
      step,
      status: 'fail',
      cause: 'issuer-origin',
      summary: `Codex refuses this authorization server: the sign-in page (${new URL(String(c.as.authorization_endpoint)).origin}) is on another origin than the issuer (${new URL(got).origin}) and the token endpoint (${new URL(String(c.as.token_endpoint)).origin}).`,
      why: 'Codex cannot tell that such a page belongs to the issuer, so it guards against a code going to the wrong server. It stops before the browser opens with "OAuth authorization endpoint origin does not match the authorization server origin without issuer-bound callbacks".',
      fix: 'Return the iss parameter in every authorization response (RFC 9207) and set "authorization_response_iss_parameter_supported": true in the metadata. Or serve the authorization endpoint on the same origin as the issuer or the token endpoint.',
      hosts: ['codex'],
      sources: src('codexOrigin', 'codexOriginWebull'),
      docs: [DOCS.codexIssuerBinding, DOCS.rfc9207],
      evidence,
    };
  }
  // One finding per step: show the one most likely to stop a connection, and keep the others as notes.
  const [first, ...others] = [scopesWarning(c, evidence), slashWarn, pkceWarn].filter((f) => !!f);
  for (const f of others) c.notes.push(`${f.summary} ${f.fix}`);
  if (first) return first;
  return { step, status: 'pass', summary: `Authorization server metadata OK (issuer ${got}, S256 PKCE).`, evidence };
}

/** With no scope named by the server, Claude asks for every scope the authorization server lists. The official Python SDK does the same. */
function fallbackScopes(c: Ctx): string[] | undefined {
  const all = c.as!.scopes_supported;
  const named = c.wwwAuth?.params.scope !== undefined || Array.isArray(c.prm?.scopes_supported);
  return c.host.id === 'claude' && !named && Array.isArray(all) ? (all as string[]) : undefined;
}

function scopesWarning(c: Ctx, evidence: string[]): Finding | undefined {
  const all = fallbackScopes(c);
  if (!all?.some((s) => s !== 'offline_access')) return undefined;
  return {
    step: 'auth.server',
    status: 'warn',
    cause: 'scopes',
    summary: `Neither the 401 nor the resource metadata names scopes, so Claude asks for every scope the authorization server lists (${all.length}).`,
    why: 'If the authorization server does not grant every one of them to Claude, it answers invalid_scope and sign-in stops before the sign-in page. If it does, this is harmless.',
    fix: 'List the scopes your MCP server needs in "scopes_supported" in the protected resource metadata, or in scope="…" in the 401.',
    hosts: ['claude'],
    sources: src('allScopes', 'allScopesKeycloak'),
    docs: [DOCS.claudeAuth],
    inferred: true,
    evidence: [...evidence, `scopes_supported: ${all.join(' ').slice(0, 300)}`],
  };
}

/** The authorization server refused the scopes. */
function scopesRefused(c: Ctx, detail: string, evidence: string[]): Finding {
  const guessed = !!fallbackScopes(c);
  return {
    step: 'authorize',
    status: 'fail',
    cause: 'scopes',
    summary: `The authorization server refuses the scopes ${c.host.short} asks for: ${detail}.`,
    why: guessed
      ? 'Neither the 401 nor the resource metadata names scopes, so Claude asks for every scope the authorization server lists. It does not grant all of them.'
      : `${c.host.short} asks for the scopes your server names, plus offline_access when the authorization server lists it.`,
    fix: 'List only scopes that the authorization server grants to this client, in "scopes_supported" in the protected resource metadata or in scope="…" in the 401. Or allow the missing ones for the client.',
    hosts: [c.host.id],
    sources: guessed ? src('allScopes', 'allScopesKeycloak') : undefined,
    docs: [DOCS.claudeAuth],
    inferred: guessed,
    evidence,
  };
}

async function stepRegister(c: Ctx): Promise<Finding> {
  const step: StepId = 'register';
  const as = c.as!;
  const callback = (c.callback = callbackFor(c.host, c.entered, as, String((c.prm!.authorization_servers as unknown[])[0])));
  const cimd = as.client_id_metadata_document_supported === true;
  const methods = Array.isArray(as.token_endpoint_auth_methods_supported) ? (as.token_endpoint_auth_methods_supported as string[]) : ['client_secret_basic'];
  const reg = typeof as.registration_endpoint === 'string' ? as.registration_endpoint : undefined;
  const { cimdAuth, typedClient } = c.host;
  if (c.client && !typedClient) c.notes.push(`${c.host.short} has no field for a client ID, so the one you gave was not used.`);
  else if (c.client) {
    c.clientMode = 'manual';
    c.clientId = c.client.id;
    const own = c.client.redirectUri && typedCallback(c.host, c.client.redirectUri);
    if (own) Object.assign(callback, { redirectUri: own, shown: own, madeUpId: false });
    return { step, status: 'pass', summary: `Using the client ID you gave, as ${c.host.short} does with one that is typed in. Nothing is registered.` };
  }
  const hostCimd = !!callback.cimdClientId && cimd && (!cimdAuth || cimdAuth.some((m) => methods.includes(m)));
  if (hostCimd) {
    c.clientMode = 'cimd';
    c.clientId = callback.cimdClientId;
    return { step, status: 'pass', summary: `Client ID metadata document supported; ${c.host.short} will use ${c.clientId}.` };
  }
  if (reg) {
    const port = wrongPort(c, step, 'The registration endpoint', reg, 'port443SignIn');
    if (port) return port;
    c.clientMode = 'dcr';
    const note = cimd && c.host.cimdClientId ? ' (CIMD is advertised, but without "none" in token_endpoint_auth_methods_supported, so the host falls back to DCR)' : '';
    return { step, status: 'pass', summary: `Dynamic client registration available at ${reg}${note}.` };
  }
  const cimdUnusable = cimd && !!callback.cimdClientId;
  if (typedClient && !cimdUnusable) return needsClientId(c, 'offers no way to register', [`metadata from ${c.asUrl}`]);
  return {
    step,
    status: 'fail',
    cause: 'no-registration',
    summary: cimdUnusable
      ? 'CIMD is advertised but token_endpoint_auth_methods_supported lacks "none", and there is no registration_endpoint.'
      : `The authorization server offers no way for ${c.host.short} to register itself: no registration_endpoint and no client ID metadata document support. It has no field for a client ID either, so it cannot connect.`,
    why: `${c.host.short} needs dynamic registration, a client ID metadata document${typedClient ? ', or a client ID the user types in by hand' : ''}.`,
    fix: `Add a registration_endpoint (RFC 7591), or set "client_id_metadata_document_supported": true with "none" in token_endpoint_auth_methods_supported.${typedClient ? ` If you mean users to bring a client ID, test one with --client-id.` : ''}`,
    hosts: ALL_HOSTS,
    sources: src('cannotRegister', 'pathSpecificPrm'),
    docs: [DOCS.claudeAuth, DOCS.claudeTroubleshooting],
    evidence: [`metadata from ${c.asUrl}`],
  };
}

/** The server is fine, but the host cannot register itself there. Not a failure: many sign-in servers want it this way. */
function needsClientId(c: Ctx, how: string, evidence: string[]): Finding {
  const provider = providerName(c.as!.issuer);
  const { shown, madeUpId } = c.callback!;
  const { short, typedClient } = c.host;
  const callback = madeUpId ? `the callback address that ${short} shows for your server` : concreteCallback(c, shown);
  return {
    step: 'register',
    status: 'need',
    cause: 'needs-client-id',
    summary: `This server needs a client ID: ${provider} ${how}, so ${short} cannot connect until someone enters one.`,
    why: `Nothing is broken up to this step, and many sign-in servers want it this way.${
      c.host.id === 'claude'
        ? ' Without a client ID, Claude shows "Couldn\'t register with <server>\'s sign-in service … or add an OAuth Client ID in the connector settings". (A connector in Claude\'s directory can also use a client Anthropic holds, which this check cannot see.)'
        : ''
    }`,
    fix: `Create a client at ${provider}, allow ${callback} as its callback (redirect URI), and enter its client ID, and its secret if it has one, in ${short} ${typedClient!.where}. Then test it with --client-id <id> --login. To let hosts connect by themselves instead, add a registration_endpoint (RFC 7591) or support client ID metadata documents.`,
    hosts: [c.host.id],
    sources: src('cannotRegister', 'pathSpecificPrm', ...(provider === 'Salesforce' ? (['salesforceClosed'] as const) : [])),
    docs: [...(c.host.id.startsWith('claude') ? [DOCS.claudeAuth, DOCS.claudeAddUnlisted] : [c.host.docs[0]])],
    evidence,
  };
}

/** A callback for people to allow: without our own port where the host picks one. */
function concreteCallback(c: Ctx, shown: string): string {
  if (!c.host.redirectUris[0].includes('{port}')) return shown;
  return `${shown.replace(':3118', '')} (${c.host.id === 'claude-code' ? 'with the port you pass as --callback-port' : 'with any port'})`;
}

async function registerWith(c: Ctx, redirect: string, method = 'none'): Promise<{ r: HttpResult; body?: Record<string, unknown> }> {
  const r = await request(String(c.as!.registration_endpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: `mcp-connect-check (as ${c.host.id})`,
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: method,
    }),
    userAgent: c.host.oauthUserAgent,
    timeoutMs: c.timeoutMs,
  });
  return { r, body: tryJson(r.text) };
}

async function stepRedirect(c: Ctx): Promise<Finding> {
  const step: StepId = 'redirect';
  const primary = c.callback!.redirectUri;
  c.redirectUri = primary;
  if (c.clientMode === 'manual' && c.callback!.madeUpId) {
    return {
      step,
      status: 'stop',
      summary: `${c.host.short} uses a callback of its own for each server, and only ${c.host.short} shows it. The client was not tested.`,
      why: `Your client allows that one address (${c.callback!.shown}). A made-up one would be refused and tell you nothing.`,
      fix: `Copy the callback from your server's page in ${c.host.short}, and run again with --callback <address>.`,
    };
  }
  if (c.clientMode === 'cimd' || c.clientMode === 'manual') {
    // No registration call: the redirect is first judged at the authorization endpoint.
    const a = await authorizeRequest(c);
    c.authorizeResult = a;
    if (a.step === 'redirect' || a.cause === 'client-refused') return a;
    return {
      step,
      status: 'pass',
      summary:
        a.status === 'stop'
          ? `No redirect error for ${primary} before the sign-in page (most servers check it there).`
          : `The authorization endpoint accepts ${primary}.`,
    };
  }
  if (c.noRegister) {
    return { step, status: 'skip', summary: 'Skipped (--no-register); the redirect URI was not tested.' };
  }
  const evidence: string[] = [];
  const variants = loopbackVariants(primary);
  const results: { uri: string; ok: boolean; closed: boolean; detail: string }[] = [];
  for (const v of variants) {
    const { r, body } = await registerWith(c, v);
    const ok = (r.status === 200 || r.status === 201) && typeof body?.client_id === 'string';
    evidence.push(`POST ${String(c.as!.registration_endpoint)} redirect_uris=[${v}]: ${describe(r)}`);
    results.push({ uri: v, ok, closed: r.status === 401 && (typeof body?.error === 'string' || r.headers.has('www-authenticate')), detail: ok ? 'accepted' : String(body?.error_description ?? body?.error ?? `HTTP ${r.status}`) });
    if (ok && v === primary) c.clientId = String(body!.client_id);
  }
  const own = results.find((x) => x.uri === primary)!;
  const method = c.host.registersWith;
  const methods = c.as!.token_endpoint_auth_methods_supported;
  if (method && Array.isArray(methods) && methods.includes(method) && !own.closed) {
    // The same registration again, changed only in the method, so a different answer is about the method.
    const { r, body } = await registerWith(c, primary, method);
    evidence.push(`The same with token_endpoint_auth_method=${method}: ${describe(r)}`);
    const taken = (r.status === 200 || r.status === 201) && typeof body?.client_id === 'string';
    if (own.ok && r.status >= 400 && r.status < 500 && ![408, 425, 429].includes(r.status) && !looksBlocked(r)) return methodRefused(c, method, methods.includes('none'), String(body?.error_description ?? body?.error ?? `HTTP ${r.status}`), evidence);
    if (!own.ok && taken) {
      return {
        step,
        status: 'stop',
        summary: `Your sign-in server registers ${c.host.short} only as a client with a secret. ${c.host.short} asks for one here, so that works. The steps after it were not tested.`,
        why: 'This check goes on only with a client that has no secret, and your server refused that one.',
        fix: `To test the rest, create a client yourself and run again with --client-id <id> --login.`,
        evidence,
      };
    }
  }
  // RFC 7591: 401 means that registration needs a token from the operator. Salesforce answers this way.
  if (c.host.typedClient && results.every((x) => x.closed)) return needsClientId(c, 'does not let just anyone register', evidence);
  if (!own.ok) {
    const redirectError = /redirect/i.test(own.detail);
    const other = results.find((x) => x.uri !== primary && x.ok);
    return {
      step: redirectError || other ? step : 'register',
      status: 'fail',
      cause: other ? 'loopback-refused' : redirectError ? 'redirect-refused' : 'registration-error',
      summary: redirectError
        ? `The authorization server rejects ${c.host.short}'s redirect URI ${primary}: ${own.detail}.`
        : `Dynamic client registration failed: ${own.detail}.`,
      why: other
        ? `It accepted ${other.uri} but not ${primary}. ${c.host.short} sends ${primary} and cannot be configured otherwise, so one of localhost and 127.0.0.1 always breaks someone. RFC 8252 says loopback redirects must accept any port.`
        : redirectError
          ? `${redirectUse(c)} If the allowlist does not include it, sign-in fails before the consent screen.`
          : 'Registration must return 201 with a client_id for the redirect URI the host sends.',
      fix: !(redirectError || other)
        ? `Make the registration endpoint accept a public client (token_endpoint_auth_method "none") with redirect_uris [${primary}] and return 201 with a client_id. Check its logs for this error.`
        : variants.length > 1
          ? 'Accept both http://localhost and http://127.0.0.1 loopback redirects, ignoring the port. Claude Code and Cursor send localhost; VS Code and Codex send 127.0.0.1.'
          : `Add ${primary} to the allowed redirect URIs (for an IdP with an admin allowlist, add it there).`,
      hosts: [c.host.id],
      sources: redirectError || other ? src('loopbackHost') : src('cannotRegister'),
      docs: [DOCS.claudeAuth, DOCS.rfc8252],
      inferred: false,
      evidence,
    };
  }
  // A hosted Claude connector shares its server with Claude Code users: the docs say both must work.
  if (c.host.id === 'claude' && !c.noRegister) {
    const cc: string[] = [];
    for (const v of loopbackVariants('http://localhost:{port}/callback')) {
      const { r, body } = await registerWith(c, v);
      evidence.push(`(Claude Code) redirect_uris=[${v}]: ${describe(r)}`);
      if (!((r.status === 200 || r.status === 201) && body?.client_id)) cc.push(v);
    }
    if (cc.length) {
      return {
        step,
        status: 'warn',
        cause: 'loopback-refused',
        summary: `claude.ai's redirect is accepted, but Claude Code's loopback redirect ${cc.join(' and ')} is rejected.`,
        why: "Anthropic's docs say the authorization server must accept both the claude.ai callback and Claude Code's loopback redirect on any port, for both localhost and 127.0.0.1.",
        fix: 'Accept http://localhost/callback and http://127.0.0.1/callback with any port.',
        hosts: ['claude-code'],
        sources: src('loopbackHost'),
        docs: [DOCS.claudeAuth],
        evidence,
      };
    }
  }
  return { step, status: 'pass', summary: `Registered a test client with redirect ${primary}.`, evidence };
}

/** Which redirect URI the host sends, and why it is this one. */
function redirectUse(c: Ctx): string {
  const { shown, madeUpId } = c.callback!;
  if (c.client?.redirectUri) return `This is the callback you gave with --callback.`;
  if (!c.host.perServer || shown === c.host.redirectUris[0]) return c.host.redirectUris[0].includes('{port}') ? `${c.host.short} sends an address like ${c.redirectUri}. The port can change with every sign-in.` : `${c.host.short} always sends ${c.redirectUri}.`;
  if (!madeUpId) return `${c.host.short} sends ${c.redirectUri} to this server.`;
  return `${c.host.short} sends ${shown}, with an ID of its own for each server, because your authorization server does not identify itself in its answers (RFC 9207). This check used a made-up ID. If you allowed the exact address that ${c.host.short} shows for your server, ignore this. Servers published before these IDs keep ${c.host.redirectUris[0]}.`;
}

/** More than any error page says. The patterns that read it get slow on much more. */
const MAX_VISIBLE = 50_000;

/** Visible text of an HTML page (tags, scripts and styles removed). */
export function pageText(html: string): string {
  // By hand, in one pass: with patterns, a page full of "<" takes seconds.
  const lower = html.toLowerCase();
  const text: string[] = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1) break;
    text.push(html.slice(at, open), ' ');
    const hidden = ['script', 'style'].find((t) => lower.startsWith(t, open + 1));
    const from = hidden ? lower.indexOf(`</${hidden}`, open) : open;
    const end = from === -1 ? -1 : html.indexOf('>', from);
    at = end === -1 ? html.length : end + 1;
  }
  text.push(html.slice(at));
  return text.join('').slice(0, MAX_VISIBLE).replace(/&[a-z#0-9]{1,30};/gi, ' ').replace(/\s+/g, ' ').trim();
}

const REDIRECT_ERROR = /redirect[_ ]?ur[il][^.]{0,80}(invalid|not (allowed|registered|valid|match)|mismatch|unregistered|unknown)|(invalid|unregistered|unknown|mismatch(ed)?|not allowed)[^.]{0,40}redirect[_ ]?ur[il]/i;

async function stepAuthorize(c: Ctx): Promise<Finding> {
  const f = c.authorizeResult ?? (await authorizeRequest(c));
  const result = f.status === 'stop' && c.login ? await signIn(c, c.login) : f;
  if (!c.wayBack || result.status === 'fail') return result;
  return { ...result, ...c.wayBack, suspect: true, status: result.status === 'pass' ? 'warn' : result.status, summary: `${result.summary} ${c.wayBack.summary}` };
}

/** Would the browser get from this page back to the host? */
function lookAtWayBack(c: Ctx, page: URL, r: HttpResult): void {
  const directive = /<form\b/i.test(r.text) && formActionBlocks(policiesOf(r.headers.get('content-security-policy'), r.text), new URL(c.redirectUri!), page.origin);
  if (!directive) return;
  c.wayBack = {
    summary: `The Content-Security-Policy of this page does not let a form end at ${new URL(c.redirectUri!).host}: "${directive}".`,
    why: 'If this page has the Approve button, or a later page has the same policy, Chrome, Edge and Safari drop the redirect to the host without a message. Firefox follows it.',
    fix: `Add ${/^https?:/.test(c.redirectUri!) ? new URL(c.redirectUri!).origin : c.redirectUri} to form-action on that page, or remove form-action there.${c.login ? '' : ' To test the steps after sign-in, run again with --login.'}`,
    sources: src('consentCsp'),
    docs: [DOCS.formAction],
  };
}

/** Continue past a sign-in page with a person at the browser. */
async function signIn(c: Ctx, login: LoginOptions): Promise<Finding> {
  const step: StepId = 'authorize';
  const evidence: string[] = [];
  let listener: Awaited<ReturnType<typeof listenForCallback>> | undefined;
  try {
    if (isLoopback(c.redirectUri!)) {
      try {
        listener = await listenForCallback(c.redirectUri!);
      } catch (e) {
        return {
          step,
          status: 'stop',
          summary: `Sign-in needs ${c.redirectUri}, but that port is not available (${(e as { code?: string }).code}).`,
          fix: `Close the program using that port (often ${c.host.short} itself) and run again.`,
        };
      }
    } else if (c.clientMode !== 'manual' && typeof c.as!.registration_endpoint === 'string') {
      // The host's own callback was already tested. Sign in with a loopback one, which can be received here.
      const l = await listenForCallback('http://localhost:0/callback');
      const { r, body } = await registerWith(c, l.redirectUri);
      if ((r.status === 200 || r.status === 201) && typeof body?.client_id === 'string') {
        listener = l;
        c.clientId = body.client_id;
        c.clientMode = 'dcr';
        c.redirectUri = l.redirectUri;
        evidence.push(`Signed in as a separately registered client with ${l.redirectUri}, not with ${c.host.short}'s own client.`);
      } else l.close();
    }
    const { url, state, shown } = authorizeUrl(c);
    evidence.push(`Sign-in page: ${shown}`);
    announceSecret(c, login);
    await login.open(url.toString());
    let back: URL | undefined;
    if (listener) back = await listener.wait(login.timeoutMs);
    else {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), login.timeoutMs);
      back = parsePasted(await login.paste(c.redirectUri!, ctl.signal), c.redirectUri!);
      clearTimeout(timer);
    }
    if (!back) {
      return {
        step,
        status: 'stop',
        summary: 'Sign-in was not completed, so the steps after it were not tested.',
        why: 'No callback with a code arrived. If you did approve, your server never sent the browser back to the redirect URI.',
        evidence,
      };
    }
    if (back.searchParams.get('error') === 'access_denied') {
      return { step, status: 'stop', summary: 'Sign-in was declined, so the steps after it were not tested.', evidence };
    }
    if (listener?.posted()) {
      return {
        step,
        status: 'fail',
        cause: 'authorize-error',
        summary: 'After sign-in the browser came back with a POST. The callback of a host expects a GET.',
        why: 'Your server answered the consent form with 307 or 308, which makes the browser repeat the POST at the callback. Claude answers that with "Method Not Allowed" and never asks for a token.',
        fix: 'Redirect with 302 or 303. In Next.js: NextResponse.redirect(url, 302). In FastAPI and Starlette: RedirectResponse(url, status_code=302).',
        hosts: ['claude'],
        sources: src('callbackPosted'),
        evidence,
      };
    }
    const f = readCallback(c, back, state, evidence);
    return f.status === 'pass' ? { ...f, summary: 'Signed in; the authorization endpoint returned a code.' } : f;
  } finally {
    listener?.close();
  }
}

/** Would the host send a client secret to the token endpoint? */
const usesSecret = (c: Ctx): boolean => c.clientMode === 'manual' && clientAuth(c.host, c.as!, c.client!).method !== 'none';

/** The server decides where the client secret goes, so say where before anything is sent. */
function announceSecret(c: Ctx, login: LoginOptions): void {
  const endpoint = String(c.as!.token_endpoint);
  if (usesSecret(c) && URL.canParse(endpoint) && safeForSecret(new URL(endpoint), c.allowLocal)) login.sendsSecretTo?.(new URL(endpoint).origin);
  c.announced = true;
}

/** Best effort: do not leave a person's tokens behind. */
async function revokeIssued(c: Ctx): Promise<void> {
  if (!c.issued.length) return;
  if (c.clientMode === 'manual') {
    // The host uses the same client. Some servers end the whole grant, and with it a connection that works.
    c.notes.push(`The tokens from your sign-in were kept in memory only and not revoked, because that could end a connection ${c.host.short} already has with this client.`);
    return;
  }
  const endpoint = c.as?.revocation_endpoint;
  // Only to a server that is already part of this sign-in.
  const origin = (u: unknown) => (typeof u === 'string' && URL.canParse(u) ? new URL(u).origin : undefined);
  const known = typeof endpoint === 'string' && [origin(c.as?.token_endpoint), origin(c.asUrl)].includes(origin(endpoint) ?? '');
  if (typeof endpoint === 'string' && !known) c.notes.push(`The revocation_endpoint is on another server (${origin(endpoint) ?? endpoint}) than the sign-in, so no token was sent to it.`);
  let ok = known;
  if (known) {
    for (const token of c.issued) {
      const r = await request(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token, client_id: c.clientId! }).toString(),
        timeoutMs: c.timeoutMs,
      });
      ok &&= r.status === 200;
    }
  }
  c.notes.push(
    ok
      ? 'The tokens from your sign-in were revoked.'
      : 'The tokens from your sign-in could not be revoked. They were kept in memory only; remove the "mcp-connect-check" client on your server if you want them gone now.',
  );
}

function authorizeUrl(c: Ctx): { url: URL; state: string; shown: string } {
  c.verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(c.verifier).digest());
  const state = b64url(randomBytes(12));
  let scope = c.wwwAuth?.params.scope ?? (Array.isArray(c.prm?.scopes_supported) ? (c.prm!.scopes_supported as string[]).join(' ') : fallbackScopes(c)?.join(' '));
  // Seen from Claude in claude-ai-mcp#1343 and #1424: offline_access is added when the server offers it.
  const offered = c.as!.scopes_supported;
  if (Array.isArray(offered) && offered.includes('offline_access') && !scope?.split(' ').includes('offline_access')) {
    scope = scope ? `${scope} offline_access` : 'offline_access';
  }
  const a = new URL(String(c.as!.authorization_endpoint));
  a.searchParams.set('response_type', 'code');
  a.searchParams.set('client_id', c.clientId!);
  a.searchParams.set('redirect_uri', c.redirectUri!);
  a.searchParams.set('code_challenge', challenge);
  a.searchParams.set('code_challenge_method', 'S256');
  a.searchParams.set('state', state);
  if (resourceParam(c).resource) a.searchParams.set('resource', c.resource);
  c.scope = scope;
  if (scope) a.searchParams.set('scope', scope);
  const shown = a.toString().replace(/code_challenge=[^&]+/, 'code_challenge=…').replace(/state=[^&]+/, 'state=…');
  return { url: a, state, shown };
}

/** VS Code leaves `resource` out for Microsoft's sign-in servers, and relies on the scope. */
function resourceParam(c: Ctx): Record<string, string> {
  const microsoft = c.host.id === 'vscode' && isMicrosoft(c.as!.token_endpoint);
  return microsoft ? {} : { resource: c.resource };
}

/** For a client registered by hand: say what the sign-in server's error means. */
function clientRefused(c: Ctx, step: StepId, what: string, error: string, description: string, evidence: string[]): Finding | undefined {
  if (c.clientMode !== 'manual') return undefined;
  const r: Refusal | undefined = explainRefusal({ error, description, host: c.host, as: c.as!, client: c.client!, redirectUri: c.redirectUri! });
  if (!r) return undefined;
  // No secret is sent to the sign-in page, so there it can only be about the ID.
  if (step === 'authorize' && r.cause === 'client-refused' && !/AADSTS/.test(description)) return clientUnknown(c, error, description || error, evidence);
  const said = [error, description.replace(/\s+/g, ' ').slice(0, 300)].filter(Boolean).join(': ');
  return {
    step: r.cause === 'redirect-refused' ? 'redirect' : step,
    status: 'fail',
    cause: r.cause,
    summary: `${what}: ${r.what}.`,
    why: r.why,
    fix: r.fix,
    hosts: [c.host.id],
    sources: r.sources && src(...r.sources),
    docs: r.docs,
    evidence: [...evidence, `The sign-in server said: ${said}`],
  };
}

/** Judge the authorization response, and keep its code. */
function readCallback(c: Ctx, back: URL, state: string, evidence: string[]): Finding {
  const step: StepId = 'authorize';
  const e = back.searchParams.get('error');
  if (e) {
    const d = back.searchParams.get('error_description') ?? '';
    const known = clientRefused(c, step, 'Sign-in failed', e, d, evidence);
    if (known) return known;
    if (e === 'invalid_scope') return scopesRefused(c, d || e, evidence);
    return {
      step: /redirect/i.test(d) ? 'redirect' : step,
      status: 'fail',
      cause: /redirect/i.test(d) ? 'redirect-refused' : 'authorize-error',
      summary: `The authorization server sent the user back with error=${e}${d ? `: ${d}` : ''}.`,
      fix: 'Check the authorization request the host sends: response_type=code, S256 PKCE, the resource parameter set to the MCP URL, and the requested scope.',
      hosts: [c.host.id],
      docs: [DOCS.claudeAuth],
      evidence,
    };
  }
  const iss = back.searchParams.get('iss');
  if (iss && iss !== String(c.as!.issuer)) {
    return {
      step: 'auth.server',
      status: 'fail',
      cause: 'issuer-mismatch',
      summary: `Issuer mismatch in the authorization response: iss=${iss}, metadata issuer=${String(c.as!.issuer)}.`,
      why: 'RFC 9207: clients that validate iss reject the response when it differs from the metadata issuer. Claude and Codex both reject a mismatched iss.',
      fix: 'Return the same issuer string in the iss parameter as in your metadata. If the iss is that of another provider, do not pass it the host\'s callback: let it return to your server, and send the browser on with your own code and iss.',
      hosts: ['claude', 'codex', 'chatgpt'],
      sources: src('issInCallback', 'issuerMismatchCodex'),
      docs: [DOCS.codexMcp, DOCS.chatgptAuth],
      evidence,
    };
  }
  if (back.searchParams.get('state') !== state) {
    return { step, status: 'fail', cause: 'authorize-error', summary: 'The authorization response did not return the state parameter unchanged.', hosts: ALL_HOSTS, docs: [DOCS.specAuth], evidence };
  }
  c.code = back.searchParams.get('code') ?? undefined;
  c.secrets.learn(c.code, '<code>');
  if (!c.code) return { step, status: 'fail', cause: 'authorize-error', summary: 'Redirected back without a code.', hosts: ALL_HOSTS, evidence };
  return { step, status: 'pass', summary: 'Authorization endpoint returned a code without a sign-in page (auto-consent test server).', evidence };
}

async function authorizeRequest(c: Ctx): Promise<Finding> {
  const step: StepId = 'authorize';
  const { url: a, state, shown } = authorizeUrl(c);
  const r = await request(a.toString(), { userAgent: BROWSER_UA, headers: { accept: 'text/html' }, timeoutMs: c.timeoutMs });
  const evidence = [`GET ${shown}: ${describe(r)}`];
  const loc = r.headers.get('location');
  if (r.status >= 300 && r.status < 400 && loc) {
    const back = new URL(loc, a);
    if (back.toString().startsWith(c.redirectUri!) || (back.origin + back.pathname) === c.redirectUri) {
      return readCallback(c, back, state, evidence);
    }
    const packed = googleError(back);
    const refused = packed && clientRefused(c, step, 'Sign-in failed', /[a-z]+_[a-z_]+/.exec(packed)?.[0] ?? '', packed, evidence);
    if (refused) return refused;
    return {
      step,
      status: 'stop',
      summary: `The authorization endpoint redirects to a sign-in page (${back.origin}${back.pathname}). Everything before sign-in passed.`,
      why: 'The remaining steps (token exchange, refresh, authenticated initialize and tools/list) need a real account.',
      fix: 'Run again with --login to sign in and test them, or sign in with the host itself. If that fails after consent, look at the token step: your token endpoint must accept form-encoded bodies and answer within 10 seconds.',
      evidence,
    };
  }
  const visible = /html/i.test(r.contentType) ? pageText(r.text) : r.text.slice(0, MAX_VISIBLE);
  if (c.clientMode === 'manual') {
    // Entra writes its error into a script on the page. An unknown client ID has no callback to be sent back to.
    const error = tryJson(r.text)?.error;
    const said = /AADSTS\d+:[^"<\\]*/.exec(r.text)?.[0] ?? /[^.]{0,150}\b(invalid[_ ]client|(unknown|unregistered|invalid) client|client[^.]{0,40}(not found|not registered|does not exist|unknown))[^.]{0,150}/i.exec(visible)?.[0];
    const known = said && clientUnknown(c, String(error ?? ''), said.trim().slice(0, 300), evidence);
    if (known) return known;
  }
  if (REDIRECT_ERROR.test(visible)) {
    const m = REDIRECT_ERROR.exec(visible)!;
    const around = visible.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60).trim();
    return {
      step: 'redirect',
      status: 'fail',
      cause: 'redirect-refused',
      summary: `The authorization server rejects the redirect URI ${c.redirectUri}: "…${around}…".`,
      why: `${redirectUse(c)} Identity providers often show this as an error page instead of redirecting back, so the user sees it in the sign-in window and the host just waits.`,
      fix: `Add ${c.redirectUri} to the client's allowed redirect URIs${c.clientMode === 'cimd' ? ` (the host's client ID metadata document ${c.clientId} lists it)` : ''}.`,
      hosts: [c.host.id],
      sources: src('loopbackHost'),
      docs: [DOCS.claudeAuth],
      evidence,
    };
  }
  if (r.status === 200 && /html/i.test(r.contentType)) {
    lookAtWayBack(c, a, r);
    return {
      step,
      status: 'stop',
      summary: 'The authorization endpoint shows a sign-in or consent page. Everything before sign-in passed.',
      why: 'The remaining steps need a real account.',
      fix: 'Run again with --login to sign in and test them.',
      evidence,
    };
  }
  const j = tryJson(r.text);
  const desc = String(j?.error_description ?? j?.error ?? visible.slice(0, 160));
  if (j?.error === 'invalid_scope') return scopesRefused(c, desc, evidence);
  if (/redirect/i.test(String(j?.error_description ?? j?.error ?? visible))) {
    return {
      step: 'redirect',
      status: 'fail',
      cause: 'redirect-refused',
      summary: `The authorization server rejects the redirect URI ${c.redirectUri}: ${desc}.`,
      why: `${redirectUse(c)} An allowlist without it fails before the consent screen.`,
      fix: `Allow ${c.redirectUri} for this client.`,
      hosts: [c.host.id],
      sources: src('loopbackHost'),
      docs: [DOCS.claudeAuth],
      evidence,
    };
  }
  return {
    step,
    status: 'fail',
    cause: 'authorize-error',
    summary: `The authorization endpoint answered ${r.ok ? `HTTP ${r.status}` : r.error?.message}: ${desc}.`,
    why: r.status === 404 ? 'A 404 here often means the client built <host>/authorize instead of reading authorization_endpoint, or the endpoint path is wrong.' : undefined,
    fix: 'The authorization endpoint must accept a GET with response_type=code, client_id, redirect_uri, S256 code_challenge, state and resource.',
    hosts: ALL_HOSTS,
    sources: r.status === 404 ? src('hardcodedAuthorize') : undefined,
    evidence,
  };
}

/** The authorization endpoint does not know the client. No secret was sent there, so this is about the ID. */
function clientUnknown(c: Ctx, error: string, said: string, evidence: string[]): Finding | undefined {
  if (REDIRECT_ERROR.test(said)) return undefined;
  if (/AADSTS/.test(said)) return clientRefused(c, 'authorize', 'Sign-in failed', error, said, evidence);
  return {
    step: 'authorize',
    status: 'fail',
    cause: 'client-refused',
    summary: `${providerName(c.as!.issuer)} does not know the client ID ${c.clientId}.`,
    fix: `Copy the client ID again from the client's settings at ${providerName(c.as!.issuer)}, and enter it in ${c.host.short} ${c.host.typedClient!.where}.`,
    hosts: [c.host.id],
    docs: [DOCS.rfc6749Errors],
    evidence: [...evidence, `The sign-in server said: ${said}`],
  };
}

async function tokenRequest(c: Ctx, params: Record<string, string>, hostTimeoutMs = 0): Promise<{ r: HttpResult; j?: Record<string, unknown> }> {
  const auth = c.clientMode === 'manual' ? clientAuth(c.host, c.as!, c.client!) : { headers: {}, params: { client_id: c.clientId! } };
  const r = await request(String(c.as!.token_endpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', ...auth.headers },
    body: new URLSearchParams({ ...params, ...auth.params, ...resourceParam(c) }).toString(),
    userAgent: c.host.oauthUserAgent,
    timeoutMs: Math.max(c.timeoutMs, hostTimeoutMs), // never give up before the host does
  });
  const j = tryJson(r.text);
  // Some servers repeat the request. Hidden before anything is cut short, which could leave half a secret behind.
  for (const k of ['error', 'error_description', 'error_uri']) if (typeof j?.[k] === 'string') j[k] = c.secrets.hide(j[k]);
  return { r: { ...r, text: c.secrets.hide(r.text) }, j };
}

function keepForRevocation(c: Ctx, tokens: Record<string, unknown>): void {
  if (!c.login) return;
  for (const k of ['refresh_token', 'access_token']) if (typeof tokens[k] === 'string') c.issued.push(tokens[k]);
}

const sentAs = (c: Ctx) => (c.clientMode === 'manual' ? `, client authentication ${clientAuth(c.host, c.as!, c.client!).method}` : '');

async function stepToken(c: Ctx): Promise<Finding> {
  const step: StepId = 'token';
  const methods = c.as!.token_endpoint_auth_methods_supported;
  if (c.clientMode === 'cimd' && c.host.cimdAuth?.includes('private_key_jwt') && Array.isArray(methods) && !methods.includes('none')) {
    return {
      step,
      status: 'stop',
      summary: `Your token endpoint asks for private_key_jwt, which ${c.host.short} signs with its own key. This check cannot, so the steps from here on were not tested.`,
      docs: [DOCS.chatgptAuth],
    };
  }
  const endpoint = new URL(String(c.as!.token_endpoint));
  if (!safeForSecret(endpoint, c.allowLocal)) {
    return { step, status: 'fail', cause: 'server-metadata', summary: `The token endpoint ${endpoint} does not use https, so ${usesSecret(c) ? 'the client secret' : 'the code from the sign-in'} was not sent to it.`, fix: 'Serve the token endpoint over https, and name that address in token_endpoint. If this is your own network, run again with --allow-local.', hosts: ALL_HOSTS, docs: [DOCS.specAuth] };
  }
  if (usesSecret(c) && !c.login) {
    return {
      step,
      status: 'stop',
      summary: 'Your sign-in server gave out a code without a sign-in page. The next request carries your client secret, and that is sent only with --login.',
      why: `It would go to ${endpoint.origin}, the token endpoint your server names.`,
      fix: 'If that is your sign-in server, run again with --login.',
    };
  }
  if (c.login && !c.announced) announceSecret(c, c.login);
  const { r, j } = await tokenRequest(c, {
    grant_type: 'authorization_code',
    code: c.code!,
    redirect_uri: c.redirectUri!,
    code_verifier: c.verifier!,
  }, c.host.oauthTimeoutMs);
  const evidence = [`POST ${endpoint} grant_type=authorization_code${sentAs(c)}: HTTP ${r.status} in ${r.ms} ms`];
  if (r.status === 415) {
    return {
      step,
      status: 'fail',
      cause: 'token-form',
      summary: 'The token endpoint rejects application/x-www-form-urlencoded (415).',
      why: 'Hosts send token and refresh requests form-encoded (RFC 6749). Frameworks that parse only JSON answer 415.',
      fix: 'Register a form-urlencoded body parser on /token (keep JSON for /register).',
      hosts: ALL_HOSTS,
      sources: src('tokenContentType'),
      docs: [DOCS.claudeAuth],
      evidence,
    };
  }
  if (r.status !== 200 && /content.?type|application\/json/i.test(String(j?.error_description ?? r.text))) {
    return {
      step,
      status: 'fail',
      cause: 'token-form',
      summary: `The token endpoint rejects the form-encoded request hosts send: ${String(j?.error_description ?? r.text).slice(0, 160)}.`,
      why: 'RFC 6749 requires application/x-www-form-urlencoded at the token endpoint, and Claude, ChatGPT and the SDKs send exactly that. Consent succeeds, then nothing happens.',
      fix: 'Accept application/x-www-form-urlencoded on /token (JSON only for /register).',
      hosts: ALL_HOSTS,
      sources: src('tokenContentType'),
      docs: [DOCS.claudeAuth],
      evidence,
    };
  }
  if (r.status !== 200 || typeof j?.access_token !== 'string') {
    const known = clientRefused(c, step, 'Code exchange failed', String(j?.error ?? ''), String(j?.error_description ?? ''), evidence);
    if (known) return known;
    return {
      step,
      status: 'fail',
      cause: 'token-error',
      summary: `Code exchange failed: ${r.ok ? `HTTP ${r.status} ${String(j?.error ?? '')} ${String(j?.error_description ?? '')}` : r.error?.message}.`,
      fix: 'The token endpoint must accept the code with the PKCE code_verifier, the same redirect_uri, client_id and resource, and return access_token and token_type.',
      hosts: ALL_HOSTS,
      docs: [DOCS.specAuth],
      evidence,
    };
  }
  c.tokens = j;
  keepForRevocation(c, j);
  c.accessToken = j.access_token as string;
  if (c.host.oauthTimeoutMs && r.ms > c.host.oauthTimeoutMs * 0.5) {
    return { step, status: 'warn', summary: `Token issued, but it took ${r.ms} ms; ${c.host.short} gives up after ${c.host.oauthTimeoutMs} ms.`, docs: [DOCS.claudeAuth], evidence };
  }
  return { step, status: 'pass', summary: `Token issued (expires_in ${String(j.expires_in ?? 'not set')}).`, evidence };
}

async function stepRefresh(c: Ctx): Promise<Finding> {
  const step: StepId = 'refresh';
  const t = c.tokens!;
  const exp = typeof t.expires_in === 'number' ? t.expires_in : undefined;
  if (typeof t.refresh_token !== 'string') {
    if (exp === undefined) {
      return { step, status: 'warn', cause: 'no-refresh', summary: 'No refresh_token and no expires_in. Fine if access tokens never expire; otherwise users will be signed out without warning.' };
    }
    const grants = c.as!.grant_types_supported;
    return {
      step,
      status: 'fail',
      cause: 'no-refresh',
      summary: `Access tokens expire after ${Math.round(exp / 60)} minutes and no refresh_token is issued.`,
      why: 'Without a refresh token the host cannot renew the connection silently. Users see "Connection expired" or "Reconnect" every time the token expires, and long tasks stop mid-way.',
      fix: `Issue a refresh token to ${c.client?.secret ? 'this client' : 'public clients (PKCE, no secret)'}${Array.isArray(grants) && !grants.includes('refresh_token') ? ', and list "refresh_token" in grant_types_supported' : ''}. Rotate it on each use. Some identity providers only issue one when the offline_access scope is requested.`,
      hosts: ALL_HOSTS,
      sources: src('noRefresh', 'refreshDaily'),
      docs: [DOCS.claudeAuth, DOCS.cursorMcp],
    };
  }
  const { r, j } = await tokenRequest(c, {
    grant_type: 'refresh_token',
    refresh_token: t.refresh_token,
    // VS Code names the scope for Microsoft's servers only. The other hosts are not known to send it.
    ...(c.scope && !resourceParam(c).resource ? { scope: c.scope } : {}),
  }, c.host.refreshTimeoutMs);
  const evidence = [`POST ${String(c.as!.token_endpoint)} grant_type=refresh_token${sentAs(c)}: HTTP ${r.status} ${String(j?.error ?? '')}`];
  if (r.status !== 200 || typeof j?.access_token !== 'string') {
    const known = clientRefused(c, step, 'The refresh grant fails', String(j?.error ?? ''), String(j?.error_description ?? ''), evidence);
    if (known) return known;
    return {
      step,
      status: 'fail',
      cause: 'refresh-refused',
      summary: `The refresh grant fails: ${r.ok ? `HTTP ${r.status} ${String(j?.error ?? '')} ${String(j?.error_description ?? '')}`.trim() : r.error?.message}.`,
      why:
        j?.error === 'invalid_client'
          ? 'The host registered as a public client (no secret), but your authorization server demands client authentication on the refresh grant. Every refresh fails, so users have to reconnect each time the token expires, even though a refresh token exists.'
          : 'If refresh fails the host falls back to asking the user to reconnect.',
      fix:
        j?.error === 'invalid_client'
          ? 'Allow public clients (token_endpoint_auth_method "none") to use the refresh_token grant, as for the authorization_code grant.'
          : 'Accept grant_type=refresh_token with the refresh token and client_id; return invalid_grant (not a custom code) when it is no longer valid.',
      hosts: ALL_HOSTS,
      sources: src('noRefresh', 'refreshDaily'),
      docs: [DOCS.claudeAuth],
      evidence,
    };
  }
  c.accessToken = j.access_token as string;
  keepForRevocation(c, j);
  return { step, status: 'pass', summary: `Refresh works${typeof j.refresh_token === 'string' ? ' and rotates the refresh token' : ''}.`, evidence };
}

/** The server lists a way to authenticate that its registration endpoint does not take. */
function methodRefused(c: Ctx, method: string, noneListed: boolean, said: string, evidence: string[]): Finding {
  return {
    step: 'register',
    status: 'fail',
    cause: 'method-refused',
    summary: `The sign-in server lists "${method}", but refuses to register a client that asks for it: ${said}.`,
    why: `${c.host.short} reads token_endpoint_auth_methods_supported and registers with ${method} when it is listed. The same registration with "none" was accepted, so hosts that ask for no secret, such as Claude Code, still connect.`,
    fix: `Take the methods that registration refuses out of token_endpoint_auth_methods_supported${noneListed ? ' and leave "none"' : ', and list "none"'}. Or accept ${method} at the registration endpoint, and return a client_secret. Without a change to the server, a client created by hand and entered in ${c.host.short} may work.`,
    hosts: [c.host.id],
    sources: src('methodRefused', 'methodRefusedToo'),
    docs: [DOCS.rfc7591],
    inferred: true,
    evidence,
  };
}

/** 401 from Google's own servers to a token that Google just gave out. */
function googleRefused(step: StepId, what: string, evidence: string[]): Finding {
  return {
    step,
    status: 'fail',
    cause: 'token-refused',
    summary: `Sign-in worked, but Google's MCP server refuses the token at ${what} (HTTP 401).`,
    why: "Google's Workspace MCP servers refuse every token of an OAuth client that is not marked for AI agents, and call it an invalid token. The answer does not say whether that is the reason here, but Google's guide names it first.",
    fix: `In the Google Cloud console, open Google Auth Platform > Clients > your client, tick "${GOOGLE_AGENT}" and save. Then disconnect and sign in again. If the box cannot be ticked, create a new client with it. If it was ticked already, compare the scopes and the enabled APIs with Google's guide.`,
    hosts: ALL_HOSTS,
    sources: src('googleAgentClient'),
    docs: [DOCS.googleWorkspaceMcp],
    evidence,
  };
}

/** 401 to a token that is not a JWT. Servers that check tokens on their own can read nothing else. */
function opaqueRefused(c: Ctx, r: HttpResult, evidence: string[]): Finding {
  const salesforce = providerName(c.as?.issuer) === 'Salesforce';
  return {
    step: 'initialize',
    status: 'fail',
    cause: 'token-refused',
    summary: `Sign-in worked, but the server refused the first request with the new token: ${describe(r)}. The token is opaque, not a JWT.`,
    why: salesforce
      ? "Salesforce's MCP servers accept only JWT-based access tokens. The External Client App gives out opaque ones unless you change a setting."
      : 'An opaque token is a random text that only the sign-in server can check. A JWT is signed, so the MCP server can check it by itself. A server that expects a JWT refuses every opaque token. If yours does not, it may expect another audience: the address the token is meant for.',
    fix: salesforce
      ? 'In the External Client App, open Settings > OAuth Settings > Security, tick "Issue JSON Web Token (JWT)-based access tokens for named users", save, then disconnect and connect again.'
      : 'Let the sign-in server issue JWT access tokens, or let the MCP server ask the sign-in server about each token (introspection). If it already does, accept tokens whose audience is the address of the MCP server (lowercase host, no slash at the end, no :443).',
    hosts: ALL_HOSTS,
    sources: src('salesforceJwt', 'salesforceJwtSetting'),
    docs: salesforce ? [DOCS.salesforceApp] : [DOCS.claudeTroubleshooting],
    evidence,
  };
}

async function stepInitialize(c: Ctx): Promise<Finding> {
  const step: StepId = 'initialize';
  if (c.initResult) {
    return { step, status: 'pass', summary: `${c.modern ? 'server/discover' : 'initialize'} OK (protocol ${String(c.initResult.protocolVersion)}, server ${JSON.stringify(c.initResult.serverInfo ?? {})}).` };
  }
  const { r, rpc: msg, evidence, finding } = await open(c, step);
  if (finding?.status === 'fail') return finding;
  const warned = c.openingWarned ? undefined : finding;
  if (c.modern) return warned ?? { step, status: 'pass', summary: `server/discover OK (protocol ${MODERN}).`, evidence };
  const vendor = botChallenge(r);
  if (vendor) return challenged(c, step, 'The first request after sign-in', r, vendor, evidence);
  if (r.status !== 200 || !msg?.result) {
    const blocked = looksBlocked(r);
    if (r.status === 401 && c.accessToken && isGoogleApi(c.url)) return googleRefused(step, 'initialize', evidence);
    if (r.status === 401 && !isJwt(c.accessToken ?? '')) return opaqueRefused(c, r, evidence);
    return {
      step,
      status: 'fail',
      cause: blocked ? 'blocked-after-sign-in' : r.status === 401 ? 'token-refused' : 'initialize-error',
      summary: `Sign-in worked, but the first request after it (initialize) failed: ${describe(r)}.`,
      why: blocked
        ? 'This usually means that a firewall or CDN in front of your server lets sign-in through, and then blocks the user agent or the addresses the host uses for MCP requests.'
        : r.status === 401
          ? 'The MCP server refuses the token that the sign-in server just issued. Often it expects another audience: the address the token is meant for.'
          : 'The first MCP request after sign-in must succeed.',
      fix: blocked
        ? 'Look for the refused request in the log of your firewall or CDN, and exempt the MCP path from that rule.'
        : r.status === 401
          ? 'Accept tokens whose audience is the address of the MCP server (lowercase host, no slash at the end, no :443).'
          : 'Return the JSON-RPC initialize result.',
      hosts: ALL_HOSTS,
      sources: blocked ? src('wafClaudeUser', 'wafAfterSignIn') : undefined,
      docs: [DOCS.claudeTroubleshooting],
      evidence,
    };
  }
  useLegacy(c, r, msg.result);
  return warned ?? { step, status: 'pass', summary: `initialize OK (protocol ${c.negotiatedVersion}).`, evidence };
}

/** One request after the opening, in the protocol the host uses with this server. */
async function call(c: Ctx, method: string): Promise<{ r: HttpResult; msg?: RpcMessage }> {
  const id = rpcSeq++;
  const modern = c.modern ? modernRequest(id, method, c.host.clientInfo) : undefined;
  const o: ReqOptions = {
    method: 'POST',
    headers: { ...authHeaders(c), ...modern?.headers },
    body: modern?.body ?? JSON.stringify({ jsonrpc: '2.0', id, method, params: {} }),
    userAgent: c.host.mcpUserAgent,
    timeoutMs: c.timeoutMs,
    rpcId: id,
  };
  // Every method the check calls only reads.
  const r = await steady(c, `POST ${method}`, () => send(c, o));
  return { r, msg: rpcFromResponse(r, id) };
}

async function stepToolsList(c: Ctx): Promise<Finding> {
  const f = await listTools(c);
  if (f.status === 'pass' && c.modern && !c.legacy && !c.accessToken) {
    // Some servers show their tools to everyone and ask for sign-in when one is called. The check calls no tools, but initialize tells.
    const evidence = [...(f.evidence ?? [])];
    if ((await sendInitialize(c, evidence)).r.status !== 401) return f;
    return {
      step: 'tools.list',
      status: 'warn',
      summary: `${f.summary} But the server asks for sign-in at initialize, so the tools probably need it too. Sign-in was not checked.`,
      why: `${c.host.short} connects without signing in, because server/discover and tools/list are open to everyone. It then has to sign in when a tool is called.`,
      fix: 'Run the check for Claude too (--host claude). It looks at the sign-in.',
      hosts: ['claude-code'],
      inferred: true,
      evidence,
    };
  }
  if (f.status !== 'fail' || !c.modern || !c.legacy) return f;
  // Only seen to break Claude Code, which never gets here: it does not try initialize as well.
  Object.assign(c, { modern: false, ...c.legacy });
  const old = await listTools(c);
  if (old.status === 'fail') return old;
  return { ...f, status: 'warn', inferred: true, evidence: [...(f.evidence ?? []), 'The same after initialize:', ...(old.evidence ?? [])] };
}

/** A valid list in which one tool can make a host drop them all. */
function toolSchemas(c: Ctx, tools: unknown[], evidence: string[]): Finding | undefined {
  const { notObject, noItems } = oddSchemas(tools);
  const name = (n: string) => JSON.stringify(n.length > 60 ? `${n.slice(0, 60)}…` : n);
  const some = (all: string[]) => `${all.slice(0, 3).map(name).join(', ')}${all.length > 3 ? ` and ${all.length - 3} more` : ''}`;
  const base = { step: 'tools.list' as const, status: 'warn' as const, cause: 'tool-schema' as const, evidence };
  if (notObject.length) {
    return {
      ...base,
      summary: `tools/list returned ${tools.length} tools, but the inputSchema of ${some(notObject)} is not of "type": "object".`,
      why: 'The MCP specification requires that type at the top level. Claude Code before 2.1.341 then showed no tools at all, not even the good ones. Newer versions leave out only these tools. Clients built on the MCP Python SDK 2 can fail on the whole list. What other hosts do is not known.',
      fix: 'Add "type": "object" at the top level of the inputSchema. An anyOf or oneOf there (from a union in zod or pydantic) can stay next to it.',
      hosts: ['claude-code'],
      sources: src('schemaNotObject', 'schemaPythonClient'),
      docs: [DOCS.specTools],
      inferred: true,
    };
  }
  if (c.host.id === 'vscode' && noItems.length) {
    return {
      ...base,
      summary: `tools/list returned ${tools.length} tools, but ${some(noItems)} ${noItems.length === 1 ? 'has' : 'have'} an array parameter without "items".`,
      why: 'Such a schema is valid, but Copilot in VS Code can refuse it with "tool parameters array type must have items". In some versions chat then stops working while the server is on. VS Code 1.148 and later handle it better.',
      fix: 'Say in the schema what the array holds, for example "items": {"type": "string"}. Until then, people can turn these tools off in the tool picker of VS Code.',
      hosts: ['vscode'],
      sources: src('schemaNoItems'),
      docs: [DOCS.vscodeMcp],
      inferred: true,
    };
  }
}

async function listTools(c: Ctx): Promise<Finding> {
  const step: StepId = 'tools.list';
  const evidence: string[] = [];
  const opening = c.modern ? 'server/discover' : 'initialize';
  let n: HttpResult | undefined;
  if (!c.modern) {
    n = await send(c, {
      method: 'POST',
      headers: authHeaders(c),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      userAgent: c.host.mcpUserAgent,
      timeoutMs: c.timeoutMs,
    });
    evidence.push(`POST notifications/initialized: ${describe(n)}`);
  }
  const { r, msg } = await call(c, 'tools/list');
  evidence.push(`POST tools/list${c.modern ? ` (${MODERN})` : ''}: ${describe(r)}`);
  if (r.status === 401 && c.authRequired === false) {
    // Sign-in starts at the first 401, wherever it comes. runCheck goes back to the sign-in steps.
    c.authRequired = true;
    c.wwwAuth = parseWwwAuthenticate(r.headers.get('www-authenticate'));
    c.initResult = c.sessionId = c.negotiatedVersion = c.legacy = undefined;
    c.modern = false;
    closeStream(c);
    return { step, status: 'skip', summary: 'Asks for sign-in (401).', evidence };
  }
  if (!r.ok) {
    return {
      step,
      status: 'fail',
      cause: 'tools-hang',
      summary: `${opening} succeeded, but tools/list got no answer within ${c.timeoutMs / 1000} s (${r.error?.code}).`,
      why: 'The host treats a connector with no tool list as unreachable ("Couldn\'t reach" or "No tools"). Common causes: the tools/list handler waits on something that never completes, the server requires session state that was lost (for example several instances behind a load balancer with in-memory sessions), or a proxy holds the response.',
      fix: 'Make tools/list answer quickly and statelessly. If you run several instances, use a stateless server or a shared session store, and keep a proxy from buffering the response.',
      hosts: ALL_HOSTS,
      sources: src('toolsListNeverSent'),
      docs: [DOCS.specTransport],
      inferred: true,
      evidence,
    };
  }
  if (r.status === 401 && c.accessToken) {
    if (isGoogleApi(c.url)) return googleRefused(step, 'tools/list', evidence);
    return {
      step,
      status: 'fail',
      cause: 'token-refused',
      summary: `Sign-in worked and ${opening} succeeded, but tools/list refuses the token: ${describe(r)}.`,
      why: `${opening} may be open to everyone, so this can be the first request for which the server reads the token.`,
      fix: 'Accept the tokens that your sign-in server issues for this address. Check the audience, the issuer, the expiry and the scopes that the MCP server expects.',
      hosts: ALL_HOSTS,
      sources: src('googleAgentClient'),
      docs: [DOCS.claudeTroubleshooting],
      evidence,
    };
  }
  if (!msg || msg.error || !Array.isArray(msg.result?.tools)) {
    const got = msg?.error ? `${msg.error.code} ${msg.error.message}` : describe(r);
    if (c.modern) {
      return {
        step,
        status: 'fail',
        cause: 'modern-broken',
        summary: `The server says it speaks ${MODERN}, but tools/list in that version failed: ${got}.`,
        why: `${c.host.short} uses ${MODERN} with a server that names it in its answer to server/discover. It then sends no initialize, and every request says which version it is. An answer to server/discover written by hand, on top of an SDK that does not know this version, looks like this.`,
        fix: `Move to an SDK version that speaks ${MODERN}. Until then, answer server/discover with the JSON-RPC error -32601 (Method not found): hosts then use initialize.`,
        hosts: ['claude-code', 'claude', 'chatgpt'],
        docs: [DOCS.specModernTransport],
        evidence,
      };
    }
    return {
      step,
      status: 'fail',
      cause: 'tools-error',
      summary: `initialize succeeded, but tools/list failed: ${got}.`,
      why: r.status === 400 || r.status === 404
        ? 'Often a session problem: the server issued Mcp-Session-Id on initialize and rejects the next request, which may arrive at a different instance or without the header.'
        : 'The host lists tools right after initialize; if that fails the connector shows no tools.',
      fix: 'Answer tools/list with {"tools": [...]}. Prefer stateless mode, or a session store shared by all instances.',
      hosts: ALL_HOSTS,
      sources: src('toolsListNeverSent'),
      docs: [DOCS.specTransport],
      evidence,
    };
  }
  const tools = msg.result!.tools as unknown[];
  if (r.status < 200 || r.status > 299) {
    const google = isGoogleApi(c.url);
    return {
      step,
      status: 'fail',
      cause: 'tools-error',
      summary: `tools/list returned ${tools.length} tools, but with HTTP ${r.status}, so the host throws the list away.`,
      why: `Clients look at the status first. Claude Code then shows "tools fetch failed", or asks to sign in again, which does not help.${google ? ' Google answers like this when the MCP API is not enabled in the Google Cloud project that owns the client.' : ''}`,
      fix: google
        ? "In the Google Cloud project that owns your client, enable both the MCP API of this product (such as Gmail MCP API) and the product's own API (such as Gmail API). For a server that is still in preview, enroll the project in the Google Workspace Developer Preview. Then sign in again."
        : `Answer tools/list with HTTP 200. If the ${r.status} is meant, send a JSON-RPC error that says why, without a result. Look for a gateway or a permission check that sets the status.`,
      hosts: ALL_HOSTS,
      sources: src('toolsWithErrorStatus'),
      docs: google ? [DOCS.googleWorkspaceMcp] : [DOCS.specTransport],
      inferred: true,
      evidence,
    };
  }
  if (n?.ok && n.status !== 202 && n.status !== 200) {
    return { step, status: 'warn', summary: `tools/list returned ${tools.length} tools, but notifications/initialized got HTTP ${n.status} (expected 202).`, evidence };
  }
  if (tools.length === 0) {
    return { step, status: 'warn', summary: 'tools/list returned an empty list; the host will show no tools.', evidence };
  }
  const odd = toolSchemas(c, tools, evidence);
  if (odd) return odd;
  return { step, status: 'pass', summary: `tools/list returned ${tools.length} tool${tools.length === 1 ? '' : 's'}.`, evidence };
}

async function stepCapabilities(c: Ctx): Promise<Finding> {
  const step: StepId = 'capabilities';
  const caps = (c.initResult?.capabilities ?? {}) as Record<string, unknown>;
  const checks: [string, string][] = [];
  if (caps.prompts) checks.push(['prompts', 'prompts/list']);
  if (caps.resources) checks.push(['resources', 'resources/list'], ['resources', 'resources/templates/list']);
  const evidence: string[] = [`advertised capabilities: ${Object.keys(caps).join(', ') || '(none)'}`];
  let templatesWarn: Finding | undefined;
  for (const [cap, method] of checks) {
    const { r, msg } = await call(c, method);
    evidence.push(`POST ${method}: ${msg?.error ? `error ${msg.error.code} ${msg.error.message}` : describe(r)}`);
    const answer = msg?.error ? `returns ${msg.error.code} ${msg.error.message}` : `fails (${describe(r)})`;
    if (method === 'resources/templates/list' && !msg?.result) {
      templatesWarn = {
        step,
        status: 'warn',
        cause: 'capability',
        summary: `The server advertises "resources" but resources/templates/list ${answer}.`,
        why: 'Resource templates belong to the resources capability. Clients and gateways that enumerate everything advertised can treat this as a server error; no host is known to fail on it.',
        fix: 'Implement resources/templates/list and return {"resourceTemplates": []}.',
        hosts: ALL_HOSTS,
        sources: src('capabilityNotHonoured'),
        inferred: true,
        evidence,
      };
      continue;
    }
    if (!r.ok || msg?.error || !msg?.result) {
      return {
        step,
        status: 'fail',
        cause: 'capability',
        summary: `The server advertises "${cap}" but ${method} ${answer}.`,
        why: 'Clients trust the capabilities you advertise. Gateways and strict clients call every advertised list method and mark the whole server as failed when one errors, so even the tools become unusable.',
        fix: `Either stop advertising "${cap}", or implement ${method} and return an empty list when there is nothing to list.`,
        hosts: ALL_HOSTS,
        sources: src('capabilityNotHonoured'),
        inferred: true,
        evidence,
      };
    }
  }
  if (templatesWarn) return templatesWarn;
  if (!caps.tools) {
    return { step, status: 'warn', cause: 'capability', summary: 'The server lists tools but does not advertise the "tools" capability; some hosts will not ask for them.', evidence };
  }
  return { step, status: 'pass', summary: checks.length ? `Every advertised capability answers (${checks.map((x) => x[1]).join(', ')}).` : 'Only "tools" is advertised, and it works.', evidence };
}

/** What a run with a typed client ID did and did not show. */
function typedClientNotes(c: Ctx, findings: Finding[]): void {
  const { short, inferred } = c.host;
  const last = findings.at(-1)!;
  if (last.step === 'redirect' && last.status === 'stop') return;
  c.notes.push(`This tested the client ID you gave here. What is saved in ${short} cannot be seen, so compare the client ID and the secret there.`);
  if ((last.step === 'authorize' || last.step === 'token') && last.status === 'stop') {
    c.notes.push('A wrong secret shows only after sign-in, and with some sign-in servers (GitHub, for example) a wrong client ID too.');
  } else if (findings.some((f) => f.step === 'token') && last.cause !== 'server-metadata') {
    const { method } = clientAuth(c.host, c.as!, c.client!);
    if (!c.client!.secret) c.notes.push(`${SECRET_ENV} was not set, so no secret was sent.`);
    else c.notes.push(`The secret was sent as ${method === 'none' ? 'nothing, because the server lists only "none"' : method}.${inferred.typedSecret ? ` ${short} does not document how it sends one: ${inferred.typedSecret}.` : ''}`);
  }
}

// ---------------------------------------------------------------- runner

/** Our own words, which must stay readable even if a server's token looks like them. */
const OWN_WORDS = 'access_token refresh_token authorization_code code_verifier client_secret client_id grant_type Authorization Bearer initialize https://';

/**
 * Everything a check says leaves through here: findings as they come, and the
 * report. So this is the one place that takes secrets and control characters out.
 */
export async function runCheck(rawUrl: string, opts: CheckOptions = {}): Promise<Report> {
  const { client, onFinding, allowLocal = false, timeoutMs = 10_000 } = opts;
  const entered = rawUrl.trim();
  const secrets = new Secrets([entered, client?.id, client?.redirectUri, OWN_WORDS].join(' '));
  for (const form of secretForms(client)) secrets.add(form, '<client secret>');
  const refused = new Map<string, string[]>();
  const guardFor = allowLocal ? async () => undefined : networkRules(new URL(entered), { ...opts.network, waitMs: timeoutMs, refused: (host, addresses) => refused.set(host, addresses) });
  const show = <T>(v: T): T => mapStrings(v, (s) => secrets.show(s), OWN_FIELDS);
  const inner = { ...opts, onFinding: onFinding && ((f: Finding) => onFinding(show(f))) };
  return currentRun.run({ secrets, allowLocal, guardFor }, async () => show(await check(entered, inner, secrets, refused)));
}

/** A step failed because this check does not connect to a private address that the server named. */
function namedPrivate(c: Ctx, f: Finding): Finding {
  const [name, addresses] = [...c.refused][0];
  const { short, hosted } = c.host;
  const where = `${name}, which your server names, leads to a private address (${addresses.join(', ')})`;
  const again = `If this is your own network and you trust the server, run again with --allow-local.`;
  if (hosted) {
    return {
      ...f,
      cause: 'dns',
      address: name,
      summary: `${where}. ${short} cannot reach it.`,
      why: `${short} connects over the public internet. This check did not connect to it either, because a server must not decide what this computer talks to in its own network.`,
      fix: `Name an address that is public. If ${name} is public elsewhere and private only in your network, check what public DNS returns. ${again}`,
      hosts: HOSTED,
      sources: undefined,
      docs: [DOCS.claudeTroubleshooting],
    };
  }
  return {
    step: f.step,
    status: 'stop',
    summary: `${where}, so this check did not connect to it, and the steps from here on were not tested.`,
    why: 'A public server must not decide what this computer talks to in its own network.',
    fix: again,
    evidence: f.evidence,
  };
}

async function check(entered: string, opts: CheckOptions, secrets: Secrets, refused: Map<string, string[]>): Promise<Report> {
  const host = HOSTS[opts.host ?? 'claude'];
  const url = new URL(entered);
  const c: Ctx = {
    url,
    entered,
    // Claude documents sending the canonical URL (no trailing slash), whatever the metadata says.
    resource: host.id === 'claude' ? url.toString().replace(/#.*$/, '').replace(/\/$/, '') : entered,
    host,
    timeoutMs: opts.timeoutMs ?? 10_000,
    allowLocal: opts.allowLocal ?? false,
    noRegister: opts.noRegister ?? false,
    login: opts.login,
    client: opts.client,
    secrets,
    refused,
    cloud: opts.cloud,
    wakeMs: opts.wakeMs ?? Math.max(45_000, opts.timeoutMs ?? 0),
    retries: 3,
    flaky: [],
    issued: [],
    headers: {},
    notes: [],
  };
  const findings: Finding[] = [];
  const add = (f: Finding) => {
    findings.push(f);
    opts.onFinding?.(f);
  };
  const authSteps = new Set<StepId>(['auth.challenge', 'auth.resource', 'auth.server', 'register', 'redirect', 'authorize', 'token', 'refresh']);
  const steps: [StepId, (c: Ctx) => Promise<Finding>][] = [
    ['reach', stepReach],
    ...(c.cloud ? ([['network', stepNetwork]] as [StepId, typeof stepNetwork][]) : []),
    ['firewall', stepFirewall],
    ['transport', stepTransport],
    ['auth.challenge', stepChallenge],
    ['auth.resource', stepResource],
    ['auth.server', stepServer],
    ['register', stepRegister],
    ['redirect', stepRedirect],
    ['authorize', stepAuthorize],
    ['token', stepToken],
    ['refresh', stepRefresh],
    ['initialize', stepInitialize],
    ['tools.list', stepToolsList],
    ['capabilities', stepCapabilities],
  ];
  let verdict: Report['verdict'] = 'pass';
  let failedStep: StepId | undefined;
  for (let i = 0; i < steps.length; i++) {
    const [id, fn] = steps[i];
    if (authSteps.has(id) && c.authRequired === false) {
      add(id === 'auth.challenge' ? await stepOpen(c) : { step: id, status: 'skip', summary: 'No sign-in required.' });
      continue;
    }
    if (id === 'redirect' && c.noRegister && c.clientMode !== 'manual') {
      verdict = 'stopped';
      add({
        step: 'redirect',
        status: 'stop',
        summary: 'Stopped before registration and sign-in (--no-register): discovery checks only.',
      });
      break;
    }
    let f: Finding;
    refused.clear();
    try {
      f = await fn(c);
      // At the first step the entered address itself is what fails.
      if (f.status === 'fail' && id !== 'reach' && refused.size) f = namedPrivate(c, f);
    } catch (e) {
      f = { step: id, status: 'fail', summary: `Internal error in this check: ${(e as Error).message}` };
    }
    if (id === 'tools.list' && c.authRequired && !c.accessToken) {
      const at = findings.findIndex((x) => x.step === 'transport');
      findings.splice(at + 1);
      findings[at] = { ...findings[at], summary: c.usesSse ? `${findings[at].summary} It asks for sign-in at tools/list (401).` : 'Streamable HTTP endpoint; the opening is open to everyone, and it asks for sign-in at tools/list (401).', docs: [DOCS.claudeLazyAuth], evidence: [...(findings[at].evidence ?? []), ...(f.evidence ?? [])] };
      opts.onFinding?.(findings[at]);
      i = steps.findIndex(([s]) => s === 'auth.challenge') - 1;
      continue;
    }
    add(f);
    if (f.status === 'fail') {
      verdict = 'fail';
      failedStep = f.step;
      break;
    }
    if (f.status === 'need') {
      verdict = 'needs-client-id';
      break;
    }
    if (f.status === 'stop') {
      verdict = 'stopped';
      break;
    }
  }
  closeStream(c);
  await revokeIssued(c);
  if (c.flaky.length) c.notes.push(`Some requests worked only the second time: ${c.flaky.join(', ')}. The result uses the second answer. If this happens often, ${host.short} will sometimes fail to connect.`);
  if (c.clientMode === 'manual') typedClientNotes(c, findings);
  return { url: url.toString(), host: host.id, hostName: host.name, verdict, failedStep, findings, notes: c.notes, facts: { headers: c.headers, issuer: typeof c.as?.issuer === 'string' ? c.as.issuer : undefined, redirectUri: c.callback?.shown } };
}
