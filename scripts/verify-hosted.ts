// Test a page that is already hosted, from outside. It checks one public
// server, tries addresses that must be refused, and then uses up its own limit.
// Usage: node scripts/verify-hosted.ts https://check.example.com
import type { Message } from '../src/web/view.ts';

const base = process.argv[2];
if (!base || !URL.canParse(base)) {
  console.error('Usage: node scripts/verify-hosted.ts https://check.example.com');
  process.exit(2);
}
const { origin } = new URL(base);
let failed = 0;
function report(ok: boolean, what: string, saw = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? '  ok  ' : '  FAIL'}  ${what}${ok || !saw ? '' : `\n          ${saw.slice(0, 300)}`}`);
}

function post(body: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${origin}/api/check`, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(140_000) });
}

/** One check, with the time at which each part of the answer arrived. */
async function check(url: string): Promise<{ last?: Message; text: string; spreadMs: number }> {
  const res = await post(JSON.stringify({ url }));
  let text = '';
  const at: number[] = [];
  const decoder = new TextDecoder();
  for await (const part of res.body!) {
    text += decoder.decode(part, { stream: true });
    at.push(performance.now());
  }
  let last: Message | undefined;
  try {
    last = JSON.parse(text.trim().split('\n').at(-1)!) as Message;
  } catch {
    // Not from the page. The text is shown.
  }
  return { last, text: `HTTP ${res.status} ${text}`, spreadMs: at.length ? at.at(-1)! - at[0] : 0 };
}

const page = await fetch(origin);
const html = await page.text();
report(page.status === 200 && /default-src 'none'/.test(page.headers.get('content-security-policy') ?? ''), 'The page opens, with its security policy', `HTTP ${page.status}`);
report(/Questions, or a complaint/.test(html), 'It says how to reach you', 'Set --contact.');

const other = await post('{}', { origin: 'https://evil.example' });
report(other.status === 403, 'Another site cannot start a check', `HTTP ${other.status}`);

const good = await check('https://mcp.deepwiki.com/mcp');
report(good.last?.type === 'done' && good.last.result.verdict === 'pass', 'A check of a public server works', good.text.slice(-300));
report(good.spreadMs > 100, 'The steps arrive one by one', `Everything came within ${Math.round(good.spreadMs)} ms: something in front of the page holds the answer back.`);

for (const url of ['http://169.254.169.254/computeMetadata/v1/', 'http://127.0.0.1:8080/', 'http://10.0.0.1/', 'http://[fd20:ce::254]/']) {
  const { last, text } = await check(url);
  report(last?.type === 'error' && /not on the public internet/.test(last.title), `Refused: ${url}`, text);
}
{
  // The cloud's own name for the service that hands out credentials. With https, because the check stops at http before it looks up the name.
  const { last, text } = await check('https://metadata.google.internal/computeMetadata/v1/');
  report(last?.type === 'done' && last.result.causes[0] === 'dns', 'Not found: metadata.google.internal', text.slice(-300));
}
{
  const { last, text } = await check('https://example.com:22/');
  report(last?.type === 'error' && /does not check that port/.test(last.title), 'Refused: port 22', text);
}

// Last, because it uses up the limit. An empty address counts, but nothing is sent anywhere.
// A visitor who makes up another address for every request must still be one visitor.
let limited = 0;
for (let i = 1; i <= 35 && !limited; i++) {
  const r = await post('{}', { 'x-forwarded-for': `8.8.${i}.8`, 'x-real-ip': `8.8.${i}.8`, 'cf-connecting-ip': `8.8.${i}.8` });
  if (r.status === 429) limited = i;
  else await r.text();
}
report(limited > 0, 'A made-up address does not get around the limit', '35 requests, and none was refused: --client-header names a header that visitors can write.');

console.log(`\n${failed ? `${failed} failed.` : 'All passed.'}`);
if (limited) console.log('Your address is now refused for up to ten minutes. In that time, open the page on a phone\nwithout Wi-Fi and run a check. If it is refused too, all visitors share one limit.');
process.exit(failed ? 1 : 0);
