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
    expectFail: 'auth.resource',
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
    source: 'https://developers.openai.com/apps-sdk/build/auth',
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
];
