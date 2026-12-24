// Run the fix recipes against the real SDKs and nginx: each case must fail
// the check before the recipe and pass that step after it. Needs npm, uv and
// (for nginx) Docker, and downloads the current SDK versions.
// Usage: node scripts/verify-recipes.ts [work-dir]
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { runCheck, type Cause, type Report, type StepId } from '../src/check/run.ts';
import { recipesFor } from '../src/fix/recipes.ts';
import type { HostId } from '../src/hosts.ts';
import type { ProjectKind, Stack } from '../src/fix/stack.ts';
import { startProbe } from '../src/probe/server.ts';

const run = promisify(execFile);
const work = path.resolve(process.argv[2] ?? (await mkdtemp(path.join(os.tmpdir(), 'mcc-recipes-'))));
const HOST = 'mcp.localhost'; // loopback, but not a hostname the SDKs accept by default
const children: ChildProcess[] = [];

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

async function npmEnv(name: string, ...packages: string[]): Promise<string> {
  const dir = path.join(work, name);
  if (existsSync(path.join(dir, 'node_modules'))) return dir;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'package.json'), '{"private":true,"type":"module"}');
  await run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...packages], { cwd: dir });
  return dir;
}

async function pyEnv(name: string, spec: string): Promise<string> {
  const dir = path.join(work, name);
  const python = path.join(dir, 'bin', 'python');
  if (existsSync(python)) return dir;
  await run('uv', ['venv', '-q', dir]);
  await run('uv', ['pip', 'install', '-q', '--python', python, spec, 'uvicorn']);
  return dir;
}

function code(kind: ProjectKind | undefined, cause: Cause, url: string, stack: Partial<Stack> = {}): string {
  const finding = { step: 'transport' as const, status: 'fail' as const, summary: '', cause };
  const report: Report = { url, host: 'claude', hostName: '', verdict: 'fail', findings: [finding], notes: [] };
  const r = recipesFor({ finding, report, stack: { projects: kind ? [{ kind, file: '' }] : [], ...stack } });
  if (!r[0].code) throw new Error(`no code for ${kind} ${cause}`);
  return r[0].code;
}

async function serve(cmd: string, args: string[], cwd: string, port: number): Promise<() => string> {
  let log = '';
  const p = spawn(cmd, args, { cwd, env: { ...process.env, PORT: String(port) } });
  children.push(p);
  p.stdout.on('data', (d) => (log += d));
  p.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    const up = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => (s.destroy(), resolve(true)));
      s.on('error', () => resolve(false));
    });
    if (up) return () => log;
    if (p.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start:\n${log.slice(-1500)}`);
}

const outcome = (r: Report, step: StepId) => r.findings.find((f) => f.step === step)?.status ?? `stopped at ${r.findings.at(-1)!.step}: ${r.findings.at(-1)!.summary}`;
const check = (url: string, host?: HostId) => runCheck(url, { allowLocal: true, timeoutMs: 5000, host });

// --- servers around each recipe ---
type Build = (url: string, port: number, issuer: string) => string;

const ts = (kind: 'ts-v2' | 'ts-v1', what: 'before' | 'host' | 'stateless' | 'auth' | 'no-legacy' | 'own-discover'): Build => (url, port, issuer) => {
  const v2 = kind === 'ts-v2';
  const imports = v2
    ? `import { createMcpExpressApp } from '@modelcontextprotocol/express';\nimport { toNodeHandler } from '@modelcontextprotocol/node';\nimport { createMcpHandler, McpServer } from '@modelcontextprotocol/server';`
    : `import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';\nimport { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';\nimport { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';`;
  const app = what === 'before' ? 'const app = createMcpExpressApp();' : code(kind, 'host-check', url);
  const stateless = code(kind, 'tools-error', url);
  const v1Handler = stateless.replace('app.post("/mcp", async (req, res) => {', 'const handler = async (req, res) => {').replace(/\}\);$/, '};');
  // Answers server/discover by hand, in front of an SDK that does not know 2026-07-28.
  const ownDiscover = `app.post('/mcp', (req, res, next) => req.body?.method !== 'server/discover' ? next() : res.json({ jsonrpc: '2.0', id: req.body.id, result: { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, ttlMs: 0, cacheScope: 'private' } }));\n`;
  const plain = what === 'no-legacy' ? stateless.replace('createMcpHandler(buildServer)', "createMcpHandler(buildServer, { legacy: 'reject' })") : (what === 'own-discover' ? ownDiscover : '') + stateless;
  const route = what !== 'auth' ? plain : `${v2 ? 'const node = toNodeHandler(createMcpHandler(buildServer));\nconst handler = (req, res) => void node(req, res, req.body);' : v1Handler}
const oauthMetadata = await (await fetch('${issuer}/.well-known/oauth-authorization-server')).json();
const verifier = { verifyAccessToken: async () => { throw new Error('no'); } };
${code(kind, 'no-challenge', url)}`;
  return `${imports}
const buildServer = () => { const s = new McpServer({ name: 't', version: '1' }); s.registerTool('hi', { description: 'hi' }, async () => ({ content: [] })); return s; };
${app}
${route}
app.listen(${port}, '127.0.0.1');`;
};

