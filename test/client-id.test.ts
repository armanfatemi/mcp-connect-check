// Clients registered by hand: --client-id, its secret, and what a sign-in
// server answers when their settings are wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startProbe, type Fault, type ProbeOptions } from '../src/probe/server.ts';
import { clientAuth, explainRefusal, isJwt, isMicrosoft, providerName, safeForSecret, secretForms, type ManualClient } from '../src/check/client.ts';
import { runCheck, type Finding, type Report } from '../src/check/run.ts';
import { SOURCES } from '../src/check/sources.ts';
import { agentPrompt, fixLoop } from '../src/fix/loop.ts';
import { recipesFor } from '../src/fix/recipes.ts';
import { detectIdp } from '../src/fix/stack.ts';
import { HOSTS, typedCallback, type HostId } from '../src/hosts.ts';
import type { LoginOptions } from '../src/login.ts';
import { formatSummary, formatText } from '../src/report.ts';
import { Secrets } from '../src/safe.ts';
import { likelySide, shareableHtml, shareableMarkdown } from '../src/share.ts';
import { resultView } from '../src/web/view.ts';

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const ID = 'my-client';
const SECRET = 'S3cret+with/odd%chars~"&=1';

/** Everything the secret could look like in output. */
const forms = (s: string, id = ID) => [s, encodeURIComponent(s), new URLSearchParams({ s }).toString().slice(2), JSON.stringify(s).slice(1, -1), Buffer.from(`${id}:${s}`).toString('base64').replace(/=+$/, ''), Buffer.from(s).toString('base64').replace(/=+$/, '')];
function noSecret(text: string, where: string) {
  for (const f of forms(SECRET)) assert.ok(!text.includes(f), `the secret is in ${where}: ${text}`);
}

/** Approves on the sign-in page. A loopback callback is delivered, any other is returned for pasting. */
function person(): LoginOptions {
  let pasted = '';
  return {
    timeoutMs: 1500,
    open: async (url) => {
      const r = await fetch(url + '&approve=1', { redirect: 'manual' });
      const back = r.headers.get('location') ?? '';
      if (back.startsWith('http://')) await fetch(back);
      else pasted = back;
    },
    paste: async () => pasted,
  };
}

interface Run extends Omit<ProbeOptions, 'client'> {
  host?: HostId;
  /** The client as the sign-in server has it. */
  registered?: { secret?: string; redirectUris?: string[] };
  /** The client as the person typed it. */
  typed?: Partial<ManualClient>;
  login?: boolean;
}
async function run({ host = 'claude', registered = {}, typed = {}, login = false, faults = ['noRegistration'], ...rest }: Run) {
  const probe = await startProbe({ ...rest, faults, client: { id: ID, redirectUris: [CLAUDE], ...registered } });
  const live: Finding[] = [];
  try {
    const report = await runCheck(probe.url, { host, allowLocal: true, timeoutMs: 1500, client: { id: ID, ...typed }, login: login ? person() : undefined, onFinding: (f) => live.push(f) });
    return { report, last: report.findings.at(-1)!, text: formatText(report, true), log: probe.log, live };
  } finally {
    await probe.close();
  }
}

test('a typed client ID connects where the host cannot register, and nothing is registered', async () => {
  for (const [registered, typed] of [[{}, {}], [{ secret: SECRET }, { secret: SECRET }]]) {
    const { report, text, log } = await run({ registered, typed, login: 'secret' in typed });
    assert.equal(report.verdict, 'pass', text);
    assert.equal(log.filter((e) => e.path === '/register').length, 0);
    assert.equal(log.find((e) => e.path === '/authorize')!.query.client_id, ID);
  }
});

test('a typed client ID wins over registration, and --no-register does not stop it', async () => {
  const probe = await startProbe({ client: { id: ID, redirectUris: [CLAUDE] } });
  try {
    const r = await runCheck(probe.url, { allowLocal: true, timeoutMs: 1500, noRegister: true, client: { id: ID } });
    assert.equal(r.verdict, 'pass', formatText(r));
    assert.equal(probe.log.filter((e) => e.path === '/register').length, 0);
  } finally {
    await probe.close();
  }
});

