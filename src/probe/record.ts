// Record mode: run the probe server and write a readable transcript of
// everything a connecting client sends.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { printable, printableJson, printableLines } from '../printable.ts';
import { startProbe, type LogEntry, type ProbeServer } from './server.ts';

export function transcriptMarkdown(entries: LogEntry[], title = 'MCP client session'): string {
  const out: string[] = [`# ${title}`, ''];
  const ua = [...new Set(entries.map((e) => e.headers['user-agent']).filter(Boolean))];
  out.push(`Requests: ${entries.length}. User agents: ${ua.map((u) => '`' + u + '`').join(', ') || '(none)'}.`, '');
  out.push('| # | Request | Status | What it was |', '|---|---|---|---|');
  for (const e of entries) out.push(`| ${e.seq} | \`${e.method} ${e.path}\` | ${e.status || 'held open'} | ${describeEntry(e)} |`);
  out.push('');
  for (const e of entries) {
    out.push(`## ${e.seq}. ${e.method} ${e.path}  →  ${e.status || 'no response'}`, '');
    out.push(`Time: ${e.time}${e.note ? ` · ${e.note}` : ''}`, '');
    if (Object.keys(e.query).length) out.push('Query:', '```json', JSON.stringify(e.query, null, 2), '```');
    out.push('Headers:', '```', ...Object.entries(e.headers).map(([k, v]) => `${k}: ${v}`), '```');
    if (e.body !== undefined) out.push('Body:', '```json', typeof e.body === 'string' ? e.body : JSON.stringify(e.body, null, 2), '```');
    if (e.response !== undefined) out.push('Response:', '```json', JSON.stringify(e.response, null, 2), '```');
    out.push('');
  }
  return printableLines(out.join('\n'));
}

/** One line for the terminal. Everything but the numbers comes from the client. */
export const logLine = (e: LogEntry) =>
  `${printable(`${String(e.seq).padStart(3)}  ${e.method.padEnd(6)} ${e.path.padEnd(48)} ${String(e.status || '…').padEnd(4)} ${describeEntry(e)}  [${(e.headers['user-agent'] ?? '').slice(0, 200)}]`)}\n`;

export function describeEntry(e: LogEntry): string {
  const b = e.body as { method?: string; grant_type?: string } | undefined;
  if (e.path.startsWith('/.well-known/oauth-protected-resource')) return 'protected resource metadata';
  if (e.path.startsWith('/.well-known/oauth-authorization-server')) return 'authorization server metadata';
  if (e.path.startsWith('/.well-known/openid-configuration')) return 'OpenID discovery';
  if (e.path === '/register') return 'dynamic client registration';
  if (e.path === '/authorize') return 'authorization request';
  if (e.path === '/token') return `token: ${String(b?.grant_type ?? '?').slice(0, 100)}`;
  if (b?.method) return `JSON-RPC ${String(b.method).slice(0, 100)}${e.status === 401 ? ' (no token)' : ''}`;
  if (e.method === 'GET') return 'GET on MCP endpoint (opens a server-to-client stream)';
  if (e.method === 'DELETE') return 'DELETE on MCP endpoint (ends the session)';
  return '';
}

export async function writeTranscript(entries: LogEntry[], dir: string, name: string, title?: string): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const md = path.join(dir, `${name}.md`);
  const js = path.join(dir, `${name}.json`);
  await writeFile(md, transcriptMarkdown(entries, title));
  await writeFile(js, printableJson(JSON.stringify(entries, null, 2)) + '\n');
  return [md, js];
}

export async function runRecord(o: { port: number; out: string; auth: boolean; publicBase?: string }): Promise<void> {
  let probe: ProbeServer | undefined;
  probe = await startProbe({
    port: o.port,
    auth: o.auth,
    publicBase: o.publicBase,
    onLog: (e) => process.stdout.write(logLine(e)),
  });
  process.stdout.write(`Recording. Point your MCP client at:\n\n  ${probe.url}\n\nPress Ctrl+C to stop and write the transcript to ${o.out}/\n\n`);
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const files = await writeTranscript(probe.log, o.out, `transcript-${stamp}`);
  await probe.close();
  process.stdout.write(`\nWrote ${files.join(' and ')}\n`);
}
