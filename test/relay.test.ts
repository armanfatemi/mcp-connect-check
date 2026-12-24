import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { startProbe, type Fault } from '../src/probe/server.ts';
import { diagnose } from '../src/relay/diagnose.ts';
import { startRelay, type RelayEntry } from '../src/relay/relay.ts';
import { runCheck } from '../src/check/run.ts';
import { formatText } from '../src/report.ts';

async function through<T>(faults: Fault[], fn: (relayUrl: string, entries: RelayEntry[]) => Promise<T>, auth = true): Promise<T> {
  const probe = await startProbe({ faults, auth });
  const relay = await startRelay({ upstream: probe.url });
  try {
    return await fn(relay.url, relay.entries);
  } finally {
    await relay.close();
    await probe.close();
  }
}

test('a full OAuth connection works through the relay', async () => {
  await through([], async (url, entries) => {
    const report = await runCheck(url, { allowLocal: true, timeoutMs: 1500 });
    assert.equal(report.verdict, 'pass', formatText(report, true));
    const kinds = new Set(entries.map((e) => e.kind));
    for (const k of ['mcp', 'resource-metadata', 'server-metadata', 'authorize', 'token']) assert.ok(kinds.has(k as RelayEntry['kind']), k);
  });
});

test('a connection by dynamic registration works through the relay', async () => {
  await through([], async (url, entries) => {
    const report = await runCheck(url, { host: 'cursor', allowLocal: true, timeoutMs: 1500 });
    assert.equal(report.verdict, 'pass', formatText(report, true));
    assert.ok(entries.some((e) => e.kind === 'register' && e.status === 201));
  });
});

test('event streams pass through before they end', async () => {
  await through(['sseHoldOpen'], async (url) => {
    const t0 = Date.now();
    const report = await runCheck(url, { allowLocal: true, timeoutMs: 1500 });
    assert.equal(report.verdict, 'pass', formatText(report, true));
    assert.ok(Date.now() - t0 < 1400);
  }, false);
});

test('tokens, codes, passwords and tool data are never recorded', async () => {
  await through([], async (url, entries) => {
    await runCheck(url, { allowLocal: true, timeoutMs: 1500 });
    await fetch(new URL('/login', url), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'user=ann%40example.com&password=hunter2' });
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer live-token-1' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'private words' } } }) });
    const dump = JSON.stringify(entries);
    for (const s of ['hunter2', 'ann', 'live-token-1', 'private words']) assert.ok(!dump.includes(s), s);
    assert.ok(!/"(code|code_verifier|refresh_token)":"(?!<redacted)/.test(dump));
  });
});

