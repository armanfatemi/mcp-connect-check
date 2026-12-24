import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { startProbe } from '../src/probe/server.ts';
import { runCheck } from '../src/check/run.ts';
import { formatText } from '../src/report.ts';
import { FIXTURES } from './fixtures.ts';

// Together, because most of the time goes into waiting for servers that do not answer.
describe('fixtures', { concurrency: 8 }, () => {
  for (const fx of FIXTURES) {
    test(`${fx.expectFail ? `fails at ${fx.expectFail}` : fx.expectNeed ? 'needs a client ID' : 'clean'}: ${fx.name} [--host ${fx.host}]`, async () => {
      const probe = await startProbe({ faults: fx.faults, auth: fx.auth ?? true, mcpPath: fx.mcpPath });
      try {
        const t0 = Date.now();
        const url = fx.enterBareOrigin ? probe.base : probe.url;
        const report = await runCheck(url, { host: fx.host, allowLocal: true, timeoutMs: 1500 });
        const text = formatText(report);
        if (fx.maxMs) assert.ok(Date.now() - t0 < fx.maxMs, `took ${Date.now() - t0} ms:\n${text}`);
        if (fx.expectStop) {
          assert.equal(report.verdict, 'stopped', text);
          assert.equal(report.findings.at(-1)!.step, fx.expectStop, text);
          if (fx.expectText) assert.match(report.findings.at(-1)!.summary, fx.expectText, text);
        } else if (fx.expectNeed) {
          assert.equal(report.verdict, 'needs-client-id', text);
          assert.equal(report.failedStep, undefined, text);
          const need = report.findings.at(-1)!;
          assert.equal(need.step, 'register', text);
          assert.match(need.fix!, /https:\/\/claude\.ai\/api\/mcp\/auth_callback/);
          assert.match(need.summary, fx.expectText!, text);
        } else if (fx.expectFail === null) {
          assert.equal(report.verdict, 'pass', text);
          const warns = report.findings.filter((f) => f.status === 'warn');
          assert.deepEqual(warns.map((f) => f.step), fx.expectWarn ?? [], 'warnings:\n' + text);
          if (fx.expectText) assert.match(warns.at(-1)!.summary, fx.expectText, text);
        } else {
          assert.equal(report.verdict, 'fail', text);
          assert.equal(report.failedStep, fx.expectFail, text);
          const failing = report.findings.at(-1)!;
          assert.ok(failing.fix, 'a failure must say how to fix it');
          if (fx.expectText) assert.match(failing.summary, fx.expectText, text);
        }
      } finally {
        await probe.close();
      }
    });
  }
});

test('a server that asks for sign-in at tools/list goes through sign-in and shows each step once', async () => {
  const probe = await startProbe({ faults: ['signInAtToolsList'] });
  try {
    const report = await runCheck(probe.url, { host: 'claude', allowLocal: true, timeoutMs: 1500 });
    const text = formatText(report);
    const steps = report.findings.map((f) => f.step);
    assert.equal(new Set(steps).size, steps.length, text);
    assert.equal(report.findings.find((f) => f.step === 'token')?.status, 'pass', text);
    assert.match(report.findings.find((f) => f.step === 'transport')!.summary, /sign-in at tools\/list/);
  } finally {
    await probe.close();
  }
});

test('sign-in asks for the resource each host documents or implements', async () => {
  for (const [host, faults, path] of [
    ['cursor', ['resourceOriginOnly'], ''], // what the metadata names
    ['claude', ['resourceOriginOnly'], '/mcp'], // always the connector URL
    ['claude', ['resourceMismatch'], '/mcp'],
  ] as const) {
    const probe = await startProbe({ faults: [...faults] });
    try {
      await runCheck(probe.url, { host, allowLocal: true, timeoutMs: 1500 });
      assert.equal(probe.log.find((e) => e.path === '/authorize')!.query.resource, probe.base + path, `${host} ${faults}`);
    } finally {
      await probe.close();
    }
  }
});

test('the definition of done names eight required fixtures, all present', () => {
  assert.ok(FIXTURES.filter((f) => f.required).length >= 8);
});

test('Claude is warned when an open server shares its origin with a sign-in server', async () => {
  const probe = await startProbe({ auth: false });
  // Another product on the same hostname, as with an open n8n trigger next to n8n's own sign-in.
  const front = http.createServer(async (req, res) => {
    if (req.url === '/.well-known/oauth-authorization-server') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"issuer":"https://x.example","authorization_endpoint":"https://x.example/authorize"}');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await fetch(probe.base + req.url, { method: req.method, headers: { 'content-type': 'application/json', accept: String(req.headers.accept ?? '*/*') }, body: chunks.length ? Buffer.concat(chunks) : undefined });
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'text/plain' }).end(await r.text());
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${(front.address() as AddressInfo).port}/mcp`;
    const [claude, code] = await Promise.all((['claude', 'claude-code'] as const).map((host) => runCheck(url, { host, allowLocal: true, timeoutMs: 1500 })));
    assert.equal(claude.verdict, 'pass', formatText(claude));
    assert.deepEqual(claude.findings.filter((f) => f.status === 'warn').map((f) => f.cause), ['sign-in-forced']);
    assert.deepEqual(code.findings.filter((f) => f.status === 'warn'), []);
  } finally {
    front.closeAllConnections();
    front.close();
    await probe.close();
  }
});
