// Every issue thread a check cites. Each one was re-opened (public GitHub
// API, signed out) and its content confirmed on the date given.
// A test asserts that checks cite only URLs from this list.

export interface Source {
  url: string;
  what: string;
  confirmed: string; // date re-opened and read
}

const S = (url: string, what: string, confirmed = '2026-12-09'): Source => ({ url, what, confirmed });

export const SOURCES = {
  wafClaudeUser: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1320',
    'OAuth completes, then nothing reaches /mcp. Cause (reporter, 2026-11-19): AWS WAF Bot Control blocked User-Agent: Claude-User.',
  ),
  wafAfterSignIn: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1420',
    'Sign-in succeeds, then "refused Claude\'s request". Cause (reporter): Cloudflare managed rules let discovery through but blocked the authenticated MCP requests.',
    '2026-12-23',
  ),
  cloudBlocked: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1458',
    '"Couldn\'t reach the MCP server" with no request in the log. One affected server refused 10 of 10 Google Cloud regions and accepted 10 of 10 Amazon ones.',
    '2026-12-23',
  ),
  botChallenge: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1442',
    'Claude cannot connect although the handshake works from PowerShell. Checked on 2026-12-23, the server answered initialize with HTTP 200 and a LiteSpeed CAPTCHA page, to AWS, Hetzner and Google Cloud too. The reporter has not confirmed the cause.',
    '2026-12-23',
  ),
  wafMozilla: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1244',
    '"Couldn\'t check the server"; edge returns 403 to a bare Mozilla/5.0 user agent (later ruled out as that reporter\'s cause).',
  ),
  toolsListNeverSent: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1214',
    'initialize returns 200 but tools/list never succeeds; connector shows "Couldn\'t reach".',
  ),
  issuerMismatchCodex: S(
    'https://github.com/openai/codex/issues/40885',
    'Authorization server issuer mismatch: expected https://gitlab.com/api/v4/mcp, received https://gitlab.com.',
  ),
  issuerMismatchMeta: S(
    'https://github.com/openai/codex/issues/38944',
    "Meta's MCP metadata names an authorization server whose issuer differs; Codex rejects it.",
  ),
  loopbackHost: S(
    'https://github.com/anthropics/claude-code/issues/91846',
    'localhost breaks Atlassian/Azure/Okta allowlists, 127.0.0.1 breaks Salesforce/Slack.',
  ),
  noRefresh: S(
    'https://github.com/anthropics/claude-code/issues/65036',
    'Daily "Connection expired"; comments include a refresh grant that demanded a client secret from a public client.',
  ),
  refreshDaily: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1237',
    'Custom connector prompts "Reconnect" daily as access tokens expire.',
  ),
  pathSpecificPrm: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1212',
    '401 without resource_metadata; Claude falls back to <host>/authorize (404). No registration_endpoint, no CIMD.',
  ),
  forcedSignIn: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/713',
    'An open MCP server, and Claude demands the sign-in of another server on the same origin.',
  ),
  cannotRegister: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/705',
    '"Couldn\'t register with <server>\'s sign-in service ... or add an OAuth Client ID".',
  ),
  legacySse: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/981',
    'Legacy SSE server: Claude opens the stream, closes it, never posts the handshake.',
  ),
  wrongPath: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/426',
    '"Couldn\'t register": the address was entered without /mcp and answered 404. Found by a collaborator in the trace.',
    '2026-12-24',
  ),
  asleep: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/475',
    '"Couldn\'t reach the MCP server": a free Render instance was asleep and did not answer in time. Found by a collaborator in the trace.',
    '2026-12-24',
  ),
  capabilityNotHonoured: S(
    'https://github.com/tableau/tableau-mcp/issues/1326',
    'Server advertises prompts but prompts/list returns -32601; the client marks the whole server as failed.',
  ),
  resourceTrailingSlash: S(
    'https://github.com/anthropics/claude-code/issues/52871',
    'resource parameter differs by a trailing slash; Entra rejects with AADSTS9010010.',
  ),
  resourceOriginOnly: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1407',
    'Metadata says resource is the origin, the connector URL has a path. Claude read it and sign-in went as far as an authorization code; the token exchange then failed, cause not confirmed.',
    '2026-12-23',
  ),
  hardcodedAuthorize: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/962',
    'Sign-in opens <host>/authorize instead of the advertised authorization_endpoint (404).',
  ),
  port443: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1319',
    'On port 8443 no packet arrives from Claude; the same server works on 443. A collaborator: custom connectors only reach servers on port 443.',
    '2026-12-23',
  ),
  port443SignIn: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1155',
    'MCP server and authorization server on port 8443. A collaborator: claude.ai connects to both on port 443 only.',
    '2026-12-23',
  ),
  quickTunnel: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1231',
    'Sign-in completes, then no request with the token arrives, on every trycloudflare.com address tried. The same server worked on its own domain.',
    '2026-12-23',
  ),
  allScopes: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1399',
    'No scopes_supported in the resource metadata: Claude requested every scope the authorization server lists, which answered invalid_scope. Listing the right scopes fixed it.',
    '2026-12-23',
  ),
  allScopesKeycloak: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1084',
    'The same with Keycloak: no scope in the 401 or the resource metadata, then invalid_scope before any sign-in page.',
    '2026-12-23',
  ),
  mcpAsHttpx: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1385',
    'Server log: Claude sends initialize to the MCP endpoint as python-httpx/0.28.1.',
    '2026-12-23',
  ),
  codexOrigin: S(
    'https://github.com/openai/codex/issues/52997',
    'X Ads and Ahrefs: Codex refuses to sign in because the authorization endpoint is on another origin than the issuer.',
    '2026-12-23',
  ),
  codexOriginWebull: S(
    'https://github.com/openai/codex/issues/61229',
    'Webull: the same refusal, in the desktop app.',
    '2026-12-23',
  ),
  probeSpoilsConnection: S(
    'https://github.com/anthropics/claude-code/issues/116260',
    'A server refuses server/discover with HTTP 400, and Claude Code then gets a 400 for initialize too. Repeated on 2026-12-24: only the next request on the same connection fails, and only when the refused request had a body.',
    '2026-12-24',
  ),
  issInCallback: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1154',
    'The sign-in server passed Claude\'s callback to Google, so the answer came with Google\'s iss. A collaborator: Claude compares it with the metadata issuer and stops before the token request. The reporter confirmed it.',
    '2026-12-24',
  ),
  callbackPosted: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/250',
    'Next.js answered the consent form with 307, so the browser repeated the POST at Claude\'s callback: "Method Not Allowed". 302 fixed it.',
    '2026-12-24',
  ),
  consentCsp: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/815',
    'The consent page sent form-action \'self\', so the browser dropped the redirect to Claude without a message. Adding https://claude.ai fixed it.',
    '2026-12-24',
  ),
  asPathMetadata: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1301',
    'Authorization server issuer has a path; client stops after metadata fetch.',
  ),
  ipv4Only: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1121',
    'A host with only an AAAA record fails with "Couldn\'t reach the MCP server"; claude.ai egress is IPv4-only.',
  ),
  tokenContentType: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/176',
    'Token exchange fails because the server accepts only JSON; Claude sends application/x-www-form-urlencoded (RFC 6749).',
  ),
  entraNoSecret: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1000',
    'AADSTS7000218 at the token exchange: the callback was registered under Web in Entra and no client secret was entered. Entering it fixed it (reporter).',
    '2026-12-24',
  ),
  entraPlatform: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/894',
    'The callback was registered as SPA, then as Web without a secret. Neither works; "Mobile and desktop applications" does (reporter).',
    '2026-12-24',
  ),
  entraRefreshScope: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1344',
    'AADSTS90009 on refresh: client and API share one Entra app registration, and Claude sends resource but no scope. Adding scope at the token endpoint fixed it.',
    '2026-12-24',
  ),
  githubNoSecret: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1134',
    'A client ID was entered without a secret. A collaborator: GitHub gives a code, then no token without the secret.',
    '2026-12-24',
  ),
  claudeSecretPost: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/667',
    'Server log of a typed client ID and secret: Claude sends client_secret_post although only client_secret_basic is listed. Still open.',
    '2026-12-24',
  ),
  salesforceJwt: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1093',
    'Sign-in works, then 401 to the first request with the token. A collaborator: Salesforce MCP servers expect JWT-based access tokens, and the app issues opaque ones.',
    '2026-12-24',
  ),
  salesforceJwtSetting: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/626',
    'The same failure. A collaborator names the setting: "Issue JSON Web Token (JWT)-based access tokens for named users" in the External Client App.',
    '2026-12-24',
  ),
  salesforceClosed: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1114',
    'Claude tries to register with a Salesforce sandbox, which answers 401 invalid_client. A collaborator: Salesforce has no open registration, enter the Consumer Key as client ID.',
    '2026-12-24',
  ),
  methodRefused: S(
    'https://github.com/anthropics/claude-ai-mcp/issues/1043',
    'The sign-in server lists client_secret_post and registers public clients only. A collaborator, from the trace: Claude registered with that method because it is listed, and was refused.',
    '2026-12-24',
  ),
  methodRefusedToo: S(
    'https://github.com/memroot/plugins/issues/15',
    'The same with claude.ai: 400 for client_secret_post, 201 for none. The operator took the secret methods out of the metadata, and says that Claude then connects.',
    '2026-12-24',
  ),
  googleAgentClient: S(
    'https://github.com/anthropics/claude-code/issues/112640',
    'Google\'s MCP servers answer 401 invalid_token after a good sign-in. "Use this client for an AI-powered agent" fixed it for two people, one of them on claude.ai.',
    '2026-12-24',
  ),
  toolsWithErrorStatus: S(
    'https://github.com/anthropics/claude-code/issues/112072',
    'Google answers HTTP 403 with a whole tools/list result while the MCP API is not enabled. Claude Code throws the list away. Enabling the APIs and joining the preview fixed it (reporter).',
    '2026-12-24',
  ),
  schemaNotObject: S(
    'https://github.com/anthropics/claude-code/issues/88049',
    'One tool with anyOf and no type at the top level hid all 123 tools; adding "type": "object" brought them back. A collaborator: since 2.1.341 only that tool is left out.',
    '2026-12-24',
  ),
  schemaPythonClient: S(
    'https://github.com/modelcontextprotocol/python-sdk/issues/4149',
    'list_tools() of the Python SDK 2 fails for the whole server when one inputSchema has another type than object. Repeated by two others.',
    '2026-12-24',
  ),
  schemaNoItems: S(
    'https://github.com/microsoft/vscode/issues/325618',
    'One array parameter without items stops Copilot chat with "tool parameters array type must have items", seen with Dataverse and Kit. Milder since VS Code 1.148 (member).',
    '2026-12-24',
  ),
} as const satisfies Record<string, Source>;

