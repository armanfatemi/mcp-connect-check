import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { startProbe, type Fault, type ProbeOptions } from '../src/probe/server.ts';
import { parseAddress, startWeb, type WebOptions } from '../src/web/server.ts';
import { command, type Message } from '../src/web/view.ts';

type Web = Awaited<ReturnType<typeof startWeb>>;
const open: { close(): unknown }[] = [];
after(() => Promise.all(open.map((w) => w.close())));
async function probeWith(o: ProbeOptions) {
  const p = await startProbe(o);
  open.push(p);
  return p;
}
async function web(o: Partial<WebOptions> = {}): Promise<Web> {
  const w = await startWeb({ port: 0, allowLocal: true, ...o });
  open.push(w);
  return w;
}

/** http.request, because fetch does not let a test set Host. */
function send(base: string, o: { path?: string; method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(o.path ?? '/api/check', base), { method: o.method ?? 'POST', headers: { origin: new URL(base).origin, 'content-type': 'application/json', ...o.headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(o.body);
  });
}
async function check(w: Web, body: object, headers = {}) {
  const r = await send(w.url, { body: JSON.stringify(body), headers });
  const messages = r.status === 200 ? r.text.trim().split('\n').map((l) => JSON.parse(l) as Message) : [];
  return { ...r, messages, last: messages.at(-1) };
}
async function against(faults: Fault[], auth: boolean, body = {}) {
  const probe = await probeWith({ faults, auth });
  const { last, messages } = await check(await web(), { url: probe.url, ...body });
  assert.equal(last?.type, 'done', JSON.stringify(last));
  const planned = messages.flatMap((m) => (m.type === 'plan' ? m.steps.map((s) => s.id) : []));
  for (const m of messages) if (m.type === 'step') assert.ok(planned.includes(m.step.id), `${m.step.id} has no row on the page`);
  return { result: (last as Extract<Message, { type: 'done' }>).result, messages, probe };
}
/** A tested server that answers however the test likes. */
async function server(handler: http.RequestListener) {
  const s = http.createServer(handler);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  open.push({ close: () => (s.closeAllConnections(), s.close()) });
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/mcp` };
}

test('a server without sign-in is checked to the end', async () => {
  const { result, messages } = await against([], false);
  assert.equal(result.verdict, 'pass');
  assert.equal(result.next, undefined);
  assert.ok(messages.some((m) => m.type === 'step' && m.step.id === 'tools.list' && m.step.status === 'pass'));
});

test('with sign-in it stops before registering, and shows the command for the rest', async () => {
  const { result, probe } = await against([], true);
  assert.equal(result.verdict, 'stopped');
  assert.equal(result.next?.command, `npx mcp-connect-check ${probe.url} --login --allow-local`);
  assert.deepEqual(probe.log.filter((e) => /register|authorize|token/.test(e.path)), []);
});

test('when sign-in starts at tools/list, the page is told to go back to it', async () => {
  const { result, messages, probe } = await against(['signInAtToolsList'], true);
  assert.equal(result.verdict, 'stopped');
  const steps = messages.flatMap((m) => (m.type === 'step' ? [m.step.id] : []));
  assert.equal(steps.filter((s) => s === 'transport').length, 2);
  assert.deepEqual(steps.slice(steps.lastIndexOf('transport')), ['transport', 'auth.challenge', 'auth.resource', 'auth.server', 'register', 'redirect']);
  assert.deepEqual(probe.log.filter((e) => /register|authorize|token/.test(e.path)), []);
});

test('a failure comes with a plain title, a fix, and a fix per SDK', async () => {
  const { result } = await against(['hostCheck421'], false, { host: 'cursor' });
  assert.equal(result.title, "Cursor can't connect");
  assert.equal(result.problem?.title, 'The server does not accept its own public name.');
  assert.ok(result.problem!.recipes.length > 0);
  assert.ok(result.problem!.perSdk.some((r) => /FastMCP/.test(r.title) && /allowed_hosts/.test(r.code!)));
  assert.match(result.markdown, /^# mcp-connect-check report/);
});

test('private addresses are refused unless allowed, and the CLI command is offered', async () => {
  const probe = await probeWith({ auth: false });
  const w = await web({ allowLocal: false });
  for (const url of [probe.url, `http://localhost:${probe.port}/mcp`, 'http://169.254.169.254/latest/meta-data/', 'http://[::ffff:127.0.0.1]/']) {
    const { last } = await check(w, { url, host: 'cursor' });
    assert.ok(last?.type === 'error' && /not on the public internet/.test(last.title), `${url} ${JSON.stringify(last)}`);
    assert.match(last.command!, /--allow-local$/);
  }
  assert.equal(probe.log.length, 0);
});

