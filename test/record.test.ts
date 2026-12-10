import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startProbe } from '../src/probe/server.ts';
import { writeTranscript } from '../src/probe/record.ts';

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