test('--login finishes with the client itself: pasted for a hosted callback, received for a local one', async () => {
  const faults: Fault[] = ['signInPage']; // registration is open, and must still not be used
  const hosted = await run({ faults, login: true, registered: { secret: SECRET }, typed: { secret: SECRET } });
  assert.equal(hosted.report.verdict, 'pass', hosted.text);
  assert.equal(hosted.log.filter((e) => e.path === '/register').length, 0);
  assert.ok(!hosted.log.some((e) => e.path === '/revoke'), 'revoking could end the connection the host has');
  assert.match(hosted.text, /not revoked/);
  assert.match(hosted.text, /cannot be seen/);

  const redirectUri = 'http://localhost:43118/callback';
  const local = await run({ faults, host: 'claude-code', login: true, registered: { redirectUris: [redirectUri] }, typed: { redirectUri } });
  assert.equal(local.report.verdict, 'pass', local.text);
  assert.match(local.text, /MCP_CLIENT_SECRET was not set/);
});

test('without --login, it says what a sign-in page leaves untested', async () => {
  const { report, text } = await run({ faults: ['noRegistration', 'signInPage'] });
  assert.equal(report.verdict, 'stopped', text);
  assert.match(text, /wrong secret shows only after sign-in/);
});

test('each host sends a typed secret its own way', () => {
  const auth = (host: HostId, methods?: string[], secret: string | undefined = 'a+b') => clientAuth(HOSTS[host], { token_endpoint_auth_methods_supported: methods }, { id: 'i d', secret });
  const method = (host: HostId, methods?: string[]) => auth(host, methods).method;
  const both = ['client_secret_post', 'client_secret_basic'];
  for (const h of ['claude', 'vscode'] as const) for (const m of [undefined, both, ['client_secret_basic']]) assert.equal(method(h, m), 'client_secret_post');
  for (const h of ['claude-code', 'chatgpt', 'cursor', 'codex'] as const) {
    assert.equal(method(h), 'client_secret_basic');
    assert.equal(method(h, both), 'client_secret_basic');
    assert.equal(method(h, ['client_secret_post']), 'client_secret_post');
  }
  const decoded = (h: HostId) => Buffer.from(auth(h).headers.authorization.slice(6), 'base64').toString();
  assert.equal(decoded('cursor'), 'i d:a+b');
  assert.equal(decoded('codex'), 'i+d:a%2Bb');
  for (const h of Object.keys(HOSTS) as HostId[]) {
    assert.deepEqual(clientAuth(HOSTS[h], {}, { id: 'x' }), { method: 'none', headers: {}, params: { client_id: 'x' } });
    assert.ok(HOSTS[h].typedClient, `${h} lets people type a client ID`);
  }
});

test('Basic is accepted from the hosts that send it, and Claude is told why it fails', async () => {
  const faults: Fault[] = ['noRegistration', 'secretBasicOnly'];
  const redirectUris = ['http://localhost:8787/callback', CLAUDE];
  const cursor = await run({ faults, host: 'cursor', registered: { secret: SECRET, redirectUris }, typed: { secret: SECRET }, login: true });
  assert.equal(cursor.report.verdict, 'pass', cursor.text);
  const claude = await run({ faults, registered: { secret: SECRET }, typed: { secret: SECRET }, login: true });
  assert.equal(claude.last.cause, 'client-refused', claude.text);
  assert.match(claude.last.summary, /as client_secret_post, and the sign-in server lists only client_secret_basic/);
  assert.ok(claude.last.sources!.includes(SOURCES.claudeSecretPost.url));
});

test('a missing, a wrong and an unknown client are told apart', async () => {
  const missing = await run({ registered: { secret: SECRET } });
  assert.equal(missing.report.failedStep, 'token', missing.text);
  assert.match(missing.last.summary, /wants a client secret/);
  assert.match(missing.last.fix!, /MCP_CLIENT_SECRET/);

  const wrong = await run({ registered: { secret: 'other' }, typed: { secret: SECRET }, login: true });
  assert.match(wrong.last.summary, /refuses the client ID with this secret/);
  noSecret(wrong.text, 'the text');

  for (const faults of [['noRegistration'], ['noRegistration', 'googleErrorPage']] as Fault[][]) {
    const unknown = await run({ faults, typed: { id: 'nobody' } });
    assert.equal(unknown.report.failedStep, 'authorize', unknown.text);
    assert.equal(unknown.last.cause, 'client-refused');
    assert.match(unknown.last.summary, /does not know the client ID nobody/);
  }

  const callback = await run({ registered: { redirectUris: ['https://other.example/cb'] } });
  assert.equal(callback.report.failedStep, 'redirect', callback.text);
  assert.equal(callback.last.cause, 'redirect-refused');
});

