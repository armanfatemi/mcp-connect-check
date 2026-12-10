import type { Finding, Report } from './check/run.ts';

const MARK: Record<Finding['status'], string> = { pass: 'ok  ', fail: 'FAIL', warn: 'warn', skip: 'skip', stop: 'stop' };

function wrap(text: string, indent: string, width = 88): string {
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

export function formatText(r: Report, verbose = false): string {
  const out: string[] = [];
  out.push(`mcp-connect-check ${r.url}`);
  out.push(`as: ${r.hostName}`);
  out.push('');
  for (const f of r.findings) {
    out.push(`  ${MARK[f.status]}  ${f.step.padEnd(14)} ${f.summary}`);
    const detailed = f.status === 'fail' || f.status === 'warn' || f.status === 'stop';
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
  if (r.verdict === 'fail') out.push(`Result: fails at "${r.failedStep}". Fix that first, then run again.`);
  else if (r.verdict === 'stopped') out.push('Result: no failure found up to where this tool can go without a real account.');
  else out.push(`Result: no problems found for ${r.hostName}.`);
  return out.join('\n');
}
