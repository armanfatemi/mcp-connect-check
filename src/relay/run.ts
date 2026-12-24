import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { diagnose, seconds, type Diagnosis } from './diagnose.ts';
import { startRelay, type RelayEntry } from './relay.ts';

export function relayMarkdown(entries: RelayEntry[], d: Diagnosis): string {
  const cell = (s: string) => s.replace(/([\\|`<>])/g, '\\$1');
  const out = ['# mcp-connect-check relay recording', '', `**${cell(d.summary)}** ${cell(d.next)}`, ''];
  out.push('| # | Time (UTC) | Attempt | Request | Answer | From |', '|---|---|---|---|---|---|');
  for (const e of entries) out.push(`| ${e.seq} | ${e.time.slice(11, 23)} | ${e.attempt ?? ''} | ${cell(what(e))} | ${cell(answer(e))} | ${cell(sender(e))} |`);
  out.push('', 'Tokens, codes, form fields, tool arguments and results are not recorded.', '');
  return out.join('\n');
}

const what = (e: RelayEntry) => `${e.method} ${e.path}${e.rpc ? ` ${e.rpc}` : ''}${e.authenticated ? ' (with token)' : ''}`;
const answer = (e: RelayEntry) =>
  `${e.status || 'no answer'}${e.rpcError !== undefined ? `, error ${e.rpcError}` : ''}${e.noReply ? ', no reply in the body' : ''}${e.codeIssued ? ', code issued' : ''}${e.callback?.error ? `, ${e.callback.error}` : ''}${e.oauthError ? `, ${e.oauthError}` : ''}${e.brokenOff ? `, broken off by the ${e.brokenOff.by} after ${seconds(e.brokenOff.ms)}` : ''}${e.relayError ? `, ${e.relayError}` : ''}`;
const sender = (e: RelayEntry) => `${e.fromAnthropic ? 'Anthropic: ' : ''}${(e.headers['user-agent'] ?? '').slice(0, 60)}`;

export async function runRelay(o: { upstream: string; port: number; out: string; publicBase?: string }): Promise<void> {
  const relay = await startRelay({
    ...o,
    onEntry: (e) => process.stdout.write(`${e.time.slice(11, 19)}  ${answer(e).padEnd(10)} ${what(e)}  [${sender(e)}]\n`),
  });
  process.stdout.write(`Relaying to ${new URL(o.upstream).origin}. Give the host this address instead of your own:\n\n  ${relay.url}\n\n`);
  if (!o.publicBase) process.stdout.write('This address works on this machine only. For claude.ai or ChatGPT, put a public HTTPS address in front and pass it as --public-url.\n');
  if (o.publicBase && /\.trycloudflare\.com$/.test(new URL(o.publicBase).hostname)) {
    process.stdout.write('Warning: claude.ai has trouble with trycloudflare.com addresses (github.com/anthropics/claude-ai-mcp/issues/1214). Use a stable hostname, or you may be testing the tunnel.\n');
  }
  process.stdout.write('Anyone with the address can reach your server through it while this runs. Make one connection attempt, then press Ctrl+C.\n\n');
  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  // Before closing, which ends the open requests.
  const entries = structuredClone(relay.entries);
  const d = diagnose(entries, { externalAuth: relay.externalAuth() });
  await relay.close();
  await mkdir(o.out, { recursive: true });
  const file = path.join(o.out, `relay-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await writeFile(`${file}.md`, relayMarkdown(entries, d));
  await writeFile(`${file}.json`, JSON.stringify({ diagnosis: d, entries }, null, 2) + '\n');
  const label = { none: 'Connected', server: 'Look at your server', host: 'Probably the host', 'before-relay': 'Nothing arrived', unknown: 'Not clear yet' }[d.side];
  process.stdout.write(`\n${label}: ${d.summary}\n${d.next}\n\nWrote ${file}.md and ${file}.json\n`);
}
