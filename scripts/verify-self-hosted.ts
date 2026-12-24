// Run the n8n and Home Assistant recipes against the real products behind real
// proxies: each case must fail the check before the recipe, and sign in and
// list the tools after it. Needs Docker and openssl. Downloads the official
// n8n, Home Assistant, Caddy, nginx and Node images. Everything it creates is
// named mcc-sh-verify*, listens on 127.0.0.1 only, and is removed at the end.
// Usage: node scripts/verify-self-hosted.ts
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { runCheck, type Cause, type Report } from '../src/check/run.ts';
import { recipesFor, type Recipe } from '../src/fix/recipes.ts';
import { detectStack } from '../src/fix/stack.ts';
import type { HostId } from '../src/hosts.ts';
import type { LoginOptions } from '../src/login.ts';

const P = 'mcc-sh-verify';
const USER = { email: 'a@example.com', name: 'admin', password: 'Passw0rdPassw0rd' };
const json = { 'content-type': 'application/json' };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Checked = { report: Report; recipes: Recipe[]; warned: Recipe[] };

// ---------------------------------------------------------------- in the container

// The products compare hostnames, and Claude wants port 443. So the check runs
// in a container of its own, where the test names lead to the proxies.
if (process.argv[2] === '--in-container') {
  const [url, host] = process.argv.slice(3);
  const report = await runCheck(url, { host: host as HostId, allowLocal: true, timeoutMs: 10000, login: signIn() });
  const stack = await detectStack(report, '/nonexistent');
  const recipes = (status: string) => report.findings.filter((f) => f.status === status).flatMap((finding) => recipesFor({ finding, report, stack }));
  console.log(JSON.stringify({ report, recipes: recipes('fail'), warned: recipes('warn') } satisfies Checked));
  process.exit(0);
}

/** Log in to the test server and approve, as a person would. Never leaves the test network. */
function signIn(): LoginOptions {
  let back = '';
  const post = async (url: string, body: object, cookie = '') => {
    const r = await fetch(url, { method: 'POST', headers: { ...json, cookie }, body: JSON.stringify(body) });
    return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), j: (await r.json()) as any };
  };
  const open = async (url: string) => {
    const u = new URL(url);
    const q = u.searchParams;
    if (u.pathname === '/auth/authorize') {
      const client = Object.fromEntries(['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method'].map((k) => [k, q.get(k)]));
      const flow = await post(`${u.origin}/auth/login_flow`, { ...client, handler: ['homeassistant', null] });
      const done = await post(`${u.origin}/auth/login_flow/${flow.j.flow_id}`, { client_id: client.client_id, username: USER.name, password: USER.password });
      const to = new URL(q.get('redirect_uri')!);
      to.searchParams.set('code', done.j.result);
      to.searchParams.set('state', q.get('state')!);
      back = to.toString();
    } else {
      const page = await fetch(url, { redirect: 'manual' });
      const at = new URL(page.headers.get('location')!, url);
      const session = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      const login = await post(`${at.origin}/rest/login`, { emailOrLdapLoginId: USER.email, password: USER.password });
      const cookie = `${session}; ${login.cookie}`;
      const flow = at.searchParams.get('flow');
      const details = (await (await fetch(`${at.origin}/rest/consent/details?flow=${flow}`, { headers: { cookie } })).json()) as any;
      const done = await post(`${at.origin}/rest/consent/approve`, { flow, approved: true, scopes: details.data?.scopes }, cookie);
      back = done.j.data?.redirectUrl;
    }
    if (back && /^http:\/\/(localhost|127\.)/.test(back)) await fetch(back);
  };
  return { timeoutMs: 8000, open, paste: async () => back };
}

// ---------------------------------------------------------------- on this computer

const run = promisify(execFile);
const docker = async (...a: string[]) => (await run('docker', a, { maxBuffer: 1e8 })).stdout.trim();
const tmp = await mkdtemp(path.join(os.tmpdir(), `${P}-`));
const NAMES = ['n8n', 'ha', 'caddy', 'nginx', 'check'].map((n) => `${P}-${n}`);
const up = (name: string, ...a: string[]) => docker('run', '-d', '--name', `${P}-${name}`, '--network', P, '-v', `${tmp}:/tls:ro`, ...a);
const N8N = 'https://n8n.mcc.test';
const N8N_LOCAL = 'http://127.0.0.1:18673';
const HA = 'https://ha.mcc.test';
const HA_NGINX = 'https://ha-nginx.mcc.test';
const HA_LOCAL = 'http://127.0.0.1:18674';

