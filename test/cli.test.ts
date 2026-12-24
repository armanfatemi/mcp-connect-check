import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Report } from '../src/check/run.ts';
import { formatText } from '../src/report.ts';
import { shareableMarkdown } from '../src/share.ts';
import { startProbe, type Fault } from '../src/probe/server.ts';

const CLI = path.join(import.meta.dirname, '..', 'src', 'cli.ts');

function cli(args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args]);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

async function against(faults: Fault[], args: string[]) {
  const probe = await startProbe({ faults });
  try {
    return await cli([probe.url, '--allow-local', '--timeout', '1500', ...args]);
  } finally {
    await probe.close();
  }
}

test('--host all checks every host and exits 1 when one fails', async () => {
  const r = await against(['blockHostUserAgent'], ['--host', 'all']);
  assert.equal(r.code, 1, r.err);
  for (const h of ['claude', 'claude-code', 'chatgpt', 'cursor', 'vscode', 'codex']) assert.match(r.out, new RegExp(`^  \\S+ +${h} `, 'm'));
  assert.match(r.out, /FAIL +claude +fails at "firewall"/);
});

test('--host all --json prints one array', async () => {
  const r = await against([], ['--host', 'all', '--json']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).length, 6);
});

test('--report writes markdown or html by extension', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcc-'));
  await against([], ['--report', path.join(dir, 'r.md')]);
  await against([], ['--report', path.join(dir, 'r.html')]);
  assert.match(await readFile(path.join(dir, 'r.md'), 'utf8'), /^# mcp-connect-check/);
  assert.match(await readFile(path.join(dir, 'r.html'), 'utf8'), /^<!doctype html>/i);
});

test('option combinations that cannot work are refused', async () => {
  for (const args of [['--login', '--no-register'], ['--login', '--host', 'all'], ['--report', 'r.pdf']]) {
    const r = await cli(['https://example.invalid/mcp', ...args]);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(r.err.length > 0);
  }
});

test('web refuses settings that would open the private network to others', async () => {
  for (const args of [['--listen', '0.0.0.0'], ['--public-url', 'https://check.example', '--allow-local'], ['--contact', 'https://a.example']]) {
    const r = await cli(['web', '--port', '0', ...args]);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.err, /--public-url/);
  }
});

test('relay without an upstream URL is refused', async () => {
  const r = await cli(['relay']);
  assert.equal(r.code, 2);
  assert.match(r.err, /relay/);
});

test('a bare origin is checked as typed, without an added slash', async () => {
  const probe = await startProbe({ mcpPath: '/' });
  try {
    const r = await cli([probe.base, '--allow-local', '--timeout', '1500']);
    assert.equal(r.code, 0, r.out);
  } finally {
    await probe.close();
  }
});

test('fix prints the problem and its fix, and exits 1', async () => {
  const probe = await startProbe({ faults: ['hostCheck421'] });
  try {
    const r = await cli(['fix', probe.url, '--allow-local', '--timeout', '1500']);
    assert.equal(r.code, 1, r.err);
    assert.match(r.out, /Problem: The server refuses requests for the hostname/);
    assert.match(r.out, /How to fix it/);
  } finally {
    await probe.close();
  }
});

