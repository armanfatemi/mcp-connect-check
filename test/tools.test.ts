// What a server's list of tools can do to a host, and Google's MCP servers.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import net, { type AddressInfo } from 'node:net';
import { runCheck } from '../src/check/run.ts';
import { oddSchemas } from '../src/check/tools.ts';
import { startProbe, type Fault, type ProbeOptions } from '../src/probe/server.ts';
import { formatText } from '../src/report.ts';

const tool = (name: unknown, inputSchema: unknown) => ({ name, inputSchema });
const object = (properties: unknown) => ({ type: 'object', properties });

test('ordinary schemas are not called odd', () => {
  const good = [
    { type: 'object' },
    object({ a: { type: 'array', items: {} }, b: { type: 'array', prefixItems: [{ type: 'string' }] }, c: true }),
    object({ a: { type: 'string', default: { type: 'array' }, enum: [{ type: 'array' }], examples: [{ type: 'array' }] } }),
    // A parameter may be called "type", "items" or "properties".
    object({ type: { type: 'string' }, items: { type: 'array', items: { type: 'number' } }, properties: { type: 'object', properties: {} } }),
    { type: 'object', anyOf: [{ required: ['a'] }, { required: ['b'] }] },
  ];
  assert.deepEqual(oddSchemas(good.map((s, i) => tool(`t${i}`, s))), { notObject: [], noItems: [] });
});

test('an odd schema is found, also deep inside', () => {
  const r = oddSchemas([
    tool('union', { anyOf: [{ type: 'object' }] }),
    tool('missing', undefined),
    tool('list', { type: 'array', items: {} }),
    tool('flat', object({ a: { type: 'array' } })),
    tool('deep', object({ a: { anyOf: [{ type: 'null' }, object({ b: { type: 'array', items: { type: 'array' } } })] } })),
  ]);
  assert.deepEqual(r, { notObject: ['union', 'missing', 'list'], noItems: ['flat', 'deep'] });
});

test('a hostile list does not stop the check', () => {
  let deep: unknown = { type: 'array' };
  for (let i = 0; i < 200_000; i++) deep = { type: 'array', items: deep };
  const started = Date.now();
  oddSchemas([null, 7, 'x', [], {}, tool(7, 7), tool('deep', object({ deep })), ...Array.from({ length: 1000 }, () => tool('wide', object({ deep })))]);
  assert.ok(Date.now() - started < 1000);
});

async function checked(intercept: ProbeOptions['intercept'], faults: Fault[] = []) {
  const probe = await startProbe({ auth: false, intercept, faults });
  try {
    const report = await runCheck(probe.url, { host: 'vscode', allowLocal: true, timeoutMs: 1500 });
    return { report, last: report.findings.find((f) => f.step === 'tools.list')!, text: formatText(report, true) };
  } finally {
    await probe.close();
  }
}

test('tool names from a server are kept short, on one line, and few', async () => {
  const names = [`a\n\u001b[2J${'x'.repeat(5000)}`, 'b', 'c', 'd', 'e'];
  const { last } = await checked((_req, res, body) => {
    const m = body as { method?: string; id?: number };
    if (m?.method !== 'tools/list') return false;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: names.map((n) => tool(n, {})) } }));
    return true;
  });
  assert.equal(last.cause, 'tool-schema');
  assert.equal(last.status, 'warn');
  assert.ok(last.summary.length < 400, last.summary);
  assert.doesNotMatch(last.summary, /[\n\u001b]/);
  assert.match(last.summary, /and 2 more/);
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

// In this file every name leads to this computer, so nothing reaches Google.
const HERE = { address: '127.0.0.1', family: 4 };
mock.method(dns, 'lookup', (_name: string, o: { all?: boolean }, done: (e: null, ...found: unknown[]) => void) => (o.all ? done(null, [HERE]) : done(null, HERE.address, HERE.family)));
mock.method(dns.promises, 'lookup', async () => [HERE]);

/** The probe server under a hostname of Google's. */
async function asGoogle(faults: Fault[], host = 'gmailmcp.googleapis.com') {
  const port = await freePort();
  const probe = await startProbe({ port, publicBase: `http://${host}:${port}`, faults });
  try {
    const report = await runCheck(probe.url, { host: 'claude', allowLocal: true, timeoutMs: 1500 });
    return { report, last: report.findings.at(-1)!, text: formatText(report) };
  } finally {
    await probe.close();
  }
}

test("a token that Google's MCP server refuses points at the setting for AI agents, but not as a certainty", async () => {
  for (const [faults, step] of [[['tokenRefusedAtMcp'], 'initialize'], [['tokenRefusedAtMcp', 'signInAtToolsList'], 'tools.list']] as [Fault[], string][]) {
    const { last, text } = await asGoogle(faults);
    assert.equal(last.step, step, text);
    assert.equal(last.cause, 'token-refused', text);
    assert.match(last.fix!, /tick "Use this client for an AI-powered agent"/);
    assert.match(last.why!, /does not say whether that is the reason/);
    assert.doesNotMatch(text, /JWT/);
  }
});

test('only a real Google hostname gets that advice', async () => {
  const { last } = await asGoogle(['tokenRefusedAtMcp'], 'googleapis.com.invalid');
  assert.equal(last.cause, 'token-refused');
  assert.doesNotMatch(last.fix!, /AI-powered/);
});

test("Google's tool list with HTTP 403 points at the APIs of the project", async () => {
  const { last, text } = await asGoogle(['toolsListForbidden']);
  assert.equal(last.cause, 'tools-error', text);
  assert.match(last.fix!, /enable both the MCP API/);
});

test('a healthy server under a Google hostname passes', async () => {
  const { report, text } = await asGoogle([]);
  assert.equal(report.verdict, 'pass', text);
  assert.deepEqual(report.findings.filter((f) => f.status === 'warn'), [], text);
});
