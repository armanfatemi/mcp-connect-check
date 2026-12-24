import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ERRORS } from '../src/errors.ts';
import { anchor, errorsMarkdown, explain, findErrors, issueUrl, withTable } from '../src/explain.ts';
import { normalize } from '../src/web/match.ts';

const root = path.join(import.meta.dirname, '..');
const first = (text: string) => findErrors(text)[0]?.id;

test('every message and symptom finds its own entry', () => {
  for (const e of ERRORS) {
    assert.equal(first(e.heading), e.id, e.heading);
    if (e.full) assert.equal(first(e.full), e.id, e.full);
    for (const p of e.match) assert.equal(p.replace(/\*/g, '').replace(/ +/g, ' ').trim(), normalize(p.replace(/\*/g, '')), `"${p}" is not in normalized form`);
  }
});

test('names, quotes, case, addresses and reference IDs do not matter', () => {
  const cases: [string, string][] = [
    ['“Couldn’t reach the MCP server. … share this reference with support: "ofid_1cb78a46d3529aac"', 'could-not-reach'],
    ['could not reach Microsoft Dataverse', 'could-not-reach'],
    ['AUTHORIZATION WITH FYXER FAILED', 'authorization-failed'],
    ["You signed in to Home Assistant MCP, but it then refused Claude's request. Your account there may not allow access", 'refused-request'],
    ["You signed in to Nest MCP, but Claude's request was refused afterwards.", 'refused-request'],
    ["Couldn't register with DBV WordPress Website's sign-in service.", 'could-not-register'],
    ["Couldn't find sign-in configuration", 'no-sign-in-configuration'],
    ['Error: SDK auth failed: Incompatible auth server: does not support dynamic client registration', 'no-dynamic-registration'],
    ['⚠ MCP client for `exa` failed to start: MCP startup failed: handshaking with MCP server failed: Send message error Transport [a::b<c>] error', 'codex-handshake'],
    ['{"detail": "MCP server https://mcp.example.com/mcp does not implement OAuth"}', 'does-not-implement-oauth'],
    ['<title>Error 502: Bad gateway</title>', 'bad-gateway'],
    ['works in Claude Code but not claude.ai', 'works-in-claude-code'],
    ['my server works fine in the MCP Inspector', 'works-in-claude-code'],
    ['no request reaches my server', 'no-request'],
    ['token issued, then nothing', 'token-then-nothing'],
  ];
  for (const [text, id] of cases) assert.equal(first(text), id, text);
});

test('an exact message comes before a symptom in the same text', () => {
  const ids = findErrors('"Couldn\'t reach the MCP server", no request reaches the server, while it works in Claude Code').map((e) => e.id);
  assert.equal(ids[0], 'could-not-reach');
  assert.deepEqual(ids.slice(1).sort(), ['no-request', 'works-in-claude-code']);
});

test('an unknown message says so and shows the general command', () => {
  for (const text of ['segmentation fault', 'the network is slow', '***']) {
    const r = explain(text);
    assert.equal(r.found, false, text);
    assert.match(r.text, /not in the list/);
    assert.match(r.text, /npx mcp-connect-check fix URL/);
  }
});

test('causes are sorted by confirmed reports, and the others say why they are listed', () => {
  for (const e of ERRORS) {
    const counts = e.causes.map((c) => c.confirmed.length);
    assert.deepEqual(counts, [...counts].sort((a, b) => b - a), e.id);
    for (const c of e.causes) {
      assert.equal(!c.basis, c.confirmed.length > 0, `${e.id}: ${c.short}`);
      assert.equal(new Set(c.confirmed).size, c.confirmed.length, `${e.id}: ${c.short} counts a report twice`);
    }
  }
});

test('every entry has sources that are links, and a date', () => {
  for (const e of ERRORS) {
    assert.ok(e.seen.length > 0, e.id);
    assert.match(e.checked, /^\d{4}-\d{2}-\d{2}$/);
    for (const ref of [...e.seen, ...e.docs, ...e.causes.flatMap((c) => c.confirmed)]) assert.match(issueUrl(ref), /^https:\/\/[\w./-]+$/, ref);
  }
  assert.equal(issueUrl('codex#20982'), 'https://github.com/openai/codex/issues/20982');
});

test('no cause is presented as certain', () => {
  for (const e of ERRORS) assert.match(explain(e.heading).text, /It can be any of them|No report we read has a confirmed one/);
});

test('docs/errors.md and the README table are up to date (run: node scripts/errors-doc.ts)', async () => {
  const doc = await readFile(path.join(root, 'docs/errors.md'), 'utf8');
  const readme = await readFile(path.join(root, 'README.md'), 'utf8');
  assert.equal(doc, errorsMarkdown());
  assert.equal(readme, withTable(readme));
  for (const e of ERRORS) assert.ok(doc.includes(`\n## ${e.heading}\n`), e.heading);
  assert.equal(new Set(ERRORS.map((e) => anchor(e.heading))).size, ERRORS.length);
});

const cli = (...args: string[]) =>
  new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(process.execPath, [path.join(root, 'src/cli.ts'), ...args], (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err }));
  });

test('the command prints the causes, and tells an unknown or missing message apart', async () => {
  const [known, bare, unknown, none] = await Promise.all([
    cli('explain', "Couldn't reach the MCP server"),
    cli('explain', 'Server', 'not', 'responding'),
    cli('explain', 'something else'),
    cli('explain'),
  ]);
  assert.equal(known.code, 0, known.err);
  assert.match(known.out, /port 443/);
  assert.match(known.out, /What the message does not tell you/);
  assert.equal(bare.code, 0);
  assert.equal(unknown.code, 1);
  assert.equal(none.code, 2);
  assert.match(none.err, /explain needs the message/);
});
