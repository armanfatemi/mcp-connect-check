import { test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { startProbe, type Fault } from '../src/probe/server.ts';
import { runCheck, type Report } from '../src/check/run.ts';
import { recipesFor } from '../src/fix/recipes.ts';
import { HOSTS, callbackFor, codexAcceptsEndpoints, codexCallbackId, type HostId } from '../src/hosts.ts';

/** Check a probe under a public address, without leaving this machine: DNS and fetch are answered here. */
async function checkAt(publicBase: string, host: HostId, faults: Fault[] = [], edit: (path: string, text: string) => string = (_, t) => t): Promise<Report> {
  const probe = await startProbe({ faults, publicBase });
  const real = { fetch: globalThis.fetch, lookup: dns.lookup, https: https.request };
  dns.lookup = (async () => [{ address: '93.184.215.14', family: 4 }]) as unknown as typeof dns.lookup;
  syncBuiltinESMExports();
  https.request = ((url: string, o: http.RequestOptions, cb: (res: http.IncomingMessage) => void) => http.request(`http://127.0.0.1:${probe.port}${new URL(url).pathname}${new URL(url).search}`, { ...o, agent: false }, cb)) as unknown as typeof https.request;
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    const res = await real.fetch(`http://127.0.0.1:${probe.port}${u.pathname}${u.search}`, init);
    if (!u.pathname.startsWith('/.well-known/')) return res;
    return new Response(edit(u.pathname, await res.text()), { status: res.status, headers: res.headers });
  };
  try {
    return await runCheck(probe.url, { host, timeoutMs: 1500 });
  } finally {
    globalThis.fetch = real.fetch;
    dns.lookup = real.lookup;
    https.request = real.https;
    syncBuiltinESMExports();
    await probe.close();
  }
}

const last = (r: Report) => r.findings.at(-1)!;
const setInMetadata = (key: string, value: string) => (path: string, text: string) =>
  path.includes('oauth-authorization-server') ? JSON.stringify({ ...JSON.parse(text), client_id_metadata_document_supported: false, [key]: value }) : text;

test('Claude reaches port 443 only: the MCP server', async () => {
  const r = await checkAt('https://mcp.example.com:8443', 'claude');
  assert.equal(r.failedStep, 'reach');
  assert.equal(last(r).cause, 'port');
  const [recipe] = recipesFor({ finding: last(r), report: r, stack: { projects: [] } });
  assert.match(recipe.code!, /listen 443 ssl;[\s\S]*proxy_pass https:\/\/127\.0\.0\.1:8443;/);
  assert.equal((await checkAt('https://mcp.example.com:443', 'claude')).verdict, 'pass');
  assert.equal((await checkAt('https://mcp.example.com:8443', 'cursor')).verdict, 'pass');
});

test('Claude reaches port 443 only: the sign-in endpoints it calls itself', async () => {
  const base = 'https://mcp.example.com';
  for (const [step, edit] of [
    ['auth.server', (p: string, t: string) => (p.includes('protected-resource') ? JSON.stringify({ ...JSON.parse(t), authorization_servers: ['https://auth.example.com:9000'] }) : t)],
    ['auth.server', setInMetadata('token_endpoint', `${base}:9000/token`)],
    ['register', setInMetadata('registration_endpoint', `${base}:9000/register`)],
  ] as const) {
    const r = await checkAt(base, 'claude', [], edit);
    assert.equal(r.failedStep, step, last(r).summary);
    assert.equal(last(r).cause, 'port');
    assert.match(JSON.stringify(recipesFor({ finding: last(r), report: r, stack: { projects: [] } })), /127\.0\.0\.1:9000/);
  }
  // The browser opens the sign-in page, so its port does not matter.
  assert.equal((await checkAt(base, 'claude', [], setInMetadata('authorization_endpoint', `${base}:9000/authorize`))).verdict, 'pass');
});

test('a Cloudflare quick tunnel is a warning for Claude only', async () => {
  const warns = (r: Report) => r.findings.filter((f) => f.status === 'warn').map((f) => f.cause);
  assert.deepEqual(warns(await checkAt('https://some-words-here.trycloudflare.com', 'claude')), ['quick-tunnel']);
  assert.deepEqual(warns(await checkAt('https://some-words-here.trycloudflare.com', 'chatgpt')), []);
});

test("Codex's callback ID matches the value in Codex's own tests", () => {
  assert.equal(codexCallbackId('https://mcp.example.com/mcp?tenant=one'), 'XuuuHAzzHOni');
  assert.equal(codexCallbackId('https://mcp.example.com/mcp?tenant=one#unused'), 'XuuuHAzzHOni');
});

