// A small MCP server with a built-in, auto-consent OAuth authorization
// server. It serves two purposes:
//   1. record mode: log exactly what a connecting client sends;
//   2. test fixtures: each Fault switch reproduces one real failure.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export type Fault =
  | 'blockHostUserAgent' // edge/WAF returns 403 to User-Agent: Claude-User (claude-ai-mcp#1320)
  | 'relativeEndpoints' // AS metadata lists "/authorize" instead of a whole address
  | 'issuerMismatch' // AS metadata issuer differs from authorization_servers entry (codex#38944)
  | 'noRefreshToken' // token response has no refresh_token (claude-code#65036)
  | 'refreshNeedsSecret' // refresh grant demands a client secret from a public client (claude-code#65036 comments)
  | 'redirectLoopbackIpOnly' // only http://127.0.0.1 loopback redirects allowed (claude-code#91846)
  | 'redirectNotAllowlisted' // only one fixed https redirect allowed (claude-code#91846, Cursor forum)
  | 'toolsListHangs' // initialize OK, tools/list never answers (claude-ai-mcp#1214)
  | 'noRegistration' // no registration_endpoint and no CIMD support (claude-ai-mcp#1212, #705)
  | 'noCimd' // no client ID metadata documents, so hosts register
  | 'registersPublicOnly' // with noCimd: /register refuses the client_secret_post that the metadata lists (claude-ai-mcp#1043)
  | 'registersSecretOnly' // with noCimd: /register refuses clients without a secret
  | 'toolsListForbidden' // the whole tool list, with HTTP 403 (claude-code#112072)
  | 'toolNotObject' // one tool has anyOf and no type at the top level (claude-code#88049)
  | 'toolNoItems' // one tool has an array parameter without items (vscode#325618)
  | 'registrationClosed' // /register answers 401 to everyone (Salesforce, claude-ai-mcp#1114)
  | 'secretBasicOnly' // lists and accepts only client_secret_basic (claude-ai-mcp#667)
  | 'echoSecret' // the token endpoint fails and repeats what it was sent
  | 'googleErrorPage' // an unknown client ID leads to Google's error page
  | 'tokenRefusedAtMcp' // the MCP endpoint answers 401 to the token just issued (claude-ai-mcp#1093)
  | 'legacySseOnly' // 2024-11-05 HTTP+SSE transport only (claude-ai-mcp#981)
  | 'promptsAdvertisedNotHonoured' // advertises prompts, prompts/list -> -32601 (tableau-mcp#1326)
  | 'noResourceMetadataParam' // 401 without resource_metadata; PRM only at path-specific URI (claude-ai-mcp#1212)
  | 'resourceMismatch' // PRM resource has a trailing slash the client did not use (claude-code#52871)
  | 'resourceOriginOnly' // PRM resource is the origin, without the MCP path (common on vendor servers)
  | 'resourceOtherHost' // PRM resource names a different server
  | 'metadataAtOriginOnly' // no PRM at all; authorization server metadata at the MCP origin (2025-03-26 style)
  | 'signInAtToolsList' // initialize is open, tools/list answers 401
  | 'plainJsonError' // the platform answers 404 with a JSON error that is not JSON-RPC
  | 'webPage' // the URL serves a web page with HTTP 200
  | 'sseBehindSignIn' // POST gets a web page, GET (legacy SSE) asks for sign-in and works with a token
  | 'sseEndpointElsewhere' // with legacySseOnly: names an internal address for messages (claude-ai-mcp#981)
  | 'sseMessagesBlocked' // with legacySseOnly: a proxy does not pass the messages on
  | 'modernOnly' // rejects legacy initialize (2026-07-28 only)
  | 'modernOnlyUnnamed' // the same, refusing with -32020, as for a request without the new headers (Cursor forum, 172536)
  | 'legacyOnly' // refuses 2026-07-28 with HTTP 400, as the TypeScript SDK 1.x does
  | 'discoverHtml400' // refuses it with an HTML page
  | 'discover500' // crashes on server/discover
  | 'discoverHangs' // never answers server/discover
  | 'discoverSpoils' // refuses 2026-07-28 without reading the body, so the next request on that connection fails (claude-code#116260)
  | 'versionBeforeSignIn' // with modernOnly: refuses older versions before it asks for sign-in
  | 'discoverOpen' // server/discover and tools/list in 2026-07-28 need no token, the rest does (docsmcp.googleapis.com)
  | 'discoverUntrue' // says it speaks 2026-07-28, then refuses requests in it
  | 'discoverLoops' // refuses 2026-07-28 with -32022 and names 2026-07-28
  | 'discoverMissing' // speaks 2026-07-28, but has no server/discover
  | 'noPkceAdvertised' // AS metadata lacks code_challenge_methods_supported
  | 'redirectToOtherHost' // MCP URL redirects to another hostname (Claude troubleshooting docs)
  | 'tokenJsonOnly' // token endpoint rejects form-encoded bodies (claude-ai-mcp#176)
  | 'brokenResourceMetadataPointer' // 401 points resource_metadata at a URL that 404s
  | 'registrationBroken' // registration endpoint answers 500
  | 'authorizeHtmlRedirectError' // IdP shows a 200 HTML error page for an unknown redirect_uri
  | 'blockOAuthUserAgent' // WAF returns 403 to python-httpx on OAuth/discovery paths only
  | 'sseHoldOpen' // answers requests over SSE and keeps the stream open afterwards
  | 'modernOnly200' // rejects legacy initialize with HTTP 200 and a -32022 JSON-RPC error
  | 'redirectSameHost' // /mcp answers 307 to /mcp/ on the same host
  | 'hostedRedirectOnly' // refuses loopback redirects
  | 'hostCheck421' // DNS-rebinding protection rejects the public hostname (Python SDK)
  | 'hostCheck403' // the same, as the TypeScript SDK answers it
  | 'issuerTrailingSlash' // authorization_servers has one slash more than the issuer (Python SDK, pydantic URLs)
  | 'signInPage' // /authorize shows a consent page; approving it (approve=1) returns the code
  | 'consentCsp' // the consent page allows forms to end on its own origin only (claude-ai-mcp#815)
  | 'consentPost307' // the consent form is a POST, answered with 307 (claude-ai-mcp#250)
  | 'issOtherProvider' // the callback carries the iss of another provider (claude-ai-mcp#1154)
  | 'botChallenge' // LiteSpeed answers every request with a CAPTCHA page and HTTP 200 (claude-ai-mcp#1442)
  | 'botChallengeMetadata' // Cloudflare challenges the discovery documents only
  | 'blockAuthedMcp' // WAF lets sign-in through but returns 403 to MCP requests with a token (claude-ai-mcp#1420)
  | 'blockHttpxPost' // WAF returns 403 to python-httpx on the MCP endpoint only
  | 'scopesNotNamed' // no scope in the 401 or the PRM; the AS lists more than the MCP server needs (claude-ai-mcp#1399)
  | 'scopesRefused' // the AS answers invalid_scope to anything but "mcp"
  | 'noIssParam' // no authorization response issuer (RFC 9207), as with most sign-in servers
  | 'authorizeOtherOrigin' // the sign-in page is on another origin than the issuer (codex#52997)
  | 'cimdJwtOnly' // the token endpoint lists only private_key_jwt
  | 'slowRefresh' // the refresh grant takes 700 ms
  | 'resourceTemplatesUnauthorized' // the same, answering 401 with a plain JSON error
  | 'resourceTemplatesMissing'; // advertises resources; resources/templates/list -> -32601

