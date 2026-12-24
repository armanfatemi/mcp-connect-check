// The relay exists for broken servers, so none of them may end it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { diagnose } from '../src/relay/diagnose.ts';
import { startRelay, type Relay, type RelayOptions } from '../src/relay/relay.ts';
import { relayMarkdown } from '../src/relay/run.ts';

const listen = async (s: net.Server) => {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};
/** A relay in front of a server that writes these bytes for every request it gets. */
async function raw<T>(write: (s: net.Socket, request: string) => void, fn: (relay: Relay) => Promise<T>): Promise<T> {
  const open = new Set<net.Socket>();
  const s = net.createServer((c) => {
    open.add(c);
    c.on('error', () => {}).on('data', (d) => write(c, d.toString('latin1')));
  });
  const relay = await startRelay({ upstream: `${await listen(s)}/mcp` });
  try {
    return await fn(relay);
  } finally {
    await relay.close();
    for (const c of open) c.destroy();
    s.close();
  }
}
async function front<T>(handler: http.RequestListener, fn: (relay: Relay, origin: string) => Promise<T>, o: Partial<RelayOptions> = {}): Promise<T> {
  const s = http.createServer(handler);
  const origin = await listen(s);
  const relay = await startRelay({ upstream: `${origin}/mcp`, ...o });
  try {
    return await fn(relay, origin);
  } finally {
    await relay.close();
    s.closeAllConnections();
    s.close();
  }
}
const send = (url: string, o: http.RequestOptions & { body?: string | Buffer } = {}) =>
  new Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders; error?: string }>((resolve) => {
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, agent: false, ...o }, (r) => {
      const parts: Buffer[] = [];
      const done = (error?: string) => resolve({ status: r.statusCode!, body: Buffer.concat(parts), headers: r.headers, error });
      r.on('data', (c) => parts.push(c)).on('end', () => done()).on('error', (e) => done(String(e)));
    });
    req.on('error', (e) => resolve({ status: 0, body: Buffer.alloc(0), headers: {}, error: String(e) })).end(o.method === 'GET' || o.method === 'HEAD' ? undefined : (o.body ?? '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'));
  });
const JSON_TYPE = 'Content-Type: application/json\r\n';
const HTML = 'Content-Type: text/html\r\n';

test('no broken answer ends the relay, and the recording says what was wrong', async () => {
  // Path, raw answer, what the host gets, what the recording says.
  const cases: [string, string, number, RegExp][] = [
    ['/token', `HTTP/1.1 400 Bad\r\n${JSON_TYPE}Content-Length: 25\r\n\r\n{"error":"invalid_grant","error_description":"x"}`, 400, /longer than its Content-Length of 25 bytes/],
    ['/authorize', `HTTP/1.1 200 OK\r\n${HTML}Content-Length: 6\r\n\r\n<form>x`, 200, /longer than its Content-Length/],
    ['/mcp', `HTTP/1.1 200 OK\r\n${JSON_TYPE}Content-Length: 5\r\n\r\n{"jsonrpc":"2.0"}`, 200, /longer than its Content-Length/],
    ['/token', `HTTP/1.1 204 No Content\r\n${JSON_TYPE}Content-Length: 2\r\n\r\n{}`, 204, /with HTTP 204 must not have/],
    ['/token', `HTTP/1.1 304 Not Modified\r\n${JSON_TYPE}\r\n{}`, 304, /with HTTP 304 must not have/],
    ['/token', `HTTP/1.1 099 X\r\n${JSON_TYPE}Content-Length: 2\r\n\r\n{}`, 502, /no HTTP status 099/],
    ['/mcp', 'HTTP/1.1 000 X\r\nContent-Length: 0\r\n\r\n', 502, /no HTTP status 000/],
    ['/mcp', 'HTTP/1.1 101 Switching\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\nabc', 502, /HTTP 101/],
    ['/token', `HTTP/1.1 200 OK\r\n${JSON_TYPE}Content-Encoding: gzip\r\nContent-Length: 5\r\n\r\nhello`, 502, /not valid gzip/],
    ['/token', `HTTP/1.1 200 OK\r\n${JSON_TYPE}Transfer-Encoding: chunked\r\n\r\nzz\r\n{}`, 0, /its body is not valid HTTP/],
    ['/mcp', 'HTTP/1.1 1000 X\r\n\r\n', 502, /not valid HTTP/],
    ['/mcp', 'hello', 502, /not valid HTTP/],
    ['/mcp', 'HTTP/1.1 200 OK\r\nX-A: a\x00b\r\n\r\n', 502, /not valid HTTP/],
  ];
  await Promise.all(
    cases.map(([at, answer, status, text]) =>
      raw((s) => void s.write(Buffer.from(answer, 'latin1')), async (relay) => {
        const r = await send(relay.base + at);
        assert.equal(r.status, status, answer);
        const d = diagnose(relay.entries);
        assert.equal(d.side, 'server', `${answer}: ${d.summary}`);
        assert.match(d.summary, text);
        assert.equal((await send(`${relay.base}/again`, { method: 'HEAD' })).status > 0, true, 'still there');
      }),
    ),
  );
});