test('a page for the public uses the web ports only', async () => {
  const w = await web({ allowLocal: false, publicUrl: 'https://check.example' });
  const base = `http://127.0.0.1:${w.port}/`;
  const r = await send(base, { headers: { origin: 'https://check.example' }, body: JSON.stringify({ url: 'https://example.com:22/' }) });
  assert.match(r.text, /does not check that port/);
  assert.equal((await send(base, { body: '{}' })).status, 403, 'its own local origin is not the public one');
});

test('only the page itself can start a check', async () => {
  const w = await web();
  const { host, port } = new URL(w.url);
  const body = JSON.stringify({ url: '' }); // allowed requests get as far as "enter an address"
  const status = async (headers: Record<string, string>, method = 'POST') => (await send(w.url, { method, headers, body: method === 'POST' ? body : undefined })).status;
  assert.equal(await status({}), 400);
  assert.equal(await status({ origin: `http://localhost:${port}`, host: `localhost:${port}` }), 400);
  assert.equal(await status({ origin: 'https://evil.example' }), 403);
  assert.equal(await status({ origin: 'null' }), 403);
  assert.equal(await status({ origin: '' }), 403);
  assert.equal(await status({ origin: `http://rebind.example:${port}`, host: `rebind.example:${port}` }), 403);
  assert.equal(await status({ host: `rebind.example:${port}` }), 403);
  assert.equal(await status({ origin: `http://localhost:${port}`, host }), 403);
  assert.equal(await status({ 'content-type': 'text/plain' }), 415);
  assert.equal(await status({ 'content-type': 'application/x-www-form-urlencoded' }), 415);
  assert.equal(await status({}, 'GET'), 405);
  const preflight = await send(w.url, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(preflight.headers['access-control-allow-origin'], undefined);
});

test('limits: body size, checks per visitor, checks at once', async () => {
  const w = await web();
  assert.equal((await send(w.url, { body: 'x'.repeat(100_000) })).status, 413);
  assert.equal((await check(w, { url: 'x', host: 'constructor' })).status, 400);

  const few = await web({ limits: { perWindow: 2 }, clientHeader: 'X-Client' });
  const from = async (ip: string) => (await check(few, { url: '' }, { 'x-client': ip })).status;
  // A visitor can write the first entries of such a header, the proxy adds the last.
  assert.deepEqual([await from('8.8.8.8'), await from('1.1.1.1, 8.8.8.8'), await from('8.8.8.8')], [400, 400, 429]);
  assert.deepEqual([await from('2606:4700:1:2::1'), await from('2606:4700:1:2:ffff::9'), await from('2606:4700:1:2::3'), await from('2606:4700:1:3::1')], [400, 400, 429, 400]);

  const slow = await server(() => {});
  const one = await web({ limits: { concurrentPerClient: 1, checkMs: 400 } });
  const [a, b] = await Promise.all([check(one, { url: slow.url }), check(one, { url: slow.url })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 503]);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await check(one, { url: slow.url })).status, 200, 'a finished check frees its place');
});