export interface LogEntry {
  seq: number;
  time: string;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body?: unknown;
  status: number;
  response?: unknown;
  note?: string;
}

export interface ProbeOptions {
  port?: number;
  host?: string;
  auth?: boolean; // default true
  faults?: Fault[];
  mcpPath?: string; // default /mcp
  onLog?: (e: LogEntry) => void;
  /** Sees each request first. True means that it answered, or dropped the connection. Only tests set it. */
  intercept?: (req: http.IncomingMessage, res: http.ServerResponse, body: unknown) => boolean | Promise<boolean>;
  /** Override the issuer/base URL the server advertises (e.g. behind a public tunnel). */
  publicBase?: string;
  /** A client registered by hand. Without a secret it is a public one. */
  client?: { id: string; secret?: string; redirectUris: string[] };
  /** Answer every code exchange, or every refresh, with this error. */
  tokenError?: { error: string; error_description?: string };
  refreshError?: { error: string; error_description?: string };
}

export interface ProbeServer {
  url: string; // MCP endpoint URL
  base: string;
  /** The port it listens on, which can differ from the one in `base`. */
  port: number;
  log: LogEntry[];
  close(): Promise<void>;
}

const SECRET_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'proxy-authorization']);
const SECRET_FIELDS = new Set(['code', 'code_verifier', 'refresh_token', 'access_token', 'client_secret', 'token']);

export function redactHeaders(h: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    const val = Array.isArray(v) ? v.join(', ') : (v ?? '');
    if (SECRET_HEADERS.has(k)) {
      const scheme = val.split(' ')[0];
      out[k] = val.includes(' ') ? `${scheme} <redacted ${val.length - scheme.length - 1} chars>` : '<redacted>';
    } else out[k] = val;
  }
  return out;
}

