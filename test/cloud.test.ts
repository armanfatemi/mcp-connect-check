import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { cloudFinding } from '../src/check/cloud.ts';

type Outcome = 'ok' | 'fail' | 'offline';

/** A stand-in for the Globalping API, answering in the shape recorded from the real one on 2026-12-23. */
async function globalping(google: Outcome[], others: Outcome[], status = 202) {
  const sent: any[] = [];
  let polls = 0;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    res.setHeader('content-type', 'application/json');
    if (req.method === 'POST') {
      sent.push(JSON.parse(raw));
      res.statusCode = status;
      return res.end(JSON.stringify(status === 202 ? { id: 'abc', probesCount: google.length + others.length } : { error: { type: 'too_many_requests' } }));
    }
    const row = (tag: string, asn: number) => (o: Outcome) => ({
      probe: { asn, network: tag, tags: [`${tag}-region`, tag, 'datacenter-network'] },
      result: o === 'ok' ? { status: 'finished', statusCode: 405, rawOutput: '' } : { status: o === 'fail' ? 'failed' : 'offline', rawOutput: 'connect ETIMEDOUT' },
    });
    res.end(JSON.stringify({ id: 'abc', status: ++polls > 1 ? 'finished' : 'in-progress', results: polls > 1 ? [...google.map(row('gcp', 396982)), ...others.map(row('aws', 16509))] : [] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sent, close: () => server.close() };
}

async function run(google: Outcome[], others: Outcome[], status?: number) {
  const g = await globalping(google, others, status);
  try {
    return { f: await cloudFinding(new URL('https://example.com/mcp/secret-key-123?token=abc'), { apiBase: g.base, pollMs: 5, timeoutMs: 1000 }), sent: g.sent };
  } finally {
    g.close();
  }
}

test('fails when Google Cloud cannot connect but other clouds can', async () => {
  const { f } = await run(['fail', 'fail', 'fail'], ['ok', 'ok']);
  assert.equal(f.status, 'fail');
  assert.equal(f.step, 'network');
  assert.match(f.summary, /Google Cloud/);
  assert.ok(f.sources?.includes('https://github.com/anthropics/claude-ai-mcp/issues/1458'));
});

test('passes when every probe gets any HTTP answer', async () => {
  assert.equal((await run(['ok', 'ok'], ['ok'])).f.status, 'pass');
});

test('warns when only some Google Cloud probes connect', async () => {
  assert.equal((await run(['ok', 'fail'], ['ok'])).f.status, 'warn');
});

test('fails when no cloud can connect', async () => {
  const { f } = await run(['fail', 'fail'], ['fail', 'fail']);
  assert.equal(f.status, 'fail');
  assert.match(f.summary, /any cloud/i);
});

test('offline probes are not counted as failures', async () => {
  assert.equal((await run(['offline', 'offline'], ['ok'])).f.status, 'skip');
});

test('a rate-limited service is a skip, not a server failure', async () => {
  assert.equal((await run([], [], 429)).f.status, 'skip');
});

test('only the hostname is sent, never the path or query', async () => {
  const { sent } = await run(['ok'], ['ok']);
  assert.equal(sent[0].target, 'example.com');
  assert.ok(!/secret-key|token/.test(JSON.stringify(sent)));
});
