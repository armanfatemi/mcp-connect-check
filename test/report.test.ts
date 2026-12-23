import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startProbe, type Fault } from '../src/probe/server.ts';
import { runCheck, type Report } from '../src/check/run.ts';
import { likelySide, shareableHtml, shareableMarkdown, redactText } from '../src/share.ts';

async function reportFor(faults: Fault[]): Promise<Report> {
  const probe = await startProbe({ faults });
  try {
    return await runCheck(probe.url, { allowLocal: true, timeoutMs: 1500 });
  } finally {
    await probe.close();
  }
}

test('each outcome is attributed to a side', async () => {
  assert.equal(likelySide(await reportFor(['blockHostUserAgent'])).side, 'network');
  assert.equal(likelySide(await reportFor(['noRefreshToken'])).side, 'server');
  assert.equal(likelySide(await reportFor([])).side, 'host');
  assert.equal(likelySide(await reportFor(['signInPage'])).side, 'unknown');
});

test('a 403 after sign-in is attributed to the network', async () => {
  assert.equal(likelySide(await reportFor(['blockAuthedMcp'])).side, 'network');
});

test('markdown report has the steps, the diagnosis and the fix', async () => {
  const md = shareableMarkdown([await reportFor(['blockHostUserAgent'])]);
  assert.match(md, /\| `firewall` \| FAIL \|/);
  assert.match(md, /Your network/);
  assert.match(md, /Exempt your MCP path/);
});

test('redaction removes secrets in queries, JSON, bearer tokens and URL paths', () => {
  const t = redactText(
    'https://a.example/mcp/9f8e7d6c5b4a39281706/x?key=hunter2&host=claude {"client_secret":"s3cr3t","registration_access_token":"r3g"} Authorization: Bearer abc.def.ghi',
  );
  for (const s of ['9f8e7d6c5b4a39281706', 'hunter2', 's3cr3t', 'r3g"', 'abc.def.ghi']) assert.ok(!t.includes(s), `${s} in ${t}`);
  assert.match(t, /https:\/\/a\.example\/mcp\//);
});

test('redaction keeps discovery paths, client metadata URLs and callbacks readable', () => {
  for (const u of [
    'https://a.example/.well-known/oauth-protected-resource/mcp',
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'https://a.example/wp-json/mcp/mcp-adapter-default-server',
  ]) assert.equal(redactText(u), u);
});

test('html report escapes what the server sent', async () => {
  const r = await reportFor(['blockHostUserAgent']);
  r.findings.at(-1)!.evidence!.push('<script>alert(1)</script>');
  const html = shareableHtml([r]);
  assert.ok(!html.includes('<script>alert'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /^<!doctype html>/i);
});
