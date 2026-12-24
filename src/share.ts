// Reports meant to be pasted into an issue or sent to a colleague: secrets
// removed, and a plain statement of which side to look at.
import type { Finding, Report } from './check/run.ts';
import { ANTHROPIC_EGRESS, HOSTS } from './hosts.ts';
import { OWN_FIELDS, Secrets, mapStrings } from './safe.ts';

export type Side = 'server' | 'network' | 'host' | 'setup' | 'unknown';

export function likelySide(r: Report): { side: Side; label: string; text: string } {
  const name = HOSTS[r.host].short;
  if (r.verdict === 'stopped') {
    return { side: 'unknown', label: 'Not known yet', text: 'No failure was found, but the run stopped before the end, so the later steps are untested.' };
  }
  if (r.verdict === 'needs-client-id') {
    return { side: 'setup', label: 'The client ID', text: `Nothing is broken up to this point. ${name} cannot register itself with this server, so someone has to create a client and enter its ID in ${name}.` };
  }
  if (r.verdict === 'pass') {
    return {
      side: 'host',
      label: HOSTS[r.host].hosted ? `A block that does not show here, or ${name}` : `Your computer, or ${name}`,
      text: `Every step worked from here. ${notTested(r).text}`,
    };
  }
  const failing = r.findings.at(-1)!;
  const edge = ['reach', 'network', 'firewall'].includes(r.failedStep ?? '') || failing.cause === 'bot-challenge' || failing.cause === 'blocked-after-sign-in';
  return edge
    ? { side: 'network', label: 'Your network', text: 'Requests are stopped or changed before they reach your MCP server: look at DNS, TLS, redirects, firewall and CDN settings.' }
    : { side: 'server', label: 'Your server', text: 'The MCP server or its sign-in server gave an answer the host cannot work with.' };
}

/** What a check without a failure cannot rule out, and what to send to the web host about it. */
export function notTested(r: Report): { text: string; message?: string } {
  const { short: name, hosted } = HOSTS[r.host];
  if (!hosted) return { text: `If ${name} still cannot connect, something on the computer it runs on may get in the way, such as a VPN or a company proxy, or the fault is in ${name}.` };
  const text = `This does not prove that ${name} can connect: it uses its own network, and a firewall at your web host may block only that. No test from another place can see it.`;
  // An address on this computer has no web host.
  return new URL(r.url).protocol === 'https:' ? { text, message: `Hello,\n\n${askWebHost(r)}\n\nThank you.` } : { text };
}

export function askWebHost(r: Report): string {
  const { short: name, egressUrl } = HOSTS[r.host];
  const from = r.host === 'claude' ? `${ANTHROPIC_EGRESS} (Anthropic, the company behind Claude)` : `the addresses that OpenAI lists at ${egressUrl}`;
  return shareableText(r.url, `${name} cannot connect to ${r.url}, although the same requests work from another network. Please look in your firewall and bot protection for blocked requests from ${from}, and let them through to that address and to ${new URL(r.url).origin}/.well-known/.`);
}

const SECRET_KEYS = 'code|code_verifier|state|token|access_token|refresh_token|id_token|client_secret|registration_access_token|password|api_?key|key|secret|session_?id';
const PLAIN_QUERY = new Set(['response_type', 'client_id', 'redirect_uri', 'code_challenge_method', 'resource', 'scope', 'iss', 'error', 'error_description', 'host', 'grant_type', 'rest_route']);

const SECRET_NAME = new RegExp(`^(?:${SECRET_KEYS})$`, 'i');

/** A path segment that looks like a key rather than a word: some servers put one in the URL. */
function looksSecret(seg: string): boolean {
  if (seg.length < 12) return false;
  const digits = (seg.match(/\d/g) ?? []).length;
  return digits >= 3 || (seg.length >= 20 && /^[A-Za-z0-9]+$/.test(seg) && /[a-z]/.test(seg) && /[A-Z]/.test(seg));
}

/** An address inside a query value has a path and a query of its own. A server can nest them without end, so this stops somewhere. */
function redactNested(value: string, depth: number): string {
  if (depth >= 3) return /^[\w.~-]*$/.test(value) ? value : '[redacted]';
  try {
    const plain = decodeURIComponent(value);
    const clean = redact(plain, depth + 1);
    return clean === plain ? value : encodeURIComponent(clean);
  } catch {
    return '[redacted]';
  }
}

const NAMED_SECRET = new RegExp(`https?:\\/\\/[^\\s"'<>()\\]]+|([?&](?:${SECRET_KEYS})=)[^\\s&#"'<>()\\]]+`, 'gi');

export const redactText = (text: string): string => redact(text, 0);

