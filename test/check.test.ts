import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startProbe } from '../src/probe/server.ts';
import { runCheck } from '../src/check/run.ts';
import { formatText } from '../src/report.ts';
import { FIXTURES } from './fixtures.ts';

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