test('the callback and client document depend on whether the server identifies itself', () => {
  const as = { issuer: 'https://auth.example.com', authorization_response_iss_parameter_supported: true };
  const at = (host: HostId, meta: Record<string, unknown>, listed = 'https://auth.example.com') => callbackFor(HOSTS[host], 'https://mcp.example.com/mcp?tenant=one', meta, listed);
  assert.equal(at('chatgpt', as).redirectUri, 'https://chatgpt.com/connector_platform_oauth_redirect');
  assert.equal(at('chatgpt', as).cimdClientId, 'https://chatgpt.com/oauth/client.json');
  for (const c of [at('chatgpt', { issuer: as.issuer }), at('chatgpt', as, 'https://auth.example.com/')]) {
    assert.equal(c.shown, 'https://chatgpt.com/connector/oauth/{callback_id}');
    assert.match(c.redirectUri, /^https:\/\/chatgpt\.com\/connector\/oauth\/[\w-]+$/);
    assert.match(c.cimdClientId!, /^https:\/\/chatgpt\.com\/oauth\/[\w-]+\/client\.json$/);
  }
  assert.equal(at('codex', as).redirectUri, 'http://127.0.0.1:3118/callback');
  assert.equal(at('codex', { issuer: as.issuer }).redirectUri, 'http://127.0.0.1:3118/callback/XuuuHAzzHOni');
  assert.equal(at('codex', { issuer: as.issuer }).cimdClientId, 'https://chatgpt.com/oauth/codex/XuuuHAzzHOni/client.json');
  assert.equal(at('claude', {}).redirectUri, 'https://claude.ai/api/mcp/auth_callback');
});

test('sign-in sends the callback for this server, and the recipe shows it', async () => {
  const run = async (host: HostId, faults: Fault[]) => {
    const probe = await startProbe({ faults });
    try {
      const r = await runCheck(probe.url, { host, allowLocal: true, timeoutMs: 1500 });
      const code = recipesFor({ finding: { step: 'redirect', status: 'fail', summary: '', cause: 'redirect-refused' }, report: r, stack: { projects: [] } })[0].code;
      return { r, code, sent: probe.log.find((e) => e.path === '/authorize')!.query.redirect_uri, url: probe.url };
    } finally {
      await probe.close();
    }
  };
  const chatgpt = await run('chatgpt', ['noIssParam']);
  assert.equal(chatgpt.r.verdict, 'pass');
  assert.match(chatgpt.sent, /^https:\/\/chatgpt\.com\/connector\/oauth\//);
  assert.equal(chatgpt.code, 'https://chatgpt.com/connector/oauth/{callback_id}');
  assert.equal((await run('chatgpt', [])).code, 'https://chatgpt.com/connector_platform_oauth_redirect');
  const codex = await run('codex', ['noIssParam']);
  assert.equal(codex.sent, `http://127.0.0.1:3118/callback/${codexCallbackId(codex.url)}`);
  assert.equal(codex.code, codex.sent);
  const refused = last((await run('chatgpt', ['noIssParam', 'redirectNotAllowlisted'])).r);
  assert.equal(refused.step, 'redirect');
  assert.match(refused.why!, /made-up ID/);
});

test("Codex's origin rule, with the providers it lets through", () => {
  const as = (issuer: string, authorize: string, token: string, iss?: boolean) =>
    codexAcceptsEndpoints({ issuer, authorization_endpoint: authorize, token_endpoint: token, authorization_response_iss_parameter_supported: iss });
  assert.equal(as('https://api.x.com', 'https://x.com/i/oauth2/authorize', 'https://api.x.com/2/oauth2/token'), false);
  assert.equal(as('https://api.x.com', 'https://x.com/i/oauth2/authorize', 'https://api.x.com/2/oauth2/token', true), true);
  assert.equal(as('https://a.example', 'https://a.example/authorize', 'https://b.example/token'), true);
  assert.equal(as('https://a.example', 'https://b.example/authorize', 'https://b.example/token'), true);
  assert.equal(as('https://mcp.mercadopago.com/mcp', 'https://auth.mercadopago.com/authorization', 'https://mcp.mercadopago.com/token'), true);
  assert.equal(as('https://agent.robinhood.com/mcp/trading', 'https://robinhood.com/oauth', 'https://api.robinhood.com/oauth2/token/'), true);
  assert.equal(as('https://mcp.mercadopago.com/other', 'https://auth.mercadopago.com/authorization', 'https://mcp.mercadopago.com/token'), false);
});

test('Claude asks for every listed scope when the server names none', async () => {
  const probe = await startProbe({ faults: ['scopesNotNamed'] });
  try {
    await runCheck(probe.url, { host: 'claude', allowLocal: true, timeoutMs: 1500 });
    assert.equal(probe.log.find((e) => e.path === '/authorize')!.query.scope, 'mcp email phone');
  } finally {
    await probe.close();
  }
});

test('a refresh gets the time the host gives it, not the timeout of the other requests', async () => {
  const probe = await startProbe({ faults: ['slowRefresh'] });
  try {
    const r = await runCheck(probe.url, { host: 'claude', allowLocal: true, timeoutMs: 500 });
    assert.equal(r.findings.find((f) => f.step === 'refresh')?.status, 'pass', last(r).summary);
  } finally {
    await probe.close();
  }
});

test('VS Code uses its client document even if the server does not list "none"', async () => {
  const r = await checkAt('https://mcp.example.com', 'vscode', ['cimdJwtOnly']);
  assert.match(r.findings.find((f) => f.step === 'register')!.summary, /vscode\.dev\/oauth\/client-metadata\.json/);
});

test('every host says when it was last checked, and Codex opens with 2025-06-18', () => {
  for (const h of Object.values(HOSTS)) assert.match(h.lastChecked, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(HOSTS.codex.protocolVersion, '2025-06-18');
});
