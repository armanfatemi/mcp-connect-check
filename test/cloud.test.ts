import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { cloudFinding } from '../src/check/cloud.ts';
import { runCheck } from '../src/check/run.ts';
import { likelySide } from '../src/share.ts';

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

test('a cloud test that is not allowed asks nobody, and says why', async () => {
  const g = await globalping(['ok'], ['ok']);
  const f = await cloudFinding(new URL('https://example.com/mcp'), { apiBase: g.base, skip: 'used up' });
  g.close();
  assert.equal(f.status, 'skip');
  assert.match(f.summary, /used up/);
  assert.equal(g.sent.length, 0);
});

test('only the hostname is sent, never the path or query', async () => {
  const { sent } = await run(['ok'], ['ok']);
  assert.equal(sent[0].target, 'example.com');
  assert.ok(!/secret-key|token/.test(JSON.stringify(sent)));
});

/** Check a server that gives this computer no answer, with the cloud probes' outcome set. */
async function unreachable(google: Outcome[], others: Outcome[], o: { rootAnswers?: boolean; status?: number; host?: 'claude' | 'chatgpt' } = {}) {
  const g = await globalping(google, others, o.status);
  // Hangs on POST; answers or drops everything else.
  const server = http.createServer((req, res) => {
    if (req.method === 'POST') return;
    if (o.rootAnswers) res.end();
    else req.socket.destroy();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    const report = await runCheck(url, { host: o.host, allowLocal: true, timeoutMs: 300, wakeMs: 300, cloud: { apiBase: g.base, pollMs: 5, timeoutMs: 1000 } });
    assert.equal(report.failedStep, 'reach');
    assert.equal(report.findings.length, 1);
    assert.equal(likelySide(report).side, 'network');
    return { f: report.findings[0], sent: g.sent };
  } finally {
    g.close();
    server.closeAllConnections();
    server.close();
  }
}

test('no answer here, but Google Cloud gets one: the block is on this side', async () => {
  const { f } = await unreachable(['ok', 'ok'], ['ok']);
  assert.match(f.summary, /does not answer this computer, but does answer Google Cloud.*2 of 2/);
  assert.match(f.fix!, /another network/);
});

test('no answer here or from any cloud: the server is down for everyone', async () => {
  const { f } = await unreachable(['fail', 'fail'], ['fail']);
  assert.match(f.summary, /No cloud network gets an answer either \(0 of 3 probes\)/);
  assert.match(f.fix!, /running/);
});

test('no answer here and only some clouds get one: a filter by address', async () => {
  for (const google of [['fail', 'fail'], ['ok', 'fail']] as Outcome[][]) {
    const { f } = await unreachable(google, ['ok']);
    assert.match(f.summary, /some networks only/);
    assert.match(f.fix!, /160\.79\.104\.0\/21/);
  }
});

test('a server that answers at / but hangs on the MCP path is not called a block', async () => {
  const { f } = await unreachable(['ok', 'ok'], ['ok'], { rootAnswers: true });
  assert.match(f.summary, /answers at \/, but not a POST to \/mcp/);
});

test('when the cloud test cannot run, the plain finding stands and says so', async () => {
  const { f } = await unreachable([], [], { status: 429 });
  assert.match(f.summary, /^No HTTP response/);
  assert.match(f.evidence!.join(' '), /Not tested from other networks/);
});

test('an unreachable server is tested from the cloud for Claude only', async () => {
  assert.equal((await unreachable(['ok'], ['ok'], { host: 'chatgpt' })).sent.length, 0);
});
