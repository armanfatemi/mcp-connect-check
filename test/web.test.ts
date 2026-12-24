import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { startProbe, type Fault, type ProbeOptions } from '../src/probe/server.ts';
import { parseAddress, startWeb, type WebOptions } from '../src/web/server.ts';
import { CAUSES, type Cause, type Finding, type Report } from '../src/check/run.ts';
import { ERRORS } from '../src/errors.ts';
import { PLAIN_CAUSES, PLAIN_MESSAGES } from '../src/web/messages.ts';
import { PAGE } from '../src/web/page.ts';
import { command, resultView, stepView, type Message } from '../src/web/view.ts';
import { fakeDnsServer } from './dns.ts';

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
  assert.equal(result.next?.command, undefined);
  assert.match(result.next!.letter!.text, /160\.79\.104\.0/, 'a block this page cannot see is still possible');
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

const PUBLIC = 'https://check.example';
/** A page for strangers. It never reaches the internet: tests give it no name with a public address. */
const publicWeb = (o: Partial<WebOptions> = {}) => web({ allowLocal: false, publicUrl: PUBLIC, clientHeader: 'x-client', ...o });
const checkPublic = (w: Web, body: object, ip = '8.8.8.8') => check({ ...w, url: `http://127.0.0.1:${w.port}/` }, body, { origin: PUBLIC, 'x-client': ip });
/** A stand-in for the script of one check. */
const script = (body: string) => new URL(`data:text/javascript,${encodeURIComponent(`import { parentPort, workerData } from 'node:worker_threads';\n${body}`)}`);

test('a public page does not tell a private name from one that does not exist, or a slow one', async () => {
  const dns = await fakeDnsServer({ 'db.internal': ['10.0.0.5'], 'slow.example': null });
  open.push(dns);
  const w = await publicWeb({ dns: { servers: [dns.server], ms: 400 }, limits: { concurrentPerClient: 3 } });
  const names = ['db.internal', 'nothing.internal', 'slow.example'];
  const answers = await Promise.all(
    names.map(async (name) => {
      const t0 = performance.now();
      const { text, last } = await checkPublic(w, { url: `https://${name}/mcp` });
      assert.ok(performance.now() - t0 >= 390, name);
      assert.ok(last?.type === 'done' && last.result.problem, text);
      return text.replaceAll(name, 'NAME');
    }),
  );
  assert.equal(new Set(answers).size, 1, answers.join('\n'));
  assert.doesNotMatch(answers[0], /10\.0\.0/);
  // Asked directly, not through the system's resolver, whose few threads all checks share.
  for (const name of names) assert.ok(dns.asked.includes(name), name);
});

test('a public page limits what it sends to one destination, over all visitors', async () => {
  // Asks for the addresses in the query, goes to the first one it may use, then finishes.
  const worker = script(`const u = new URL(workerData.url);
    parentPort.on('message', ([address]) => {
      parentPort.postMessage({ type: 'contacted', address });
      parentPort.postMessage({ type: 'done', result: {} });
    });
    parentPort.postMessage({ type: 'connect', host: u.hostname, addresses: u.searchParams.get('a').split(',') });`);
  const w = await publicWeb({ worker, limits: { toHost: 2, toAddress: 4 } });
  let visitor = 0;
  const to = async (host: string, addresses: string) => (await checkPublic(w, { url: `https://${host}/?a=${addresses}` }, `8.8.8.${++visitor}`)).last;
  for (let i = 0; i < 2; i++) assert.equal((await to('a.example', '1.1.1.1'))?.type, 'done');
  const stopped = await to('a.example', '1.1.1.2');
  assert.ok(stopped?.type === 'error' && /too often/.test(stopped.title), JSON.stringify(stopped));
  assert.equal((await to('a.example.', '1.1.1.2'))?.type, 'error', 'a dot at the end is the same name');
  // Other names for the same address, as a wildcard record gives.
  assert.equal((await to('b.example', '1.1.1.1'))?.type, 'done');
  assert.equal((await to('c.example', '::ffff:1.1.1.1'))?.type, 'done');
  assert.equal((await to('d.example', '1.1.1.1'))?.type, 'error');
  // One address at its limit does not close a site that has others.
  assert.equal((await to('e.example', '1.1.1.1,9.9.9.9'))?.type, 'done');
  // A name that lists other sites' addresses uses up only the one it goes to.
  for (let i = 0; i < 4; i++) assert.equal((await to(`list${i}.example`, '8.8.4.4,104.16.0.1,104.16.0.2'))?.type, 'done');
  assert.equal((await to('list.example', '8.8.4.4'))?.type, 'error');
  assert.equal((await to('victim.example', '104.16.0.1'))?.type, 'done');
  for (let i = 0; i < 4; i++) assert.equal((await to(`v6-${i}.example`, `2606:4700::${i}`))?.type, 'done');
  assert.equal((await to('v6.example', '2606:4700::ffff'))?.type, 'error', 'one IPv6 /64 is one destination');
});

