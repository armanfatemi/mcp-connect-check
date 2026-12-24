// Node can be told to send everything through a proxy, as company networks need.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { startProbe, type ProbeOptions } from '../src/probe/server.ts';

const cli = path.join(import.meta.dirname, '../src/cli.ts');
// Older versions ignore the setting, or use it for fetch only.
const [major, minor] = process.versions.node.split('.').map(Number);
const skip = !(major > 24 || (major === 24 && minor >= 5) || (major === 22 && minor >= 21));

/** Checks a server that only the proxy can reach: nothing listens on the port in the address. */
async function throughProxy(probe: ProbeOptions, mcpPath: string, host: string): Promise<{ code: number; out: string }> {
  const p = await startProbe({ port: 0, auth: false, ...probe });
  const port = Number(new URL(p.url).port);
  const proxy = http.createServer((q, a) => {
    const up = http.request({ host: '127.0.0.1', port, path: new URL(q.url!).pathname + new URL(q.url!).search, method: q.method, headers: q.headers }, (r) => {
      a.writeHead(r.statusCode!, r.headers);
      a.flushHeaders();
      r.pipe(a);
    });
    up.on('error', () => a.destroy());
    a.on('close', () => up.destroy());
    q.pipe(up);
  });
  proxy.on('connect', (_, client) => {
    const up = net.connect(port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 OK\r\n\r\n');
      up.pipe(client).pipe(up);
    });
    up.on('error', () => client.destroy());
    client.on('error', () => up.destroy());
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  try {
    return await new Promise((resolve) =>
      execFile(process.execPath, [cli, `http://localhost:45999${mcpPath}`, '--host', host, '--allow-local', '--timeout', '3000'], { env: { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: at, http_proxy: at, NO_PROXY: '', no_proxy: '' } }, (e, out) => resolve({ code: Number(e?.code ?? 0), out })),
    );
  } finally {
    proxy.closeAllConnections();
    proxy.close();
    await p.close();
  }
}

test('a good server behind a proxy passes, as it does without one', { skip }, async () => {
  const runs = await Promise.all([
    ...['claude', 'claude-code', 'chatgpt', 'codex'].map((h) => throughProxy({}, '/mcp', h)),
    throughProxy({ faults: ['legacySseOnly'], mcpPath: '/sse' }, '/sse', 'cursor'),
  ]);
  for (const { code, out } of runs) {
    assert.equal(code, 0, out);
    assert.doesNotMatch(out, /server\/discover, and then/);
  }
});
