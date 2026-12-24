// The fixture set: each entry reproduces one real failure from the
// research, and names the step check mode must report as failing.
import type { Fault } from '../src/probe/server.ts';
import type { StepId } from '../src/check/run.ts';
import type { HostId } from '../src/hosts.ts';

export interface Fixture {
  name: string;
  faults: Fault[];
  auth?: boolean;
  host: HostId;
  expectFail: StepId | null; // null = must report clean
  source: string;
  required?: boolean; // one of the eight failures the definition of done names
  mcpPath?: string;
  /** Enter the URL as the bare origin (no trailing slash), as users type it. */
  enterBareOrigin?: boolean;
  /** For a clean fixture: the steps allowed (and required) to warn. */
  expectWarn?: StepId[];
  /** The failing or warning finding's summary must match. */
  expectText?: RegExp;
  /** The run must stop at this step without failing. */
  expectStop?: StepId;
  /** Fail if the run takes longer than this. */
  maxMs?: number;
}

export const FIXTURES: Fixture[] = [
  { name: 'healthy server with OAuth (reference)', faults: [], host: 'claude', expectFail: null, source: '-' },
  { name: 'healthy authless server (reference)', faults: [], auth: false, host: 'claude', expectFail: null, source: '-' },
  {
    name: 'firewall blocks the host user agent (Claude-User)',
    faults: ['blockHostUserAgent'],
    host: 'claude',
    expectFail: 'firewall',
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1320',
    required: true,
  },
  {
    name: 'a LiteSpeed CAPTCHA page answers with 200',
    faults: ['botChallenge'],
    host: 'claude',
    expectFail: 'firewall',
    expectText: /LiteSpeed/,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1442',
  },
  {
    name: 'a CAPTCHA page, for a host with no user agent to compare',
    faults: ['botChallenge'],
    host: 'cursor',
    expectFail: 'transport',
    expectText: /LiteSpeed/,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1442',
  },
  {
    name: 'a Cloudflare challenge on the sign-in metadata only',
    faults: ['botChallengeMetadata'],
    host: 'claude',
    expectFail: 'auth.server',
    expectText: /Cloudflare/,
    source: '-',
  },
  {
    name: 'issuer mismatch between authorization_servers and metadata',
    faults: ['issuerMismatch'],
    host: 'codex',
    expectFail: 'auth.server',
    source: 'https://github.com/openai/codex/issues/38944',
    required: true,
  },
  {
    name: 'no refresh token issued',
    faults: ['noRefreshToken'],
    host: 'claude',
    expectFail: 'refresh',
    source: 'https://github.com/anthropics/claude-code/issues/65036',
    required: true,
  },
  {
    name: 'redirect host not allowlisted (only 127.0.0.1; Claude Code sends localhost)',
    faults: ['redirectLoopbackIpOnly'],
    host: 'claude-code',
    expectFail: 'redirect',
    source: 'https://github.com/anthropics/claude-code/issues/91846',
    required: true,
  },
  {
    name: 'redirect not allowlisted (claude.ai callback missing)',
    faults: ['redirectNotAllowlisted'],
    host: 'claude',
    expectFail: 'redirect',
    source: 'https://github.com/anthropics/claude-code/issues/91846',
  },
  {
    name: 'redirect not allowlisted, host registers by DCR (Cursor)',
    faults: ['redirectNotAllowlisted'],
    host: 'cursor',
    expectFail: 'redirect',
    source: 'https://github.com/anthropics/claude-code/issues/91846',
  },
  {
    name: 'initialize succeeds but tools/list never answers',
    faults: ['toolsListHangs'],
    host: 'claude',
    expectFail: 'tools.list',
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1214',
    required: true,
  },
  {
    name: 'dynamic registration missing (no registration_endpoint, no CIMD)',
    faults: ['noRegistration'],
    host: 'claude',
    expectFail: 'register',
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/705',
    required: true,
  },
  {
    name: 'wrong transport (legacy HTTP+SSE only)',
    faults: ['legacySseOnly'],
    auth: false,
    host: 'claude',
    expectFail: 'transport',
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/981',
    required: true,
  },
  {
    name: 'capability advertised but not honoured (prompts)',
    faults: ['promptsAdvertisedNotHonoured'],
    host: 'claude',
    expectFail: 'capabilities',
    source: 'https://github.com/tableau/tableau-mcp/issues/1326',
    required: true,
  },
  {
    name: 'refresh grant demands a secret from a public client',
    faults: ['refreshNeedsSecret'],
    host: 'claude',
    expectFail: 'refresh',
    source: 'https://github.com/anthropics/claude-code/issues/65036',
  },
  {
    name: 'resource in metadata differs by a trailing slash',
    faults: ['resourceMismatch'],
    host: 'claude',
    expectFail: null,
    expectWarn: ['auth.resource'],
    source: 'https://github.com/anthropics/claude-code/issues/52871',
  },
  {
    name: 'server speaks only the 2026-07-28 revision',
    faults: ['modernOnly'],
    auth: false,
    host: 'claude',
    expectFail: 'transport',
    source: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning',
  },
  {
    name: 'PKCE S256 not advertised',
    faults: ['noPkceAdvertised'],
    host: 'chatgpt',
    expectFail: 'auth.server',
    source: 'https://developers.openai.com/plugins/build/auth',
  },
  {
    name: 'MCP URL redirects to another host',
    faults: ['redirectToOtherHost'],
    host: 'claude',
    expectFail: 'reach',
    source: 'https://claude.com/docs/connectors/building/troubleshooting',
  },
  {
    name: 'token endpoint accepts only JSON',
    faults: ['tokenJsonOnly'],
    host: 'claude',
    expectFail: 'token',
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/176',
  },
  // Added after the independent review (false positives and wrong steps).
  { name: 'healthy server at the root URL', faults: [], mcpPath: '/', enterBareOrigin: true, host: 'claude', expectFail: null, source: '-' },
  {
    name: 'PKCE field absent from metadata (Entra-style), Claude',
    faults: ['noPkceAdvertised'],
    host: 'claude',
    expectFail: null,
    expectWarn: ['auth.server'],
    source: 'https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration',
  },
  { name: 'issuer differs only by a trailing slash (accepted by the official SDKs)', faults: ['issuerTrailingSlash'], host: 'claude', expectFail: null, expectWarn: ['auth.server'], source: '-' },
  { name: 'healthy server that leaves SSE streams open', faults: ['sseHoldOpen'], auth: false, host: 'claude', expectFail: null, source: '-', maxMs: 3000 },
  {
    name: 'same-host redirect /mcp -> /mcp/',
    faults: ['redirectSameHost'],
    host: 'claude',
    expectFail: null,
    expectWarn: ['reach'],
    source: 'https://claude.com/docs/connectors/building/troubleshooting',
  },
  {
    name: 'advertises resources but not resources/templates/list',
    faults: ['resourceTemplatesMissing'],
    auth: false,
    host: 'claude',
    expectFail: null,
    expectWarn: ['capabilities'],
    source: 'https://github.com/tableau/tableau-mcp/issues/1326',
  },
  {
    name: 'resource_metadata pointer returns 404',
    faults: ['brokenResourceMetadataPointer'],
    host: 'claude',
    expectFail: 'auth.resource',
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1212',
  },
  {
    name: 'registration endpoint errors (not a redirect problem)',
    faults: ['registrationBroken'],
    host: 'cursor',
    expectFail: 'register',
    expectText: /registration/i,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/705',
  },
  {
    name: 'IdP shows a 200 HTML error page for the redirect URI',
    faults: ['authorizeHtmlRedirectError'],
    host: 'claude',
    expectFail: 'redirect',
    source: 'https://github.com/anthropics/claude-code/issues/91846',
  },
  {
    name: 'WAF blocks the host user agent on the authorization server only',
    faults: ['blockOAuthUserAgent'],
    host: 'claude',
    expectFail: 'auth.server',
    expectText: /firewall|user agent/i,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1320',
  },
  {
    name: 'modern-only server rejects initialize with HTTP 200 and -32022',
    faults: ['modernOnly200'],
    auth: false,
    host: 'claude',
    expectFail: 'transport',
    expectText: /protocol version/i,
    source: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning',
  },
  // Added after checking about 150 public servers (DECISIONS.md, entry 26).
  {
    name: 'resource is the origin, without the MCP path',
    faults: ['resourceOriginOnly'],
    host: 'claude',
    expectFail: null,
    expectWarn: ['auth.resource'],
    expectText: /shorter path/,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1407',
  },
  { name: 'resource names a different server', faults: ['resourceOtherHost'], host: 'claude', expectFail: 'auth.resource', source: '-' },
  { name: 'resource names a different server, SDK-based host', faults: ['resourceOtherHost'], host: 'cursor', expectFail: 'auth.resource', source: '-' },
  {
    name: 'no resource metadata, but sign-in metadata at the MCP origin',
    faults: ['metadataAtOriginOnly'],
    host: 'claude',
    expectFail: null,
    expectWarn: ['auth.challenge', 'auth.resource', 'auth.server'], // the last one: no scopes named
    source: 'https://claude.com/docs/connectors/building/troubleshooting',
  },
  { name: 'initialize is open, sign-in starts at tools/list', faults: ['signInAtToolsList'], host: 'claude', expectFail: null, source: 'https://claude.com/docs/connectors/building/lazy-authentication' },
  {
    name: 'a JSON error that is not JSON-RPC',
    faults: ['plainJsonError'],
    host: 'claude',
    expectFail: 'transport',
    expectText: /got HTTP 404/,
    source: '-',
  },
  { name: 'the URL is a web page', faults: ['webPage'], host: 'claude', expectFail: 'transport', expectText: /web page/, source: '-' },
  {
    name: 'legacy SSE server behind sign-in, URL ending in /sse',
    faults: ['sseBehindSignIn'],
    mcpPath: '/sse',
    host: 'claude',
    expectFail: null,
    expectStop: 'transport',
    expectText: /Legacy HTTP\+SSE/,
    source: 'https://claude.com/docs/connectors/custom/add-unlisted',
  },
  {
    name: 'resources/templates/list answers 401 with a plain JSON error',
    faults: ['resourceTemplatesUnauthorized'],
    auth: false,
    host: 'claude',
    expectFail: null,
    expectWarn: ['capabilities'],
    expectText: /HTTP 401/,
    source: 'https://github.com/tableau/tableau-mcp/issues/1326',
  },
  // Added after comparing the host profiles with docs and host source code (DECISIONS.md, entry 27).
  {
    name: 'WAF blocks python-httpx on the MCP endpoint only',
    faults: ['blockHttpxPost'],
    host: 'claude',
    expectFail: 'firewall',
    expectText: /python-httpx/,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1385',
  },
  {
    name: 'no scopes named, and the authorization server refuses the full list',
    faults: ['scopesNotNamed', 'scopesRefused'],
    host: 'claude',
    expectFail: 'authorize',
    expectText: /refuses the scopes/,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1399',
  },
  {
    name: 'no scopes named, and the authorization server grants the full list',
    faults: ['scopesNotNamed'],
    host: 'claude',
    expectFail: null,
    expectWarn: ['auth.server'],
    expectText: /names scopes/,
    source: 'https://github.com/anthropics/claude-ai-mcp/issues/1399',
  },
  { name: 'no scopes named, for a host that then asks for none', faults: ['scopesNotNamed', 'scopesRefused'], host: 'claude-code', expectFail: null, source: '-' },
  {
    name: 'sign-in page on another origin than the issuer, no iss support',
    faults: ['authorizeOtherOrigin', 'noIssParam'],
    host: 'codex',
    expectFail: 'auth.server',
    expectText: /another origin/,
    source: 'https://github.com/openai/codex/issues/52997',
  },
  { name: 'sign-in page on another origin, with iss support', faults: ['authorizeOtherOrigin'], host: 'codex', expectFail: null, source: '-' },
  { name: 'sign-in page on another origin, for a host without that rule', faults: ['authorizeOtherOrigin', 'noIssParam'], host: 'claude', expectFail: null, source: '-' },
  { name: 'token endpoint takes only private_key_jwt', faults: ['cimdJwtOnly'], host: 'chatgpt', expectFail: null, expectStop: 'token', source: 'https://developers.openai.com/plugins/build/auth' },
  { name: 'endpoints without a hostname in the metadata', faults: ['relativeEndpoints'], host: 'codex', expectFail: 'auth.server', expectText: /incomplete address for authorization_endpoint/, source: '-' },
];
