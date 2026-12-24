#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { HOSTS, typedCallback, type HostId } from './hosts.ts';
import { SECRET_ENV, type ManualClient } from './check/client.ts';
import { runCheck, type Report } from './check/run.ts';
import { explain } from './explain.ts';
import { fixLoop } from './fix/loop.ts';
import { detectStack } from './fix/stack.ts';
import { terminalLogin } from './login.ts';
import { formatSummary, formatText } from './report.ts';
import { shareableHtml, shareableMarkdown } from './share.ts';
import { runRelay } from './relay/run.ts';
import { runRecord } from './probe/record.ts';
import { startWeb } from './web/server.ts';

const USAGE = `Find out why a host will not connect to your remote MCP server.

Usage:
  npx mcp-connect-check fix <server-url> [--host <id>]     Start here: one problem at a time,
                                                          with the fix for your setup
  npx mcp-connect-check <server-url> [--host claude|claude-code|chatgpt|cursor|vscode|codex|all]
  npx mcp-connect-check explain "<message>"                What an error message can mean,
                                                          and what to run next
  npx mcp-connect-check web [--port 8788]                  The same check as a page in your browser
  npx mcp-connect-check record [--port 8787] [--out ./transcripts] [--no-auth]
  npx mcp-connect-check relay <server-url> [--port 8787] [--public-url https://…] [--out ./transcripts]

Check options:
  --host <id>       Host to act as (default: claude, the claude.ai custom connector)
                    "all" checks every host and prints one line each
  --login           Sign in through your browser, to test the steps after sign-in.
                    Use it when the connection fails after you approved.
                    Tools are listed, never called. Tokens stay in memory.
  --client-id <id>  Test a client that you registered by hand, as if you had typed
                    its ID into the host. Nothing is registered. Its secret is
                    read from the environment variable MCP_CLIENT_SECRET only,
                    and sent only with --login
  --callback <url>  With --client-id: the exact callback you allowed, if the host
                    shows its own (ChatGPT) or you chose the port (Claude Code)
  --from-cloud      Also test the connection from Google Cloud, the network Claude
                    uses. Sends your server's hostname to globalping.io
  --report <file>   Write a report to share (.md or .html), with secrets removed
  --json            Print the report as JSON
  --verbose         Show the requests and responses behind every step
  --timeout <ms>    Per-request timeout (default 10000, Claude's own limit)
  --no-register     Do not register a test OAuth client on your server
  --allow-local     Allow http:// and private addresses, also those your server
                    names (local testing only)

Record options:
  --port <n>        Port to listen on (default 8787)
  --out <dir>       Where to write transcript.md and transcript.json (default ./transcripts)
  --no-auth         Serve without OAuth
  --public-url <u>  The public base URL if the probe is behind a tunnel

Relay passes a host's requests on to your real server and, when you press
Ctrl+C, says which side stopped. It takes --port, --out and --public-url.

Web options:
  --port <n>        Port to listen on (default 8788)
  --allow-local     Let the page check http:// and private addresses
  --public-url <u>  Where people open the page, if it is not only for this computer.
                    It then checks ports 80, 443, 8080 and 8443 only
  --listen <addr>   Address to listen on (default 127.0.0.1); others need --public-url
  --client-header <name>  Header in which your proxy names the visitor's address,
                    such as cf-connecting-ip, so that limits count per visitor
  --contact <url>   With --public-url: shown on the page as the way to reach you,
                    https://… or mailto:…
`;

/** One question at a time, so that nothing holds the terminal while a sign-in or an agent uses it. */
async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise<string>((r) => rl.once('close', () => r('q'))); // Ctrl+C or Ctrl+D
  try {
    return await Promise.race([rl.question(question), closed]);
  } catch {
    return 'q';
  } finally {
    rl.close();
  }
}

function claudeCode(prompt: string): Promise<void> {
  return new Promise((resolve) => {
    const p = spawn('claude', [prompt], { stdio: 'inherit' });
    p.on('error', () => resolve());
    p.on('close', () => resolve());
  });
}

async function runFix(entered: string | undefined, host: HostId, timeoutMs: number, allowLocal: boolean, login: boolean, client?: ManualClient): Promise<number> {
  const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
  const url = (entered ?? (tty ? await ask('Address of your MCP server: ') : '')).trim();
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    process.stderr.write(`${url ? `${noUrl(url)}\n` : ''}fix needs the URL of your server: npx mcp-connect-check fix https://your-server.example.com/mcp\n`);
    return 2;
  }
  const hasClaude = tty && spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0;
  return fixLoop({
    url,
    host,
    login,
    flags: allowLocal ? ' --allow-local' : '',
    check: (login, at) => runCheck(at, { host, timeoutMs, allowLocal, client, login: login ? terminalLogin() : undefined }),
    stack: (r) => detectStack(r, process.cwd()),
    write: (s) => void process.stdout.write(s),
    ask: tty ? ask : undefined,
    agent: hasClaude ? claudeCode : undefined,
  });
}