test('a server that closes after 100 Continue, or sends less than it announced', async () => {
  await raw((s) => void s.end('HTTP/1.1 100 Continue\r\n\r\n'), async (relay) => {
    assert.equal((await send(relay.url)).status, 502);
    assert.match(diagnose(relay.entries).summary, /closed the connection without an answer/);
  });
  await raw((s) => void s.end(`HTTP/1.1 200 OK\r\n${JSON_TYPE}Content-Length: 500\r\n\r\n{"a"`), async (relay) => {
    assert.ok((await send(`${relay.base}/token`)).error);
    assert.match(diagnose(relay.entries).summary, /Content-Length is 500 bytes, but only 4 came/);
  });
});

test('early hints and trailers are fine, and a HEAD answer has no body', async () => {
  await raw(
    (s, q) => void s.write(q.startsWith('HEAD') ? `HTTP/1.1 200 OK\r\n${JSON_TYPE}Content-Length: 2\r\n\r\n` : `HTTP/1.1 103 Early Hints\r\nLink: </a>\r\n\r\nHTTP/1.1 200 OK\r\n${JSON_TYPE}Transfer-Encoding: chunked\r\nTrailer: X\r\n\r\n2\r\n{}\r\n0\r\nX: 1\r\n\r\n`),
    async (relay) => {
      assert.equal((await send(`${relay.base}/token`)).body.toString(), '{}');
      assert.equal((await send(`${relay.base}/x`, { method: 'HEAD' })).status, 200);
      assert.deepEqual(relay.entries.map((e) => e.fault), [undefined, undefined]);
    },
  );
});

test('what a broken answer leaves on its connection does not spoil the next request', async () => {
  await raw(
    (s) => {
      s.write(`HTTP/1.1 200 OK\r\n${JSON_TYPE}Content-Length: 2\r\nConnection: keep-alive\r\n\r\n{}`);
      setTimeout(() => s.destroyed || s.write('late'), 0);
    },
    async (relay) => {
      // Many, because it depends on whether the bytes arrive before the next request leaves.
      for (let i = 0; i < 150; i++) assert.equal((await send(`${relay.base}/token`)).status, 200, `request ${i}`);
    },
  );
});