test('the resource parameter reaches the server with its own address', async () => {
  const got: string[] = [];
  const upstream = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    got.push(req.url!, raw, String(req.headers.host), String(req.headers.origin));
    res.end('ok');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const relay = await startRelay({ upstream: `${origin}/mcp` });
  try {
    const q = encodeURIComponent(relay.url);
    await fetch(`${relay.base}/authorize?resource=${q}`);
    await fetch(`${relay.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: relay.base }, body: `grant_type=authorization_code&resource=${q}` });
    assert.equal(new URL(got[0], origin).searchParams.get('resource'), `${origin}/mcp`);
    assert.equal(new URLSearchParams(got[5]).get('resource'), `${origin}/mcp`);
    assert.equal(got[6], new URL(origin).host);
    assert.equal(got[7], origin);
  } finally {
    await relay.close();
    upstream.close();
  }
});

test('an unreachable server is reported as such', async () => {
  const relay = await startRelay({ upstream: 'http://127.0.0.1:1/mcp' });
  try {
    const r = await fetch(relay.url, { method: 'POST', body: '{}' });
    assert.equal(r.status, 502);
    assert.match(diagnose(relay.entries).summary, /did not answer the relay/);
  } finally {
    await relay.close();
  }
});

// --- diagnosis: a made-up timeline in, a verdict out ---
let n = 0;
const at = (s: number) => new Date(Date.UTC(2026, 11, 23, 10, 0, s)).toISOString();
const e = (kind: RelayEntry['kind'], status: number, o: Partial<RelayEntry> = {}): RelayEntry => ({ seq: ++n, time: at(n), ms: 5, method: 'POST', path: '/x', headers: {}, authenticated: false, kind, status, ...o });
const start = () => [e('mcp', 401, { rpc: 'initialize' }), e('resource-metadata', 200), e('server-metadata', 200)];
const authed = (rpc: string, status = 200, o: Partial<RelayEntry> = {}) => e('mcp', status, { rpc, authenticated: true, ...o });

test('diagnosis: nothing arrived', () => {
  const d = diagnose([]);
  assert.equal(d.side, 'before-relay');
});

test('diagnosis: the host went silent after a good token', () => {
  const d = diagnose([...start(), e('authorize', 302), e('token', 200)]);
  assert.equal(d.side, 'host');
  assert.match(d.summary, /token/);
  assert.match(d.summary, /\d\d:\d\d:\d\d UTC/);
});

test('diagnosis: the token endpoint refused', () => {
  const d = diagnose([...start(), e('authorize', 302), e('token', 400)]);
  assert.equal(d.side, 'server');
  assert.match(d.summary, /token.*400/i);
});

test('diagnosis: the server refused the token it issued', () => {
  const d = diagnose([...start(), e('token', 200), authed('initialize', 401)]);
  assert.equal(d.side, 'server');
  assert.match(d.summary, /401/);
});

test('diagnosis: silent after an open initialize', () => {
  const d = diagnose([e('mcp', 200, { rpc: 'initialize' })]);
  assert.equal(d.side, 'host');
  assert.match(d.summary, /initialize/);
});

test('diagnosis: a JSON-RPC error counts as a server failure even with HTTP 200', () => {
  const d = diagnose([e('mcp', 200, { rpc: 'initialize' }), e('mcp', 200, { rpc: 'tools/list', rpcError: -32603 })]);
  assert.equal(d.side, 'server');
  assert.match(d.summary, /-32603/);
});

test('diagnosis: waiting at the sign-in page is not blamed on anyone', () => {
  assert.equal(diagnose([...start(), e('authorize', 200)]).side, 'unknown');
});

test('diagnosis: stopped after resource metadata', () => {
  const d = diagnose([e('mcp', 401, { rpc: 'initialize' }), e('resource-metadata', 200)]);
  assert.equal(d.side, 'unknown');
  assert.match(d.next, /sign-in server/);
});

test('diagnosis: a 404 on an optional discovery path is ignored', () => {
  const d = diagnose([...start(), e('server-metadata', 404), e('token', 200), authed('initialize'), authed('notifications/initialized', 202), authed('tools/list')]);
  assert.equal(d.side, 'none');
});

test('diagnosis: a later success outweighs an earlier failure', () => {
  const d = diagnose([...start(), e('token', 400), e('token', 200), authed('initialize'), authed('tools/list')]);
  assert.equal(d.side, 'none');
});

test('diagnosis: a request with no answer is the server holding it', () => {
  const d = diagnose([authed('initialize'), authed('tools/list', 0)]);
  assert.equal(d.side, 'server');
});

// --- the way back from the consent page ---
const back = (o: Partial<RelayEntry>, status = 302, method = 'POST') => [...start(), e('authorize', 200), e('other', status, { method, codeIssued: true, ...o })];
const host = 'claude.ai';

test('diagnosis: a consent form answered with 307 or 308', () => {
  for (const status of [307, 308]) {
    const d = diagnose(back({ callback: { host } }, status));
    assert.equal(d.side, 'server');
    assert.match(d.summary, new RegExp(`${status}.*repeated the POST at claude\\.ai`));
    assert.match(d.next, /302 or 303/);
  }
  assert.equal(diagnose(back({ callback: { host } }, 303)).side, 'host');
  assert.equal(diagnose(back({ callback: { host } }, 307, 'GET')).side, 'host', 'a GET stays a GET');
});

test('diagnosis: form-action blocks the redirect, except in Firefox', () => {
  const callback = { host, formAction: { directive: "form-action 'self'", sure: true } };
  const d = diagnose(back({ callback, headers: { 'user-agent': 'Mozilla/5.0 Chrome/161.0 Safari/537.36' } }));
  assert.equal(d.side, 'server');
  assert.match(d.next, /form-action 'self' https:\/\/claude\.ai/);
  assert.equal(diagnose(back({ callback, headers: { 'user-agent': 'Mozilla/5.0 Gecko/20100101 Firefox/162.0' } })).side, 'host');
});

test('diagnosis: none of this matters once the host asked for a token', () => {
  const d = diagnose([...back({ callback: { host, state: 'changed', issuer: { sent: 'a', metadata: 'b' } } }, 307), e('token', 200), authed('tools/list')]);
  assert.equal(d.side, 'none');
});

test('diagnosis: a refused server/discover is normal, a refused token is not', () => {
  const d = diagnose([...start(), e('token', 200), authed('server/discover', 400)]);
  assert.match(d.summary, /got a token/);
  assert.match(diagnose([e('token', 200), authed('server/discover', 403)]).summary, /server\/discover with a token with HTTP 403/);
});

test('diagnosis: an error comes with the next step for it', () => {
  assert.match(diagnose([e('token', 400, { oauthError: 'invalid_grant' })]).next, /used twice/);
  assert.match(diagnose([e('token', 400, { oauthError: 'invalid_request' })]).next, /form-encoded/);
  assert.match(diagnose([e('mcp', 404, { rpc: 'initialize' })]).next, /Check the path/);
  assert.match(diagnose([e('mcp', 421, { rpc: 'initialize' })]).next, /allowed hosts/);
});

test('diagnosis: a host that gave up, and one that left at once', () => {
  assert.match(diagnose([e('token', 0, { brokenOff: { by: 'client', ms: 10_000 } })]).summary, /gave up after 10 s/);
  assert.equal(diagnose([e('token', 0, { brokenOff: { by: 'client', ms: 300 } })]).side, 'unknown');
  assert.match(diagnose([e('token', 200, { brokenOff: { by: 'server', ms: 300 } })]).summary, /broke off/);
});

test('diagnosis: what the relay itself answered is not blamed on the server', () => {
  const d = diagnose([authed('initialize'), e('mcp', 413, { relayError: 'it is larger than the 10 MB the relay accepts' })]);
  assert.equal(d.side, 'unknown');
  assert.match(d.summary, /did not get past the relay/);
});

test('diagnosis: two connections at once are judged apart, a second try replaces the first', () => {
  const ok = (attempt: number) => [e('token', 200, { attempt }), authed('tools/list', 200, { attempt })];
  const [t1, l1] = ok(1);
  const bad = [e('token', 200, { attempt: 2 }), authed('initialize', 401, { attempt: 2 })];
  const seq = (list: RelayEntry[]) => list.map((x, i) => ({ ...x, seq: i + 1 }));
  assert.match(diagnose(seq([t1, bad[0], bad[1], l1])).summary, /One connection worked.*401/);
  assert.equal(diagnose(seq([...bad, t1, l1])).side, 'none');
  assert.equal(diagnose(seq([t1, l1, ...bad])).side, 'server');
  assert.equal(diagnose(seq([t1, e('authorize', 200, { attempt: 3 }), l1])).side, 'none', 'an abandoned sign-in page');
});

/** A relay in front of a handler, for answers the probe does not give. */
async function front<T>(handler: http.RequestListener, fn: (relay: Awaited<ReturnType<typeof startRelay>>, origin: string) => Promise<T>): Promise<T> {
  const upstream = http.createServer(handler);
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const relay = await startRelay({ upstream: `${origin}/mcp` });
  try {
    return await fn(relay, origin);
  } finally {
    await relay.close();
    upstream.closeAllConnections();
    upstream.close();
  }
}
const CB = 'https://claude.ai/api/mcp/auth_callback';
const post = (url: string, method: string, o: RequestInit = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }), ...o });
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(ok());
};

/** Open the sign-in page, send its form and follow the redirects inside the server, as a browser does. */
async function approve(relay: { base: string }, headers: Record<string, string> = {}): Promise<void> {
  const page = `${relay.base}/authorize?redirect_uri=${encodeURIComponent(CB)}&state=st-1&code_challenge=x`;
  await (await fetch(`${relay.base}/.well-known/oauth-authorization-server`)).text();
  await (await fetch(page)).text();
  let to = await navigate(`${relay.base}/consent`, 'POST', { referer: page, ...headers });
  while (to && new URL(to, relay.base).origin === relay.base) to = await navigate(new URL(to, relay.base).href, 'GET', headers);
}
/** One request without fetch, which marks its own as made by a script. Gives the Location. */
const navigate = (url: string, method: string, headers: Record<string, string>) =>
  new Promise<string | undefined>((resolve, reject) => {
    const req = http.request(url, { method, headers: { 'user-agent': 'node', 'sec-fetch-mode': 'navigate', ...headers } }, (r) => r.resume().on('end', () => resolve(r.headers.location)));
    req.on('error', reject).end(method === 'POST' ? 'ok=1' : undefined);
  });
const signIn =
  (o: { csp?: string; meta?: string; status?: number; iss?: string; promised?: boolean; state?: string; hop?: boolean }): http.RequestListener =>
  (req, res) => {
    const self = `http://${req.headers.host}`;
    const u = new URL(req.url!, self);
    const done = () => res.writeHead(o.status ?? 302, { location: `${CB}?code=c-1${o.state === '' ? '' : `&state=${o.state ?? 'st-1'}`}${o.iss ? `&iss=${encodeURIComponent(o.iss === 'self' ? self : o.iss)}` : ''}` }).end();
    if (u.pathname.startsWith('/.well-known/')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ issuer: self, authorization_response_iss_parameter_supported: !!o.promised }));
    if (u.pathname === '/authorize') return void res.writeHead(200, { 'content-type': 'text/html', ...(o.csp ? { 'content-security-policy': o.csp } : {}) }).end(`${o.meta ?? ''}<form method="post" action="/consent">`);
    if (u.pathname === '/consent' && o.hop) return void res.writeHead(302, { location: '/resume' }).end();
    done();
  };

test('the relay sees each way a sign-in can fail on the way back', async () => {
  const cases: [Parameters<typeof signIn>[0], string, RegExp][] = [
    [{}, 'host', /never asked for a token/],
    [{ iss: 'self', promised: true }, 'host', /never asked/],
    [{ csp: "default-src 'none'; form-action 'self'" }, 'server', /does not allow that: "form-action 'self'"/],
    [{ csp: "form-action 'self'", hop: true }, 'server', /does not allow that/],
    [{ meta: `<meta http-equiv="Content-Security-Policy" content="form-action 'self'">` }, 'server', /form-action 'self'/],
    [{ csp: "form-action 'self' https://claude.ai" }, 'host', /never asked/],
    [{ status: 307 }, 'server', /HTTP 307/],
    [{ status: 307, hop: true }, 'host', /never asked/],
    [{ iss: 'https://accounts.google.com' }, 'server', /iss=https:\/\/accounts\.google\.com/],
    [{ promised: true }, 'server', /without iss/],
    [{ state: '' }, 'server', /without the state/],
    [{ state: 'other' }, 'server', /another state/],
  ];
  await Promise.all(
    cases.map(([o, side, text]) =>
      front(signIn(o), async (relay) => {
        await approve(relay);
        const d = diagnose(relay.entries);
        assert.equal(d.side, side, `${JSON.stringify(o)}: ${d.summary}`);
        assert.match(d.summary, text);
      }),
    ),
  );
});

test('a form on another site or a script is not judged by the CSP of this server', async () => {
  for (const headers of [{ origin: 'https://accounts.example' }, { 'sec-fetch-mode': 'cors' }] as Record<string, string>[]) {
    await front(signIn({ csp: "form-action 'self'" }), async (relay) => {
      await approve(relay, headers);
      assert.equal(relay.entries.at(-1)!.callback?.formAction, undefined);
    });
  }
});

test('sign-in at another provider: who gets its answer', async () => {
  for (const [own, side, text] of [[false, 'server', /straight to the host/], [true, 'unknown', /not to the relay/]] as const) {
    await front(
      (req, res) => res.writeHead(302, { location: `https://idp.example/o?redirect_uri=${encodeURIComponent(own ? `http://${req.headers.host}/back` : CB)}` }).end(),
      async (relay) => {
        await fetch(`${relay.base}/authorize?redirect_uri=${encodeURIComponent(CB)}&state=s`, { redirect: 'manual' });
        const d = diagnose(relay.entries);
        assert.equal(d.side, side);
        assert.match(d.summary, text);
      },
    );
  }
});

test('compressed answers are unpacked, read and rewritten, also as a stream', async () => {
  await front(
    (req, res) => {
      if (req.url === '/mcp') {
        const z = zlib.createGzip();
        res.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': 'gzip' });
        z.pipe(res);
        z.write('data: {"jsonrpc":"2.0","id":1,"result":{}}\n\n');
        return z.flush(); // and stays open
      }
      const br = req.url!.includes('openid');
      const text = Buffer.from(JSON.stringify({ issuer: `http://${req.headers.host}` }));
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': br ? 'br' : 'gzip' }).end(br ? zlib.brotliCompressSync(text) : zlib.gzipSync(text));
    },
    async (relay) => {
      for (const p of ['oauth-authorization-server', 'openid-configuration']) {
        const j = (await (await fetch(`${relay.base}/.well-known/${p}`)).json()) as { issuer: string };
        assert.equal(j.issuer, relay.base);
      }
      const r = await post(relay.url, 'tools/list');
      const chunk = await r.body!.getReader().read();
      assert.match(Buffer.from(chunk.value!).toString(), /"result"/);
      await until(() => diagnose(relay.entries).side === 'none');
    },
  );
});

test('a large answer arrives whole, and a large request is named as such', async () => {
  const big = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: ['é'.repeat(6_000_000)] } });
  await front((req, res) => void req.resume().on('end', () => res.writeHead(200, { 'content-type': req.url === '/mcp' ? 'application/json' : 'text/html' }).end(big)), async (relay) => {
    assert.equal((await (await post(relay.url, 'tools/list')).text()).length, big.length);
    assert.equal(diagnose(relay.entries).side, 'none');
    assert.equal((await (await fetch(`${relay.base}/page`)).text()).length, big.length);
    await fetch(relay.url, { method: 'POST', body: Buffer.alloc(10_000_001) }).catch(() => {});
    assert.match(relay.entries.at(-1)!.relayError!, /10 MB/);
  });
});

