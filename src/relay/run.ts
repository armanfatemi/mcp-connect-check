import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { diagnose, seconds, type Diagnosis } from './diagnose.ts';
import { startRelay, type RelayEntry } from './relay.ts';

export function relayMarkdown(entries: RelayEntry[], d: Diagnosis, notes: string[] = []): string {
  const cell = (s: string) => s.replace(/([\\|`<>])/g, '\\$1');
  const out = ['# mcp-connect-check relay recording', '', `**${cell(d.summary)}** ${cell(d.next)}`, '', ...notes.flatMap((n) => [cell(n), ''])];
  out.push('| # | Time (UTC) | Attempt | Request | Answer | From |', '|---|---|---|---|---|---|');
  for (const e of entries) out.push(`| ${e.seq} | ${e.time.slice(11, 23)} | ${e.attempt ?? ''} | ${cell(what(e))} | ${cell(answer(e))} | ${cell(sender(e))} |`);
  out.push('', 'Tokens, codes, form fields, tool arguments and results are not recorded.', '');
  return out.join('\n');
}

const what = (e: RelayEntry) => `${e.method} ${e.path}${e.rpc ? ` ${e.rpc}` : ''}${e.authenticated ? ' (with token)' : ''}`;
const answer = (e: RelayEntry) =>
  `${e.status || (e.fault ? '000' : 'no answer')}${e.rpcError !== undefined ? `, error ${e.rpcError}` : ''}${e.noReply ? ', no reply in the body' : ''}${e.codeIssued ? ', code issued' : ''}${e.callback?.error ? `, ${e.callback.error}` : ''}${e.oauthError ? `, ${e.oauthError}` : ''}${e.brokenOff ? `, broken off by the ${e.brokenOff.by} after ${seconds(e.brokenOff.ms)}` : ''}${e.fault ? `, broken: ${e.fault}` : ''}${e.relayError ? `, ${e.relayError}` : ''}`;
const sender = (e: RelayEntry) => `${e.fromAnthropic ? 'Anthropic: ' : ''}${(e.headers['user-agent'] ?? '').slice(0, 60)}`;

export async function runRelay(o: { upstream: string; port: number; out: string; publicBase?: string }): Promise<void> {
  mkdirSync(o.out, { recursive: true }); // now, not when there is a recording to lose
  const file = path.join(o.out, `relay-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const print = (s: string) => void process.stdout.write(s);
  process.stdout.on('error', () => {}); // whoever read the output is gone; go on recording
  const relay = await startRelay({
    ...o,
    onEntry: (e) => print(`${e.time.slice(11, 19)}  ${answer(e).padEnd(10)} ${what(e)}  [${sender(e)}]\n`),
  });

  const save = (running = false): Diagnosis => {
    const { entries } = relay;
    const d = diagnose(entries, { externalAuth: relay.externalAuth() });
    const notes = [...(running ? ['The relay did not end in the normal way, so the last second may be missing.'] : []), ...relay.leftOut()];
    const put = (name: string, text: string) => {
      writeFileSync(`${name}.part`, text);
      renameSync(`${name}.part`, name);
    };
    put(`${file}.md`, relayMarkdown(entries, d, notes));
    put(`${file}.json`, JSON.stringify({ diagnosis: d, ...(notes.length ? { notes } : {}), entries }, null, 2) + '\n');
    return d;
  };
  // As it goes, so that a crash or a closed terminal does not lose it.
  let saved = '[]';
  let warned = false;
  const saving = setInterval(() => {
    const now = JSON.stringify(relay.entries);
    if (now === saved) return;
    try {
      save(true);
      saved = now;
    } catch (e) {
      if (!warned) print(`The recording cannot be written yet: ${(e as Error).message}\n`);
      warned = true;
    }
  }, 1000);
  // The last net: startRelay handles every fault it knows of.
  const goOn = (e: unknown) => print(`A fault in the relay itself (${String((e as { code?: string })?.code ?? (e as Error)?.name)}). It goes on.\n`);
  process.on('uncaughtException', goOn);

  print(`Relaying to ${new URL(o.upstream).origin}. Give the host this address instead of your own:\n\n  ${relay.url}\n\n`);
  if (!o.publicBase) print('This address works on this machine only. For claude.ai or ChatGPT, put a public HTTPS address in front and pass it as --public-url.\n');
  if (o.publicBase && /\.trycloudflare\.com$/.test(new URL(o.publicBase).hostname)) {
    print('Note: some people report that claude.ai fails with trycloudflare.com addresses (github.com/anthropics/claude-ai-mcp/issues/1214). If it fails here, try a stable hostname before you blame your server.\n');
  }
  print('Anyone with the address can reach your server through it while this runs. Make one connection attempt, then press Ctrl+C.\n\n');
  await new Promise<void>((resolve) => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => resolve());
  });
  clearInterval(saving);
  process.off('uncaughtException', goOn);
  // Before closing, which ends the open requests.
  let written = `Wrote ${file}.md and ${file}.json`;
  let d: Diagnosis;
  try {
    d = save();
  } catch (e) {
    d = diagnose(relay.entries, { externalAuth: relay.externalAuth() });
    written = `The recording could not be written: ${(e as Error).message}`;
  }
  const notes = relay.leftOut().map((n) => `${n}\n`).join('');
  await relay.close();
  const label = { none: 'Connected', server: 'Look at your server', host: 'Probably the host', 'before-relay': 'Nothing arrived', unknown: 'Not clear yet' }[d.side];
  print(`\n${label}: ${d.summary}\n${d.next}\n${notes}\n${written}\n`);
}
