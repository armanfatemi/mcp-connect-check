// Host profiles: what each host sends when it connects to a remote MCP
// server. Every value comes from the host's documentation or source code (see
// `docs`) unless listed in `inferred`, which names where it comes from instead.
import { createHash } from 'node:crypto';

export type HostId = 'claude' | 'claude-code' | 'chatgpt' | 'cursor' | 'vscode' | 'codex';

export interface HostProfile {
  id: HostId;
  name: string;
  /** Short name for sentences. */
  short: string;
  /** Requests come from the host's servers (true) or the user's machine (false). */
  hosted: boolean;
  /** User-Agent on MCP requests, if known. */
  mcpUserAgent?: string;
  /** User-Agent on OAuth discovery/registration/token requests, if known. */
  oauthUserAgent?: string;
  /** Redirect URIs the host registers or uses. `{port}` means any loopback port. */
  redirectUris: string[];
  /** Client ID metadata document URL (CIMD), if the host has one. */
  cimdClientId?: string;
  /** Used instead of the two above when the AS does not identify itself in its answers (RFC 9207). See `callbackFor`. */
  perServer?: { redirectUri: string; cimdClientId: string };
  /** Uses CIMD only if the AS lists one of these in token_endpoint_auth_methods_supported. Not set: no such rule. */
  cimdAuth?: string[];
  /** The version in the `initialize` it sends. */
  protocolVersion: string;
  clientInfo: { name: string; version: string };
  legacySse: 'by-url-suffix' | 'fallback' | 'yes' | 'no' | 'unknown';
  /** How long the host waits for the OAuth endpoints, ms. */
  oauthTimeoutMs?: number;
  /** The same for a token refresh. */
  refreshTimeoutMs?: number;
  /** Where the host publishes the addresses it connects from, when they are too many to list. */
  egressUrl?: string;
  docs: string[];
  /** Date these values were last compared with `docs`. */
  lastChecked: string;
  /** Facts that are not documented, and where they were taken from. */
  inferred: Record<string, string>;
}

/** Anthropic's outbound ranges, from platform.claude.com/docs/en/api/ip-addresses (read 2026-12-23). */
export const ANTHROPIC_EGRESS = '160.79.104.0/21 and 153.61.208.0/20';

export const HOSTS: Record<HostId, HostProfile> = {
  claude: {
    id: 'claude',
    name: 'Claude custom connector (claude.ai, Desktop, mobile, Cowork)',
    short: 'Claude',
    hosted: true,
    mcpUserAgent: 'Claude-User',
    oauthUserAgent: 'python-httpx/0.28.1',
    redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
    cimdClientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    cimdAuth: ['none'],
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'Anthropic', version: '1.0.0' },
    legacySse: 'by-url-suffix',
    oauthTimeoutMs: 10_000,
    refreshTimeoutMs: 30_000,
    docs: [
      'https://claude.com/docs/connectors/building/authentication',
      'https://claude.com/docs/connectors/building/testing',
      'https://claude.com/docs/connectors/building/troubleshooting',
      'https://claude.com/docs/connectors/custom/add-unlisted',
      'https://claude.ai/oauth/mcp-oauth-client-metadata',
    ],
    lastChecked: '2026-12-23',
    inferred: {
      mcpUserAgent: 'https://github.com/anthropics/claude-ai-mcp/issues/1320',
      oauthUserAgent: 'https://github.com/anthropics/claude-ai-mcp/issues/1320',
      protocolVersion: 'https://github.com/anthropics/claude-ai-mcp/issues/1214',
    },
  },
  'claude-code': {
    id: 'claude-code',
    name: 'Claude Code (direct HTTP server, not a claude.ai connector)',
    short: 'Claude Code',
    hosted: false,
    redirectUris: ['http://localhost:{port}/callback'],
    cimdClientId: 'https://claude.ai/oauth/claude-code-client-metadata',
    cimdAuth: ['none'],
    // From v2.1.323 it asks for 2026-07-28 first, and sends this to servers that do not support that.
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'claude-code', version: '2.1.358' },
    legacySse: 'yes',
    docs: [
      'https://claude.com/docs/connectors/building/authentication',
      'https://claude.com/docs/connectors/building/testing',
      'https://code.claude.com/docs/en/mcp',
    ],
    lastChecked: '2026-12-23',
    inferred: {
      protocolVersion: 'https://github.com/anthropics/claude-ai-mcp/issues/1214',
    },
  },
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT (apps and connectors)',
    short: 'ChatGPT',
    hosted: true,
    redirectUris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    cimdClientId: 'https://chatgpt.com/oauth/client.json',
    perServer: { redirectUri: 'https://chatgpt.com/connector/oauth/{callback_id}', cimdClientId: 'https://chatgpt.com/oauth/{callback_id}/client.json' },
    cimdAuth: ['none', 'private_key_jwt'],
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'openai-mcp', version: '1.0.0' },
    legacySse: 'no',
    egressUrl: 'https://openai.com/chatgpt-connectors.json',
    docs: [
      'https://developers.openai.com/plugins/build/auth',
      'https://developers.openai.com/plugins/build/mcp-server',
      'https://developers.openai.com/plugins/deploy/troubleshooting',
      'https://developers.openai.com/api/docs/guides/ip-addresses',
    ],
    lastChecked: '2026-12-23',
    inferred: {
      clientInfo: 'not documented; placeholder value',
      protocolVersion: 'not documented; assumed 2025-11-25',
    },
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor desktop app',
    short: 'Cursor',
    hosted: false,
    redirectUris: ['http://localhost:8787/callback', 'https://www.cursor.com/agents/mcp/oauth/callback'],
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'cursor-vscode', version: '1.0.0' },
    legacySse: 'yes',
    docs: ['https://docs.grok.com/build/agents-window/mcp'], // cursor.com/docs/mcp redirects here
    lastChecked: '2026-12-23',
    inferred: {
      clientInfo: 'not documented; placeholder value',
      protocolVersion: 'not documented; assumed 2025-11-25',
    },
  },
  vscode: {
    id: 'vscode',
    name: 'VS Code (GitHub Copilot agent mode)',
    short: 'VS Code',
    hosted: false,
    redirectUris: ['http://127.0.0.1:33418/', 'https://vscode.dev/redirect'],
    cimdClientId: 'https://vscode.dev/oauth/client-metadata.json',
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'Visual Studio Code', version: '1.151.1' },
    legacySse: 'fallback',
    docs: [
      'https://code.visualstudio.com/api/extension-guides/ai/mcp',
      'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
      'https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/mcp/common/mcpServerRequestHandler.ts',
      'https://github.com/microsoft/vscode/blob/main/src/vs/workbench/api/browser/mainThreadAuthentication.ts',
    ],
    lastChecked: '2026-12-23',
    inferred: {},
  },
  codex: {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    short: 'Codex',
    hosted: false,
    redirectUris: ['http://127.0.0.1:{port}/callback'],
    cimdClientId: 'https://chatgpt.com/oauth/codex/client.json',
    perServer: { redirectUri: 'http://127.0.0.1:{port}/callback/{callback_id}', cimdClientId: 'https://chatgpt.com/oauth/codex/{callback_id}/client.json' },
    cimdAuth: ['none'],
    protocolVersion: '2025-06-18', // 2026-07-28 is behind a feature flag that is off by default
    clientInfo: { name: 'codex-mcp-client', version: '0.180.0' },
    legacySse: 'no',
    oauthTimeoutMs: 30_000,
    refreshTimeoutMs: 45_000,
    docs: [
      'https://learn.chatgpt.com/docs/extend/mcp',
      'https://github.com/openai/codex/tree/rust-v0.180.0/codex-rs/rmcp-client/src',
      'https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/codex-mcp/src/rmcp_client.rs',
    ],
    lastChecked: '2026-12-23',
    inferred: {},
  },
};