test('a server cannot hold a check past its time, not even by keeping the processor busy', async () => {
  // A long run of slashes makes a trailing-slash regex take minutes.
  const evil = await server((req, res) => {
    const own = `http://${req.headers.host}`;
    if (req.url!.includes('protected-resource')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ resource: `${'/'.repeat(1_500_000)}x`, authorization_servers: [own] }));
    res.writeHead(401, { 'www-authenticate': 'Bearer' }).end();
  });
  const w = await web({ limits: { checkMs: 1000 } });
  const t0 = Date.now();
  const running = check(w, { url: evil.url });
  await new Promise((r) => setTimeout(r, 600));
  const t1 = Date.now();
  assert.equal((await send(w.url, { path: '/', method: 'GET' })).status, 200);
  assert.ok(Date.now() - t1 < 300, 'the page keeps serving');
  const { last, messages } = await running;
  assert.ok(last?.type === 'error' && /too long/.test(last.title), JSON.stringify(last).slice(0, 300));
  assert.ok(messages.some((m) => m.type === 'step' && m.step.id === 'reach'), 'finished steps are still shown');
  assert.ok(Date.now() - t0 < 2000);
});

test('huge answers are cut short', async () => {
  const big = await server((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    req.resume().on('end', () => res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'A'.repeat(1_000_000) } })));
  });
  const r = await check(await web(), { url: big.url });
  assert.equal(r.last?.type, 'done');
  assert.ok(r.text.length < 100_000, String(r.text.length));
});

test('globalping.io is asked only when the visitor chose it', async () => {
  let asked = 0;
  const api = await server((_, res) => {
    asked++;
    res.writeHead(500).end();
  });
  const probe = await probeWith({ auth: false });
  const w = await web({ cloud: { apiBase: new URL(api.url).origin } });
  await check(w, { url: probe.url });
  await check(w, { url: probe.url, fromCloud: 'yes' });
  await check(w, { url: probe.url, fromCloud: true, host: 'cursor' });
  assert.equal(asked, 0);
  await check(w, { url: probe.url, fromCloud: true });
  assert.equal(asked, 1);
});

test('the page allows no inline code and nothing from elsewhere', async () => {
  const w = await web();
  const get = (path: string) => send(w.url, { path, method: 'GET' });
  const page = await get('/');
  const csp = String(page.headers['content-security-policy']);
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe|\*|https?:/);
  assert.doesNotMatch(page.text, /<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)|(src|href)="https?:(?!\/\/github\.com)/);
  for (const [, path] of page.text.matchAll(/(?:src|href)="(?!https?:)([^"]+)"/g)) {
    const r = await get(`/${path}`);
    assert.equal(r.status, 200, path);
    assert.ok(r.headers['content-security-policy'], path);
  }
  const script = (await get('/client.js')).text;
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|^import /m);
  for (const p of ['/nope', '/constructor', '/../package.json']) assert.equal((await get(p)).status, 404, p);
});

test('addresses are read as people type them', () => {
  const url = (s: unknown) => (parseAddress(s) as { url?: string }).url;
  assert.equal(url('  https://a.example/mcp/ '), 'https://a.example/mcp/');
  assert.equal(url('a.example/mcp'), 'https://a.example/mcp');
  assert.equal(url('https://a.example'), 'https://a.example', 'no slash is added');
  for (const bad of ['', 7, null, 'ftp://a.example/', 'javascript:alert(1)', 'https://u:p@a.example/', 'https://a b.example/', `https://a.example/${'x'.repeat(2000)}`]) assert.equal(url(bad), undefined, String(bad));
});

test('a command to copy cannot carry a second one', () => {
  assert.equal(command('https://a.example/mcp', 'claude'), 'npx mcp-connect-check https://a.example/mcp');
  assert.equal(command("https://a.example/?a=1&b=$(id)'; rm", 'cursor'), "npx mcp-connect-check 'https://a.example/?a=1&b=$(id)%27; rm' --host cursor");
});
