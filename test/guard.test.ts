import { afterEach, test } from 'node:test';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import type dns from 'node:dns';
import { readFile, readdir } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { isPublicAddress, type Guard } from '../src/check/guard.ts';
import { guardRequests, request } from '../src/check/http.ts';
import { runCheck } from '../src/check/run.ts';
import { startProbe } from '../src/probe/server.ts';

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
function fakeDns(...answers: string[][]): typeof dns.lookup {
  let n = 0;
  return ((_h: string, _o: object, cb: (e: null, a: object[]) => void) => {
    const now = answers[Math.min(n++, answers.length - 1)];
    cb(null, now.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  }) as unknown as typeof dns.lookup;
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

test('nothing in a check can send around the guard', async () => {
  const dir = path.join(import.meta.dirname, '..', 'src', 'check');
  for (const f of await readdir(dir)) {
    const s = await readFile(path.join(dir, f), 'utf8');
    // http.ts holds the guard; cloud.ts talks to globalping.io only.
    if (f !== 'http.ts' && f !== 'cloud.ts') assert.doesNotMatch(s, /\bfetch\(|https?\.(request|get)\(|(net|tls)\.connect\(/, f);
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
