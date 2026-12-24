import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startProbe, type Fault } from '../src/probe/server.ts';
import { runCheck } from '../src/check/run.ts';
import { formatText } from '../src/report.ts';
import type { LoginOptions } from '../src/login.ts';
import type { HostId } from '../src/hosts.ts';

/** A person who approves the consent page. A loopback callback is delivered; any other is returned for pasting. */
function person(query = '&approve=1') {
  const seen: { authorizeUrl?: string; pasted?: string } = {};
  const login: LoginOptions = {
    timeoutMs: 1500,
    open: async (url) => {
      seen.authorizeUrl = url;
      const r = await fetch(url + query, { redirect: 'manual' });
      const back = r.headers.get('location')!;
      if (back?.startsWith('http://')) await fetch(back);
      else seen.pasted = back;
    },
    paste: async () => seen.pasted ?? '',
  };
  return { login, seen };
}

async function check(faults: Fault[], login: LoginOptions | undefined, host: HostId = 'claude') {
  const probe = await startProbe({ faults });
  try {
    const report = await runCheck(probe.url, { host, allowLocal: true, timeoutMs: 1500, login });
    return { report, text: formatText(report, true), log: probe.log };
  } finally {
    await probe.close();
  }
}

test('without --login a sign-in page stops the run', async () => {
  const { report } = await check(['signInPage'], undefined);
  assert.equal(report.verdict, 'stopped');
  assert.equal(report.findings.at(-1)!.step, 'authorize');
});

test('login through a loopback callback reaches the authenticated steps', async () => {
  const { login, seen } = person();
  const { report, text } = await check(['signInPage'], login);
  assert.equal(report.verdict, 'pass', text);
  assert.equal(report.findings.at(-1)!.step, 'capabilities');
  assert.match(new URL(seen.authorizeUrl!).searchParams.get('redirect_uri')!, /^http:\/\/localhost:\d+\/callback$/);
});

test('login works for a host that uses a loopback redirect itself', async () => {
  const { report, text } = await check(['signInPage'], person().login, 'claude-code');
  assert.equal(report.verdict, 'pass', text);
});

test('login falls back to pasting the callback URL when loopback redirects are refused', async () => {
  const { login, seen } = person();
  const { report, text } = await check(['signInPage', 'hostedRedirectOnly'], login);
  assert.equal(report.verdict, 'pass', text);
  assert.match(seen.pasted!, /^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?/);
});

test('login finds a firewall that only blocks requests carrying a token', async () => {
  const { report, text } = await check(['signInPage', 'blockAuthedMcp'], person().login);
  assert.equal(report.failedStep, 'initialize', text);
  assert.ok(report.findings.at(-1)!.sources?.includes('https://github.com/anthropics/claude-ai-mcp/issues/1420'));
});

test('login reports a missing refresh token on a real sign-in', async () => {
  const { report, text } = await check(['signInPage', 'noRefreshToken'], person().login);
  assert.equal(report.failedStep, 'refresh', text);
});

test('an unfinished sign-in stops, and is not blamed on the server', async () => {
  const { report, text } = await check(['signInPage'], { timeoutMs: 100, open: async () => {}, paste: async () => '' });
  assert.equal(report.verdict, 'stopped', text);
  assert.match(report.findings.at(-1)!.summary, /not completed/);
});

test('the consent page keeps the browser from returning: a warning, with and without --login', async () => {
  const { report } = await check(['signInPage', 'consentCsp'], undefined);
  assert.equal(report.verdict, 'stopped');
  assert.match(report.findings.at(-1)!.summary, /claude\.ai: "form-action 'self'"/);
  const signedIn = await check(['signInPage', 'consentCsp'], person().login);
  assert.equal(signedIn.report.verdict, 'pass', signedIn.text);
  assert.equal(signedIn.report.findings.find((f) => f.step === 'authorize')!.status, 'warn');
});

test('a browser that comes back with a POST fails the sign-in', async () => {
  const { login } = person();
  login.open = async (url) => void (await fetch(`${url}&approve=1`, { method: 'POST', redirect: 'follow' }));
  const { report, text } = await check(['signInPage', 'consentPost307'], login);
  assert.equal(report.failedStep, 'authorize', text);
  assert.match(report.findings.at(-1)!.summary, /POST/);
});

test('the iss of another provider in the callback fails for Claude', async () => {
  const { report, text } = await check(['signInPage', 'issOtherProvider'], person().login);
  assert.equal(report.failedStep, 'auth.server', text);
  assert.ok(report.findings.at(-1)!.sources?.some((u) => u.endsWith('/1154')));
});

test('tokens issued during login are revoked at the end', async () => {
  const { log } = await check(['signInPage'], person().login);
  assert.ok(log.some((e) => e.path === '/revoke' && e.status === 200));
});

test('tokens and codes never appear in the report', async () => {
  const seen: string[] = [];
  const { login } = person();
  const open = login.open;
  login.open = async (u) => {
    const r = await fetch(u + '&approve=1', { redirect: 'manual' });
    seen.push(new URL(r.headers.get('location')!).searchParams.get('code')!);
    await open(u);
  };
  const { report } = await check(['signInPage'], login);
  assert.ok(seen[0]);
  for (const s of seen) assert.ok(!JSON.stringify(report).includes(s));
});

test('the firewall fix lists every Anthropic outbound range', async () => {
  const { report } = await check(['blockHostUserAgent'], undefined);
  assert.match(report.findings.at(-1)!.fix!, /160\.79\.104\.0\/21/);
  assert.match(report.findings.at(-1)!.fix!, /153\.61\.208\.0\/20/);
});