test('a check of a hostname exits as soon as it is done, not after the DNS timeout', async () => {
  const probe = await startProbe({});
  try {
    const t0 = Date.now();
    const r = await cli([`http://localhost:${probe.port}/mcp`, '--allow-local', '--no-register', '--timeout', '6000']);
    assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms\n${r.out}`);
  } finally {
    await probe.close();
  }
});

test('wrong input gets one clear line, not a stack trace', async (t) => {
  const taken = await startProbe({});
  t.after(() => taken.close());
  const port = new URL(taken.url).port;
  const cases: [string[], RegExp][] = [
    [['--hots', 'claude'], /^Unknown option '--hots'\. See all options: .*--help$/],
    [['https://example.com/mcp', '--host'], /'--host <value>' argument missing/],
    [['example.com/mcp'], /^Not a URL: example\.com\/mcp\. Did you mean https:\/\/example\.com\/mcp\?$/],
    [['check', 'localhost:3000/mcp'], /Did you mean http:\/\/localhost:3000\/mcp\?$/],
    [['chekc'], /^Not a URL: chekc$/],
    [['fixx', 'https://example.com/mcp'], /^Unknown command: fixx\. The commands are fix, /],
    [['https://example.com/mcp', 'https://example.com/other'], /^One address at a time\./],
    [['fix', 'https://example.com/mcp', '--no-register'], /^fix does not take --no-register\./],
    [['fix', 'https://example.com/mcp', '--report', 'r.md'], /^fix does not take --report\. .*--report <file>$/],
    [['https://example.com/mcp', '--timeout', 'soon'], /^--timeout needs a whole number/],
    [['web', '--port', '99999'], /^--port needs a whole number/],
    [['record', '--port', port], /^Port \d+ is in use\. Choose another one with --port\.$/],
    [['relay', 'https://example.com/mcp', '--port', port, '--out', os.tmpdir()], /^Port \d+ is in use/],
  ];
  await Promise.all(
    cases.map(async ([args, expected]) => {
      const r = await cli(args);
      assert.match(r.err.trim(), expected);
      assert.deepEqual([r.code, r.err.trim().split('\n').length, r.out], [2, 1, ''], args.join(' '));
    }),
  );
});

test('--version prints the version of the package', async () => {
  const { version } = JSON.parse(await readFile(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
  assert.deepEqual(await cli(['--version']), { code: 0, out: `${version}\n`, err: '' });
});

test('a report that cannot be written does not cost the result', async () => {
  const r = await against([], ['--report', path.join(os.tmpdir(), 'mcc-no-such-folder', 'r.md')]);
  assert.equal(r.code, 2);
  assert.match(r.out, /Result: no problems found/);
  assert.match(r.err, /^The report was not written: ENOENT[^\n]*\n$/);
});

test('--host all does not call a host ok when the run stopped before the end', async () => {
  const r = await against(['registrationClosed'], ['--host', 'all', '--no-register']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^  stop  claude +no failure before "redirect", the rest was not tested$/m);
  assert.doesNotMatch(r.out, /^  ok /m);
});

test('no failure is not called a proof, and the web host gets a message', async () => {
  const pass = { url: 'https://mcp.example.com/k/a1b2c3d4e5f6a7b8/mcp', host: 'claude', hostName: 'Claude', verdict: 'pass', findings: [], notes: [] } as unknown as Report;
  const text = formatText(pass);
  assert.match(text, /Result: no problems found/);
  assert.match(text, /does not prove that Claude can connect/);
  assert.match(text, /send this to your web host:[^]*160\.79\.104\.0\/21[^]*Thank you\./);
  assert.doesNotMatch(text.split('send this')[1].split('relay between')[0], /a1b2c3d4/, 'the message goes to someone else');
  assert.match(shareableMarkdown([pass]), /A message for the web host:[^]*160\.79/);
  const stopped = formatText({ ...pass, verdict: 'stopped' });
  assert.match(stopped, /does not prove/);
  assert.doesNotMatch(stopped, /send this/, 'there is more to test first');
  assert.doesNotMatch(formatText({ ...pass, verdict: 'fail' }), /does not prove|send this/);
  const cursor = formatText({ ...pass, host: 'cursor' });
  assert.match(cursor, /on the computer it runs on/);
  assert.doesNotMatch(cursor, /web host/);
  assert.match(formatText({ ...pass, host: 'chatgpt' }), /openai\.com\/chatgpt-connectors\.json/);
});

test('a sign-in page that may stop the host is not reported as no problem', async () => {
  const probe = await startProbe({ faults: ['signInPage', 'consentCsp'] });
  try {
    const r = await cli(['fix', probe.url, '--allow-local', '--timeout', '1500']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /the sign-in page may stop Claude after you approve/);
    assert.match(r.out, /Add https:\/\/claude\.ai to form-action/);
    assert.doesNotMatch(r.out, /No problem found/);
    assert.match((await cli([probe.url, '--allow-local', '--host', 'all'])).out, /warn +claude .*\(warnings: authorize\)/);
  } finally {
    await probe.close();
  }
});

test('the command to run next keeps --allow-local', async () => {
  const probe = await startProbe({ faults: ['noRegistration'] });
  try {
    assert.match((await cli(['fix', probe.url, '--allow-local', '--timeout', '1500'])).out, /--client-id <id> --allow-local$/m);
  } finally {
    await probe.close();
  }
});
