// What a check may show. A tested server chooses most of the text in a
// finding, and may repeat the secrets it was sent. Everything a check returns
// goes through here (see runCheck), so the checks themselves need not care.

import { printable } from './printable.ts';

const MAX_SHOWN = 5000;

/** One line of ordinary text. Server text must not move the cursor, set the clipboard, start a line of its own, turn text around or hide in it. */
export function plainText(text: string): string {
  return (
    printable(text.replace(/[\t-\r\x85\u2028\u2029]+/g, ' '))
      // A GitHub runner takes a line that starts like this as a command. Wrapping can put any word there.
      .replace(/(^|\s)::(?=[a-z][\w-]*(?:\s.*?)?::)/gi, '$1: :')
      .replace(/##(?=\[)/g, '# #')
  );
}

/** Applies `f` to every string in a value, except under the given keys. */
export function mapStrings<T>(value: T, f: (s: string) => string, except: ReadonlySet<string> = new Set()): T {
  if (typeof value === 'string') return f(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, f, except)) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, except.has(k) ? v : mapStrings(v, f, except)])) as T;
}

/** Not text from a server: the check's own keys and links, and the address the person entered. */
export const OWN_FIELDS: ReadonlySet<string> = new Set(['url', 'host', 'hostName', 'verdict', 'failedStep', 'step', 'status', 'cause', 'challenge', 'hosts', 'sources', 'docs', 'inferred']);

