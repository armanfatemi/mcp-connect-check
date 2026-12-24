import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, STEP_SOURCES } from '../src/check/sources.ts';
import { STEP_IDS, runCheck } from '../src/check/run.ts';
import { startProbe } from '../src/probe/server.ts';
import { FIXTURES } from './fixtures.ts';

const known = new Set(Object.values(SOURCES).map((s) => s.url));

test('every step has at least one confirmed issue thread behind it', () => {
  for (const id of STEP_IDS) {
    const keys = STEP_SOURCES[id] ?? [];
    assert.ok(keys.length > 0, `step ${id} cites no issue`);
    for (const k of keys) assert.ok(k in SOURCES, `unknown source key ${k}`);
  }
});

test('every source is a GitHub issue URL with a confirmation date', () => {
  for (const s of Object.values(SOURCES)) {
    assert.match(s.url, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/);
    assert.match(s.confirmed, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('failures cite only confirmed sources, and every failing fixture cites at least one', async () => {
  await Promise.all(FIXTURES.filter((f) => f.expectFail).map(async (fx) => {
    const probe = await startProbe({ faults: fx.faults, auth: fx.auth ?? true, mcpPath: fx.mcpPath });
    try {
      const report = await runCheck(fx.enterBareOrigin ? probe.base : probe.url, { host: fx.host, allowLocal: true, timeoutMs: 1500 });
      for (const f of report.findings) for (const u of f.sources ?? []) assert.ok(known.has(u), `${fx.name}: unconfirmed source ${u}`);
      const failing = report.findings.at(-1)!;
      if (fx.source.startsWith('https://github.com/')) {
        assert.ok(failing.sources?.includes(fx.source), `${fx.name}: failure should cite ${fx.source}, cites ${failing.sources}`);
      }
    } finally {
      await probe.close();
    }
  }));
});