const py = (kind: 'python-v2' | 'python-v1' | 'fastmcp', what: 'before' | 'host' | 'stateless' | 'auth'): Build => (url, port, issuer) => {
  const cls = kind === 'python-v2' ? 'MCPServer' : 'FastMCP';
  const imp = { 'python-v2': 'from mcp.server.mcpserver import MCPServer', 'python-v1': 'from mcp.server.fastmcp import FastMCP', fastmcp: 'from fastmcp import FastMCP' }[kind];
  const transport = kind === 'fastmcp' ? 'http' : 'streamable-http';
  const tool = '@mcp.tool()\ndef hi() -> str:\n    "hi"\n    return "hi"';
  let make = `mcp = ${cls}("t")`;
  let start = `mcp.run(transport="${transport}")`;
  const host = code(kind, 'host-check', url);
  if (what === 'stateless') kind === 'python-v1' ? (make = code(kind, 'tools-error', url)) : (start = code(kind, 'tools-error', url));
  if (what === 'host' || what === 'auth') kind === 'python-v1' ? (make = host) : (start = host);
  if (what === 'auth') {
    const base = kind === 'fastmcp' ? 'from fastmcp.server.auth import TokenVerifier' : 'from mcp.server.auth.provider import TokenVerifier';
    make = `${base}\nclass V(TokenVerifier):\n    async def verify_token(self, token):\n        return None\ntoken_verifier = V()\n${code(kind, 'no-challenge', url).replace('https://<your sign-in server>', issuer)}`;
    if (kind === 'python-v1') make += '\nfrom mcp.server.transport_security import TransportSecuritySettings\nmcp.settings.transport_security = TransportSecuritySettings(enable_dns_rebinding_protection=False)';
  }
  // Only the port is the test's own addition.
  if (kind === 'python-v1') start = `mcp.settings.port = ${port}\n${start}`;
  else start = start.replace('mcp.run(', `mcp.run(port=${port}, `);
  return `${imp}\n${make}\n${tool}\n${start}\n`;
};

interface Case {
  name: string;
  dir: string;
  build: Build;
  step: StepId;
  want: 'pass' | Cause;
  local?: boolean;
  host?: HostId;
}

const [ts2, ts1, py2, py1, fast] = await Promise.all([
  npmEnv('ts2', '@modelcontextprotocol/server', '@modelcontextprotocol/express', '@modelcontextprotocol/node', 'express', 'zod'),
  npmEnv('ts1', '@modelcontextprotocol/sdk@1', 'express', 'zod'),
  pyEnv('py-mcp2', 'mcp>=2'),
  pyEnv('py-mcp1', 'mcp<2'),
  pyEnv('py-fastmcp', 'fastmcp'),
]);
const cases: Case[] = (
  [
    ['ts-v2', ts2, ts.bind(null, 'ts-v2')],
    ['ts-v1', ts1, ts.bind(null, 'ts-v1')],
    ['python-v2', py2, py.bind(null, 'python-v2')],
    ['python-v1', py1, py.bind(null, 'python-v1')],
    ['fastmcp', fast, py.bind(null, 'fastmcp')],
  ] as const
).flatMap(([kind, dir, b]): Case[] => [
  { name: `${kind} before`, dir, build: b('before'), step: 'transport', want: 'host-check' },
  { name: `${kind} host-check recipe`, dir, build: b('host'), step: 'tools.list', want: 'pass' },
  { name: `${kind} stateless recipe`, dir, build: b('stateless'), step: 'tools.list', want: 'pass', local: true },
  { name: `${kind} sign-in metadata recipe`, dir, build: b('auth'), step: 'auth.resource', want: 'pass' },
]);
// The recipe for both is to take the addition away, which leaves the stateless server.
cases.push(
  { name: 'ts-v2 without older versions', dir: ts2, build: ts('ts-v2', 'no-legacy'), step: 'transport', want: 'modern-only', local: true },
  { name: 'ts-v1 with its own server/discover', dir: ts1, build: ts('ts-v1', 'own-discover'), step: 'tools.list', want: 'modern-broken', local: true, host: 'claude-code' },
  { name: 'ts-v1 leaves server/discover to the SDK', dir: ts1, build: ts('ts-v1', 'stateless'), step: 'tools.list', want: 'pass', local: true, host: 'claude-code' },
  { name: 'python-v1 leaves server/discover to the SDK', dir: py1, build: py('python-v1', 'stateless'), step: 'tools.list', want: 'pass', local: true, host: 'claude-code' },
);

