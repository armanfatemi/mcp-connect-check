import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { startProbe, type Fault } from '../src/probe/server.ts';
import { diagnose, startRelay, type RelayEntry } from '../src/relay/relay.ts';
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
