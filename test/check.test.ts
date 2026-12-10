import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startProbe } from '../src/probe/server.ts';
import { runCheck } from '../src/check/run.ts';
import { formatText } from '../src/report.ts';
import { FIXTURES } from './fixtures.ts';

for (const fx of FIXTURES) {
  test(`${fx.expectFail ? `fails at ${fx.expectFail}` : 'clean'}: ${fx.name} [--host ${fx.host}]`, async () => {
    const probe = await startProbe({ faults: fx.faults, auth: fx.auth ?? true, mcpPath: fx.mcpPath });
    try {
      const report = await runCheck(probe.url, { host: fx.host, allowLocal: true, timeoutMs: 1500 });
      const text = formatText(report);
      if (fx.expectFail === null) {
        assert.equal(report.verdict, 'pass', text);
        assert.ok(!report.findings.some((f) => f.status === 'warn'), 'no warnings on a healthy server:\n' + text);
      } else {
        assert.equal(report.verdict, 'fail', text);
        assert.equal(report.failedStep, fx.expectFail, text);
        const failing = report.findings.at(-1)!;
        assert.ok(failing.fix, 'a failure must say how to fix it');
      }
    } finally {
      await probe.close();
    }
  });
}

test('the definition of done names eight required fixtures, all present', () => {
  assert.ok(FIXTURES.filter((f) => f.required).length >= 8);
});