test('errors of the token endpoint are explained, on exchange and on refresh', async () => {
  const cases: [string, string, string, string, RegExp][] = [
    ['unauthorized_client', '', 'client-grant', 'token', /grant types/],
    ['invalid_grant', 'redirect_uri does not match', 'redirect-refused', 'redirect', /Allow exactly https:\/\/claude\.ai/],
    ['redirect_uri_mismatch', '', 'redirect-refused', 'redirect', /Allow exactly/],
    ['incorrect_client_credentials', 'The client_id and/or client_secret passed are incorrect.', 'client-refused', 'token', /secret/],
    ['invalid_client', "AADSTS7000218: The request body must contain the following parameter: 'client_assertion' or 'client_secret'.", 'client-refused', 'token', /Mobile and desktop applications/],
    ['invalid_request', "AADSTS9002327: Tokens issued for the 'Single-Page Application' client-type may only be redeemed via cross-origin requests.", 'client-refused', 'token', /"Web" \(with a secret\)/],
    ['invalid_target', 'AADSTS9010010: The resource parameter does not match the requested scopes.', 'scopes', 'token', /Expose an API/],
  ];
  const known = new Set<string>(Object.values(SOURCES).map((s) => s.url));
  await Promise.all(
    cases.map(async ([error, error_description, cause, step, fix]) => {
      const { report, last, text } = await run({ tokenError: { error, error_description } });
      assert.equal(last.cause, cause, text);
      assert.equal(report.failedStep, step, text);
      assert.match(last.fix!, fix);
      for (const s of last.sources ?? []) assert.ok(known.has(s));
      assert.ok(recipesFor({ finding: last, report, stack: { projects: [] } })[0].steps[0]);
    }),
  );
  const refresh = await run({ refreshError: { error: 'invalid_request', error_description: 'AADSTS90009: Application is requesting a token for itself.' } });
  assert.equal(refresh.report.failedStep, 'refresh', refresh.text);
  assert.match(refresh.last.fix!, /two app registrations/);

  const other = await run({ tokenError: { error: 'invalid_grant', error_description: 'expired' } });
  assert.equal(other.last.cause, 'token-error', 'no guess where the answer says nothing about the client');
});

test('an AADSTS code without an explanation we can source gets none', () => {
  const say = (description: string) => explainRefusal({ error: 'invalid_grant', description, host: HOSTS.claude, as: {}, client: { id: 'x' }, redirectUri: CLAUDE });
  assert.equal(say('AADSTS123456: something'), undefined);
  assert.match(say('AADSTS7000222: expired')!.what, /expired/);
});

test('VS Code names the scope on refresh, and no resource, for Microsoft only', async () => {
  const { log } = await run({ host: 'vscode', registered: { redirectUris: ['http://127.0.0.1:33418/'] } });
  const refresh = log.find((e) => e.path === '/token' && (e.body as Record<string, string>).grant_type === 'refresh_token')!;
  assert.equal((refresh.body as Record<string, string>).scope, undefined);
  assert.ok((refresh.body as Record<string, string>).resource);
  assert.ok(isMicrosoft('https://login.microsoftonline.com/x/oauth2/v2.0/token') && isMicrosoft('https://sts.windows.net/x/'));
  assert.ok(!isMicrosoft('https://login.microsoftonline.com.evil.example/token') && !isMicrosoft(undefined));
});