test('a client that disconnects ends the request to the server, and is recorded', async () => {
  let ended = false;
  await front((req, res) => void res.on('close', () => (ended = true)), async (relay) => {
    await assert.rejects(post(relay.url, 'tools/list', { signal: AbortSignal.timeout(50) }));
    await until(() => ended && relay.entries[0].brokenOff);
    assert.equal(relay.entries[0].brokenOff!.by, 'client');
    assert.match(diagnose(relay.entries).summary, /closed the connection/);
  });
});

test('an answer that the server breaks off is recorded, for JSON and for streams', async () => {
  await front(
    (req, res) => {
      res.writeHead(200, { 'content-type': req.url === '/mcp' ? 'text/event-stream' : 'application/json', 'content-length': 500 });
      res.write(': hi\n\n');
      setTimeout(() => res.destroy(), 20);
    },
    async (relay) => {
      await assert.rejects(async () => (await post(relay.url, 'tools/list')).text());
      await assert.rejects(async () => (await post(`${relay.base}/token`, 'x')).text());
      assert.deepEqual(relay.entries.map((x) => x.brokenOff?.by), ['server', 'server']);
    },
  );
});

test('two sign-ins at the same time get their own numbers', async () => {
  await front(signIn({}), async (relay) => {
    const go = (s: string) => fetch(`${relay.base}/authorize?redirect_uri=${encodeURIComponent(CB)}&state=${s}`, { headers: { 'user-agent': s } });
    await Promise.all([go('one'), go('two')]);
    assert.deepEqual(relay.entries.map((x) => x.attempt).sort(), [1, 2]);
  });
});