let failed = 0;
function result(ok: boolean, text: string): void {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
}
const check = async (url: string, host: HostId = 'claude'): Promise<Checked> => JSON.parse(await docker('exec', `${P}-check`, 'node', '/w/scripts/verify-self-hosted.ts', '--in-container', url, host));

/** The check must fail with `cause`, and give a recipe with this title. Returns that recipe. */
async function before(name: string, url: string, cause: Cause, title: RegExp): Promise<Recipe> {
  const { report, recipes } = await check(url);
  const last = report.findings.at(-1)!;
  const ok = report.verdict === 'fail' && last.cause === cause && title.test(recipes[0].title);
  result(ok, `${name}\n       before: ${last.cause}: ${last.summary.slice(0, 120)}\n       recipe: ${recipes[0]?.title}`);
  return recipes[0] ?? { title: '', steps: [], docs: [] };
}
/** Every host must sign in, where needed, and list the tools. */
async function after(url: string, hosts: HostId[] = ['claude', 'chatgpt', 'claude-code']): Promise<void> {
  await Promise.all(
    hosts.map(async (host) => {
      const { report } = await check(url, host);
      const tools = report.findings.find((f) => f.step === 'tools.list');
      const last = report.findings.at(-1)!;
      result(report.verdict === 'pass', `  after, ${host}: ${report.verdict === 'pass' ? tools!.summary : `${last.step}: ${last.summary} ${last.evidence?.at(-1) ?? ''}`}`);
    }),
  );
}
/** initialize with a fixed token, as a host sends one it was given. */
async function withToken(url: string, token: string): Promise<void> {
  const params = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'verify', version: '1' } };
  const init = { method: 'POST', headers: { ...json, authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params }) };
  const status = await docker('exec', `${P}-check`, 'node', '-e', `fetch(${JSON.stringify(url)}, ${JSON.stringify(init)}).then((r) => console.log(r.status))`);
  result(status === '200', `  after: initialize with the token as a request header: HTTP ${status}`);
}
/** Try until it works: both products take a while to start. */
async function until<T>(what: string, f: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const r = await f().catch(() => undefined);
    if (r) return r;
    await wait(300);
  }
  throw new Error(`gave up waiting for ${what}`);
}

// ------------------------------------------------ n8n

const trigger = (name: string, authentication: string, credentials?: object) => ({
  name, settings: {},
  connections: { Calc: { ai_tool: [[{ node: 'MCP', type: 'ai_tool', index: 0 }]] } },
  nodes: [
    { id: `${name}-a`, name: 'MCP', type: '@n8n/n8n-nodes-langchain.mcpTrigger', typeVersion: 2, position: [0, 0], webhookId: `${name}-hook`, parameters: { authentication, path: name }, credentials },
    { id: `${name}-b`, name: 'Calc', type: '@n8n/n8n-nodes-langchain.toolCalculator', typeVersion: 1, position: [0, 200], parameters: {} },
  ],
});

async function startN8n(env: string[]): Promise<void> {
  await up('n8n', '-v', `${P}:/home/node/.n8n`, '-p', '127.0.0.1:18673:5678', '-e', 'N8N_DIAGNOSTICS_ENABLED=false', ...env.flatMap((e) => ['-e', e]), 'n8nio/n8n');
  await until('n8n', async () => (await fetch(`${N8N_LOCAL}/healthz/readiness`)).ok);
}
/** The triggers answer a little later than the health check. */
const triggers = () => until('the triggers', async () => (await fetch(`${N8N_LOCAL}/mcp/oauth`, { method: 'POST' })).status === 401);
/** As docker compose does when a variable changes: a new container on the same data. */
async function recreateN8n(env: string[]): Promise<void> {
  await docker('rm', '-f', `${P}-n8n`);
  await startN8n(env);
  await triggers();
}