/** The issue threads behind each step, cited when a finding names none of its own. */
export const STEP_SOURCES: Record<string, SourceKey[]> = {
  reach: ['ipv4Only', 'port443'],
  network: ['cloudBlocked'],
  firewall: ['wafClaudeUser', 'wafMozilla'],
  transport: ['legacySse', 'probeSpoilsConnection'],
  'auth.challenge': ['pathSpecificPrm'],
  'auth.resource': ['resourceTrailingSlash', 'pathSpecificPrm'],
  'auth.server': ['issuerMismatchCodex', 'asPathMetadata'],
  register: ['cannotRegister', 'pathSpecificPrm'],
  redirect: ['loopbackHost'],
  authorize: ['hardcodedAuthorize'],
  token: ['tokenContentType'],
  refresh: ['noRefresh', 'refreshDaily'],
  initialize: ['wafClaudeUser', 'wafAfterSignIn'],
  'tools.list': ['toolsListNeverSent'],
  capabilities: ['capabilityNotHonoured'],
};

export type SourceKey = keyof typeof SOURCES;

export const DOCS = {
  claudeAuth: 'https://claude.com/docs/connectors/building/authentication',
  claudeTroubleshooting: 'https://claude.com/docs/connectors/building/troubleshooting',
  claudeLazyAuth: 'https://claude.com/docs/connectors/building/lazy-authentication',
  claudeAddUnlisted: 'https://claude.com/docs/connectors/custom/add-unlisted',
  claudeVersions: 'https://claude.com/docs/connectors/building/elicitation',
  claudeCodeMcp: 'https://code.claude.com/docs/en/mcp',
  cursorModern: 'https://forum.cursor.com/t/172536',
  claudeIps: 'https://platform.claude.com/docs/en/api/ip-addresses',
  chatgptAuth: 'https://developers.openai.com/plugins/build/auth',
  chatgptServer: 'https://developers.openai.com/plugins/build/mcp-server',
  cursorMcp: 'https://docs.grok.com/build/agents-window/mcp',
  vscodeMcp: 'https://code.visualstudio.com/api/extension-guides/ai/mcp',
  codexMcp: 'https://learn.chatgpt.com/docs/extend/mcp',
  codexIssuerBinding: 'https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/rmcp-client/src/oauth/issuer_binding.rs',
  quickTunnels: 'https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/',
  specAuth: 'https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization',
  specTransport: 'https://modelcontextprotocol.io/specification/2025-11-25/basic/transports',
  specOldTransport: 'https://modelcontextprotocol.io/specification/2024-11-05/basic/transports',
  specModernTransport: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http',
  specVersioning: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning',
  specTools: 'https://modelcontextprotocol.io/specification/2025-11-25/server/tools',
  googleWorkspaceMcp: 'https://developers.google.com/workspace/guides/configure-mcp-servers',
  rfc9728: 'https://www.rfc-editor.org/rfc/rfc9728',
  rfc8414: 'https://www.rfc-editor.org/rfc/rfc8414',
  rfc9207: 'https://www.rfc-editor.org/rfc/rfc9207',
  formAction: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action',
  rfc8252: 'https://www.rfc-editor.org/rfc/rfc8252#section-7.3',
  rfc6749Errors: 'https://www.rfc-editor.org/rfc/rfc6749#section-5.2',
  rfc7591: 'https://www.rfc-editor.org/rfc/rfc7591#section-3',
  entraCodes: 'https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes',
  entraFlow: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow',
  entraRedirect: 'https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-redirect-uri',
  entraMcp: 'https://learn.microsoft.com/en-us/entra/agent-id/secure-mcp-server-with-entra-id',
  salesforceApp: 'https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/create-external-client-app.html',
} as const;