test('the real check asks before it connects', async () => {
  const dns = await fakeDnsServer({ 'mcp.example': ['192.0.1.1'] });
  open.push(dns);
  // With no requests left, the check ends before the first one.
  const w = await publicWeb({ dns: { servers: [dns.server], ms: 1000 }, limits: { toHost: 0 } });
  const { last } = await checkPublic(w, { url: 'https://mcp.example/mcp' });
  assert.ok(last?.type === 'error' && /too often/.test(last.title), JSON.stringify(last));
});

test('a public page has its own limit for the cloud test, and still does the rest', async () => {
  const worker = script(`parentPort.postMessage({ type: 'done', result: workerData.cloud ?? null });`);
  const ask = async (w: Web, ip: string, fromCloud = true) => {
    const { last } = await checkPublic(w, { url: 'https://a.example/', fromCloud }, ip);
    return (last as unknown as { result: { skip?: string } | null }).result;
  };
  const w = await publicWeb({ worker, limits: { cloudPerHour: 3, cloudPerHourPerClient: 2 } });
  assert.equal(await ask(w, '8.8.8.8', false), null);
  const got = [];
  for (const ip of ['8.8.8.8', '8.8.8.8', '8.8.8.8', '1.1.1.1', '9.9.9.9']) got.push(!(await ask(w, ip))!.skip);
  assert.deepEqual(got, [true, true, false, true, false]);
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

  // One customer with a /48 has 65,536 of these.
  const wide = await web({ limits: { perWindow: 2, perWindowWide: 3 }, clientHeader: 'X-Client' });
  const many = [];
  for (const ip of ['2606:4700:1:1::1', '2606:4700:1:2::1', '2606:4700:1:3::1', '2606:4700:1:4::1', '2606:4700:2:1::1', '8.8.8.8']) many.push((await check(wide, { url: '' }, { 'x-client': ip })).status);
  assert.deepEqual(many, [400, 400, 400, 429, 400, 400]);

  const slow = await server(() => {});
  const busy = await web({ limits: { concurrentPerWide: 1, checkMs: 400 }, clientHeader: 'X-Client' });
  const both = await Promise.all(['2606:4700:1:1::1', '2606:4700:1:2::1'].map((ip) => check(busy, { url: slow.url }, { 'x-client': ip })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 503]);

  const one = await web({ limits: { concurrentPerClient: 1, checkMs: 400 } });
  const [a, b] = await Promise.all([check(one, { url: slow.url }), check(one, { url: slow.url })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 503]);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await check(one, { url: slow.url })).status, 200, 'a finished check frees its place');
});

test('a check that keeps the processor busy is stopped at its time limit, and the page keeps serving', async () => {
  const stuck = `import { parentPort } from 'node:worker_threads';
    parentPort.postMessage({ type: 'step', step: { id: 'reach' } });
    setTimeout(() => { for (;;); }, 50);`;
  const w = await web({ limits: { checkMs: 1000 }, worker: new URL(`data:text/javascript,${encodeURIComponent(stuck)}`) });
  const t0 = Date.now();
  const running = check(w, { url: 'http://127.0.0.1:9/mcp' });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await send(w.url, { path: '/', method: 'GET' })).status, 200);
  assert.ok(Date.now() - t0 < 1000, 'the page answers while the check is stuck');
  const { last, messages } = await running;
  assert.ok(last?.type === 'error' && /too long/.test(last.title), JSON.stringify(last));
  assert.ok(messages.some((m) => m.type === 'step' && m.step.id === 'reach'), 'finished steps are still shown');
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
  assert.doesNotMatch(page.text, /<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)|\ssrc="https?:|<link[^>]*"https?:/);
  for (const [, path] of page.text.matchAll(/(?:src|href)="(?!https?:|#)([^"]+)"/g)) {
    const r = await get(`/${path}`);
    assert.equal(r.status, 200, path);
    assert.ok(r.headers['content-security-policy'], path);
  }
  const script = (await get('/client.js')).text;
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML/);
  const imports = [...script.matchAll(/^import .*from '\.(\/[^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['/match.js']);
  for (const p of imports) assert.doesNotMatch((await get(p)).text, /^import /m);
  for (const p of ['/nope', '/constructor', '/../package.json']) assert.equal((await get(p)).status, 404, p);
});

