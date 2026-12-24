// Interactive sign-in for check mode. A loopback callback is received by a
// short-lived local listener; a hosted callback (claude.ai, chatgpt.com) can
// only be read by the person signing in, who pastes the address back.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import type { AddressInfo } from 'node:net';

export interface LoginOptions {
  /** How long to wait for the person to finish signing in. */
  timeoutMs: number;
  /** Show the sign-in page to the person. */
  open(url: string): Promise<void>;
  /** Tell the person which server gets their client secret, before it is sent. */
  sendsSecretTo?(origin: string): void;
  /** Ask for the address the browser ended on, for callbacks we cannot receive. */
  paste(redirectUri: string, signal: AbortSignal): Promise<string>;
}

export interface CallbackListener {
  redirectUri: string;
  /** Resolves with the callback URL, or undefined after the timeout. */
  wait(timeoutMs: number): Promise<URL | undefined>;
  /** The browser came with a POST, as it does after a 307. */
  posted(): boolean;
  close(): void;
}

export function isLoopback(uri: string): boolean {
  const u = new URL(uri);
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
}

/** Listen for the callback on `redirectUri`. Port 0 picks a free port. */
export async function listenForCallback(redirectUri: string): Promise<CallbackListener> {
  const want = new URL(redirectUri);
  let deliver: (u: URL) => void = () => {};
  const got = new Promise<URL>((r) => (deliver = r));
  let posted = false;
  let port = Number(want.port || 80);
  const uri = () => `http://${want.hostname}:${port}${want.pathname}`;
  const handler: http.RequestListener = (req, res) => {
    const u = new URL(req.url ?? '/', uri());
    const ours = u.pathname === want.pathname && (u.searchParams.has('code') || u.searchParams.has('error'));
    res.writeHead(ours ? 200 : 404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
    res.end(ours ? 'Sign-in received. You can close this tab and go back to the terminal.' : 'Not found');
    if (ours) posted ||= req.method === 'POST';
    if (ours) deliver(u);
  };
  const servers: http.Server[] = [];
  const listen = (addr: string) =>
    new Promise<void>((resolve, reject) => {
      const s = http.createServer(handler);
      s.once('error', reject);
      s.listen(port, addr, () => {
        servers.push(s);
        port = (s.address() as AddressInfo).port;
        resolve();
      });
    });
  await listen('127.0.0.1');
  // Browsers may resolve localhost to ::1 first. Not every machine has IPv6.
  if (want.hostname === 'localhost') await listen('::1').catch(() => {});
  return {
    redirectUri: uri(),
    posted: () => posted,
    async wait(timeoutMs) {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), timeoutMs)));
      try {
        return await Promise.race([got, late]);
      } finally {
        clearTimeout(timer);
      }
    },
    close() {
      for (const s of servers) {
        s.close();
        s.closeIdleConnections();
      }
    },
  };
}

/** Accept a pasted callback address only if it is one, for this redirect URI. */
export function parsePasted(text: string, redirectUri: string): URL | undefined {
  try {
    const u = new URL(text.trim());
    const r = new URL(redirectUri);
    const ours = u.origin === r.origin && u.pathname === r.pathname;
    return ours && (u.searchParams.has('code') || u.searchParams.has('error')) ? u : undefined;
  } catch {
    return undefined;
  }
}

/** Sign-in through the person's own browser and terminal. Prompts go to stderr so --json stays clean. */
export function terminalLogin(timeoutMs = 300_000): LoginOptions {
  return {
    timeoutMs,
    async open(url) {
      process.stderr.write(`\nSign in to your server in the browser. If it does not open, go to:\n\n  ${url}\n\n`);
      // The URL comes from the server's metadata: pass it as one argument, never through a shell.
      if (!/^https?:$/.test(new URL(url).protocol)) return;
      const [cmd, args] =
        process.platform === 'darwin'
          ? ['open', [url]]
          : process.platform === 'win32'
            ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
            : ['xdg-open', [url]];
      const child = spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    },
    sendsSecretTo(origin) {
      process.stderr.write(`\nYour client secret goes to ${origin} once you are signed in. Your server names that address as its token endpoint.\nIf you do not know it, press Ctrl+C.\n`);
    },
    async paste(redirectUri, signal) {
      process.stderr.write(
        `After you approve, the browser goes to ${redirectUri} and shows an error there. That is expected.\n` +
          'Copy the full address of that page (from the address bar, or from browser history if it moved on).\n',
      );
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        for (;;) {
          const answer = await rl.question('Paste it here: ', { signal });
          if (parsePasted(answer, redirectUri)) return answer;
          process.stderr.write(`That is not a ${redirectUri} address with a code in it.\n`);
        }
      } catch {
        return '';
      } finally {
        rl.close();
      }
    },
  };
}
