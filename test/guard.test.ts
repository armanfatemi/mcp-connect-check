import { afterEach, test } from 'node:test';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import { isPublicAddress, publicNames, type Guard, type Resolve } from '../src/check/guard.ts';
import { guardRequests, oneConnection, request } from '../src/check/http.ts';
import { runCheck } from '../src/check/run.ts';
import { startProbe } from '../src/probe/server.ts';
import { fakeDnsServer } from './dns.ts';

afterEach(() => guardRequests(undefined));

/** A server that counts what reaches it. */
async function listen(handler: http.RequestListener = (_, res) => void res.end('{}')) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref(); // a failed assertion must not keep the process alive
  const { port } = server.address() as AddressInfo;
  return { port, url: `http://127.0.0.1:${port}`, hits: () => hits, close: () => (server.closeAllConnections(), server.close()) };
}

/** DNS that answers from a list, one entry per lookup, repeating the last. */
function fakeDns(...answers: string[][]): Resolve {
  let n = 0;
  return async () => answers[Math.min(n++, answers.length - 1)].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
}

test('only addresses on the public internet count as public', () => {
  const no = [
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.100.100.200', '100.127.255.255', '127.0.0.1', '127.9.9.9', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.0.0.192', '192.0.2.1', '192.88.99.1', '192.168.1.1', '198.18.0.1', '198.19.255.255', '198.51.100.1', '203.0.113.9', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255', '168.63.129.16',
    '::', '::1', '::7f00:1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'fe80::1%lo0', 'fec0::1', 'ff02::1', '100::1', '2001:db8::1', '3fff::1', '5f00::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '::ffff:0:127.0.0.1', '64:ff9b::10.0.0.1', '64:ff9b::a9fe:a9fe', '64:ff9b::', '64:ff9b:1::808:808', '2002:7f00:1::', '2002:808:808::1', '2001:0:7f00:1::1',
    '', 'localhost', '1.2.3',
  ];
  const yes = ['1.1.1.1', '8.8.8.8', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '192.0.1.1', '198.17.0.1', '223.255.255.255', '2606:4700::1111', '2a00:1450:4001:80b::200e', '2001:4860:4860::8888', '::ffff:8.8.8.8', '64:ff9b::808:808'];
  assert.deepEqual(no.filter(isPublicAddress), []);
  assert.deepEqual(yes.filter((ip) => !isPublicAddress(ip)), []);
});

test("this machine's neighbours are not public, whatever their address", (t) => {
  const on = (...cidrs: (string | null)[]) => t.mock.method(os, 'networkInterfaces', () => ({ eth0: cidrs.map((cidr) => ({ address: cidr?.split('/')[0] ?? '9.9.9.9', family: cidr?.includes(':') ? 'IPv6' : 'IPv4', cidr })) }) as unknown as ReturnType<typeof os.networkInterfaces>);
  const allowed = (...ips: string[]) => ips.filter(isPublicAddress);

  on('8.8.20.7/20', '2606:4700:1:2::5/64');
  assert.deepEqual(allowed('8.8.20.7', '8.8.16.1', '8.8.31.254', '::ffff:8.8.16.1', '64:ff9b::808:1001', '2606:4700:1:2:ffff::1'), []);
  assert.deepEqual(allowed('8.8.15.255', '8.8.32.1', '2606:4700:1:3::1').length, 3);

  on('8.8.20.7/32', '2606:4700:1:2::5/128');
  assert.deepEqual(allowed('8.8.20.7', '2606:4700:1:2::5'), []);
  assert.deepEqual(allowed('8.8.20.8', '2606:4700:1:2::6').length, 2);

  on('8.8.20.7/0', '2606:4700::5/0', null);
  assert.deepEqual(allowed('8.8.20.7', '9.9.9.9'), []);
  assert.deepEqual(allowed('1.1.1.1', '2a00:1450:4001:80b::200e').length, 2, 'a /0 does not close the internet');
});