async function runWeb(port: number, listen: string, publicUrl: string | undefined, clientHeader: string | undefined, contact: string | undefined, allowLocal: boolean): Promise<number> {
  const refuse = (m: string) => {
    process.stderr.write(m + '\n');
    return 2;
  };
  if (!['127.0.0.1', 'localhost', '::1'].includes(listen) && !publicUrl) return refuse('--listen with an address others can reach needs --public-url, the address people open the page at.');
  if (publicUrl && allowLocal) return refuse('--allow-local cannot be used with --public-url: visitors could reach your private network through the page.');
  if (contact !== undefined && !publicUrl) return refuse('--contact is for a page that others use, so it needs --public-url.');
  if (contact !== undefined && !(URL.canParse(contact) && /^(https:\/\/|mailto:)\S+$/.test(contact))) return refuse(`--contact needs an address that starts with https:// or mailto:, not "${contact}".`);
  try {
    const web = await startWeb({ port, listen, publicUrl, clientHeader, contact, allowLocal });
    process.once('SIGTERM', () => process.exit(0)); // as the first process in a container, Node ignores it otherwise
    process.stdout.write(`Open ${web.url} in your browser. Press Ctrl+C to stop.\n`);
    if (publicUrl && !clientHeader) process.stdout.write('Behind a proxy, add --client-header. Without it all visitors share one limit.\n');
    return 0;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    return refuse(`Port ${port} is in use. Choose another one: npx mcp-connect-check web --port ${port + 1}`);
  }
}

/** Read once and taken out of the environment, so that the browser and the coding agent this starts do not get it. */
function takeSecret(): string | undefined {
  const secret = process.env[SECRET_ENV]?.trim();
  delete process.env[SECRET_ENV];
  return secret || undefined;
}

/** What was typed is wrong. Only the message is shown, not where in this program it was noticed. */
class UsageError extends Error {}

const OPTIONS = {
  host: { type: 'string', default: 'claude' },
  login: { type: 'boolean', default: false },
  'client-id': { type: 'string' },
  callback: { type: 'string' },
  'from-cloud': { type: 'boolean', default: false },
  report: { type: 'string' },
  json: { type: 'boolean', default: false },
  verbose: { type: 'boolean', default: false },
  timeout: { type: 'string', default: '10000' },
  'no-register': { type: 'boolean', default: false },
  'allow-local': { type: 'boolean', default: false },
  port: { type: 'string' },
  listen: { type: 'string', default: '127.0.0.1' },
  'client-header': { type: 'string' },
  contact: { type: 'string' },
  out: { type: 'string', default: './transcripts' },
  'no-auth': { type: 'boolean', default: false },
  'public-url': { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
} as const;

function readArgs(args: string[]) {
  try {
    return parseArgs({ args, allowPositionals: true, options: OPTIONS });
  } catch (e) {
    const { code, message } = e as { code?: string; message: string };
    if (!code?.startsWith('ERR_PARSE_ARGS')) throw e;
    // Node adds advice about "--" that helps nobody here.
    throw new UsageError(`${message.split(/\. |\n/)[0].replace(/\.$/, '')}. See all options: npx mcp-connect-check --help`);
  }
}

function wholeNumber(name: string, value: string, min: number, max: number): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < min || n > max) throw new UsageError(`${name} needs a whole number from ${min} to ${max}, not "${value}".`);
  return n;
}

/** People leave out https:// because browsers do not need it. */
function noUrl(typed: string): string {
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(typed);
  const guess = `${local ? 'http' : 'https'}://${typed}`;
  return `Not a URL: ${typed}${local || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(typed) ? `. Did you mean ${guess}?` : ''}`;
}
const isWebUrl = (s: string) => URL.canParse(s) && /^https?:$/.test(new URL(s).protocol);