test('a page for others says who runs it, and only that page does', async () => {
  const text = async (o: Partial<WebOptions>) => (await send(`http://127.0.0.1:${(await web(o)).port}/`, { path: '/', method: 'GET' })).text;
  const hosted = await text({ allowLocal: false, publicUrl: 'https://check.example', contact: 'mailto:a"b@example.com' });
  assert.match(hosted, /may log your visit/);
  assert.match(hosted, /href="mailto:a&quot;b@example\.com"/);
  assert.match(await text({ allowLocal: false, publicUrl: 'https://check.example' }), /may log your visit, with your IP address\.<\/p>/);
  assert.doesNotMatch(await text({}), /may log your visit/);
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

/** What only shows after sign-in, which this page never does. */
const AFTER_SIGN_IN = new Set<Cause>(['registration-error', 'method-refused', 'redirect-refused', 'loopback-refused', 'authorize-error', 'token-form', 'token-error', 'no-refresh', 'refresh-refused', 'token-refused', 'blocked-after-sign-in', 'client-refused', 'client-grant']);
const report = (f: Partial<Finding>, r: Partial<Report> = {}): Report => ({
  url: 'https://site.example/mcp',
  host: 'claude',
  hostName: 'Claude',
  verdict: 'fail',
  findings: [{ step: 'transport', status: 'fail', summary: 'TECHNICAL', ...f }],
  notes: [],
  ...r,
});
const view = (r: Report) => resultView(r, r.url, false);
// "OAuth client" in quotes is what Claude's own field is called.
const JARGON = /(?<!")OAuth(?!,)|user.agent|\bedge\b|metadata|WWW-Authenticate|JSON|\bRFC\b|\bWAF\b|well-known\/|\b40[134]\b|initialize|tools\/list/i;

test('every cause the page can find has plain words, who has to act, and what to do', () => {
  for (const cause of CAUSES.filter((c) => !AFTER_SIGN_IN.has(c))) {
    for (const status of ['fail', 'warn'] as const) {
      const a = status === 'fail' ? view(report({ cause })).problem! : view(report({ cause, status }, { verdict: 'pass' })).warnings[0];
      assert.notEqual(a.title, 'This page could not finish the check.', cause);
      assert.notEqual(a.title, 'Something here is unusual.', cause);
      assert.doesNotMatch([a.title, a.why, a.who, ...a.steps].join(' '), JARGON, cause);
      assert.match(a.who, /You|host|built|service|account/, cause);
      assert.ok(a.steps.length > 0, cause);
      assert.equal(a.steps.some((s) => /message below/.test(s)) && !a.letter, false, `${cause} promises a message`);
      assert.equal(a.saw, 'TECHNICAL', 'the exact words stay available');
    }
  }
});

test('when the MCP server was found elsewhere, the page gives that address to enter', () => {
  const endpoint = 'https://site.example/api/mcp';
  for (const cause of ['not-mcp', 'url-redirect', 'legacy-sse'] as const) {
    const a = view(report({ cause, endpoint, fix: `Enter ${endpoint}` })).problem!;
    assert.equal(a.enter, endpoint, cause);
    assert.match(a.who, /yourself/);
  }
  assert.equal(view(report({ cause: 'url-redirect', summary: 'The URL answers POST with a redirect (302) to /login.', fix: 'x' })).problem!.enter, undefined, 'the check tried that one');
});

test('on WordPress the advice names WordPress, and a closed site is not blamed on the plugin', () => {
  const url = 'https://site.example/wp-json/mcp/v1/server';
  const wp = (f: Partial<Finding>) => view(report(f, { url })).problem!;
  assert.match(wp({ cause: 'resource-metadata', step: 'auth.resource', summary: 'No protected resource metadata (RFC 9728) found.' }).title, /MCP plugin gives Claude no way to sign in/);
  assert.match(wp({ cause: 'resource-metadata', step: 'auth.resource', summary: 'x', evidence: ['GET https://site.example/.well-known/oauth-protected-resource: HTTP 403'] }).title, /hides the information/);
  assert.match(wp({ cause: 'not-mcp', summary: 'POST initialize got HTTP 404' }).steps.join(' '), /Settings > Permalinks/);
  const seen: Finding[] = [
    { step: 'transport', status: 'pass', summary: 'ok', evidence: ['POST initialize: HTTP 401 {"code":"rest_not_logged_in"}'] },
    { step: 'auth.challenge', status: 'warn', cause: 'no-challenge', summary: 'no challenge' },
    { step: 'auth.resource', status: 'fail', cause: 'resource-metadata', summary: 'No protected resource metadata (RFC 9728) found.' },
  ];
  const r = view({ ...report({}, { url }), findings: seen });
  assert.match(r.problem!.title, /closed to Claude before it can sign in/);
  assert.equal(r.problem!.letter!.to, 'whoever built your site');
  assert.deepEqual(r.warnings, [], 'one fault gives one answer');
});

test('a setting of n8n is not blamed on a firewall or a developer', () => {
  const r = view(report({ cause: 'blocked', evidence: ['POST initialize: HTTP 403 Authorization data is wrong!'] })).problem!;
  assert.match(r.title, /^n8n/);
  assert.match(r.who, /You can do this yourself/);
  assert.equal(r.letter, undefined);
  assert.deepEqual(r.perSdk, []);
});

test('a server fault is not called a wrong address, and a block elsewhere names the sign-in service', () => {
  assert.match(view(report({ cause: 'not-mcp', summary: 'POST initialize got HTTP 502; expected 200' })).problem!.title, /error of its own/);
  const a = view(report({ cause: 'ua-blocked', step: 'auth.server', summary: 'A firewall in front of login.example blocks the user agent Claude uses for sign-in' })).problem!;
  assert.match(a.who, /sign-in service/);
  assert.match(a.letter!.text, /https:\/\/login\.example\//);
  assert.doesNotMatch(a.letter!.text, /everything under/);
});

test('a server that needs a client ID is not called broken, and says which callback to enter', () => {
  const need = (host: 'claude' | 'chatgpt', redirectUri: string) => view(report({ step: 'register', status: 'need', cause: 'needs-client-id' }, { host, verdict: 'needs-client-id', facts: { headers: {}, redirectUri } }));
  const r = need('claude', 'https://claude.ai/api/mcp/auth_callback');
  assert.match(r.lead, /Nothing is broken/);
  assert.deepEqual(r.causes, ['needs-client-id']);
  assert.match(r.problem!.steps.join(' '), /enter https:\/\/claude\.ai\/api\/mcp\/auth_callback\./);
  assert.match(r.next!.command!, /--client-id YOUR_CLIENT_ID --login/);
  assert.match(need('chatgpt', 'https://chatgpt.com/connector/oauth/{callback_id}').problem!.letter!.text, /the one that ChatGPT shows for your server/);
});

test('a message to send holds no secrets', () => {
  const key = 'sk4f9a8b7c6d5e4f3a2b1';
  for (const cause of CAUSES.filter((c) => !AFTER_SIGN_IN.has(c))) {
    const r = view(report({ cause, summary: `GET https://site.example/${key}/mcp?token=hunter2 Bearer abcdefghijk` }, { url: `https://site.example/${key}/mcp?api_key=hunter2` }));
    assert.doesNotMatch(r.problem!.letter?.text ?? '', new RegExp(`${key}|hunter2|abcdefghijk`), cause);
  }
  const pass = view(report({ status: 'pass' }, { verdict: 'pass', url: `https://site.example/${key}/mcp?api_key=hunter2` }));
  assert.doesNotMatch(pass.next!.letter!.text, new RegExp(`${key}|hunter2`));
});

test('step texts are plain, with the exact words next to them', () => {
  const s = stepView({ step: 'auth.resource', status: 'pass', summary: 'Protected resource metadata OK' }, 'claude');
  assert.doesNotMatch(s.plain, JARGON);
  assert.equal(s.summary, 'Protected resource metadata OK');
});

test('every known message is on the page, in plain words and with its own address', () => {
  const used = new Set(ERRORS.flatMap((e) => e.causes.map((c) => c.short)));
  assert.deepEqual([...used].sort(), Object.keys(PLAIN_CAUSES).sort());
  assert.deepEqual(ERRORS.map((e) => e.id).sort(), Object.keys(PLAIN_MESSAGES).sort());
  const ids = [...PAGE.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'an id is used twice');
  for (const e of ERRORS) {
    assert.ok(ids.includes(e.id) && PAGE.includes(`href="#${e.id}"`), e.id);
    for (const c of e.causes) assert.ok(PLAIN_CAUSES[c.short].finds.every((f) => !AFTER_SIGN_IN.has(f)), c.short);
  }
});
