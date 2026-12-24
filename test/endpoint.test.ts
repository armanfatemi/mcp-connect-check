// Finding the right address, one-off failures and servers that were asleep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { runCheck, type CheckOptions } from '../src/check/run.ts';
import { oneOff, request, type HttpResult } from '../src/check/http.ts';
import { fixLoop } from '../src/fix/loop.ts';
import { startProbe, type ProbeOptions } from '../src/probe/server.ts';
import { formatText } from '../src/report.ts';

type Path = string | ((base: string) => string);
async function check(path: Path, probeOptions: ProbeOptions = {}, options: CheckOptions = {}) {
  const probe = await startProbe(probeOptions);
  try {
    const report = await runCheck(typeof path === 'string' ? probe.base + path : path(probe.base), { allowLocal: true, timeoutMs: 1000, ...options });
    return { report, last: report.findings.at(-1)!, base: probe.base, log: probe.log, text: formatText(report, true) };
  } finally {
    await probe.close();
  }
}
const page = (res: http.ServerResponse) => (res.writeHead(200, { 'content-type': 'text/html' }).end('<html><title>Shop</title></html>'), true);

test('a wrong path names the address where the MCP server answers', async () => {
  for (const [entered, o] of [
    ['', {}],
    ['', { auth: false }],
    ['/', { auth: false, mcpPath: '/api/mcp' }],
    ['/account', { auth: false, mcpPath: '/account/mcp' }],
    ['/mcp', { auth: false, mcpPath: '/' }],
    ['/mcp', { auth: false, mcpPath: '/mcp/' }],
    ['/api', { mcpPath: '/some/path/only/the/metadata/knows' }],
  ] as [string, ProbeOptions][]) {
    const { last, base, text } = await check(entered, o);
    assert.equal(last.cause, 'not-mcp', text);
    assert.equal(last.endpoint, base + (o.mcpPath ?? '/mcp'), text);
    assert.ok(last.summary.includes(last.endpoint!) && last.fix!.includes(last.endpoint!), text);
  }
});

test('a web page at the entered address is no obstacle', async () => {
  const { last, base, text } = await check('/shop', { auth: false, intercept: (req, res) => req.url === '/shop' && page(res) });
  assert.equal(last.endpoint, `${base}/mcp`, text);
});

test('an old SSE server is found at /sse, for a host that uses it', async () => {
  const o: ProbeOptions = { auth: false, mcpPath: '/sse', faults: ['legacySseOnly'] };
  assert.match((await check('/x', o)).last.endpoint ?? '', /\/sse$/);
  assert.equal((await check('/x', o, { host: 'chatgpt' })).last.endpoint, undefined);
});

test('nothing is named that does not answer as an MCP server', async () => {
  const say = (status: number, headers: Record<string, string>, body = '') => (_: http.IncomingMessage, res: http.ServerResponse) => (res.writeHead(status, headers).end(body), true);
  const answers = {
    'a web page everywhere': (_: unknown, res: http.ServerResponse) => page(res),
    'a login for everything else': (req: http.IncomingMessage, res: http.ServerResponse) => (req.url === '/x' ? say(404, {}) : say(401, { 'www-authenticate': 'Basic realm="x"' }))(req, res),
    'a bare Bearer challenge': (req: http.IncomingMessage, res: http.ServerResponse) => (req.url === '/x' ? say(404, {}) : say(401, { 'www-authenticate': 'Bearer' }))(req, res),
    'JSON that is not MCP': (req: http.IncomingMessage, res: http.ServerResponse) => (req.url === '/x' ? say(404, {}) : say(200, { 'content-type': 'application/json' }, '{"jsonrpc":"2.0","id":1,"result":{}}'))(req, res),
    'metadata that names another site': (req: http.IncomingMessage, res: http.ServerResponse) => (req.url!.startsWith('/.well-known') ? say(200, { 'content-type': 'application/json' }, '{"resource":"https://other.example/mcp"}') : say(404, {}))(req, res),
  };
  for (const [name, intercept] of Object.entries(answers)) {
    const { last, text } = await check('/x', { intercept });
    assert.equal(last.cause, 'not-mcp', `${name}\n${text}`);
    assert.equal(last.endpoint, undefined, `${name}\n${text}`);
  }
});