async function n8nCases(): Promise<void> {
  await startN8n([]);
  let cookie = '';
  const rest = async (p: string, body: object, method = 'POST'): Promise<any> => {
    const r = await fetch(`${N8N_LOCAL}/rest${p}`, { method, headers: { ...json, cookie }, body: JSON.stringify(body) });
    cookie ||= r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    if (!r.ok) throw new Error(`${p}: HTTP ${r.status} ${await r.text()}`);
    return ((await r.json()) as any).data;
  };
  await rest('/owner/setup', { email: USER.email, password: USER.password, firstName: 'a', lastName: 'b' });
  const { id } = await rest('/credentials', { name: 'token', type: 'httpBearerAuth', data: { token: 'sekret' } });
  for (const w of [trigger('open', 'none'), trigger('bearer', 'bearerAuth', { httpBearerAuth: { id, name: 'token' } }), trigger('oauth', 'n8nOAuth2')]) {
    const saved = await rest('/workflows', w);
    await rest(`/workflows/${saved.id}/activate`, { versionId: saved.versionId });
  }
  await triggers();

  await before('n8n: MCP access is off', `${N8N}/mcp-server/http`, 'not-mcp', /turn on MCP access/);
  await rest('/mcp/settings', { mcpAccessEnabled: true }, 'PATCH');
  const [address] = await Promise.all([
    before('n8n does not know its public address, instance-level MCP', `${N8N}/mcp-server/http`, 'resource-metadata', /set its public address/),
    before('n8n does not know its public address, MCP Server Trigger', `${N8N}/mcp/oauth`, 'resource-metadata', /set its public address/),
    before('n8n: a trigger with a fixed token', `${N8N}/mcp/bearer`, 'blocked', /fixed token/),
    before('n8n: the test address', `${N8N}/mcp-test/open`, 'not-mcp', /no published workflow/),
    before('n8n: a wrong path', `${N8N}/mcp/open/sse`, 'not-mcp', /no published workflow/),
  ]);
  await withToken(`${N8N}/mcp/bearer`, 'sekret');

  await recreateN8n(address.code!.split('\n'));
  // Not all hosts twice: n8n allows only a few registrations at a time.
  await after(`${N8N}/mcp-server/http`);
  await after(`${N8N}/mcp/oauth`, ['claude']);

  const forced = await check(`${N8N}/mcp/open`);
  result(/turn on sign-in/.test(forced.warned[0]?.title), `n8n: an open trigger next to n8n's own sign-in\n       before: ${forced.report.findings.find((f) => f.status === 'warn')?.summary}\n       recipe: ${forced.warned[0]?.title}`);
  // Whether Claude then stops asking for a sign-in was not tested: that needs an account.
  const open = await check('https://open.mcc.test/mcp/open');
  result(open.report.verdict === 'pass' && !open.warned.length, '  after: on a hostname without /.well-known/, no sign-in is offered');

  const split = await before('n8n: MCP on a hostname of its own', 'https://mcp.mcc.test/mcp-server/http', 'resource-mismatch', /MCP is served at/);
  await recreateN8n([...address.code!.split('\n'), split.code!]);
  await after('https://mcp.mcc.test/mcp-server/http');
}

// ------------------------------------------------ Home Assistant

const haCall = async (p: string, token: string, body?: object) =>
  (await fetch(HA_LOCAL + p, { method: body ? 'POST' : 'GET', headers: { ...json, authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) })).json() as Promise<any>;

/** One command over Home Assistant's WebSocket API, as its settings pages use it. */
const haCommand = (token: string, command: object): Promise<any> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`${HA_LOCAL.replace('http', 'ws')}/api/websocket`);
    const timer = setTimeout(() => (ws.close(), reject(new Error('no answer'))), 5000);
    ws.onerror = () => reject(new Error('no connection'));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.type === 'auth_required') return ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      if (m.type === 'auth_ok') return ws.send(JSON.stringify({ id: 1, ...command }));
      clearTimeout(timer);
      ws.close();
      if (m.success) resolve(m.result ?? true);
      else reject(new Error(JSON.stringify(m)));
    };
  });

const haNginx = (headers: string) => `server { listen 443 ssl; server_name ha-nginx.mcc.test; ssl_certificate /tls/cert.pem; ssl_certificate_key /tls/key.pem;
  location / { proxy_pass http://${P}-ha:8123; proxy_http_version 1.1; ${headers} } }`;