async function main(argv: string[]): Promise<number> {
  const secret = takeSecret();
  // Before parseArgs, whose error could repeat what was typed.
  if (argv.some((a) => /^--[\w-]*secret/i.test(a))) {
    process.stderr.write(`There is no flag for the client secret, because it would stay in your shell history and show in process lists.\nSet it as the environment variable ${SECRET_ENV} instead. If the one you just typed is real, replace it.\n`);
    return 2;
  }
  const { values, positionals } = readArgs(argv);
  if (values.version) {
    process.stdout.write(`${JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version}\n`);
    return 0;
  }
  if (positionals[0] === 'check') positionals.shift(); // not a command, but people type it
  if (values.help || positionals.length === 0) {
    process.stdout.write(USAGE);
    return positionals.length === 0 && !values.help ? 2 : 0;
  }
  const usage = (m: string) => {
    process.stderr.write(m + '\n');
    return 2;
  };
  if (values['public-url'] && !/^https?:\/\//i.test(values['public-url'])) return usage(`--public-url needs http:// or https://: ${values['public-url']}`);
  if (values['public-url'] && !URL.canParse(values['public-url'])) return usage(`Not a URL: ${values['public-url']}`);
  if (positionals[0] === 'explain') {
    const message = positionals.slice(1).join(' ');
    if (!message.trim()) return usage('explain needs the message you see: npx mcp-connect-check explain "Couldn\'t reach the MCP server"');
    const answer = explain(message);
    process.stdout.write(answer.text);
    return answer.found ? 0 : 1;
  }
  if (positionals[0] === 'web') return runWeb(wholeNumber('--port', values.port ?? '8788', 0, 65535), values.listen!, values['public-url'], values['client-header'], values.contact, values['allow-local']);
  const port = wholeNumber('--port', values.port ?? '8787', 0, 65535);
  if (positionals[0] === 'relay') {
    const upstream = positionals[1] ?? '';
    if (!URL.canParse(upstream) || !/^https?:$/.test(new URL(upstream).protocol)) return usage('relay needs the URL of your server: npx mcp-connect-check relay https://your-server.example.com/mcp');
    await runRelay({ upstream, port, out: values.out!, publicBase: values['public-url'] });
    return 0;
  }
  if (positionals[0] === 'record') {
    await runRecord({
      port,
      out: values.out!,
      auth: !values['no-auth'],
      publicBase: values['public-url'],
    });
    return 0;
  }
  const timeoutMs = wholeNumber('--timeout', values.timeout, 1, 600_000);
  const all = values.host === 'all';
  if (!all && !Object.hasOwn(HOSTS, values.host!)) return usage(`Unknown host "${values.host}". Choose one of: ${Object.keys(HOSTS).join(', ')}, all`);
  const hosts = all ? (Object.keys(HOSTS) as HostId[]) : [values.host as HostId];
  const id = values['client-id']?.trim();
  if (id === '') return usage('--client-id needs the client ID.');
  if (values.callback !== undefined) {
    if (!id) return usage('--callback is for a client you registered by hand, so it needs --client-id.');
    if (all) return usage('--callback belongs to one host, so it cannot be used with --host all.');
    if (!typedCallback(HOSTS[hosts[0]], values.callback)) return usage(`${HOSTS[hosts[0]].short} never uses that callback. It uses: ${[...HOSTS[hosts[0]].redirectUris, HOSTS[hosts[0]].perServer?.redirectUri].filter(Boolean).join(', ')}`);
  }
  const client: ManualClient | undefined = id ? { id, secret, redirectUri: values.callback } : undefined;
  if (values.login && values['no-register'] && !client) return usage('--login needs registration, so it cannot be used with --no-register.');
  if (values.login && all) return usage('--login works with one host at a time.');
  if (values.report && !/\.(md|html)$/.test(values.report)) return usage('--report needs a file name ending in .md or .html.');
  if (positionals[0] === 'fix') {
    if (all) return usage('fix works with one host at a time.');
    const ignored = (['no-register', 'report', 'json', 'from-cloud'] as const).find((o) => values[o]);
    if (ignored) return usage(`fix does not take --${ignored}. Leave out the word fix: npx mcp-connect-check <server-url> --${ignored}${ignored === 'report' ? ' <file>' : ''}`);
    if (positionals.length > 2) return usage(`One address at a time. This is one too many: ${positionals[2]}`);
    return runFix(positionals[1], hosts[0], timeoutMs, values['allow-local'], values.login, client);
  }
  if (!isWebUrl(positionals[0])) return usage(positionals[1] ? `Unknown command: ${positionals[0]}. The commands are fix, explain, web, record and relay. To check a server, give only its address.` : noUrl(positionals[0]));
  if (positionals.length > 1) return usage(`One address at a time. This is one too many: ${positionals[1]}`);
  const reports: Report[] = [];
  for (const host of hosts) {
    reports.push(
      await runCheck(positionals[0], {
        host,
        timeoutMs,
        // With several hosts, wait for a sleeping server once.
        wakeMs: reports.some((r) => r.failedStep === 'reach') ? timeoutMs : undefined,
        allowLocal: values['allow-local'],
        noRegister: values['no-register'],
        client,
        login: values.login ? terminalLogin() : undefined,
        cloud: values['from-cloud'] ? {} : undefined,
      }),
    );
  }
  const text = all ? formatSummary(reports) : formatText(reports[0], values.verbose);
  process.stdout.write((values.json ? JSON.stringify(all ? reports : reports[0], null, 2) : text) + '\n');
  if (values.report) {
    try {
      await writeFile(values.report, values.report.endsWith('.html') ? shareableHtml(reports) : shareableMarkdown(reports));
    } catch (e) {
      return usage(`The report was not written: ${(e as Error).message}`);
    }
  }
  if (values.report) process.stderr.write(`Report written to ${values.report}. Read it through before you share it.\n`);
  // A missing client ID counts too: the host cannot connect as things are, and scripts ask exactly that.
  return reports.some((r) => r.verdict === 'fail' || r.verdict === 'needs-client-id') ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    const busy = e?.code === 'EADDRINUSE' && `Port ${e.port} is in use. Choose another one with --port.`;
    process.stderr.write(`${e instanceof UsageError ? e.message : busy || String(e?.stack ?? e)}\n`);
    process.exitCode = 2;
  },
);
