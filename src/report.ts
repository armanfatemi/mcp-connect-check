import type { Finding, Report } from './check/run.ts';
import { command } from './command.ts';
import { HOSTS } from './hosts.ts';
import { notTested } from './share.ts';

const MARK: Record<Finding['status'], string> = { pass: 'ok  ', fail: 'FAIL', warn: 'warn', skip: 'skip', stop: 'stop', need: 'need' };

export function wrap(text: string, indent: string, width = 88): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width - indent.length) {
      lines.push(line.trim());
      line = w;
    } else line += ' ' + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines.map((l) => indent + l).join('\n');
}

const warnings = (r: Report) => r.findings.filter((f) => f.status === 'warn' || f.suspect).map((f) => f.step);

export function formatText(r: Report, verbose = false): string {
  const out: string[] = [];
  out.push(`mcp-connect-check ${r.url}`);
  out.push(`as: ${r.hostName}`);
  out.push('');
  for (const f of r.findings) {
    out.push(`  ${MARK[f.status]}  ${f.step.padEnd(14)} ${f.summary}`);
    const detailed = f.status === 'fail' || f.status === 'warn' || f.status === 'stop' || f.status === 'need';
    if (detailed || verbose) {
      if (f.why && detailed) out.push(wrap('Why: ' + f.why, '                      '));
      if (f.fix && detailed) out.push(wrap('Fix: ' + f.fix, '                      '));
      if (f.inferred && detailed) out.push('                      (Host behaviour inferred from issue reports, not host documentation.)');
      if (f.sources?.length && detailed) for (const s of f.sources) out.push(`                      Seen in: ${s}`);
      if (f.docs?.length && detailed) for (const d of f.docs) out.push(`                      Docs: ${d}`);
      if ((verbose || f.status === 'fail') && f.evidence?.length) {
        for (const e of f.evidence) out.push(wrap('> ' + e, '                      '));
      }
    }
  }
  out.push('');
  for (const n of r.notes) out.push(`Note: ${n}`);
  if (r.verdict === 'fail') out.push(`Result: fails at "${r.failedStep}". Fix that first, then run again.`);
  else if (r.verdict === 'needs-client-id') out.push(`Result: ${HOSTS[r.host].short} needs a client ID for this server. That is a setting to fill in, not a fault in the server.`);
  else if (r.verdict === 'stopped') out.push('Result: no failure found up to where this run stopped.');
  else if (warnings(r).length) out.push(`Result: no step failed for ${r.hostName}, but read the warnings above: ${warnings(r).join(', ')}.`);
  else out.push(`Result: no problems found for ${r.hostName}.`);
  if (r.verdict === 'pass' || r.verdict === 'stopped') out.push('', nothingFound(r));
  return out.join('\n');
}

/** The end of a run without a failure: what it does not prove, and what to do if the host still fails. */
export function nothingFound(r: Report): string {
  const { text, message } = notTested(r);
  const out = [wrap(text, '')];
  // Before the end there is more to test first.
  if (r.verdict !== 'pass') return out[0];
  if (message) out.push('', `If ${HOSTS[r.host].short} still cannot connect, send this to your web host:`, '', ...message.split('\n').map((l) => l && wrap(l, '  ')));
  out.push('', 'To see which side stops, put the relay between them:', `  ${command(r.url, 'claude', '', 'relay')}`);
  return out.join('\n');
}

/** One line per host, then the first failure (or missing client ID) of each distinct kind in full. */
export function formatSummary(reports: Report[]): string {
  const out = [`mcp-connect-check ${reports[0].url}`, ''];
  const seen = new Set<string>();
  const details: string[] = [];
  for (const r of reports) {
    const warns = warnings(r);
    const need = r.verdict === 'needs-client-id';
    const mark = r.verdict === 'fail' ? 'FAIL' : need ? 'need' : warns.length ? 'warn' : r.verdict === 'stopped' ? 'stop' : 'ok  ';
    const what = r.verdict === 'fail' ? `fails at "${r.failedStep}"` : need ? 'needs a client ID' : r.verdict === 'stopped' ? `no failure before "${r.findings.at(-1)!.step}", the rest was not tested` : 'no problems found';
    out.push(`  ${mark}  ${r.host.padEnd(12)} ${what}${warns.length ? ` (warnings: ${warns.join(', ')})` : ''}`);
    const failing = r.findings.at(-1)!;
    // The same missing registration reads almost alike for every host: show it once.
    const kind = need ? 'need' : failing.summary;
    if (need && seen.has(kind)) details.push(`${r.host}: the same, with ${r.facts?.redirectUri} as the callback`);
    if ((r.verdict !== 'fail' && !need) || seen.has(kind)) continue;
    seen.add(kind);
    details.push('', `${r.host}: ${failing.summary}`);
    if (failing.fix) details.push(wrap('Fix: ' + failing.fix, '  '));
  }
  if (reports.some((r) => HOSTS[r.host].hosted && r.verdict !== 'fail')) details.push('', wrap('A firewall that blocks only the network of Claude or ChatGPT does not show here.', ''));
  out.push(...details, '', 'Run again with --host <id> for the full report on one host.');
  return out.join('\n');
}