test('the secret is nowhere in the output, even when the server repeats it', async () => {
  for (const host of ['claude', 'cursor', 'codex'] as const) {
    const r = await run({
      host,
      faults: ['noRegistration', 'echoSecret', ...(host === 'claude' ? [] : (['secretBasicOnly'] as const))],
      registered: { secret: SECRET, redirectUris: [CLAUDE, 'http://localhost:8787/callback', 'http://127.0.0.1:3118/callback'] },
      typed: { secret: SECRET },
      login: true,
    });
    assert.equal(r.report.failedStep, 'token', r.text);
    assert.match(r.text, /you\s+sent\s+grant_type/, 'the fixture must have repeated it');
    assert.doesNotMatch(r.text, /code=(?!<code>)[\w-]{20}|code_verifier=(?!<)/);
    noSecret(r.text, 'the text');
    noSecret(JSON.stringify(r.report), '--json');
    noSecret(JSON.stringify(r.live), 'the live findings');
    noSecret(shareableMarkdown([r.report]) + shareableHtml([r.report]), 'the reports');
    noSecret(agentPrompt(r.report, recipesFor({ finding: r.last, report: r.report, stack: { projects: [] } })), 'the prompt for a coding agent');
    noSecret(JSON.stringify(r.log.map((e) => ({ ...e, response: undefined }))), 'the probe log');
  }
});

test('a scrubbed text keeps no half of a secret', () => {
  const secrets = new Secrets(ID);
  for (const f of secretForms({ id: ID, secret: SECRET })) secrets.add(f, '<client secret>');
  for (const f of forms(SECRET)) assert.match(secrets.hide(`<${f}>`), /^<<client secret>=*>$/);
  assert.deepEqual(secretForms({ id: ID }), []);
});

test('the secret is sent over https only, or to this computer', () => {
  const safe = (u: string, allowLocal = false) => safeForSecret(new URL(u), allowLocal);
  assert.ok(safe('https://login.example/token') && safe('http://127.0.0.1:9/token') && safe('http://10.0.0.1/token', true));
  assert.ok(!safe('http://login.example/token'));
});

test('a callback is accepted only if the host can use it', () => {
  assert.equal(typedCallback(HOSTS.claude, CLAUDE), CLAUDE);
  assert.equal(typedCallback(HOSTS.claude, 'https://evil.example/api/mcp/auth_callback'), undefined);
  assert.equal(typedCallback(HOSTS.claude, `${CLAUDE}?x=1`), undefined);
  assert.equal(typedCallback(HOSTS['claude-code'], 'http://localhost:8080/callback'), 'http://localhost:8080/callback');
  assert.equal(typedCallback(HOSTS['claude-code'], 'http://localhost/callback'), 'http://localhost:3118/callback');
  assert.equal(typedCallback(HOSTS.chatgpt, 'https://chatgpt.com/connector/oauth/aB3_x-9'), 'https://chatgpt.com/connector/oauth/aB3_x-9');
  assert.equal(typedCallback(HOSTS.chatgpt, 'https://chatgpt.com/connector/oauth/a/b'), undefined);
  assert.equal(typedCallback(HOSTS.cursor, 'http://localhost:9999/callback'), undefined);
  assert.equal(typedCallback(HOSTS.vscode, 'http://127.0.0.1:33418/'), 'http://127.0.0.1:33418/');
});

test('ChatGPT needs its real callback, which only ChatGPT shows', async () => {
  const faults: Fault[] = ['noRegistration', 'noIssParam'];
  const without = await run({ host: 'chatgpt', faults });
  assert.equal(without.report.verdict, 'stopped', without.text);
  assert.equal(without.last.step, 'redirect');
  assert.match(without.last.fix!, /--callback/);
  const redirectUri = 'https://chatgpt.com/connector/oauth/abc123';
  const given = await run({ host: 'chatgpt', faults, registered: { redirectUris: [redirectUri] }, typed: { redirectUri } });
  assert.equal(given.report.verdict, 'pass', given.text);
});

async function needs(host: HostId, faults: Fault[] = ['noRegistration'], url?: string): Promise<Report> {
  const probe = await startProbe({ faults });
  try {
    return await runCheck(url ?? probe.url, { host, allowLocal: true, timeoutMs: 1500 });
  } finally {
    await probe.close();
  }
}