/** Shorter pieces of a secret than this are not looked for: they turn up in ordinary text. */
const PIECE = 8;
/** So much of what answers give out is remembered, in values and in characters. An honest server gives out a few; what a request sends is always remembered. */
const MAX_RECEIVED = { values: 1000, chars: 500_000 };
const NAMED: Record<string, number> = { quot: 34, amp: 38, apos: 39, lt: 60, gt: 62 };
const CODED = /%(?:25)*([0-9a-f]{2})|&(?:amp;)*(?:#x0*([0-9a-f]{1,6})|#0*(\d{1,7})|(quot|amp|apos|lt|gt));|\\+(?:u([0-9a-f]{4})|x([0-9a-f]{2}))?|[^]/giu;

/** The bytes a text stands for, whether they are written as they are or for a URL, a form, HTML or JSON; and where each one came from. */
function decode(text: string): { bytes: string; from: number[]; to: number[] } {
  const out: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  for (const m of text.matchAll(CODED)) {
    const end = m.index + m[0].length;
    if (m[0][0] === '\\' && !m[5] && !m[6] && /["'/]/.test(text[end] ?? '')) continue; // escapes what follows
    const hex = m[2] ?? m[5] ?? m[6];
    const point = hex ? parseInt(hex, 16) : m[3] ? Number(m[3]) : m[4] ? NAMED[m[4].toLowerCase()] : m[0].codePointAt(0)!;
    const bytes = m[1] ? [parseInt(m[1], 16)] : point < 128 ? [point] : point > 0x10ffff ? [] : Buffer.from(String.fromCodePoint(point));
    for (const b of bytes) {
      out.push(b === 43 ? ' ' : String.fromCharCode(b)); // a form writes a space as +
      from.push(m.index);
      to.push(end);
    }
  }
  return { bytes: out.join(''), from, to };
}

/**
 * Three words or more, and ordinary words make up most of it. Counted in
 * letters: a random value can have short pieces between its "+", which can mean
 * spaces, but nearly all of a longer one being lowercase words does not happen by chance.
 */
function isSentence(value: string): boolean {
  const words = decode(value.slice(0, 5000)).bytes.split(/\s+/).filter(Boolean);
  const letters = (list: string[]) => list.reduce((n, w) => n + w.length, 0);
  return words.length > 2 && letters(words) >= 24 && letters(words.filter((w) => /^\W*[A-Za-z]?[a-z]+(?:[_'-][a-z]+)*\W*$/.test(w))) > 0.7 * letters(words);
}

/**
 * Takes secrets out of text: in any of the forms above, and also when only a
 * piece is left because something cut the text short.
 */
export class Secrets {
  #whole = new Map<string, string>();
  #pieces = new Map<string, string>();
  #known: string;
  #received = { values: 0, chars: 0 };

  /** `known`: text that is no secret, although a secret may contain parts of it, such as the client ID. */
  constructor(known = '') {
    this.#known = decode(known).bytes;
  }

  add(secret: string | undefined | null, shownAs: string, pieces = true): void {
    if (!secret) return;
    const { bytes } = decode(secret.slice(0, 65_536));
    if (!bytes || this.#whole.has(bytes)) return;
    this.#whole.set(bytes, shownAs);
    if (!pieces) return;
    for (let i = 0; i + PIECE <= bytes.length; i++) {
      const piece = bytes.slice(i, i + PIECE);
      if (!this.#known.includes(piece) && !this.#pieces.has(piece)) this.#pieces.set(piece, shownAs);
    }
  }

  hide(text: string): string {
    if (!this.#whole.size || !text) return text;
    const { bytes, from, to } = decode(text);
    const marks: (string | undefined)[] = new Array(bytes.length);
    const mark = (at: number, length: number, shownAs: string) => {
      for (let i = at; i < at + length; i++) marks[i] ??= shownAs;
    };
    for (const [secret, shownAs] of this.#whole) {
      for (let at = bytes.indexOf(secret); at !== -1; at = bytes.indexOf(secret, at + secret.length)) mark(at, secret.length, shownAs);
    }
    if (this.#pieces.size) {
      for (let i = 0; i + PIECE <= bytes.length; i++) {
        const shownAs = this.#pieces.get(bytes.slice(i, i + PIECE));
        if (shownAs) mark(i, PIECE, shownAs);
      }
    }
    let out = '';
    let done = 0;
    for (let i = 0; i < marks.length; i++) {
      const shownAs = marks[i];
      if (!shownAs) continue;
      out += text.slice(done, from[i]) + shownAs;
      while (marks[i + 1] === shownAs) i++;
      done = to[i];
    }
    return out + text.slice(done);
  }

  /** Text fit to show: plain, without secrets, and not endless. */
  show(text: string): string {
    const clean = this.hide(plainText(text.slice(0, 4 * MAX_SHOWN)));
    return clean.length > MAX_SHOWN ? `${clean.slice(0, MAX_SHOWN)}…` : clean;
  }

  /** Remember what a request sent. */
  sent(headers: Record<string, string> = {}, body = ''): void {
    const [, scheme, value] = /^(\S+)\s+(.+)$/.exec(headers.authorization ?? '') ?? [];
    this.learn(value, scheme?.toLowerCase() === 'basic' ? '<client secret>' : '<access_token>');
    this.learn(headers['mcp-session-id'], '<session ID>');
    if (!headers['content-type']?.includes('x-www-form-urlencoded')) return;
    const form = new URLSearchParams(body);
    for (const k of SECRET_FIELDS) this.learn(form.get(k), k === 'client_secret' ? '<client secret>' : `<${k}>`);
  }

  /** Remember what an answer gave out. */
  received(headers: Headers, body: string): void {
    const learn = (value: string | undefined | null, shownAs: string) => {
      if (!value || this.#received.values >= MAX_RECEIVED.values || this.#received.chars + value.length > MAX_RECEIVED.chars) return;
      this.#received.values++;
      this.#received.chars += value.length;
      this.learn(value, shownAs);
    };
    learn(headers.get('mcp-session-id'), '<session ID>');
    learn(/[?&]code=([^&#]+)/.exec(headers.get('location') ?? '')?.[1], '<code>');
    // The old SSE transport names the session in an address.
    for (const m of body.matchAll(/[?&]session_?id=([^&\s"#]+)/gi)) learn(m[1], '<session ID>');
    for (const m of body.matchAll(/"(access_token|refresh_token|id_token|client_secret|registration_access_token)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) learn(m[2], `<${m[1]}>`);
  }

  /**
   * The server chooses these. Very short ones are no secret, and hiding them
   * would garble the text. Nor is a sentence a secret: a server could blank
   * out ours by giving them out as a token.
   */
  learn(value: string | undefined | null, shownAs: string): void {
    if (value && value.length >= PIECE && !isSentence(value)) this.add(value, shownAs);
  }
}

/** Form fields that are secret, or worth as much. */
const SECRET_FIELDS = ['code', 'code_verifier', 'refresh_token', 'client_secret', 'token'] as const;

/** Does this request carry something that must not travel in plain text? */
export function carriesSecret(headers: Record<string, string> = {}, body = ''): boolean {
  if (headers.authorization) return true;
  if (!headers['content-type']?.includes('x-www-form-urlencoded')) return false;
  const form = new URLSearchParams(body);
  return SECRET_FIELDS.some((k) => form.has(k));
}