const issuer = await startProbe({});
let bad = 0;
const say = (ok: boolean, name: string, detail = '') => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `\n      ${detail}`}`);
};

async function one(c: Case): Promise<void> {
  try {
    const port = await freePort();
    const url = `http://${c.local ? 'localhost' : HOST}:${port}/mcp`;
    const isPy = existsSync(path.join(c.dir, 'bin', 'python'));
    const file = path.join(c.dir, `${c.name.replace(/\W+/g, '_')}.${isPy ? 'py' : 'mjs'}`);
    await writeFile(file, c.build(url, port, issuer.base));
    const log = await serve(isPy ? path.join(c.dir, 'bin', 'python') : process.execPath, [file], c.dir, port);
    const r = await check(url, c.host);
    const last = r.findings.at(-1)!;
    const ok = c.want === 'pass' ? outcome(r, c.step) === 'pass' && !(c.step === 'auth.resource' && outcome(r, 'auth.challenge') !== 'pass') : last.cause === c.want;
    say(ok, c.name, `${outcome(r, c.step)} (last: ${last.step} ${last.cause ?? ''} ${last.summary})\n${log().slice(-600)}`);
  } catch (e) {
    say(false, c.name, (e as Error).message);
  }
}

async function nginx(name: string, recipe: boolean): Promise<void> {
  const container = `mcc-recipes-${process.pid}-${recipe ? 'after' : 'before'}`;
  try {
    const port = await freePort();
    const base = `http://localhost:${port}`;
    const up = await startProbe({ publicBase: base });
    const local = up.port;
    const conf = recipe
      ? code(undefined, 'reply-unreadable', `${base}/mcp`, { edge: 'nginx' })
      : 'location /mcp { proxy_pass http://127.0.0.1:3000; }\nlocation /.well-known/ { proxy_pass http://127.0.0.1:3000/; }';
    const file = path.join(work, `${container}.conf`);
    await writeFile(file, `server {\nlisten 80;\n${conf.replaceAll('127.0.0.1:3000', `host.docker.internal:${local}`)}\nlocation / { proxy_pass http://host.docker.internal:${local}; }\n}\n`);
    await run('docker', ['run', '-d', '--rm', '--name', container, '-p', `127.0.0.1:${port}:80`, '--add-host', 'host.docker.internal:host-gateway', '-v', `${file}:/etc/nginx/conf.d/default.conf:ro`, 'nginx:alpine']);
    for (let i = 0; i < 50 && !(await fetch(base).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 200));
    const r = await check(`${base}/mcp`);
    const last = r.findings.at(-1)!;
    say(recipe ? r.verdict === 'pass' : last.cause === 'resource-metadata', name, `${last.step}: ${last.summary}`);
    await up.close();
  } catch (e) {
    say(false, name, (e as Error).message);
  } finally {
    await run('docker', ['rm', '-f', container]).catch(() => {});
  }
}

try {
  await Promise.all([...cases.map(one), nginx('nginx before (path in proxy_pass)', false), nginx('nginx recipe', true)]);
} finally {
  for (const c of children) c.kill();
  await issuer.close();
}
console.log(bad ? `\n${bad} failed` : '\nEvery recipe works.');
process.exitCode = bad ? 1 : 0;