test('"needs a client ID" is not shown as a failure anywhere', async () => {
  const r = await needs('claude');
  assert.match(formatText(r), /need {2}register/);
  assert.match(formatText(r), /not a fault in the server/);
  assert.equal(likelySide(r).side, 'setup');
  assert.match(shareableMarkdown([r]), /\| `register` \| client ID needed \|/);
  assert.match(shareableHtml([r]), /class="need"/);
  for (const t of [formatText(r), shareableMarkdown([r])]) assert.doesNotMatch(t, /FAIL/);
  const page = resultView(r, r.url, true);
  assert.equal(page.verdict, 'needs-client-id');
  assert.match(page.title, /Claude needs a client ID/);
  assert.match(page.next!.command, /--client-id YOUR_CLIENT_ID --login --allow-local$/);
  assert.equal(page.problem!.recipes[0].code, CLAUDE);

  const all = formatSummary([r, await needs('codex')]);
  assert.match(all, /need {2}claude +needs a client ID/);
  assert.match(all, /codex: the same, with http:\/\/127\.0\.0\.1/);
});

test('a host without a field for a client ID still fails', async () => {
  const saved = HOSTS.cursor.typedClient;
  HOSTS.cursor.typedClient = undefined;
  try {
    for (const faults of [['noRegistration'], ['registrationClosed']] as Fault[][]) {
      const r = await needs('cursor', faults);
      assert.equal(r.verdict, 'fail', formatText(r));
      assert.equal(r.failedStep, 'register');
    }
  } finally {
    HOSTS.cursor.typedClient = saved;
  }
});

test('the loop says what to do about a client ID, and offers no agent for it', async () => {
  const r = await needs('claude');
  let out = '';
  const asked: string[] = [];
  const code = await fixLoop({ url: r.url, host: 'claude', check: async () => r, stack: async () => ({ projects: [] }), write: (s) => void (out += s), ask: async (q) => (asked.push(q), 'q'), agent: async () => assert.fail('no agent') });
  assert.equal(code, 1);
  assert.match(out, /What to do/);
  assert.match(out, /fix \S+ --client-id <id>/);
  assert.doesNotMatch(out, /Problem:/);
  assert.doesNotMatch(asked[0], /\[a\]|\[p\]/);
});

test('each known sign-in server has its own steps, with the callback to allow', () => {
  const finding = { step: 'register' as const, status: 'need' as const, cause: 'needs-client-id' as const, summary: 's', fix: 'f' };
  for (const [issuer, idp, want] of [
    ['https://login.salesforce.com', 'salesforce', /JWT/],
    ['https://test.salesforce.com', 'salesforce', /Consumer Key/],
    ['https://accounts.google.com', 'google', /access_type=offline/],
    ['https://github.com/login/oauth', 'github', /no token without one/],
    ['https://login.microsoftonline.com/x/v2.0', 'entra', /Mobile and desktop applications/],
  ] as const) {
    assert.equal(detectIdp(issuer), idp);
    assert.notEqual(providerName(issuer), new URL(issuer).host);
    for (const host of Object.keys(HOSTS) as HostId[]) {
      const [r] = recipesFor({ finding, report: { url: 'https://mcp.example.com/mcp', host, hostName: host, verdict: 'needs-client-id', findings: [finding], notes: [] }, stack: { idp, projects: [] } });
      assert.match(r.steps.join('\n'), want);
      assert.ok(r.code && r.docs.length);
      assert.doesNotMatch(JSON.stringify(r), /undefined/);
    }
  }
  assert.equal(detectIdp('https://salesforce.com.evil.example'), undefined);
});

test('a JWT is told from an opaque token', () => {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.ok(isJwt(`${part({ alg: 'RS256' })}.${part({ sub: 'x' })}.sig`));
  for (const t of ['00Dxx!AQEAQ.abc.def', 'opaque', '', 'a.b.c']) assert.ok(!isJwt(t), t);
});

// ---------------------------------------------------------------- the command line