async function haCases(subnet: string): Promise<void> {
  await up('ha', '-p', '127.0.0.1:18674:8123', 'ghcr.io/home-assistant/home-assistant:stable');
  await until('Home Assistant', async () => (await fetch(`${HA_LOCAL}/api/onboarding`)).ok);
  const me = `${HA_LOCAL}/`;
  const { auth_code } = await haCall('/api/onboarding/users', '', { client_id: me, name: 'a', username: USER.name, password: USER.password, language: 'en' });
  const signedIn = (await (await fetch(`${HA_LOCAL}/auth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: me, code: auth_code }) })).json()) as any;
  const token: string = signedIn.access_token;

  await before('Home Assistant does not trust the proxy', `${HA}/api/mcp`, 'not-mcp', /trust your proxy/);
  // It answers requests before it is ready for this.
  await until('Home Assistant to start', () => haCommand(token, { type: 'http/config/configure', config: { server_port: 8123, use_x_forwarded_for: true, trusted_proxies: [subnet] } }));
  // It restarts, and wants a confirmation.
  await until('the restart', () => haCommand(token, { type: 'http/config/promote' }));

  await before('Home Assistant has no MCP server yet', `${HA}/api/mcp`, 'not-mcp', /add the MCP server/);
  const flow = await haCall('/api/config/config_entries/flow', token, { handler: 'mcp_server' });
  await haCall(`/api/config/config_entries/flow/${flow.flow_id}`, token, {});

  await before('Home Assistant does not know its public address', `${HA}/api/mcp`, 'issuer-mismatch', /set its public address/);
  await haCommand(token, { type: 'config/core/update', external_url: HA });
  await after(`${HA}/api/mcp`);
  await withToken(`${HA}/api/mcp`, await haCommand(token, { type: 'auth/long_lived_access_token', client_name: 'verify', lifespan: 1 }));

  await haCommand(token, { type: 'config/core/update', external_url: HA_NGINX });
  const nginx = await before('nginx does not tell Home Assistant about HTTPS', `${HA_NGINX}/api/mcp`, 'issuer-mismatch', /set its public address/);
  await writeFile(path.join(tmp, 'nginx.conf'), haNginx(nginx.code!));
  await docker('exec', `${P}-nginx`, 'nginx', '-s', 'reload');
  await wait(1000);
  await after(`${HA_NGINX}/api/mcp`);

  const client = await docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', `${P}-check`);
  const restart = async (sh: string) => {
    await docker('exec', `${P}-ha`, 'sh', '-c', sh);
    await docker('restart', '-t', '20', `${P}-ha`);
    await until('Home Assistant', async () => (await fetch(`${HA_LOCAL}/api/mcp`, { method: 'POST' })).status === 401);
  };
  await restart(`printf '"${client}":\\n  banned_at: "2026-12-24T00:00:00+00:00"\\n' > /config/ip_bans.yaml`);
  await before('Home Assistant banned the address', `${HA_NGINX}/api/mcp`, 'blocked', /lift the IP ban/);
  await restart('rm /config/ip_bans.yaml');
  await after(`${HA_NGINX}/api/mcp`, ['claude']);
}

// ------------------------------------------------

async function start(): Promise<string> {
  const names = ['n8n', 'mcp', 'open', 'ha'].map((n) => `${n}.mcc.test`);
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mcc.test', '-addext', 'subjectAltName=DNS:*.mcc.test', '-keyout', `${tmp}/key.pem`, '-out', `${tmp}/cert.pem`]);
  const site = (name: string, to: string, extra = '') => `${name}.mcc.test {\n tls /tls/cert.pem /tls/key.pem\n ${extra}\n reverse_proxy ${P}-${to}\n}\n`;
  await writeFile(path.join(tmp, 'Caddyfile'), site('n8n', 'n8n:5678') + site('mcp', 'n8n:5678') + site('open', 'n8n:5678', 'respond /.well-known/* 404') + site('ha', 'ha:8123'));
  await writeFile(path.join(tmp, 'nginx.conf'), haNginx('proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;'));
  await docker('network', 'create', P);
  await Promise.all([
    up('caddy', ...names.flatMap((n) => ['--network-alias', n]), 'caddy:2-alpine', 'caddy', 'run', '--config', '/tls/Caddyfile'),
    // nginx looks its upstream up when it starts, and Home Assistant is not there yet.
    up('nginx', '--network-alias', 'ha-nginx.mcc.test', 'nginx:alpine', 'sh', '-c', `until getent hosts ${P}-ha; do sleep 1; done; printf 'include /tls/nginx.conf;' > /etc/nginx/conf.d/default.conf; exec nginx -g 'daemon off;'`),
    up('check', '-e', 'NODE_EXTRA_CA_CERTS=/tls/cert.pem', 'node:24-alpine', 'sleep', 'infinity'),
  ]);
  const repo = path.join(import.meta.dirname, '..');
  await docker('exec', `${P}-check`, 'mkdir', '/w');
  for (const f of ['src', 'scripts', 'package.json']) await docker('cp', '-q', path.join(repo, f), `${P}-check:/w/${f}`);
  return docker('network', 'inspect', P, '-f', '{{(index .IPAM.Config 0).Subnet}}');
}

async function clean(): Promise<void> {
  await docker('rm', '-f', '-v', ...NAMES).catch(() => {});
  await docker('volume', 'rm', '-f', P).catch(() => {});
  await docker('network', 'rm', P).catch(() => {});
}

await clean();
try {
  const subnet = await start();
  // Both to the end, so that nothing is started after the cleanup.
  for (const r of await Promise.allSettled([n8nCases(), haCases(subnet)])) if (r.status === 'rejected') result(false, String(r.reason?.stack ?? r.reason));
} finally {
  await clean();
  await rm(tmp, { recursive: true });
}
console.log(failed ? `\n${failed} failed` : '\nAll n8n and Home Assistant recipes work.');
process.exitCode = failed ? 1 : 0;