function redact(text: string, depth: number): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi, '$1 <redacted>')
    .replace(new RegExp(`("(?:${SECRET_KEYS})"\\s*:\\s*")[^"]*`, 'gi'), '$1<redacted>')
    .replace(NAMED_SECRET, (raw, name?: string) => {
      if (name) return `${name}[redacted]`; // an address without its host
      const [beforeHash] = raw.split('#');
      const q = beforeHash.indexOf('?');
      const base = q === -1 ? beforeHash : beforeHash.slice(0, q);
      const parts = base.split('/');
      const path = parts.map((s, i) => (i > 2 && looksSecret(s) ? '[redacted]' : i === 2 ? s.replace(/^.*@/, '') : s)).join('/');
      if (q === -1) return path;
      const query = beforeHash
        .slice(q + 1)
        .split('&')
        .map((kv) => {
          const [k, ...v] = kv.split('=');
          if (!v.length) return '[redacted]'; // a bare key can be the secret itself
          return PLAIN_QUERY.has(k) ? `${k}=${redactNested(v.join('='), depth)}` : `${k}=[redacted]`;
        })
        .join('&');
      return `${path}?${query}`;
    });
}

const MARK: Record<Finding['status'], string> = { pass: 'ok', fail: 'FAIL', warn: 'warning', skip: 'skipped', stop: 'stopped', need: 'client ID needed' };
const needsDetail = (f: Finding) => f.status === 'fail' || f.status === 'warn' || f.status === 'stop' || f.status === 'need';
// Server text must not become a link, an image or a mention where the report is pasted.
const escaped = (s: string) => s.replace(/([\\|<>`[\]!&])/g, '\\$1').replace(/@(?=\w)/g, '@\u200b');
/** What GitHub makes a link of by itself: addresses, and references to issues, which also show up in the issue they name. Not in a code span. */
const LINKED = /(?:\w+:\/\/|www\.)[^\s`|<>]*[^\s`|<>.,:;!?)\]'"]|(?<![\w/])(?:[\w.-]+\/[\w.-]+)?#\d+\b|\bGH-\d+\b/gi;
function cell(s: string): string {
  const text = redactText(s).replace(/\s+/g, ' ');
  let out = '';
  let at = 0;
  for (const m of text.matchAll(LINKED)) {
    out += `${escaped(text.slice(at, m.index))}\`${m[0]}\``;
    at = m.index + m[0].length;
  }
  return out + escaped(text.slice(at));
}

/** What is secret in the entered address. Findings repeat parts of it, on their own or written in another way, where redactText cannot tell. */
function secretsIn(url: string): Secrets {
  const u = new URL(url);
  const segments = u.pathname.split('/');
  const known = [u.origin, ...segments.filter((s) => !looksSecret(s))].join(' ');
  const secrets = new Secrets(known);
  // No brackets: they would end the URL for redactText.
  const add = (value: string) => {
    try {
      value = decodeURIComponent(value);
    } catch {
      /* as it is */
    }
    secrets.add(value, 'REDACTED', looksSecret(value) || value.length >= 16);
  };
  for (const s of segments) if (looksSecret(s)) add(s);
  for (const s of [u.username, u.password, u.hash.slice(1)]) if (s.length >= 4) add(s);
  for (const kv of u.search.slice(1).split('&')) {
    const [name, ...rest] = kv.split('=');
    const value = rest.length ? rest.join('=') : name; // a bare key can be the secret itself
    // Short words turn up in ordinary text, and there is little to guess about them.
    if (looksSecret(value) || (!PLAIN_QUERY.has(name) && value.length >= (SECRET_NAME.test(name) ? 6 : 16))) add(value);
  }
  return secrets;
}
const withoutUrlSecrets = (r: Report): Report => {
  const secrets = secretsIn(r.url);
  return mapStrings(r, (s) => secrets.hide(s), OWN_FIELDS);
};

/** One text about a checked server, fit to send to someone else. */
export const shareableText = (url: string, text: string) => redactText(secretsIn(url).hide(text));

export function shareableMarkdown(all: Report[]): string {
  const reports = all.map(withoutUrlSecrets);
  const out: string[] = ['# mcp-connect-check report', ''];
  for (const r of reports) {
    const side = likelySide(r);
    out.push(`## ${r.hostName}`, '', `Server: \`${redactText(r.url).replace(/`/g, '%60')}\``, '', `**Where to look: ${side.label}.** ${side.text}`, '');
    out.push('| Step | Result | Details |', '|---|---|---|');
    for (const f of r.findings) out.push(`| \`${f.step}\` | ${MARK[f.status]} | ${cell(f.summary)} |`);
    out.push('');
    for (const f of r.findings.filter(needsDetail)) {
      out.push(`### ${f.step}: ${MARK[f.status]}`, '');
      if (f.why) out.push(`**Why:** ${cell(f.why)}`, '');
      if (f.fix) out.push(`**Fix:** ${cell(f.fix)}`, '');
      for (const s of [...(f.sources ?? []), ...(f.docs ?? [])]) out.push(`- ${s}`);
      if (f.evidence?.length) {
        // An indented block cannot be closed early by what the server sent.
        out.push('', 'Requests:', '', ...f.evidence.map((e) => '    ' + redactText(e).replace(/\s+/g, ' ')));
      }
      out.push('');
    }
    const { message } = notTested(r);
    if (r.verdict === 'pass' && message) out.push('A message for the web host:', '', ...message.split('\n').map((l) => (l ? `    ${l}` : '')), '');
    for (const n of r.notes) out.push(`Note: ${cell(n)}`, '');
  }
  out.push('Made with [mcp-connect-check](https://github.com/armanfatemi/mcp-connect-check). Known secret fields and key-like URL parts are removed; read it through before you post it.', '');
  return out.join('\n');
}