test('the search sends few requests, and never registers', async () => {
  const { log } = await check('/x/y', { faults: ['noRegistration'], mcpPath: '/hidden', intercept: (req, res) => req.url!.startsWith('/.well-known') && (res.writeHead(404).end(), true) });
  // Four requests in "reach" and "firewall" come before, and four in "transport".
  assert.ok(log.length <= 20, String(log.length));
  assert.ok(!log.some((e) => /register|authorize|token/.test(e.path)));
});

test('a redirect names its target only if that is an MCP server', async (t) => {
  const target = await startProbe({ auth: false });
  t.after(() => target.close());
  const to = (location: string, status = 301): ProbeOptions => ({ intercept: (req, res) => req.url === '/old' && (res.writeHead(status, { location }).end(), true) });
  const good = await check('/old', to(target.url));
  assert.equal(good.last.cause, 'url-redirect', good.text);
  assert.equal(good.last.endpoint, target.url, good.text);
  const bad = await check('/old', { auth: false, mcpPath: '/hidden', ...to(`${target.base}/home`) });
  assert.equal(bad.last.endpoint, undefined, bad.text);
  assert.match(bad.last.fix!, /that is not one: it answers POST with HTTP 404/);
  const same = await check('/old', { auth: false, ...to('/mcp', 302) });
  assert.equal(same.last.endpoint, `${same.base}/mcp`, same.text);
});

test('fix offers the right address, and goes on with it', async () => {
  const probe = await startProbe({ auth: false });
  try {
    let out = '';
    const asked: string[] = [];
    const code = await fixLoop({
      url: probe.base,
      host: 'claude',
      check: (_, url) => runCheck(url, { allowLocal: true, timeoutMs: 1000 }),
      stack: async () => ({ projects: [], wordpress: true }),
      write: (s) => void (out += s),
      ask: async (q) => (asked.push(q), asked.length === 1 ? 'u' : 'q'),
    });
    assert.equal(code, 0, out);
    assert.equal(asked.length, 1);
    assert.ok(asked[0].includes(`[u] go on with ${probe.url}`), asked[0]);
    assert.ok(out.includes(`Enter this address in Claude: ${probe.url}`), out);
  } finally {
    await probe.close();
  }
});

/** Drops the first request that matches. */
function dropOnce(which: (req: http.IncomingMessage, body: { method?: string }) => boolean) {
  let dropped = 0;
  const intercept: ProbeOptions['intercept'] = (req, _, body) => {
    if (dropped || !which(req, (body ?? {}) as { method?: string })) return false;
    dropped++;
    req.socket.destroy();
    return true;
  };
  return { intercept, dropped: () => dropped };
}

test('one lost request is not a verdict, and is mentioned', async () => {
  const cases: [string, ProbeOptions, CheckOptions['host'], Parameters<typeof dropOnce>[0]][] = [
    ['the first request', { auth: false }, 'claude', () => true],
    ['initialize, for a host that opens with it', { auth: false }, 'codex', (() => { let n = 0; return (_, b) => b.method === 'initialize' && ++n === 2; })()],
    ['tools/list', { auth: false }, 'claude', (_, b) => b.method === 'tools/list'],
    ['resource metadata', {}, 'chatgpt', (r) => r.url!.includes('oauth-protected-resource')],
    ['sign-in metadata', {}, 'chatgpt', (r) => r.url!.includes('oauth-authorization-server')],
  ];
  for (const [name, o, host, which] of cases) {
    const d = dropOnce(which);
    const { report, text } = await check('/mcp', { ...o, intercept: d.intercept }, { host });
    assert.equal(d.dropped(), 1, name);
    assert.equal(report.verdict, 'pass', `${name}\n${text}`);
    assert.match(report.notes.join(), /only the second time/, `${name}\n${text}`);
  }
});