test('names for strangers: DNS is asked directly, and every failure looks the same', async (t) => {
  const s = await fakeDnsServer({ 'ok.example': ['8.8.8.8'], 'many.example': Array.from({ length: 20 }, (_, i) => `8.8.8.${i}`), 'db.internal': ['10.0.0.5'], 'mixed.example': ['8.8.8.8', '10.0.0.5'], 'slow.example': null });
  t.after(s.close);
  const resolve = publicNames({ servers: [s.server], ms: 400 });
  assert.deepEqual(await resolve('ok.example'), [{ address: '8.8.8.8', family: 4 }]);
  assert.equal((await resolve('many.example')).length, 8);

  guardRequests({ allow: isPublicAddress, resolve });
  const outcomes = await Promise.all(
    ['nothing.internal', 'db.internal', 'mixed.example', 'slow.example'].map(async (name) => {
      const t0 = performance.now();
      const { error } = await request(`http://${name}/`, { timeoutMs: 2000 });
      const [f] = (await runCheck(`https://${name}/mcp`, { noRegister: true, timeoutMs: 2000 })).findings;
      assert.equal(f.cause, 'dns');
      const ms = performance.now() - t0;
      assert.ok(ms > 780 && ms < 1500, `${name}: ${ms} ms`); // two lookups
      return JSON.stringify([error, f]).replaceAll(name, 'NAME');
    }),
  );
  assert.equal(new Set(outcomes).size, 1, outcomes.join('\n'));
  assert.doesNotMatch(outcomes[0], /10\.0\.0/);
});

test('without a guard, names go to the system resolver', async (t) => {
  const asked: string[] = [];
  t.mock.method(dns.promises, 'lookup', async (name: string) => (asked.push(name), [{ address: '10.0.0.5', family: 4 }]));
  const { findings } = await runCheck('https://vpn.example/mcp', { noRegister: true, timeoutMs: 500 });
  assert.match(findings[0].summary, /non-public address \(10\.0\.0\.5\)/);
  assert.deepEqual(asked, ['vpn.example']);
});

test('an address written into a URL is refused, however it is written', async () => {
  const canary = await listen();
  guardRequests({ allow: isPublicAddress });
  const p = canary.port;
  for (const host of ['127.0.0.1', '127.0.0.1.', '2130706433', '0x7f000001', '0177.0.0.1', '127.1', '0', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '１２７.0.0.1', 'localhost', 'LOCALHOST', 'localhost.']) {
    const r = await request(`http://${host}:${p}/`, { timeoutMs: 1000 });
    // "localhost." may not resolve at all, depending on the system.
    if (host !== 'localhost.') assert.equal(r.error?.code, 'NOT_PUBLIC', `${host}: ${JSON.stringify(r)}`);
    assert.equal(r.ok, false, host);
  }
  for (const url of ['file:///etc/passwd', 'ftp://example.com/', 'data:,x', 'not a url', '']) assert.equal((await request(url, { timeoutMs: 1000 })).error?.code, 'NOT_HTTP', url);
  assert.equal(canary.hits(), 0);
  canary.close();
});

test('a name is refused when any of its addresses is private, and only listed ports are used', async () => {
  const ask = async (addresses: string[], port = 443, ports?: number[]) => {
    guardRequests({ allow: isPublicAddress, resolve: fakeDns(addresses), ports });
    return (await request(`https://mcp.example:${port}/`, { timeoutMs: 300 })).error?.code;
  };
  assert.equal(await ask(['10.0.0.1']), 'NOT_PUBLIC');
  assert.equal(await ask(['8.8.8.8', '169.254.169.254']), 'NOT_PUBLIC');
  assert.equal(await ask(['::ffff:127.0.0.1']), 'NOT_PUBLIC');
  assert.equal(await ask([]), 'NOT_PUBLIC');
  assert.equal(await ask(['8.8.8.8'], 22, [80, 443]), 'PORT_REFUSED');
});

test('DNS rebinding: the address connected to is the one that was checked', async () => {
  const canary = await listen();
  // The first answer is allowed, every later one is not.
  const resolve = fakeDns(['127.0.0.1'], ['127.0.0.2']);
  guardRequests({ allow: (a) => a === '127.0.0.1', resolve });
  const url = `http://rebind.example:${canary.port}/`;
  assert.equal((await request(url, { timeoutMs: 1000 })).status, 200, 'the allowed answer is used for the connection');
  assert.equal((await request(url, { timeoutMs: 1000 })).error?.code, 'NOT_PUBLIC', 'the next request is checked again');
  assert.equal(canary.hits(), 1);
  canary.close();
});

/** An MCP server whose metadata names other places. Only its own port is allowed. */
async function hostile(o: { metadata?: (own: string) => string; issuer?: string; redirect?: string }) {
  const server = await listen((req, res) => {
    const own = `http://${req.headers.host}`;
    const json = (status: number, body: unknown, headers = {}) => void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (o.redirect && req.url === '/mcp') return void res.writeHead(307, { location: o.redirect }).end();
    if (req.url === '/prm') return json(200, { resource: `${own}/mcp`, authorization_servers: [o.issuer ?? own] });
    json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${o.metadata?.(own) ?? `${own}/prm`}"` });
  });
  const guard: Guard = { allow: (_, port) => port === server.port };
  return { ...server, guard };
}
const check = (url: string) => runCheck(url, { host: 'cursor', noRegister: true, timeoutMs: 1000 });