test('an answer that comes after the client left', async () => {
  const waiting: http.ServerResponse[] = [];
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(ok());
  };
  let open = true;
  await front((_, res) => (open ? void waiting.push(res) : void res.end('{}')), async (relay) => {
    const clients = ['/token', '/mcp', '/page'].map((at) => {
      const req = http.request(relay.base + at, { method: 'POST', agent: false }).on('error', () => {});
      req.end('{}');
      return req;
    });
    await until(() => waiting.length === 3);
    // Both at once, so that the answer is on its way when the relay learns that the client is gone.
    clients.forEach((c) => c.destroy());
    waiting.forEach((res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<p>'));
    await until(() => relay.entries.every((e) => e.brokenOff || e.status === 200));
    open = false;
    assert.equal((await send(relay.url)).status, 200);
  });
});

test('pages and forms in any encoding keep every byte, except for the address', async () => {
  const got: Buffer[] = [];
  let origin = '';
  const page = (address: string) => Buffer.from(`<a href="${address}/x">Pr\xe9nom \xfc\x80\xff</a>`, 'latin1');
  await front(
    (req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (c) => parts.push(c)).on('end', () => {
        got.push(Buffer.concat(parts));
        const gz = req.url === '/gz';
        res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1', ...(gz ? { 'content-encoding': 'gzip' } : {}) }).end(gz ? zlib.gzipSync(page(origin)) : page(origin));
      });
    },
    async (relay, at) => {
      origin = at;
      const form = (address: string) => Buffer.from(`name=\xe9\xff&to=${encodeURIComponent(address)}`, 'latin1');
      for (const where of ['/login', '/gz']) {
        const r = await send(relay.base + where, { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(relay.base) });
        assert.deepEqual(r.body, page(relay.base));
      }
      assert.deepEqual(got, [form(at), form(at)]);
    },
  );
});

test('the recording keeps the first and the latest requests, and says what it left out', async () => {
  await front((_, res) => void res.end('{}'), async (relay) => {
    assert.deepEqual(relay.leftOut(), []);
    for (const p of ['/token?n=1', '/token?n=2', '/scan1', '/token?n=3', '/scan2', '/token?n=4', '/token?n=5', '/token?n=6']) await send(relay.base + p);
    assert.deepEqual(relay.entries.map((e) => e.seq), [1, 2, 6, 7, 8], 'the scanner goes first, then the oldest in the middle');
    const [note] = relay.leftOut();
    assert.match(note, /^3 requests are left out/);
    assert.ok(relayMarkdown(relay.entries, diagnose(relay.entries), relay.leftOut()).includes(note));
  }, { limits: { first: 2, entries: 5 } });
});

test('a session in use is not forgotten, and a forgotten state is not called changed', async () => {
  const CB = 'https://claude.ai/cb';
  await front((_, res) => void res.writeHead(302, { location: `${CB}?code=c&state=first` }).end(), async (relay) => {
    const authorize = (state: string) => send(`${relay.base}/authorize?redirect_uri=${encodeURIComponent(CB)}&state=${state}`, { method: 'GET' });
    const call = () => send(relay.url, { headers: { 'content-type': 'application/json', authorization: 'Bearer in-use' } });
    await call();
    await authorize('first');
    for (let i = 0; i < 8; i++) {
      await authorize(`s${i}`);
      await call();
    }
    const last = relay.entries.at(-1)!;
    assert.equal(last.attempt, relay.entries[0].attempt);
    assert.equal(relay.entries.at(-2)!.callback!.state, undefined);
    assert.match(relay.leftOut().join(), /more than 4 codes, tokens and sessions/);
  }, { limits: { links: 4 } });
});

test('requests with too much in them are refused, and the recording says so', async () => {
  let arrived = 0;
  await front((_, res) => void (arrived++, res.end('{}')), async (relay) => {
    for (const at of ['/token', '/register']) assert.ok([413, 0].includes((await send(relay.base + at, { body: 'x'.repeat(70_000) })).status));
    assert.equal(arrived, 0);
    assert.match(relay.entries[1].relayError!, /64 kB/);
    // What one request held is free again when it is over.
    for (let i = 0; i < 5; i++) assert.equal((await send(relay.url, { body: 'x'.repeat(200_000) })).status, 200);
    await send(relay.url, { body: 'x'.repeat(400_000) });
    assert.match(relay.entries.at(-1)!.relayError!, /too many large requests/);
  }, { limits: { heldBytes: 300_000 } });
});