test('a host that is let further in than a neutral client is not blocked', async () => {
  const { last, base, text } = await check('/', { auth: false, intercept: (req, res) => req.url === '/' && !/Claude|httpx/.test(req.headers['user-agent']!) && (res.writeHead(403).end(), true) });
  assert.equal(last.endpoint, `${base}/mcp`, text);
});

test('one 403 for the user agent of the host is not a firewall', async () => {
  let sent = 0;
  const { report, text } = await check('/mcp', { auth: false, intercept: (req, res) => req.headers['user-agent'] === 'Claude-User' && !sent++ && (res.writeHead(403).end(), true) });
  assert.equal(report.verdict, 'pass', text);
  assert.match(report.notes.join(), /POST \/mcp \(HTTP 403\)/);
});

test('a client is never registered twice because of a lost answer', async () => {
  const d = dropOnce((r) => r.url === '/register');
  const { log, last, text } = await check('/mcp', { intercept: d.intercept }, { host: 'cursor' });
  const sent = log.filter((e) => e.path === '/register').map((e) => JSON.stringify(e.body));
  assert.equal(new Set(sent).size, sent.length, text);
  assert.equal(last.status, 'fail', text);
});

test('only answers that say nothing about the server count as one-off', () => {
  const r = (x: Partial<HttpResult>): HttpResult => ({ ok: true, status: 200, headers: new Headers(), contentType: '', text: '', ms: 1, ...x });
  for (const code of ['TIMEOUT', 'ECONNRESET', 'UND_ERR_SOCKET']) assert.ok(oneOff(r({ ok: false, error: { code, message: '' } })), code);
  for (const code of ['CERT_HAS_EXPIRED', 'NOT_PUBLIC', 'ENOTFOUND']) assert.ok(!oneOff(r({ ok: false, error: { code, message: '' } })), code);
  for (const status of [502, 503, 504]) assert.ok(oneOff(r({ status })), String(status));
  for (const status of [200, 401, 403, 404, 429, 500]) assert.ok(!oneOff(r({ status })), String(status));
});

test('a server that was asleep is a warning, with the time the host waits', async () => {
  const from = Date.now();
  const { report, text } = await check('/mcp', { auth: false, intercept: async () => (await new Promise((r) => setTimeout(r, Math.max(0, from + 900 - Date.now()))), false) }, { timeoutMs: 500, wakeMs: 3000 });
  const [reach] = report.findings;
  assert.equal(reach.cause, 'asleep', text);
  assert.equal(reach.status, 'warn');
  assert.match(reach.summary, /took 1 s to answer the first request\. After/);
  assert.equal(report.verdict, 'pass', text);
});

test('a late error from a gateway, or one late answer, is not a server that woke up', async () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const gone = await check('/mcp', { intercept: async (_, res) => (await wait(500), res.writeHead(502).end(), true) }, { timeoutMs: 300, wakeMs: 2000 });
  assert.equal(gone.last.cause, 'unreachable', gone.text);
  assert.match(gone.last.summary, /gave up with HTTP 502/);
  const slow = await check('/mcp', { auth: false, intercept: async () => (await wait(500), false) }, { timeoutMs: 300, wakeMs: 2000 });
  assert.equal(slow.last.cause, 'unreachable', slow.text);
  assert.match(slow.last.summary, /too slow/);
});

test('a server that never answers is given up on in a bounded time', async () => {
  const t0 = Date.now();
  const { last, text } = await check('/mcp', { intercept: () => new Promise(() => {}) }, { timeoutMs: 200, wakeMs: 600 });
  assert.equal(last.cause, 'unreachable', text);
  assert.match(last.summary, /in two tries/);
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});

test('the long wait is only for a server that takes the connection', async () => {
  // Accepts TCP, but never answers the TLS handshake.
  const s = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  s.on('clientError', () => {});
  const t0 = Date.now();
  const r = await request(`https://127.0.0.1:${(s.address() as AddressInfo).port}/`, { timeoutMs: 5000, connectMs: 200 });
  s.closeAllConnections();
  s.close();
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});