/** Expand `{port}` to a concrete port for a registration attempt. */
export function concreteRedirect(uri: string, port = 3118): string {
  return uri.replace('{port}', String(port));
}

/** The loopback redirect variants worth trying for a loopback redirect URI. */
export function loopbackVariants(uri: string): string[] {
  const u = new URL(concreteRedirect(uri));
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return [u.toString()];
  const a = new URL(u);
  a.hostname = 'localhost';
  const b = new URL(u);
  b.hostname = '127.0.0.1';
  return [a.toString(), b.toString()];
}

/** ChatGPT shows the real ID on the server's management page. Its metadata documents exist for any ID. */
const MADE_UP_ID = 'mcp-connect-check';

export interface Callback {
  redirectUri: string;
  cimdClientId?: string;
  /** The redirect URI to show to people: without a made-up ID. */
  shown: string;
  madeUpId: boolean;
}

/** The callback and client document a host uses with this server. `listed` is the issuer named by the resource metadata. */
export function callbackFor(host: HostProfile, serverUrl: string, as: Record<string, unknown> = {}, listed?: string): Callback {
  const { perServer } = host;
  // ChatGPT also asks for the issuer to be written the same way in both documents.
  const issuerBound = as.authorization_response_iss_parameter_supported === true && typeof as.issuer === 'string' && (host.id !== 'chatgpt' || as.issuer === listed);
  if (!perServer || issuerBound) {
    const redirectUri = concreteRedirect(host.redirectUris[0]);
    return { redirectUri, cimdClientId: host.cimdClientId, shown: redirectUri, madeUpId: false };
  }
  const madeUpId = host.id === 'chatgpt';
  const id = madeUpId ? MADE_UP_ID : codexCallbackId(serverUrl);
  const redirectUri = concreteRedirect(perServer.redirectUri);
  return {
    redirectUri: redirectUri.replace('{callback_id}', id),
    cimdClientId: perServer.cimdClientId.replace('{callback_id}', id),
    shown: madeUpId ? redirectUri : redirectUri.replace('{callback_id}', id),
    madeUpId,
  };
}

/** From codex-rs/rmcp-client/src/oauth_callback.rs. */
export function codexCallbackId(serverUrl: string): string {
  const u = new URL(serverUrl);
  u.hash = '';
  return createHash('sha256').update(u.toString()).digest().subarray(0, 9).toString('base64url');
}

// Issuer, authorization origin and token origin of the providers Codex lets through by name.
const CODEX_EXCEPTIONS = [
  ['https://mcp.mercadopago.com/mcp', 'https://auth.mercadopago.com', 'https://mcp.mercadopago.com'],
  ['https://agent.robinhood.com/mcp/trading', 'https://robinhood.com', 'https://api.robinhood.com'],
];

/** From codex-rs/rmcp-client/src/oauth/issuer_binding.rs (v0.180.0): can the sign-in page be tied to the issuer? */
export function codexAcceptsEndpoints(as: Record<string, unknown>): boolean {
  if (as.authorization_response_iss_parameter_supported === true) return true;
  const issuer = new URL(String(as.issuer));
  const authorize = new URL(String(as.authorization_endpoint)).origin;
  const token = new URL(String(as.token_endpoint)).origin;
  return authorize === issuer.origin || authorize === token || CODEX_EXCEPTIONS.some(([i, a, t]) => issuer.toString() === i && authorize === a && token === t);
}
