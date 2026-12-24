// The transport from before Streamable HTTP (2024-11-05), which some hosts
// still use: a GET opens an event stream, its first event names the address to
// POST messages to, and the answers arrive on the stream.
import { currentRun, oneOff, parseSse, request, rpcFromResponse, type HttpResult, type ReqOptions, type RpcMessage } from './http.ts';

/** Enough for one check, which keeps the stream open to the end. */
const STREAM_MS = 120_000;
const STREAM_CHARS = 8_000_000;

export class SseStream {
  /** Where the server wants the messages. */
  readonly endpoint: URL;
  /** The address the stream itself is on, after a redirect. */
  readonly url: URL;
  #close: () => void;
  #ended: Promise<unknown>;
  #answers: Map<unknown, RpcMessage>;
  #arrived: Set<() => void>;

  constructor(url: URL, endpoint: URL, close: () => void, ended: Promise<unknown>, answers: Map<unknown, RpcMessage>, arrived: Set<() => void>) {
    this.url = url;
    this.endpoint = endpoint;
    this.#close = close;
    this.#ended = ended;
    this.#answers = answers;
    this.#arrived = arrived;
  }

  close(): void {
    this.#close();
  }

  /** POST one message. The result looks as if the answer had come with the POST, so that the steps need not know the difference. */
  async send(o: ReqOptions): Promise<HttpResult> {
    const t0 = Date.now();
    const r = await request(this.endpoint.toString(), { ...o, agent: undefined });
    if (!r.ok || r.status >= 300 || o.rpcId === undefined || rpcFromResponse(r, o.rpcId)) return r;
    const timeout = deferred<'timeout'>();
    const timer = setTimeout(() => timeout.resolve('timeout'), Math.max(0, o.timeoutMs - (Date.now() - t0)));
    const ended = this.#ended.then(() => 'ended' as const);
    try {
      for (;;) {
        const m = this.#answers.get(o.rpcId);
        if (m) return { ...r, status: 200, contentType: 'application/json', text: JSON.stringify(m), ms: Date.now() - t0 };
        const next = deferred<void>();
        this.#arrived.add(next.resolve);
        const why = await Promise.race([next.promise, timeout.promise, ended]);
        if (!why) continue;
        const error = why === 'timeout' ? { code: 'TIMEOUT', message: 'no answer on the event stream before the timeout' } : { code: 'ECONNRESET', message: 'the event stream closed before the answer arrived' };
        return { ...r, ok: false, status: 0, text: '', ms: Date.now() - t0, error };
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Open the stream and wait for the address to send to. Without one, `r` is what came instead. */
export async function openSse(from: URL, o: { headers: Record<string, string>; userAgent?: string; timeoutMs: number }): Promise<{ stream?: SseStream; r: HttpResult; url: URL }> {
  let url = from;
  let redirected = false;
  for (let again = false; ; ) {
    const stop = new AbortController();
    const answers = new Map<unknown, RpcMessage>();
    const arrived = new Set<() => void>();
    const endpoint = deferred<string>();
    let unread = '';
    const ended = request(url.toString(), {
      headers: { accept: 'text/event-stream', ...o.headers },
      userAgent: o.userAgent,
      timeoutMs: STREAM_MS,
      maxBody: STREAM_CHARS,
      signal: stop.signal,
      onText: (text) => {
        const blocks = (unread + text).replace(/\r\n/g, '\n').split('\n\n');
        unread = blocks.pop()!;
        for (const e of parseSse(blocks.join('\n\n'))) {
          if (e.event === 'endpoint') endpoint.resolve(e.data.trim());
          else if (e.event === 'message') {
            const m = parse(e.data);
            if (m?.result || m?.error) answers.set(m.id, m);
          }
        }
        for (const wake of arrived) wake();
        arrived.clear();
      },
    });
    const timer = setTimeout(() => stop.abort(), o.timeoutMs);
    const named = await Promise.race([endpoint.promise, ended]);
    clearTimeout(timer);
    if (typeof named === 'string') {
      const r: HttpResult = { ok: true, status: 200, headers: new Headers(), contentType: 'text/event-stream', text: `event: endpoint data: ${named}`, ms: 0 };
      currentRun.getStore()?.secrets.received(r.headers, named); // the stream itself ends much later
      if (URL.canParse(named, url)) return { stream: new SseStream(url, new URL(named, url), () => stop.abort(), ended, answers, arrived), r, url };
      stop.abort();
      return { r, url };
    }
    // Both official SDKs follow a redirect here, if it stays on the same origin.
    const to = named.status >= 300 && named.status < 400 ? (named.headers.get('location') ?? '') : '';
    if (to && !redirected && URL.canParse(to, url) && new URL(to, url).origin === url.origin) {
      redirected = true;
      url = new URL(to, url);
      continue;
    }
    if (!oneOff(named) || again) return { r: named, url };
    again = true;
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  return { promise: new Promise<T>((r) => (resolve = r)), resolve };
}

function parse(text: string): RpcMessage | undefined {
  try {
    return JSON.parse(text) as RpcMessage;
  } catch {
    return undefined;
  }
}