test('no secret gets into the recording, wherever it is', async () => {
  const S = 'sEcReT';
  await front(
    (req, res) => {
      if (req.url!.startsWith('/go')) return void res.writeHead(302, { location: `${CB}?code=${S}&state=${S}&error=${S}x&session=${S}`, 'set-cookie': `sid=${S}` }).end();
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `no ${S}`, error_description: S, access_token: S, client_secret: S }));
    },
    async (relay) => {
      const nested = encodeURIComponent(`https://app.example/cb?key=${S}`);
      for (const q of [`code=a(b)${S}`, `state=x]${S}`, S, `redirect_uri=${nested}`, `resource=${nested}`, `%zz=${S}`]) await fetch(`${relay.base}/authorize?${q}`, { headers: { cookie: S, authorization: `Bearer ${S}` } });
      await fetch(`${relay.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [`https://app.example/cb?key=${S}`, { [S]: S }], client_secret: S, scope: { [S]: S } }) });
      await fetch(`${relay.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `code=${S}&code_verifier=${S}&refresh_token=${S}` });
      await fetch(`${relay.base}/go`, { redirect: 'manual' });
      const dump = JSON.stringify([relay.entries.map((x) => ({ ...x, callback: { ...x.callback, error: undefined } })), diagnose(relay.entries.slice(0, -1))]);
      assert.equal(relay.entries.length, 9);
      assert.ok(!dump.includes(S), dump.slice(Math.max(0, dump.indexOf(S) - 200), dump.indexOf(S) + 50));
    },
  );
});

test('control characters from a client do not reach the terminal', async () => {
  await front((_, res) => void res.end('{}'), async (relay) => {
    await post(relay.url, '\u001b[2Jinitialize');
    assert.equal(relay.entries[0].rpc, '?[2Jinitialize');
  });
});

test('the state goes to the server as the host sent it, and a CSP keeps the relay usable', async () => {
  let got = '';
  await front(
    (req, res) => {
      got = req.url!;
      res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': `form-action ${req.headers.host}` }).end();
    },
    async (relay) => {
      const r = await fetch(`${relay.base}/authorize?state=${relay.base}/x`);
      assert.ok(got.endsWith(`state=${relay.base}/x`), got);
      assert.equal(r.headers.get('content-security-policy'), `form-action ${new URL(relay.base).host}`);
    },
  );
});
