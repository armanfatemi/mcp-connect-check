// The web page: a few static files and one API, POST /api/check, which streams
// one JSON message per line. Checked addresses are never logged or stored.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import net, { type AddressInfo } from 'node:net';
import { Worker } from 'node:worker_threads';
import type { CloudOptions } from '../check/cloud.ts';
import { HOSTS, type HostId } from '../hosts.ts';
import { ICON, PAGE } from './page.ts';
import { STYLE } from './style.ts';
import type { Message } from './view.ts';
import type { Job } from './worker.ts';

export interface WebOptions {
  port: number;
  /** Address to listen on (default 127.0.0.1). */
  listen?: string;
  /** Where people reach the page, when it is not only for this computer. */
  publicUrl?: string;
  /** Header in which the proxy in front of the page names the visitor's address. */
  clientHeader?: string;
  /** Let checks connect to private addresses. For a page that only this computer can open. */
  allowLocal?: boolean;
  cloud?: CloudOptions;
  limits?: Partial<typeof LIMITS>;
  /** The script that runs one check. Only tests replace it. */
  worker?: URL;
}

const LIMITS = {
  /** All checks together, and per visitor. */
  concurrent: 8,
  concurrentPerClient: 2,
  perWindow: 30,
  windowMs: 10 * 60_000,
  /** One whole check; the cloud test adds its own waiting time. */
  checkMs: 60_000,
  cloudMs: 60_000,
  /** One request to the tested server: Claude's own limit. */
  requestMs: 10_000,
  bodyBytes: 8192,
};
/** For a public page: the web's ports, so that it cannot be used to scan others. */
const PUBLIC_PORTS = [80, 443, 8080, 8443];

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), geolocation=(), microphone=()',
};

/** Run from source, the page's script is still TypeScript; in the package tsc has compiled it. */
function clientScript(): string {
  if (!import.meta.url.endsWith('.ts')) return readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  return stripTypeScriptTypes(readFileSync(new URL('./client.ts', import.meta.url), 'utf8'));
}
const WORKER = new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url);

/** The address a limit counts against. One IPv6 customer has at least a /64. */
function clientKey(req: http.IncomingMessage, header?: string): string {
  const named = header ? String(req.headers[header.toLowerCase()] ?? '').split(',').at(-1)!.trim() : '';
  const ip = (net.isIP(named) ? named : (req.socket.remoteAddress ?? '')).replace(/^::ffff:(?=\d+\.)/i, '');
  if (!net.isIPv6(ip) || ip.includes('%')) return ip;
  const [head, tail] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  return [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right].slice(0, 4).join(':');
}

async function readBody(req: http.IncomingMessage, max: number): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req.iterator({ destroyOnReturn: false })) {
    size += (c as Buffer).length;
    if (size > max) return undefined;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The address to check, or what is wrong with it. */
export function parseAddress(raw: unknown): { url: string } | { problem: string } {
  let url = typeof raw === 'string' ? raw.trim() : '';
  if (!url) return { problem: "Enter your MCP server's address." };
  if (url.length > 2000) return { problem: 'That address is too long.' };
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url)) url = `https://${url}`;
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) || /\s/.test(url)) return { problem: 'That is not a web address. It looks like https://your-site.com/mcp.' };
  if (new URL(url).username || new URL(url).password) return { problem: 'Remove the user name and password from the address. Claude and other apps cannot use them.' };
  return { url };
}

