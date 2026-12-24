// The way back from the consent page: does its Content-Security-Policy let the
// browser follow the redirect to the host's callback? The spec, Chromium and
// WebKit apply form-action to every redirect after a form; Firefox does not.
// Tried on 2026-12-24 with Chromium 161, WebKit 27.2 and Firefox 162. See also
// https://github.com/w3c/webappsec-csp/issues/8 and MDN's compatibility data.

/** Every policy that applies to a page: the header, and <meta> tags. */
export function policiesOf(header: string | null | undefined, html: string): string[] {
  const out = (header ?? '').split(',');
  for (const [tag] of html.matchAll(/<meta\b[^<>]*>/gi)) {
    if (!/http-equiv\s*=\s*["']?content-security-policy["'\s>]/i.test(tag)) continue;
    const m = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (m) out.push((m[1] ?? m[2]).replace(/&#0?39;|&#x27;|&apos;/gi, "'"));
  }
  return out.map((p) => p.trim()).filter(Boolean);
}

const port = (u: URL) => u.port || { 'http:': '80', 'https:': '443' }[u.protocol] || '';
const schemeFits = (want: string, got: string) => want === got || (want === 'http:' && got === 'https:');

/** CSP source matching after a redirect, where paths no longer count. */
function allows(source: string, target: URL, self: URL): boolean {
  const s = source.toLowerCase();
  if (s === "'self'") return target.hostname === self.hostname && schemeFits(self.protocol, target.protocol) && (port(target) === port(self) || (!target.port && !self.port));
  if (s === '*') return /^https?:$/.test(target.protocol) || target.protocol === self.protocol;
  if (/^[a-z][a-z0-9+.-]*:$/.test(s)) return schemeFits(s, target.protocol);
  const m = /^(?:([a-z][a-z0-9+.-]*:)\/\/)?(\*|(?:\*\.)?[^/:*']+|\[[^\]]+\])(?::(\d+|\*))?(?:\/.*)?$/.exec(s);
  if (!m) return false;
  const [, scheme, host, wantPort] = m;
  if (!schemeFits(scheme ?? self.protocol, target.protocol)) return false;
  if (host !== '*' && !(host.startsWith('*.') ? target.hostname.endsWith(host.slice(1)) : target.hostname === host)) return false;
  return wantPort === '*' || (wantPort ? wantPort === port(target) || (wantPort === '80' && port(target) === '443') : !target.port);
}

/** The form-action directive that stops a form on `self` from ending at `target`, if there is one. */
export function formActionBlocks(policies: string[], target: URL, self: string): string | undefined {
  for (const p of policies) {
    const directive = p.split(';').map((d) => d.trim().split(/\s+/)).find(([name]) => name.toLowerCase() === 'form-action');
    if (directive && !directive.slice(1).some((s) => allows(s, target, new URL(self)))) return directive.join(' ').slice(0, 300);
  }
  return undefined;
}
