// Capture full sessions from real MCP clients against the record-mode probe
// and write them to examples/. Run: node scripts/capture.ts
//
// Clients:
//   1. Official TypeScript client SDK (@modelcontextprotocol/client), with OAuth.
//   2. MCP Inspector CLI (@modelcontextprotocol/inspector --cli), with OAuth.
//      Its "open the browser" step is replaced by a stand-in `open` command on
//      PATH (scripts/fake-browser/open) that follows the probe's auto-consent
//      redirect with curl, so no real browser is opened.
//   3. MCP Inspector CLI against the probe without auth.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startProbe, type LogEntry } from '../src/probe/server.ts';
import { writeTranscript } from '../src/probe/record.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'examples');
const inspectorBin = process.env.INSPECTOR_BIN; // path to @modelcontextprotocol/inspector's launcher

async function sdkClient(url: string): Promise<string> {
  const { Client, StreamableHTTPClientTransport, UnauthorizedError } = await import('@modelcontextprotocol/client');
  let tokens: unknown;
  let info: unknown;
  let verifier = '';
  let authUrl: URL | undefined;
  const redirectUrl = 'http://127.0.0.1:53682/callback';
  const provider = {
    get redirectUrl() {
      return redirectUrl;
    },
    get clientMetadata() {
      return {
        client_name: 'mcp-connect-check capture (official SDK client)',
        redirect_uris: [redirectUrl],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      };
    },
    clientInformation: () => info as never,
    saveClientInformation: (i: unknown) => {
      info = i;
    },
    tokens: () => tokens as never,
    saveTokens: (t: unknown) => {
      tokens = t;
    },
    redirectToAuthorization: (u: URL) => {
      authUrl = u;
    },
    saveCodeVerifier: (v: string) => {
      verifier = v;
    },
    codeVerifier: () => verifier,
  };
  const connect = async () => {
    const client = new Client({ name: 'mcp-connect-check-capture', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(url), { authProvider: provider as never });
    await client.connect(transport);
    return { client, transport };
  };
  let session;
  try {
    session = await connect();
  } catch (e) {
    if (!(e instanceof UnauthorizedError) || !authUrl) throw e;
    // Play the browser: the probe auto-consents and redirects to our callback.
    const r = await fetch(authUrl, { redirect: 'manual' });
    const back = new URL(r.headers.get('location') ?? '');
    const transport = new StreamableHTTPClientTransport(new URL(url), { authProvider: provider as never });
    await transport.finishAuth(back.searchParams);
    session = await connect();
  }
  const { client } = session;
  const tools = await client.listTools();
  const result = await client.callTool({ name: 'echo', arguments: { text: 'hello from the SDK client' } });
  await client.close();
  return `tools: ${tools.tools.map((t: { name: string }) => t.name).join(', ')}; echo -> ${JSON.stringify(result.content)}`;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stdout}\n${stderr}`));
      else resolve(stdout.trim());
    });
  });
}

async function inspector(url: string, extra: string[] = []): Promise<string> {
  if (!inspectorBin) throw new Error('Set INSPECTOR_BIN to the Inspector launcher (node_modules/.bin/inspector).');
  const env = {
    ...process.env,
    PATH: `${path.join(root, 'scripts', 'fake-browser')}:${process.env.PATH}`,
    MCP_AUTO_OPEN_ENABLED: 'true',
    MCP_CATALOG_PATH: path.join(root, 'transcripts', 'inspector-catalog.json'),
    MCP_INSPECTOR_OAUTH_STATE_PATH: path.join(root, 'transcripts', 'inspector-oauth-state.json'),
  };
  return run(process.execPath, [inspectorBin, '--cli', url, '--transport', 'http', '--method', 'tools/list', ...extra], env);
}

async function capture(name: string, title: string, auth: boolean, fn: (url: string) => Promise<string>) {
  const entries: LogEntry[] = [];
  const probe = await startProbe({ auth, onLog: (e) => entries.push(e) });
  try {
    const summary = await fn(probe.url);
    await new Promise((r) => setTimeout(r, 300)); // let trailing requests (DELETE, etc.) land
    const files = await writeTranscript(entries, out, name, title);
    console.log(`${name}: ${entries.length} requests. ${summary.split('\n')[0].slice(0, 200)}\n  -> ${files.join(', ')}`);
  } finally {
    await probe.close();
  }
}

await capture('sdk-client-oauth', 'Official TypeScript client SDK 2.5.0, with OAuth', true, sdkClient);
if (inspectorBin) {
  await capture('inspector-cli-oauth', 'MCP Inspector 2.18.0 CLI, with OAuth', true, (u) => inspector(u));
  await capture('inspector-cli-authless', 'MCP Inspector 2.18.0 CLI, no auth', false, (u) => inspector(u));
} else {
  console.log('Skipping Inspector captures: INSPECTOR_BIN not set.');
}