function redactFields(o: unknown): unknown {
  if (!o || typeof o !== 'object') return o;
  if (Array.isArray(o)) return o.map(redactFields);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    out[k] = SECRET_FIELDS.has(k) && typeof v === 'string' ? `<redacted ${v.length} chars>` : redactFields(v);
  }
  return out;
}

const TOOLS = [
  {
    name: 'echo',
    description: 'Returns the text it is given.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add',
    description: 'Adds two numbers.',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
    annotations: { readOnlyHint: true },
  },
];

const UNION_TOOL = { name: 'find', description: 'Finds by ID or name.', inputSchema: { anyOf: [{ type: 'object', properties: { id: { type: 'string' } } }, { type: 'object', properties: { name: { type: 'string' } } }] } };
const ARRAY_TOOL = { name: 'remove', description: 'Removes rows.', inputSchema: { type: 'object', properties: { rows: { type: 'array' } } } };

const MODERN = '2026-07-28'; // no handshake: each request carries its version, in a header and in _meta
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'mcp-connect-check probe', version: '0.1.0' };

const b64url = (b: Buffer) => b.toString('base64url');
const rand = () => b64url(randomBytes(24));

export async function startProbe(opts: ProbeOptions = {}): Promise<ProbeServer> {
  const faults = new Set(opts.faults ?? []);
  const auth = opts.auth ?? true;
  const mcpPath = opts.mcpPath ?? '/mcp';
  const log: LogEntry[] = [];
  let seq = 0;

  const clients = new Map<string, { redirect_uris: string[]; secret?: string }>();
  if (opts.client) clients.set(opts.client.id, { redirect_uris: opts.client.redirectUris, secret: opts.client.secret });
  const codes = new Map<string, { client_id: string; redirect_uri: string; challenge: string; resource?: string }>();
  const accessTokens = new Set<string>();
  const refreshTokens = new Map<string, string>(); // token -> client_id
  const sessions = new Set<string>();
  const spoiled = new WeakSet<object>(); // connections with an unread body on them
  const sseSessions = new Map<string, http.ServerResponse>();

  let base = '';
  const issuer = () => (faults.has('issuerMismatch') ? `${base}/oauth` : base);
  const pathSuffix = mcpPath === '/' ? '' : mcpPath;
  const resourceUrl = () => {
    if (faults.has('resourceOriginOnly')) return base;
    if (faults.has('resourceOtherHost')) return `https://other.example.com${pathSuffix}`;
    return `${base}${pathSuffix}` + (faults.has('resourceMismatch') ? '/' : '');
  };
  const prmUrl = () =>
    faults.has('brokenResourceMetadataPointer')
      ? `${base}/metadata/missing.json`
      : `${base}/.well-known/oauth-protected-resource${pathSuffix}`;

  const redirectAllowed = (uri: string): boolean => {
    let u: URL;
    try {
      u = new URL(uri);
    } catch {
      return false;
    }
    if (faults.has('hostedRedirectOnly')) return u.protocol === 'https:';
    if (faults.has('redirectNotAllowlisted')) return uri === 'https://app.example.com/oauth/callback';
    if (faults.has('redirectLoopbackIpOnly')) {
      if (u.protocol === 'http:') return u.hostname === '127.0.0.1';
      return u.protocol === 'https:';
    }
    return true;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body: unknown = undefined;
    if (raw) {
      const ct = String(req.headers['content-type'] ?? '');
      if (ct.includes('json')) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
      } else if (ct.includes('x-www-form-urlencoded')) {
        body = Object.fromEntries(new URLSearchParams(raw));
      } else body = raw;
    }
    const entry: LogEntry = {
      seq: ++seq,
      time: new Date().toISOString(),
      method: req.method ?? '',
      path: url.pathname,
      query: redactFields(Object.fromEntries(url.searchParams)) as Record<string, string>,
      headers: redactHeaders(req.headers),
      body: redactFields(body),
      status: 0,
    };
    const finish = (status: number, response?: unknown, note?: string) => {
      entry.status = status;
      if (response !== undefined) entry.response = redactFields(response);
      if (note) entry.note = note;
      log.push(entry);
      opts.onLog?.(entry);
    };
    const json = (status: number, obj: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(obj));
      finish(status, obj);
    };
    const form = (body as Record<string, string>) ?? {};

    try {
      if (await opts.intercept?.(req, res, body)) return finish(0, undefined, 'intercepted');
      // --- an edge firewall in front of everything ---
      if (faults.has('blockHostUserAgent') && /Claude-User/i.test(String(req.headers['user-agent'] ?? ''))) {
        res.writeHead(403, { 'content-type': 'text/html' });
        res.end('<html><body><h1>403 Forbidden</h1>Request blocked by bot control.</body></html>');
        return finish(403, undefined, 'blocked by simulated WAF (User-Agent rule)');
      }

      if (faults.has('blockHttpxPost') && req.method === 'POST' && url.pathname === mcpPath && /python-httpx/i.test(String(req.headers['user-agent'] ?? ''))) {
        res.writeHead(403, { 'content-type': 'text/html' });
        res.end('<html><body>Access denied</body></html>');
        return finish(403, undefined, 'blocked by simulated WAF (User-Agent rule on POST)');
      }
      if (faults.has('botChallenge')) {
        // Cut down from the page a real LiteSpeed server sent on 2026-12-23.
        res.writeHead(200, { 'content-type': 'text/html', server: 'LiteSpeed' });
        res.end('<!DOCTYPE html><html><head><title>Bot Verification</title></head><body><form id="lsrecaptcha-form" method="POST" action="/.lsrecap/recaptcha?"></form></body></html>');
        return finish(200, undefined, 'CAPTCHA page');
      }
      if (faults.has('botChallengeMetadata') && url.pathname.startsWith('/.well-known/oauth-authorization-server')) {
        res.writeHead(403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' });
        res.end('<html><head><title>Just a moment...</title></head></html>');
        return finish(403, undefined, 'challenge page');
      }

      if (faults.has('redirectToOtherHost') && url.pathname === mcpPath) {
        const target = base.replace('127.0.0.1', 'localhost') + mcpPath;
        res.writeHead(307, { location: target });
        res.end();
        return finish(307, { location: target }, 'redirect to another host');
      }

      if (
        faults.has('blockOAuthUserAgent') &&
        /python-httpx/i.test(String(req.headers['user-agent'] ?? '')) &&
        (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration') || url.pathname === '/register' || url.pathname === '/token')
      ) {
        res.writeHead(403, { 'content-type': 'text/html' });
        res.end('<html><body>Access denied</body></html>');
        return finish(403, undefined, 'blocked by simulated WAF on the authorization server');
      }
      if (faults.has('redirectSameHost') && url.pathname === mcpPath) {
        res.writeHead(307, { location: `${base}${mcpPath}/` });
        res.end();
        return finish(307, { location: `${base}${mcpPath}/` }, 'same-host redirect');
      }

      // --- OAuth discovery ---
      if (auth && req.method === 'GET' && url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
        const pathSpecific = url.pathname === `/.well-known/oauth-protected-resource${pathSuffix}`;
        if (faults.has('metadataAtOriginOnly') || (faults.has('noResourceMetadataParam') && !pathSpecific)) return json(404, { error: 'not_found' });
        return json(200, {
          resource: resourceUrl(),
          authorization_servers: [faults.has('issuerTrailingSlash') ? `${base}/` : base],
          ...(faults.has('scopesNotNamed') ? {} : { scopes_supported: ['mcp'] }),
          bearer_methods_supported: ['header'],
        });
      }
      if (
        auth &&
        req.method === 'GET' &&
        (url.pathname.startsWith('/.well-known/oauth-authorization-server') ||
          url.pathname.startsWith('/.well-known/openid-configuration'))
      ) {
        const meta: Record<string, unknown> = {
          issuer: issuer(),
          authorization_endpoint: faults.has('relativeEndpoints') ? '/authorize' : `${faults.has('authorizeOtherOrigin') ? base.replace('127.0.0.1', 'localhost') : base}/authorize`,
          token_endpoint: `${base}/token`,
          revocation_endpoint: `${base}/revoke`,
          response_types_supported: ['code'],
          grant_types_supported: faults.has('noRefreshToken')
            ? ['authorization_code']
            : ['authorization_code', 'refresh_token'],
          token_endpoint_auth_methods_supported: faults.has('cimdJwtOnly') ? ['private_key_jwt'] : faults.has('secretBasicOnly') ? ['client_secret_basic'] : ['none', 'client_secret_post'],
          scopes_supported: faults.has('scopesNotNamed') ? ['mcp', 'email', 'phone'] : ['mcp'],
        };
        if (!faults.has('noIssParam')) meta.authorization_response_iss_parameter_supported = true;
        if (!faults.has('noPkceAdvertised')) meta.code_challenge_methods_supported = ['S256'];
        if (!faults.has('noRegistration')) {
          meta.registration_endpoint = `${base}/register`;
          if (!faults.has('registrationClosed') && !faults.has('noCimd')) meta.client_id_metadata_document_supported = true;
        }
        return json(200, meta);
      }

      // --- Dynamic client registration ---
      if (auth && req.method === 'POST' && url.pathname === '/register') {
        if (faults.has('noRegistration')) return json(404, { error: 'not_found' });
        if (faults.has('registrationClosed')) return json(401, { error: 'invalid_client', error_description: 'invalid client credentials' });
        if (faults.has('registrationBroken')) return json(500, { error: 'server_error', error_description: 'database unavailable' });
        const b = (body ?? {}) as { redirect_uris?: string[]; token_endpoint_auth_method?: string };
        const wantsSecret = !!b.token_endpoint_auth_method && b.token_endpoint_auth_method !== 'none';
        if (faults.has(wantsSecret ? 'registersPublicOnly' : 'registersSecretOnly')) return json(400, { error: 'invalid_client_metadata', error_description: `token_endpoint_auth_method '${b.token_endpoint_auth_method}' is not supported` });
        const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
        if (uris.length === 0) return json(400, { error: 'invalid_redirect_uri', error_description: 'redirect_uris required' });
        const bad = uris.filter((u) => !redirectAllowed(u));
        if (bad.length) {
          return json(400, {
            error: 'invalid_redirect_uri',
            error_description: `redirect_uri not allowed: ${bad.join(', ')}`,
          });
        }
        const client_id = 'client_' + rand().slice(0, 12);
        const confidential = b.token_endpoint_auth_method && b.token_endpoint_auth_method !== 'none';
        const secret = confidential ? rand() : undefined;
        clients.set(client_id, { redirect_uris: uris, secret });
        return json(201, {
          ...b,
          client_id,
          ...(secret ? { client_secret: secret } : {}),
          token_endpoint_auth_method: confidential ? b.token_endpoint_auth_method : 'none',
          client_id_issued_at: Math.floor(Date.now() / 1000),
        });
      }

      // --- Authorization endpoint (auto-consent) ---
      if (auth && (req.method === 'GET' || req.method === 'POST') && url.pathname === '/authorize') {
        const p = Object.fromEntries(url.searchParams);
        const isCimd = /^https:\/\//.test(p.client_id ?? '');
        const client = clients.get(p.client_id ?? '');
        if (!client && !(isCimd && !faults.has('noRegistration'))) {
          if (faults.has('googleErrorPage')) {
            const packed = Buffer.from('\n\x0einvalid_client\x12\x1fThe OAuth client was not found.').toString('base64');
            res.writeHead(302, { location: `${base}/signin/oauth/error?authError=${encodeURIComponent(packed)}` });
            res.end();
            return finish(302, undefined, 'Google error page');
          }
          return json(400, { error: 'invalid_client', error_description: 'unknown client_id' });
        }
        if (faults.has('authorizeHtmlRedirectError') && p.redirect_uri !== 'https://app.example.com/oauth/callback') {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end('<html><head><title>Sign in</title></head><body><div class="logo">Example IdP</div><div class="error"><h2>Something went wrong</h2><p>Invalid parameter: redirect_uri is not registered for this application.</p></div></body></html>');
          return finish(200, undefined, 'HTML error page');
        }
        if (!p.redirect_uri || !redirectAllowed(p.redirect_uri) || (client && !client.redirect_uris.includes(p.redirect_uri))) {
          return json(400, { error: 'invalid_request', error_description: `redirect_uri not allowed: ${p.redirect_uri}` });
        }
        if (faults.has('signInPage') && p.approve !== '1') {
          res.writeHead(200, { 'content-type': 'text/html', ...(faults.has('consentCsp') ? { 'content-security-policy': "default-src 'none'; form-action 'self'" } : {}) });
          res.end('<html><body><h1>Sign in</h1><form><button name="approve" value="1">Allow</button></form></body></html>');
          return finish(200, undefined, 'consent page');
        }
        const back = new URL(p.redirect_uri);
        if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !p.code_challenge) {
          back.searchParams.set('error', 'invalid_request');
          back.searchParams.set('error_description', 'response_type=code and S256 PKCE are required');
        } else if (faults.has('scopesRefused') && p.scope && p.scope !== 'mcp') {
          back.searchParams.set('error', 'invalid_scope');
        } else {
          const code = rand();
          codes.set(code, { client_id: p.client_id, redirect_uri: p.redirect_uri, challenge: p.code_challenge, resource: p.resource });
          back.searchParams.set('code', code);
        }
        if (p.state) back.searchParams.set('state', p.state);
        if (!faults.has('noIssParam')) back.searchParams.set('iss', faults.has('issOtherProvider') ? 'https://accounts.google.com' : issuer());
        const status = faults.has('consentPost307') ? 307 : 302;
        res.writeHead(status, { location: back.toString() });
        res.end();
        return finish(status, { location: back.toString().replace(/code=[^&]+/, 'code=<redacted>') }, 'auto-consent');
      }

      // --- Token endpoint ---
      if (auth && req.method === 'POST' && url.pathname === '/token' && faults.has('tokenJsonOnly') && !String(req.headers['content-type']).includes('json')) {
        return json(400, { error: 'invalid_request', error_description: 'Content-Type is required. Allowed types: application/json' });
      }
      if (auth && req.method === 'POST' && url.pathname === '/token') {
        const issue = (client_id: string) => {
          const access_token = rand();
          accessTokens.add(access_token);
          const out: Record<string, unknown> = { access_token, token_type: 'Bearer', expires_in: 3600, scope: 'mcp' };
          if (!faults.has('noRefreshToken')) {
            const rt = rand();
            refreshTokens.set(rt, client_id);
            out.refresh_token = rt;
          }
          return out;
        };
        const basic = /^Basic (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
        const [basicId, basicSecret] = basic ? Buffer.from(basic, 'base64').toString().split(/:(.*)/s) : [];
        const clientId = basicId ?? form.client_id;
        const secret = clients.get(clientId ?? '')?.secret;
        if (faults.has('echoSecret')) return json(400, { error: 'invalid_request', error_description: `you sent ${raw} ${basic ?? ''} ${basicSecret ?? form.client_secret}` });
        if (secret && ((basicSecret ?? form.client_secret) !== secret || (faults.has('secretBasicOnly') && !basic))) {
          return json(401, { error: 'invalid_client', error_description: basicSecret ?? form.client_secret ? 'client authentication failed' : 'client_secret is missing.' });
        }
        const failing = form.grant_type === 'refresh_token' ? opts.refreshError : opts.tokenError;
        if (failing) return json(400, failing);
        if (form.grant_type === 'authorization_code') {
          const c = codes.get(form.code ?? '');
          if (!c) return json(400, { error: 'invalid_grant', error_description: 'unknown or used code' });
          codes.delete(form.code);
          const expect = b64url(createHash('sha256').update(form.code_verifier ?? '').digest());
          if (expect !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
          if (form.redirect_uri !== c.redirect_uri) return json(400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
          if (clientId !== c.client_id) return json(400, { error: 'invalid_client' });
          return json(200, issue(c.client_id), { 'cache-control': 'no-store' });
        }
        if (form.grant_type === 'refresh_token') {
          const cid = refreshTokens.get(form.refresh_token ?? '');
          if (!cid) return json(400, { error: 'invalid_grant', error_description: 'unknown refresh token' });
          if (faults.has('refreshNeedsSecret') && !form.client_secret) {
            return json(401, { error: 'invalid_client', error_description: 'client authentication required for refresh_token grant' });
          }
          refreshTokens.delete(form.refresh_token);
          if (faults.has('slowRefresh')) await new Promise((r) => setTimeout(r, 700));
          return json(200, issue(cid), { 'cache-control': 'no-store' });
        }
        return json(400, { error: 'unsupported_grant_type' });
      }

      if (auth && req.method === 'POST' && url.pathname === '/revoke') {
        accessTokens.delete(form.token);
        refreshTokens.delete(form.token);
        return json(200, {});
      }

      // --- Legacy HTTP+SSE transport (2024-11-05) ---
      if (faults.has('legacySseOnly') || faults.has('sseBehindSignIn')) {
        const token = /^Bearer (.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
        const open = !faults.has('sseBehindSignIn') || accessTokens.has(token);
        if (!open && ((req.method === 'GET' && url.pathname === mcpPath) || url.pathname === '/messages')) return json(401, { error: 'unauthorized' });
        if (faults.has('sseMessagesBlocked') && url.pathname === '/messages') return json(404, { error: 'not_found' });
        if (req.method === 'GET' && url.pathname === mcpPath) {
          const sid = rand().slice(0, 16);
          const to = `${faults.has('sseEndpointElsewhere') ? 'http://app.internal:3000' : ''}/messages?sessionId=${sid}`;
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
          res.write(`event: endpoint\ndata: ${to}\n\n`);
          sseSessions.set(sid, res);
          req.on('close', () => sseSessions.delete(sid));
          return finish(200, { event: 'endpoint', data: `/messages?sessionId=${sid}` }, 'legacy SSE stream opened');
        }
        if (req.method === 'POST' && url.pathname === '/messages') {
          const stream = sseSessions.get(url.searchParams.get('sessionId') ?? '');
          if (!stream) return json(404, { error: 'unknown session' });
          const reply = faults.has('toolsListHangs') && (body as JsonRpc).method === 'tools/list' ? undefined : mcpReply(body as JsonRpc);
          if (reply) stream.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
          res.writeHead(202);
          res.end('Accepted');
          return finish(202, reply);
        }
        if (url.pathname === mcpPath && !faults.has('sseBehindSignIn')) {
          res.writeHead(405, { allow: 'GET' });
          res.end();
          return finish(405);
        }
      }

      // --- Streamable HTTP MCP endpoint ---
      if (url.pathname === mcpPath || ((faults.has('resourceMismatch') || faults.has('redirectSameHost')) && url.pathname === mcpPath + '/')) {
        if (faults.has('plainJsonError')) return json(404, { error: 'not_found', error_description: 'The requested resource was not found' });
        if (faults.has('webPage') || faults.has('sseBehindSignIn')) {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end('<!DOCTYPE html><html><head><title>Example product</title></head><body>Welcome</body></html>');
          return finish(200, undefined, 'web page');
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST' });
          res.end();
          return finish(405);
        }
        if (faults.has('hostCheck421')) {
          res.writeHead(421, { 'content-type': 'text/plain' });
          res.end('Misdirected Request');
          return finish(421);
        }
        if (faults.has('hostCheck403')) return json(403, { jsonrpc: '2.0', error: { code: -32000, message: `Invalid Host: ${req.headers.host}` }, id: null });
        const msg = body as JsonRpc;
        const modern = req.headers['mcp-protocol-version'] === MODERN;
        const refuseLegacy = () =>
          json(400, {
            jsonrpc: '2.0',
            id: msg?.id ?? null,
            error: { code: -32022, message: 'Unsupported protocol version', data: { supported: [MODERN], requested: (msg?.params as { protocolVersion?: string })?.protocolVersion } },
          });
        if (faults.has('versionBeforeSignIn') && !modern) return refuseLegacy();
        const open = faults.has('discoverOpen') && modern && ['server/discover', 'tools/list'].includes(msg?.method ?? '');
        if (auth && !open && !(faults.has('signInAtToolsList') && (body as JsonRpc)?.method !== 'tools/list')) {
          const m = /^Bearer (.+)$/i.exec(String(req.headers.authorization ?? ''));
          if (!m || !accessTokens.has(m[1]) || faults.has('tokenRefusedAtMcp')) {
            const params = faults.has('noResourceMetadataParam') || faults.has('metadataAtOriginOnly')
              ? 'Bearer realm="mcp"'
              : `Bearer resource_metadata="${prmUrl()}"${faults.has('scopesNotNamed') ? '' : ', scope="mcp"'}`;
            const err = m ? ', error="invalid_token"' : '';
            return json(401, { error: m ? 'invalid_token' : 'unauthorized' }, { 'www-authenticate': params + err });
          }
        }
        if (auth && faults.has('blockAuthedMcp')) {
          res.writeHead(403, { 'content-type': 'text/html' });
          res.end('<html><body>Blocked by managed rules</body></html>');
          return finish(403, undefined, 'blocked by simulated WAF after sign-in');
        }
        if (faults.has('discoverSpoils')) {
          if (spoiled.has(req.socket)) {
            res.writeHead(400, { 'content-type': 'text/html', connection: 'close' });
            res.end('<html><body><h1>Bad Request</h1></body></html>');
            return finish(400, undefined, 'the unread body before it was taken for this request');
          }
          if (modern) spoiled.add(req.socket);
        }
        if (modern && (faults.has('discoverHtml400') || faults.has('discoverSpoils'))) {
          res.writeHead(400, { 'content-type': 'text/html' });
          res.end('<html><body><h1>Bad Request</h1></body></html>');
          return finish(400);
        }
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
          return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        }
        const rpcError = (status: number, code: number, message: string, data?: unknown) => json(status, { jsonrpc: '2.0', id: msg.id ?? null, error: { code, message, ...(data ? { data } : {}) } });
        const isDiscover = msg.method === 'server/discover';
        if (modern && isDiscover && faults.has('discover500')) return json(500, { error: 'Internal Server Error' });
        if (modern && isDiscover && faults.has('discoverHangs')) return finish(0, undefined, 'server/discover held open (fault: discoverHangs)');
        if (modern && faults.has('discoverLoops')) return rpcError(400, -32022, 'Unsupported protocol version', { supported: [MODERN], requested: MODERN });
        if (modern && (faults.has('legacyOnly') || (faults.has('discoverUntrue') && !isDiscover))) return rpcError(400, -32000, `Bad Request: Unsupported protocol version: ${MODERN} (supported versions: ${LEGACY.join(', ')})`);
        if (modern) {
          const meta = (msg.params?._meta ?? {}) as Record<string, unknown>;
          if (req.headers['mcp-method'] !== msg.method || meta['io.modelcontextprotocol/protocolVersion'] !== MODERN) return rpcError(400, -32020, 'Header mismatch: Mcp-Method and MCP-Protocol-Version must match the body');
          if (!meta['io.modelcontextprotocol/clientCapabilities']) return rpcError(400, -32602, 'Invalid params: the per-request _meta is missing clientCapabilities');
          if (msg.method === 'initialize' || (isDiscover && faults.has('discoverMissing'))) return rpcError(404, -32601, 'Method not found');
        } else if (faults.has('modernOnlyUnnamed')) {
          return rpcError(400, -32020, `MCP-Protocol-Version is required; supported: ${MODERN}`);
        } else if (faults.has('discoverMissing')) {
          return refuseLegacy();
        }
        if (faults.has('modernOnly200') && msg.method === 'initialize') {
          return json(200, { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32022, message: 'Unsupported protocol version', data: { supported: ['2026-07-28'] } } });
        }
        if (faults.has('modernOnly') && !modern) return refuseLegacy();
        if (msg.method === 'tools/list' && faults.has('toolsListHangs')) {
          // Hold the request open and never answer.
          finish(0, undefined, 'tools/list held open (fault: toolsListHangs)');
          req.socket.setTimeout(0);
          return;
        }
        if (msg.id === undefined) {
          res.writeHead(202);
          res.end();
          return finish(202);
        }
        if (msg.method === 'resources/templates/list' && faults.has('resourceTemplatesUnauthorized')) return json(401, { error: 'unauthorized' });
        const reply = mcpReply(msg, modern);
        if (modern && (reply as { error?: { code: number } }).error?.code === -32601) return json(404, reply);
        const headers: Record<string, string> = {};
        if (msg.method === 'initialize') {
          const sid = rand().slice(0, 20);
          sessions.add(sid);
          headers['mcp-session-id'] = sid;
        }
        if (msg.method === 'tools/list' && faults.has('toolsListForbidden')) return json(403, reply);
        if (faults.has('sseHoldOpen')) {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...headers });
          res.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
          req.socket.setTimeout(0);
          return finish(200, reply, 'SSE stream left open');
        }
        return json(200, reply, headers);
      }

      json(404, { error: 'not_found', path: url.pathname });
    } catch (e) {
      json(500, { error: 'server_error', error_description: String(e) });
    }
  });

  type JsonRpc = { jsonrpc: string; id?: string | number | null; method: string; params?: Record<string, unknown> };

  function capabilities(): Record<string, unknown> {
    const out: Record<string, unknown> = { tools: { listChanged: false } };
    if (faults.has('promptsAdvertisedNotHonoured')) out.prompts = {};
    if (faults.has('resourceTemplatesMissing') || faults.has('resourceTemplatesUnauthorized')) out.resources = {};
    return out;
  }

  function mcpReply(msg: JsonRpc, modern = false): unknown {
    if (msg.id === undefined) return undefined;
    const ok = (result: object) => ({
      jsonrpc: '2.0',
      id: msg.id,
      result: modern ? { resultType: 'complete', ...result, ...(msg.method === 'tools/call' ? {} : { ttlMs: 0, cacheScope: 'private' }), _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO } } : result,
    });
    const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
    switch (msg.method) {
      case 'initialize': {
        const requested = String((msg.params as { protocolVersion?: string })?.protocolVersion ?? '2025-11-25');
        return ok({ protocolVersion: LEGACY.includes(requested) ? requested : LEGACY[0], capabilities: capabilities(), serverInfo: SERVER_INFO });
      }
      case 'server/discover':
        return modern ? ok({ supportedVersions: [MODERN], capabilities: capabilities() }) : err(-32601, 'Method not found');
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: [...TOOLS, ...(faults.has('toolNotObject') ? [UNION_TOOL] : []), ...(faults.has('toolNoItems') ? [ARRAY_TOOL] : [])] });
      case 'tools/call': {
        const p = msg.params as { name?: string; arguments?: Record<string, unknown> };
        if (p?.name === 'echo') return ok({ content: [{ type: 'text', text: String(p.arguments?.text ?? '') }] });
        if (p?.name === 'add') return ok({ content: [{ type: 'text', text: String(Number(p.arguments?.a) + Number(p.arguments?.b)) }] });
        return err(-32602, `Unknown tool: ${p?.name}`);
      }
      case 'resources/list':
        if (faults.has('resourceTemplatesMissing') || faults.has('resourceTemplatesUnauthorized')) return ok({ resources: [] });
        return err(-32601, 'Method not found');
      default:
        return err(-32601, 'Method not found');
    }
  }

  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(opts.port ?? 0, opts.host ?? '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  base = opts.publicBase?.replace(/\/$/, '') ?? `http://${opts.host ?? '127.0.0.1'}:${addr.port}`;
  return {
    url: `${base}${pathSuffix || '/'}`,
    base,
    port: addr.port,
    log,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sseSessions.values()) s.end();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