const esc = (s: string) => redactText(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function shareableHtml(all: Report[]): string {
  const reports = all.map(withoutUrlSecrets);
  const link = (u: string) => `<li><a href="${esc(u)}">${esc(u)}</a></li>`;
  const step = (f: Finding) => `
    <li class="${f.status}">
      <span class="mark">${MARK[f.status]}</span>
      <div><code>${f.step}</code><p>${esc(f.summary)}</p>${
        needsDetail(f)
          ? `${f.why ? `<p><b>Why.</b> ${esc(f.why)}</p>` : ''}${f.fix ? `<p><b>Fix.</b> ${esc(f.fix)}</p>` : ''}${
              f.sources?.length || f.docs?.length ? `<ul>${[...(f.sources ?? []), ...(f.docs ?? [])].map(link).join('')}</ul>` : ''
            }`
          : ''
      }${f.evidence?.length ? `<details><summary>Requests</summary><pre>${f.evidence.map(esc).join('\n')}</pre></details>` : ''}</div>
    </li>`;
  const section = (r: Report) => {
    const side = likelySide(r);
    return `<section>
  <h2>${esc(r.hostName)}</h2>
  <p class="where ${side.side}"><b>Where to look: ${esc(side.label)}.</b> ${esc(side.text)}</p>
  <ol>${r.findings.map(step).join('')}
  </ol>
  ${r.notes.map((n) => `<p>Note: ${esc(n)}</p>`).join('')}
</section>`;
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>mcp-connect-check report</title>
<style>
:root { color-scheme: light dark; --bg: light-dark(#fff, #16181c); --fg: light-dark(#1c1e21, #e6e7e9); --dim: light-dark(#5b616b, #a0a6b0); --line: light-dark(#dde0e4, #33373e); --ok: light-dark(#1a7340, #6fcf97); --bad: light-dark(#b3261e, #ff8a80); --warn: light-dark(#8a5a00, #f0b95a); }
body { margin: 0 auto; max-width: 46rem; padding: 2rem 1rem 4rem; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
h1 { font-size: 1.4rem; } h2 { font-size: 1.1rem; margin-top: 2.5rem; }
.url, code, pre { font-family: ui-monospace, monospace; font-size: .875rem; overflow-wrap: anywhere; }
.where { border: 1px solid var(--line); border-radius: 6px; padding: .75rem 1rem; }
ol { list-style: none; padding: 0; } ol > li { display: grid; grid-template-columns: 5rem 1fr; gap: .5rem; padding: .75rem 0; border-top: 1px solid var(--line); }
li p { margin: .25rem 0; } li ul { padding-left: 1.2rem; overflow-wrap: anywhere; font-size: .875rem; }
.mark { font-weight: 600; color: var(--dim); } .pass > .mark { color: var(--ok); } .fail > .mark { color: var(--bad); } .warn > .mark, .stop > .mark, .need > .mark { color: var(--warn); }
.skip { color: var(--dim); } pre { white-space: pre-wrap; } summary { cursor: pointer; color: var(--dim); } a { color: inherit; } footer { margin-top: 2rem; color: var(--dim); font-size: .875rem; }
</style>
</head>
<body>
<h1>mcp-connect-check report</h1>
<p class="url">${esc(reports[0]?.url ?? '')}</p>
${reports.map(section).join('\n')}
<footer>Known secret fields and key-like URL parts are removed. Read it through before you share it.</footer>
</body>
</html>
`;
}