test('addresses named in metadata are refused before anything is sent', async () => {
  const canary = await listen();
  for (const target of [canary.url, `http://localhost:${canary.port}`, `http://[::ffff:127.0.0.1]:${canary.port}`]) {
    const a = await hostile({ metadata: () => `${target}/latest/meta-data/` });
    guardRequests(a.guard);
    const r1 = await check(`${a.url}/mcp`);
    assert.equal(r1.failedStep, 'auth.resource', JSON.stringify(r1.findings));
    assert.match(r1.findings.at(-1)!.summary, /not on the public internet/);
    a.close();

    const b = await hostile({ issuer: target });
    guardRequests(b.guard);
    const r2 = await check(`${b.url}/mcp`);
    assert.equal(r2.failedStep, 'auth.server', JSON.stringify(r2.findings));
    b.close();
  }
  assert.equal(canary.hits(), 0);
  canary.close();
});

test('redirects are not a way around it', async () => {
  const canary = await listen();
  const away = await hostile({ redirect: `${canary.url}/` });
  guardRequests(away.guard);
  assert.equal((await check(`${away.url}/mcp`)).failedStep, 'reach');
  away.close();

  // The same name, which resolves to a private address once the redirect is followed.
  const same = await hostile({ redirect: '/moved' });
  guardRequests({ allow: (a) => a === '127.0.0.1', resolve: fakeDns(['127.0.0.1'], ['10.0.0.1']) });
  const r = await request(`http://rebind.example:${same.port}/mcp`, { method: 'POST', body: '{}', timeoutMs: 1000 });
  assert.equal(r.status, 307, 'redirects are returned, not followed');
  assert.equal((await request(`http://rebind.example:${same.port}/moved`, { timeoutMs: 1000 })).error?.code, 'NOT_PUBLIC');
  assert.equal(same.hits(), 1);
  assert.equal(canary.hits(), 0);
  same.close();
  canary.close();
});

test('a guarded check gives the same answers as an ordinary one', async (t) => {
  for (const faults of [[], ['sseHoldOpen'], ['botChallenge'], ['hostCheck421'], ['redirectSameHost'], ['legacySseOnly'], ['toolsListHangs']] as const) {
    const probe = await startProbe({ faults: [...faults], auth: false });
    t.after(() => probe.close());
    const run = async (g?: Guard) => {
      guardRequests(g);
      const r = await runCheck(probe.url, { allowLocal: true, noRegister: true, timeoutMs: 400 });
      return [r.verdict, r.findings.map((f) => `${f.step} ${f.status} ${f.cause}`)];
    };
    assert.deepEqual(await run({ allow: () => true }), await run(), faults[0]);
  }
});

/**
 * A healthy server with sign-in, reached as mcp.example, which only the
 * guard's own resolver knows. `change` alters one answer before it is sent.
 */
