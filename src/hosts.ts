// Host profiles: what each host sends when it connects to a remote MCP
// server. Every value is documented by the host unless listed in `inferred`,
// in which case it comes from the issue thread named next to it.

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
  /** Uses CIMD only if the AS also lists `none` in token_endpoint_auth_methods_supported. */
  cimdNeedsNone: boolean;
  protocolVersion: string;
  clientInfo: { name: string; version: string };
  legacySse: 'by-url-suffix' | 'fallback' | 'yes' | 'no' | 'unknown';
  /** Lower bound on how long the host waits for OAuth endpoints, ms. */
  oauthTimeoutMs?: number;
  docs: string[];
  /** Facts that are not documented and were taken from issue threads. */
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
    cimdNeedsNone: true,
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'Anthropic', version: '1.0.0' },
    legacySse: 'by-url-suffix',
    oauthTimeoutMs: 10_000,
    docs: [
      'https://claude.com/docs/connectors/building/authentication',
      'https://claude.com/docs/connectors/building/troubleshooting',
      'https://claude.com/docs/connectors/custom/add-unlisted',
    ],
    inferred: {
      mcpUserAgent: 'https://github.com/anthropics/claude-ai-mcp/issues/1320',
      oauthUserAgent: 'https://github.com/anthropics/claude-ai-mcp/issues/1320',
      cimdClientId: 'https://github.com/anthropics/claude-ai-mcp/issues/1110',
      clientInfo: 'https://github.com/anthropics/claude-ai-mcp/issues/1214',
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
    cimdNeedsNone: true,
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'claude-code', version: '2.1.259' },
    legacySse: 'yes',
    docs: ['https://claude.com/docs/connectors/building/authentication'],
    inferred: {
      redirectUris: 'https://github.com/anthropics/claude-code/issues/91846',
      clientInfo: 'https://github.com/anthropics/claude-code/issues/91846',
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
    cimdNeedsNone: true,
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'openai-mcp', version: '1.0.0' },
    legacySse: 'no',
    docs: [
      'https://developers.openai.com/apps-sdk/build/auth',
      'https://developers.openai.com/plugins/build/mcp-server',
      'https://developers.openai.com/plugins/deploy/troubleshooting',
    ],
    inferred: {
      clientInfo: 'not documented; placeholder value',
      protocolVersion: 'not documented; assumed 2025-11-25',
      cimdNeedsNone: 'docs say CIMD supports none and private_key_jwt',
    },
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor desktop app',
    short: 'Cursor',
    hosted: false,
    redirectUris: ['http://localhost:8787/callback', 'https://www.cursor.com/agents/mcp/oauth/callback'],
    cimdNeedsNone: false,
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'cursor-vscode', version: '1.0.0' },
    legacySse: 'yes',
    docs: ['https://cursor.com/docs/mcp'],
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
    cimdNeedsNone: true,
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'Visual Studio Code', version: '1.142.0' },
    legacySse: 'fallback',
    docs: [
      'https://code.visualstudio.com/api/extension-guides/ai/mcp',
      'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
    ],
    inferred: {
      clientInfo: 'not documented; placeholder value',
      cimdNeedsNone: 'not documented; assumed like other hosts',
    },
  },
  codex: {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    short: 'Codex',
    hosted: false,
    redirectUris: ['http://127.0.0.1:{port}/callback'],
    cimdClientId: 'https://chatgpt.com/oauth/codex/client.json',
    cimdNeedsNone: true,
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'codex-mcp-client', version: '0.165.0' },
    legacySse: 'no',
    docs: ['https://learn.chatgpt.com/docs/extend/mcp'],
    inferred: {
      clientInfo: 'not documented; placeholder value',
      protocolVersion: 'not documented; assumed 2025-11-25',
    },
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