export async function startWeb(o: WebOptions): Promise<{ url: string; port: number; close(): Promise<void> }> {
  const limits = { ...LIMITS, ...o.limits };
  const files: Record<string, [type: string, body: string]> = {
    '/': ['text/html; charset=utf-8', PAGE],
    '/style.css': ['text/css; charset=utf-8', STYLE],
    '/client.js': ['text/javascript; charset=utf-8', clientScript()],
    '/icon.svg': ['image/svg+xml', ICON],
  };
  const running = new Map<string, number>();
  let total = 0;
  let recent = new Map<string, number>();
  const window = setInterval(() => (recent = new Map()), limits.windowMs).unref();
  const workers = new Set<Worker>();
  let origins: Set<string>;

  /**
   * Only this page's own script may start a check. The Host check stops a site
   * that points its own name at 127.0.0.1; on a public page a proxy may have
   * rewritten Host, and Origin alone decides.
   */
  function sameOrigin(req: http.IncomingMessage): boolean {
    const { origin, host } = req.headers;
    return !!origin && origins.has(origin) && (!!o.publicUrl || host === new URL(origin).host);
  }

  function run(job: Job, res: http.ServerResponse, key: string): void {
    total++;
    running.set(key, (running.get(key) ?? 0) + 1);
    const worker = new Worker(o.worker ?? WORKER, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    workers.add(worker);
    let finished = false;
    const send = (m: Message) => {
      if (finished) return;
      res.write(JSON.stringify(m) + '\n');
      if (m.type === 'done' || m.type === 'error') {
        finished = true;
        res.end();
        void worker.terminate();
      }
    };
    const maxMs = limits.checkMs + (job.cloud ? limits.cloudMs : 0);
    const timer = setTimeout(() => send({ type: 'error', title: 'The check took too long', text: `It was stopped after ${Math.round(maxMs / 1000)} seconds. The server answers very slowly or not at all. The steps below show how far it got.` }), maxMs);
    const broke = () => send({ type: 'error', title: 'The check stopped unexpectedly', text: 'This is a fault in this page, not in your server. Try again.' });
    worker.on('message', send);
    worker.on('error', broke);
    worker.on('exit', () => {
      broke();
      clearTimeout(timer);
      workers.delete(worker);
      total--;
      const left = running.get(key)! - 1;
      if (left) running.set(key, left);
      else running.delete(key);
    });
    res.on('close', () => {
      finished = true;
      void worker.terminate();
    });
  }

  async function check(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const refuse = (status: number, error: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close', ...headers });
      res.end(JSON.stringify({ error }));
    };
    if (!sameOrigin(req)) return refuse(403, 'Checks can only be started from this page itself.');
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return refuse(415, 'Send JSON.');
    const key = clientKey(req, o.clientHeader);
    const used = (recent.get(key) ?? 0) + 1;
    if (used > limits.perWindow) return refuse(429, 'You have run many checks in a short time. Wait ten minutes, then try again.', { 'retry-after': String(Math.ceil(limits.windowMs / 1000)) });
    recent.set(key, used);
    const body = await readBody(req, limits.bodyBytes);
    if (body === undefined) return refuse(413, 'That request is too large.');
    let input: { url?: unknown; host?: unknown; fromCloud?: unknown } | null;
    try {
      input = JSON.parse(body);
    } catch {
      return refuse(400, 'Send JSON.');
    }
    const address = parseAddress(input?.url);
    if ('problem' in address) return refuse(400, address.problem);
    const host = input?.host ?? 'claude';
    if (typeof host !== 'string' || !Object.hasOwn(HOSTS, host)) return refuse(400, 'Choose an app from the list.');
    // Counted here, with nothing awaited before run() counts itself.
    if (total >= limits.concurrent || (running.get(key) ?? 0) >= limits.concurrentPerClient) return refuse(503, 'Other checks are still running. Try again in a minute.', { 'retry-after': '30' });
    if (res.destroyed) return;
    res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    run({ url: address.url, host: host as HostId, cloud: input?.fromCloud === true && host === 'claude' ? (o.cloud ?? {}) : undefined, allowLocal: !!o.allowLocal, ports: o.publicUrl ? PUBLIC_PORTS : undefined, timeoutMs: limits.requestMs }, res, key);
  }

  const server = http.createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/api/check' && req.method === 'POST') {
      check(req, res).catch(() => res.destroy()); // the visitor went away while sending
      return;
    }
    const file = Object.hasOwn(files, path) ? files[path] : undefined;
    const readable = req.method === 'GET' || req.method === 'HEAD';
    const status = file ? (readable ? 200 : 405) : path === '/api/check' ? 405 : 404;
    res.writeHead(status, { ...HEADERS, 'content-type': status === 200 ? file![0] : 'text/plain', 'cache-control': 'no-cache' });
    res.end(status === 200 ? file![1] : `${http.STATUS_CODES[status]}\n`);
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(o.port, o.listen ?? '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  origins = new Set(o.publicUrl ? [new URL(o.publicUrl).origin] : ['127.0.0.1', 'localhost', '[::1]'].map((h) => new URL(`http://${h}:${port}`).origin));
  return {
    url: o.publicUrl ?? `http://${o.listen === '::1' ? '[::1]' : '127.0.0.1'}:${port}/`,
    port,
    close: async () => {
      clearInterval(window);
      await Promise.all([...workers].map((w) => w.terminate()));
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