const CLI = path.join(import.meta.dirname, '..', 'src', 'cli.ts');
function cli(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

test('exit codes: 1 while a client ID is missing, 0 once a working one is given', async () => {
  const probe = await startProbe({ faults: ['noRegistration'], client: { id: ID, secret: SECRET, redirectUris: [CLAUDE] } });
  try {
    const args = [probe.url, '--allow-local', '--timeout', '1500', '--json'];
    const [without, given] = await Promise.all([cli(args), cli([...args, '--client-id', ID], { MCP_CLIENT_SECRET: SECRET })]);
    assert.equal(without.code, 1, without.err);
    assert.equal(JSON.parse(without.out).verdict, 'needs-client-id');
    assert.equal(given.code, 0, given.out);
    noSecret(given.out + given.err, 'the output');
  } finally {
    await probe.close();
  }
});

test('the secret is refused as a flag, without repeating it', async () => {
  const attempts = [['--client-secret', SECRET], [`--client-secret=${SECRET}`], [`--clientSecret=${SECRET}`], [`--oauth-client-secret=${SECRET}`]];
  for (const r of await Promise.all(attempts.map((args) => cli(['https://example.invalid/mcp', '--client-id', ID, ...args])))) {
    assert.equal(r.code, 2);
    assert.match(r.err, /MCP_CLIENT_SECRET/);
    noSecret(r.out + r.err, 'the error');
  }
});

test('options that make no sense together are refused', async () => {
  const attempts = [['--client-id', ''], ['--callback', CLAUDE], ['--client-id', ID, '--callback', CLAUDE, '--host', 'all'], ['--client-id', ID, '--callback', 'https://other.example/cb']];
  for (const r of await Promise.all(attempts.map((args) => cli(['https://example.invalid/mcp', ...args])))) {
    assert.equal(r.code, 2, r.out);
    assert.ok(r.err.length > 0);
  }
});

test('programs this starts do not get the secret', { skip: process.platform === 'win32' }, async () => {
  // Stands in for the browser opener, and writes down its environment.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcc-'));
  const seen = path.join(dir, 'env');
  for (const name of ['open', 'xdg-open']) {
    await writeFile(path.join(dir, name), `#!/bin/sh\nenv > '${seen}.tmp'\nmv '${seen}.tmp' '${seen}'\n`);
    await chmod(path.join(dir, name), 0o755);
  }
  const probe = await startProbe({ faults: ['noRegistration', 'signInPage'], client: { id: ID, secret: SECRET, redirectUris: [CLAUDE] } });
  try {
    const p = spawn(process.execPath, [CLI, probe.url, '--allow-local', '--login', '--client-id', ID], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, MCP_CLIENT_SECRET: SECRET }, stdio: ['pipe', 'ignore', 'ignore'] });
    let env = '';
    for (let i = 0; i < 100 && !env; i++) {
      await new Promise((r) => setTimeout(r, 50));
      env = await readFile(seen, 'utf8').catch(() => '');
    }
    p.kill();
    assert.match(env, /^PATH=/m);
    noSecret(env, 'the environment of the browser');
    assert.doesNotMatch(env, /MCP_CLIENT_SECRET/);
  } finally {
    await probe.close();
  }
});

test('a refusal is blamed on the method only if it is about the method', async () => {
  // The second registration, with a secret, runs into a limit, a firewall or a crash.
  for (const [status, type, body] of [[429, 'application/json', '{"error":"too_many_requests"}'], [403, 'text/html', '<html><body>Access denied</body></html>'], [503, 'text/plain', 'busy']] as const) {
    const probe = await startProbe({
      faults: ['noCimd'],
      intercept: (_req, res, b) => {
        if ((b as { token_endpoint_auth_method?: string })?.token_endpoint_auth_method !== 'client_secret_post') return false;
        res.writeHead(status, { 'content-type': type }).end(body);
        return true;
      },
    });
    try {
      const r = await runCheck(probe.url, { host: 'claude', allowLocal: true, timeoutMs: 1500 });
      assert.equal(r.verdict, 'pass', `${status}: ${formatText(r)}`);
    } finally {
      await probe.close();
    }
  }
});

test('--no-register registers no client with a secret either, and the secret of a test client is not shown', async () => {
  for (const noRegister of [true, false]) {
    const probe = await startProbe({ faults: ['noCimd'] });
    try {
      const r = await runCheck(probe.url, { host: 'claude', allowLocal: true, timeoutMs: 1500, noRegister });
      const asked = probe.log.filter((e) => e.path === '/register').map((e) => (e.body as { token_endpoint_auth_method: string }).token_endpoint_auth_method);
      assert.equal(asked.filter((m) => m === 'client_secret_post').length, noRegister ? 0 : 1);
      assert.doesNotMatch(JSON.stringify(r), /client_secret\\*":\\*"(?!<)/);
    } finally {
      await probe.close();
    }
  }
});
