#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { HOSTS, type HostId } from './hosts.ts';
import { runCheck } from './check/run.ts';
import { formatText } from './report.ts';
import { runRecord } from './probe/record.ts';

const USAGE = `Find out why a host will not connect to your remote MCP server.

Usage:
  npx mcp-connect-check <server-url> [--host claude|claude-code|chatgpt|cursor|vscode|codex]
  npx mcp-connect-check record [--port 8787] [--out ./transcripts] [--no-auth]

Check options:
  --host <id>       Host to act as (default: claude, the claude.ai custom connector)
  --json            Print the report as JSON
  --verbose         Show the requests and responses behind every step
  --timeout <ms>    Per-request timeout (default 10000, Claude's own limit)
  --no-register     Do not register a test OAuth client on your server
  --allow-local     Allow http:// and private addresses (local testing only)

Record options:
  --port <n>        Port to listen on (default 8787)
  --out <dir>       Where to write transcript.md and transcript.json (default ./transcripts)
  --no-auth         Serve without OAuth
  --public-url <u>  The public base URL if the probe is behind a tunnel
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      host: { type: 'string', default: 'claude' },
      json: { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
      timeout: { type: 'string', default: '10000' },
      'no-register': { type: 'boolean', default: false },
      'allow-local': { type: 'boolean', default: false },
      port: { type: 'string', default: '8787' },
      out: { type: 'string', default: './transcripts' },
      'no-auth': { type: 'boolean', default: false },
      'public-url': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help || positionals.length === 0) {
    process.stdout.write(USAGE);
    return positionals.length === 0 && !values.help ? 2 : 0;
  }
  if (positionals[0] === 'record') {
    await runRecord({
      port: Number(values.port),
      out: values.out!,
      auth: !values['no-auth'],
      publicBase: values['public-url'],
    });
    return 0;
  }
  const host = values.host as HostId;
  if (!(host in HOSTS)) {
    process.stderr.write(`Unknown host "${host}". Choose one of: ${Object.keys(HOSTS).join(', ')}\n`);
    return 2;
  }
  let url: URL;
  try {
    url = new URL(positionals[0]);
  } catch {
    process.stderr.write(`Not a URL: ${positionals[0]}\n`);
    return 2;
  }
  const report = await runCheck(url.toString(), {
    host,
    timeoutMs: Number(values.timeout),
    allowLocal: values['allow-local'],
    noRegister: values['no-register'],
  });
  process.stdout.write((values.json ? JSON.stringify(report, null, 2) : formatText(report, values.verbose)) + '\n');
  return report.verdict === 'fail' ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(String(e?.stack ?? e) + '\n');
    process.exitCode = 2;
  },
);