test('long nested text does not hold up the relay', async () => {
  await front((_, res) => void res.end('{}'), async (relay) => {
    const evil = 'https://a?iss='.repeat(2100);
    const t0 = performance.now();
    await send(`${relay.base}/register`, { body: JSON.stringify({ redirect_uris: [evil, evil], client_name: evil.slice(0, 100) }) });
    assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0} ms`);
  });
});

test('quotes, brackets and spaces in an address do not end its redaction', async () => {
  const S = 'sEcReT';
  await front((_, res) => void res.end('{}'), async (relay) => {
    const nested = (c: string) => encodeURIComponent(`https://app.example/it${c}s?key=${S}`);
    for (const c of ["'", '"', ' ', '(', ')', ']', '<', '%27', '%2527']) {
      await send(`${relay.base}/it's/cb?code=${S}&redirect_uri=${nested(c).replaceAll("'", '%27')}`, { method: 'GET' });
      await send(`${relay.base}/register`, { body: JSON.stringify({ redirect_uris: [`https://app.example/it${c}s?key=${S}`, `HTTPS://app.example/?key=${S}`, `https://app.example/${'x/'.repeat(293)}?key=${S}${S}`] }) });
    }
    const dump = JSON.stringify(relay.entries);
    assert.ok(!dump.includes('sEc'), dump.slice(Math.max(0, dump.indexOf('sEc') - 200), dump.indexOf('sEc') + 20));
    assert.match(dump, /it%27s/);
  });
});

const dir = mkdtempSync(path.join(os.tmpdir(), 'mcc-relay-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('the recording survives a relay that is killed, and Ctrl+C writes the final one', async () => {
  const s = http.createServer((_, res) => void res.end('{}'));
  const upstream = await listen(s);
  try {
    await Promise.all(
      (['SIGKILL', 'SIGINT'] as const).map(async (signal) => {
        const out = path.join(dir, signal);
        const p = spawn(process.execPath, ['src/cli.ts', 'relay', `${upstream}/mcp`, '--port', '0', '--out', out]);
        let text = '';
        const url = await new Promise<string>((r) => p.stdout.on('data', (d) => /(http:\S+\/mcp)\n/.test((text += d)) && r(/(http:\S+\/mcp)\n/.exec(text)![1])));
        await send(url);
        const files = () => readdirSync(out).filter((f) => /\.(md|json)$/.test(f));
        for (let i = 0; i < 100 && files().length < 2; i++) await new Promise((r) => setTimeout(r, 50));
        const ended = new Promise((r) => p.on('close', r));
        p.kill(signal);
        await ended;
        assert.equal(files().length, 2);
        const saved = JSON.parse(readFileSync(path.join(out, files().find((f) => f.endsWith('.json'))!), 'utf8'));
        assert.equal(saved.entries[0].rpc, 'tools/list');
        assert.equal(/did not end in the normal way/.test(String(saved.notes)), signal === 'SIGKILL');
        if (signal === 'SIGINT') assert.match(text, /Wrote /);
      }),
    );
  } finally {
    s.close();
  }
});

test('an answer without a body is passed on, even if it is marked as compressed', async () => {
  for (const [path, head] of [['/mcp', 'HTTP/1.1 202 Accepted\r\n'], ['/authorize', `HTTP/1.1 200 OK\r\n${HTML}`]]) {
    for (const length of ['Content-Length: 0\r\n\r\n', 'Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n']) {
      await raw((s) => void s.write(`${head}Content-Encoding: gzip\r\n${length}`), async (relay) => {
        const r = await send(new URL(path, relay.url).href);
        assert.deepEqual([r.status, r.body.length, r.error], [path === '/mcp' ? 202 : 200, 0, undefined]);
        assert.equal(relay.entries[0].fault, undefined);
      });
    }
  }
});
