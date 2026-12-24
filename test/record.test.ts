import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startProbe } from '../src/probe/server.ts';
import { logLine, writeTranscript } from '../src/probe/record.ts';

test('record mode captures a full session from the official SDK client', async () => {
  const probe = await startProbe({ auth: false });
  try {
    const client = new Client({ name: 'record-test', version: '0.0.1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(probe.url)));
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((t) => t.name), ['echo', 'add']);
    await client.close();
    const methods = probe.log.map((e) => (e.body as { method?: string } | undefined)?.method).filter(Boolean);
    assert.deepEqual(methods.slice(0, 3), ['initialize', 'notifications/initialized', 'tools/list']);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mcc-'));
    const [md, js] = await writeTranscript(probe.log, dir, 't', 'test');
    assert.match(await readFile(md, 'utf8'), /JSON-RPC tools\/list/);
    assert.equal(JSON.parse(await readFile(js, 'utf8')).length, probe.log.length);
  } finally {
    await probe.close();
  }
});

test('record mode answers a client that asks for 2026-07-28 with server/discover', async () => {
  const probe = await startProbe({ auth: false });
  try {
    const client = new Client({ name: 'record-test', version: '0.0.1' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(new StreamableHTTPClientTransport(new URL(probe.url)));
    assert.equal((await client.listTools()).tools.length, 2);
    const called = await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } });
    assert.match(JSON.stringify(called.content), /5/);
    await client.close();
    const methods = probe.log.map((e) => (e.body as { method?: string } | undefined)?.method).filter(Boolean);
    assert.deepEqual(methods, ['server/discover', 'tools/list', 'tools/call']);
  } finally {
    await probe.close();
  }
});

test('record mode redacts bearer tokens and OAuth secrets', async () => {
  const probe = await startProbe({ auth: true });
  try {
    await fetch(probe.url, { method: 'POST', headers: { authorization: 'Bearer secret-token-value', 'content-type': 'application/json' }, body: '{}' });
    await fetch(`${probe.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=abcdefsecret' });
    const dump = JSON.stringify(probe.log);
    assert.ok(!dump.includes('secret-token-value'));
    assert.ok(!dump.includes('abcdefsecret'));
  } finally {
    await probe.close();
  }
});

test('record mode shows what a client sent without the terminal obeying it', async () => {
  const probe = await startProbe({ auth: false });
  try {
    await new Promise((resolve, reject) => {
      const headers = { 'content-type': 'application/json', 'user-agent': 'client\x9b2J' };
      http.request(probe.url, { method: 'POST', headers }, (r) => r.resume().on('end', resolve)).on('error', reject)
        .end(Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'x\x1b]52;c;eA==\x07\u202e\n  1  forged' })));
    });
    const line = logLine(probe.log[0]);
    assert.match(line, /JSON-RPC x\?\]52;c;eA==\?\?\?  1  forged  \[client\?2J\]\n$/);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mcc-'));
    const files = await writeTranscript(probe.log, dir, 't');
    for (const f of files) assert.doesNotMatch(await readFile(f, 'utf8'), /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202e]/);
    assert.deepEqual(JSON.parse(await readFile(files[1], 'utf8')), probe.log);
  } finally {
    await probe.close();
  }
});
