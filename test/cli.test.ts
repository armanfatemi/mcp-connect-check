import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
  for (const args of [['--listen', '0.0.0.0'], ['--public-url', 'https://check.example', '--allow-local']]) {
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