interface Answer {
  status: number;
  headers: Record<string, string>;
  body: string;
}
type Change = (path: string, a: Answer, method: string) => void;
async function named(change: Change = () => {}) {
  const probe = await startProbe({ faults: [] });
  const front = http.createServer(async (req, res) => {
    const base = `http://mcp.example:${port}`;
    const swap = (s: string, from: string, to: string) => s.replaceAll(from, to).replaceAll(encodeURIComponent(from), encodeURIComponent(to));
    let body = '';
    for await (const c of req) body += c;
    const { host, connection, 'content-length': _, ...headers } = req.headers as Record<string, string>;
    const r = await fetch(probe.base + swap(req.url!, base, probe.base), { method: req.method, headers, body: body ? swap(body, base, probe.base) : undefined, redirect: 'manual' });
    const a: Answer = { status: r.status, headers: {}, body: swap(await r.text(), probe.base, base) };
    for (const [k, v] of r.headers) if (!/^(content-length|transfer-encoding|connection|keep-alive|date)$/.test(k)) a.headers[k] = swap(v, probe.base, base);
    change(req.url!.split('?')[0], a, req.method!);
    res.writeHead(a.status, a.headers).end(a.body);
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  front.unref();
  const { port } = front.address() as AddressInfo;
  return { port, url: `http://mcp.example:${port}/mcp`, close: () => (front.closeAllConnections(), front.close(), probe.close()) };
}

test('every request of a check goes through the guard', async (t) => {
  const s = await named();
  t.after(s.close);
  const hosts: string[] = [];
  // A request sent any other way fails, because no other resolver knows the name.
  guardRequests({ allow: () => true, resolve: async (name) => (hosts.push(name), [{ address: '127.0.0.1', family: 4 }]) });
  for (const host of ['claude', 'chatgpt', 'cursor', 'codex'] as const) {
    const r = await runCheck(s.url, { host, allowLocal: true, timeoutMs: 2000 });
    assert.equal(r.verdict, 'pass', JSON.stringify(r.findings.filter((f) => f.status === 'fail')));
    for (const id of ['token', 'refresh', 'tools.list']) assert.ok(r.findings.some((f) => f.step === id && f.status !== 'skip'), `${host} ${id}`);
  }
  assert.deepEqual([...new Set(hosts)], ['mcp.example']);
});

test('no URL that a server can name leads to a private address', async (t) => {
  let hits = 0;
  // Counts connections, not requests: a port scan needs no more.
  const canary = net.createServer((c) => (hits++, c.destroy()));
  await new Promise<void>((r) => canary.listen(0, '127.0.0.1', r));
  t.after(() => canary.close());
  const { port } = canary.address() as AddressInfo;

  const inJson = (path: RegExp, field: string, value: (to: string) => unknown) => (to: string): Change => (p, a) => {
    if (path.test(p)) a.body = JSON.stringify({ ...JSON.parse(a.body), [field]: value(to) });
  };
  const redirect = (path: RegExp, status: number) => (to: string): Change => (p, a) => {
    if (path.test(p)) Object.assign(a, { status, headers: { location: to }, body: '' });
  };
  const PRM = /oauth-protected-resource/;
  const AS = /oauth-authorization-server|openid-configuration/;
  const same = (to: string) => to;
  const kinds: Record<string, { change(to: string): Change; used: boolean }> = {
    resource_metadata: { change: (to) => (_, a) => void (a.headers['www-authenticate'] &&= `Bearer resource_metadata="${to}"`), used: true },
    authorization_servers: { change: inJson(PRM, 'authorization_servers', (to) => [to]), used: true },
    registration_endpoint: { change: (to) => (p, a) => (inJson(AS, 'registration_endpoint', same)(to)(p, a, ''), inJson(AS, 'client_id_metadata_document_supported', () => false)(to)(p, a, '')), used: true },
    authorization_endpoint: { change: inJson(AS, 'authorization_endpoint', same), used: true },
    token_endpoint: { change: inJson(AS, 'token_endpoint', same), used: true },
    // Tried without a token, to see whether an MCP server answers there.
    'redirect of the server to another host (307)': { change: redirect(/^\/mcp/, 307), used: true },
    'redirect of the server to another host (302)': { change: redirect(/^\/mcp/, 302), used: true },
    // The check does not open these today. If it starts to, the guard must hold there too.
    // Tokens are revoked only at a server that took part in the sign-in.
    revocation_endpoint: { change: inJson(AS, 'revocation_endpoint', same), used: false },
    resource: { change: inJson(PRM, 'resource', same), used: false },
    issuer: { change: inJson(AS, 'issuer', same), used: false },
    jwks_uri: { change: inJson(AS, 'jwks_uri', same), used: false },
    'redirect of the resource metadata': { change: redirect(PRM, 302), used: false },
    'redirect of the issuer metadata': { change: redirect(AS, 302), used: false },
    'redirect of the sign-in page': { change: redirect(/authorize/, 302), used: false },
    'legacy SSE endpoint': { change: (to) => (p, a, method) => void (p === '/mcp' && Object.assign(a, method === 'GET' ? { status: 200, headers: { 'content-type': 'text/event-stream' }, body: `event: endpoint\ndata: ${to}\n\n` } : { status: 405, headers: {}, body: '' })), used: false },
  };
  for (const [kind, { change, used }] of Object.entries(kinds)) {
    // Once as an address, and once as a name whose address is private.
    for (const to of [`http://127.0.0.1:${port}/x`, `http://db.internal:${port}/x`]) {
      const s = await named(change(to));
      t.after(s.close);
      const resolve: Resolve = async () => [{ address: '127.0.0.1', family: 4 }];
      // Tokens are revoked only after a login. The server consents by itself, so nobody is asked.
      const login = { timeoutMs: 100, open: async () => {}, paste: async () => '' };
      const run = () => runCheck(s.url, { host: 'claude', allowLocal: true, timeoutMs: 1000, login });
      hits = 0;
      guardRequests({ allow: () => true, resolve });
      await run();
      assert.equal(hits > 0, used, `${kind}: ${hits} connections when the address is allowed`);
      hits = 0;
      guardRequests({ allow: (_, p) => p !== port, resolve });
      await run();
      assert.equal(hits, 0, `${kind} ${to}`);
    }
  }
});

test('guarded requests unpack compressed answers, up to the size limit', async () => {
  let encoding = 'gzip';
  let packed = zlib.gzipSync('{"ok":true}');
  const s = await listen((_, res) => void res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': encoding }).end(packed));
  guardRequests({ allow: () => true });
  try {
    for (const [name, pack] of [['gzip', zlib.gzipSync], ['deflate', zlib.deflateSync], ['br', zlib.brotliCompressSync]] as const) {
      encoding = name;
      packed = pack('{"ok":true}');
      const r = await request(s.url.replace('http:', 'HTTP:'), { timeoutMs: 1000 });
      assert.equal(r.text, '{"ok":true}', name);
      assert.ok(!r.bodyTimedOut, name);
    }
    packed = zlib.brotliCompressSync(Buffer.alloc(200_000_000, 97)); // under 1 kB on the wire
    const bomb = await request(s.url, { timeoutMs: 5000 });
    assert.ok(bomb.text.length < 3_000_000, String(bomb.text.length));
    packed = Buffer.from('not brotli');
    assert.equal((await request(s.url, { timeoutMs: 1000 })).bodyTimedOut, true);
  } finally {
    s.close();
  }
});

test('a resource made of slashes does not keep the check busy', async () => {
  const s: Awaited<ReturnType<typeof listen>> = await listen((req, res) => {
    if (req.method === 'POST') return void res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${s.url}/m"` }).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ resource: 'x' + '/'.repeat(1_000_000) + 'x', authorization_servers: [s.url] }));
  });
  try {
    const t0 = Date.now();
    await runCheck(`${s.url}/mcp`, { allowLocal: true, noRegister: true, timeoutMs: 1000 });
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  } finally {
    s.close();
  }
});

test('a metadata document is read only up to a small size', async (t) => {
  let padding = 0;
  const s: Awaited<ReturnType<typeof listen>> = await listen((req, res) => {
    if (req.method === 'POST') return void res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${s.url}/m"` }).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ resource: `${s.url}/mcp`, authorization_servers: [s.url], x: 'x'.repeat(padding) }));
  });
  t.after(s.close);
  for (const guard of [{ allow: () => true }, undefined]) {
    guardRequests(guard);
    for (const [size, failsAt] of [[100_000, 'auth.server'], [1_000_000, 'auth.resource']] as const) {
      padding = size;
      assert.equal((await runCheck(`${s.url}/mcp`, { allowLocal: true, noRegister: true, timeoutMs: 2000 })).failedStep, failsAt);
    }
  }
});

test('each connection waits until the page has counted it', async (t) => {
  const s = await listen();
  t.after(s.close);
  const asked: string[] = [];
  let answer = () => {};
  guardRequests({ allow: () => true, resolve: fakeDns(['127.0.0.1']), admit: (host, addresses) => (asked.push(`${host} ${addresses}`), new Promise((r) => (answer = r))) });
  for (const host of ['mcp.example', '127.0.0.1']) {
    const before = s.hits();
    const r = request(`http://${host}:${s.port}/`, { timeoutMs: 2000 });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(s.hits(), before, host);
    answer();
    assert.equal((await r).status, 200);
  }
  assert.deepEqual(asked, ['mcp.example 127.0.0.1', '127.0.0.1 127.0.0.1']);
});

test('each request is counted, also on a connection that is still open, and only the address it went to', async (t) => {
  const s = await listen();
  t.after(s.close);
  const asked: string[] = [];
  const contacted: string[] = [];
  guardRequests({
    allow: () => true,
    resolve: fakeDns(['127.0.0.1', '127.0.0.2', '127.0.0.3']),
    admit: async (host, addresses) => (asked.push(`${host} ${addresses}`), addresses.filter((a) => a !== '127.0.0.3')),
    contacted: (a) => void contacted.push(a),
  });
  const url = `http://mcp.example:${s.port}/`;
  const agent = oneConnection(new URL(url));
  t.after(() => agent.destroy());
  for (let i = 0; i < 3; i++) assert.equal((await request(url, { timeoutMs: 2000, agent })).status, 200);
  assert.deepEqual(asked, ['mcp.example 127.0.0.1,127.0.0.2,127.0.0.3', 'mcp.example 127.0.0.1', 'mcp.example 127.0.0.1']);
  assert.deepEqual(contacted, ['127.0.0.1', '127.0.0.1', '127.0.0.1']);
  assert.equal((await request(`http://127.0.0.1:${s.port}/`, { timeoutMs: 2000 })).status, 200);
  assert.equal(contacted.length, 4);
});
