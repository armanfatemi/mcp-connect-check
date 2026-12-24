// Nothing speaks MCP at the address someone entered: look for the one they
// meant. It is named only if it answers as an MCP server does.
import type { HostProfile } from '../hosts.ts';
import { MAX_METADATA, MCP_POST_HEADERS, initializeBody, parseWwwAuthenticate, request, rpcFromResponse, tryJson, type HttpResult } from './http.ts';
import { openSse } from './sse.ts';

/** /mcp and /api/mcp are the paths of 70% of 11,614 servers in the MCP registry (2026-12-23). The root comes next. */
const USUAL = ['/mcp', '/api/mcp', '/'];

/** People are told to enter this address, and it can be the server's own words: nothing but an ordinary address. */
const PLAIN = /^https?:\/\/[\w.:[\]-]+(\/[\w.~%/@:+,-]*)?(\?[\w.~%=&+-]*)?$/;

export interface Search {
  url: URL;
  /** Where the entered address redirects to. The only address on another origin that is tried. */
  redirect?: URL;
  host: HostProfile;
  /** Whether the host would use the old SSE transport at an address ending in /sse. */
  sse: boolean;
  timeoutMs: number;
}

export interface Searched {
  found?: string;
  /** What the redirect target answered. */
  target?: HttpResult;
  /** One line for the evidence. */
  tried: string;
}

/** A sign-in that says where its MCP metadata is. A bare 401 can come from anything. */
const asksForSignIn = (r: HttpResult): boolean => {
  const w = parseWwwAuthenticate(r.headers.get('www-authenticate'));
  return r.status === 401 && w?.scheme.toLowerCase() === 'bearer' && !!w.params.resource_metadata;
};

export async function findEndpoint(o: Search): Promise<Searched> {
  const timeoutMs = Math.min(o.timeoutMs, 5000);
  const { origin, pathname } = o.url;
  const base = pathname.replace(/\/$/, '');

  const post = async (url: string): Promise<{ r: HttpResult; mcp: boolean }> => {
    const id = 1;
    const r = await request(url, { method: 'POST', headers: MCP_POST_HEADERS, body: initializeBody(id, o.host.protocolVersion, o.host.clientInfo), userAgent: o.host.mcpUserAgent, timeoutMs, rpcId: id });
    const result = r.status === 200 ? rpcFromResponse(r, id)?.result : undefined;
    return { r, mcp: asksForSignIn(r) || typeof result?.protocolVersion === 'string' };
  };
  const stream = async (url: string): Promise<{ r: HttpResult; mcp: boolean }> => {
    const { r, stream: s } = await openSse(new URL(url), { headers: {}, userAgent: o.host.mcpUserAgent, timeoutMs });
    s?.close();
    return { r, mcp: s?.endpoint.origin === origin || asksForSignIn(r) };
  };
  /** The address the server gives itself in its metadata. */
  const named = async (): Promise<string[]> => {
    const paths = [...new Set([`/.well-known/oauth-protected-resource${base}`, '/.well-known/oauth-protected-resource'])];
    const all = await Promise.all(paths.map((p) => request(origin + p, { headers: { accept: 'application/json' }, userAgent: o.host.oauthUserAgent, timeoutMs, maxBody: MAX_METADATA })));
    return all.flatMap((r) => {
      const resource = r.status === 200 ? tryJson(r.text)?.resource : undefined;
      return typeof resource === 'string' && URL.canParse(resource) && new URL(resource).origin === origin ? [new URL(resource).toString()] : [];
    });
  };

  // All at once: it is a handful of small requests, and the person is waiting.
  const seen = new Set([o.url.toString()]);
  const fresh = (urls: string[]) => urls.filter((u) => !seen.has(u) && seen.add(u));
  const redirect = fresh(o.redirect ? [o.redirect.toString()] : []);
  const byName = fresh(await named());
  const guesses = fresh([...(base ? [pathname.endsWith('/') ? origin + base : `${origin}${base}/`] : []), ...(base && !/\/(mcp|sse)$/.test(base) ? [`${origin}${base}/mcp`] : []), ...USUAL.map((p) => origin + p)]);
  const streams = o.sse ? fresh([`${origin}/sse`]) : [];
  const results = await Promise.all([
    ...[...redirect, ...byName, ...guesses].map(async (url) => ({ url, ...(await post(url)) })),
    ...streams.map(async (url) => ({ url, ...(await stream(url)) })),
  ]);
  return {
    found: results.find((x) => x.mcp && PLAIN.test(x.url))?.url,
    target: redirect.length ? results[0].r : undefined,
    tried: `Looked for the MCP server at: ${results.map((x) => `${x.url.startsWith(origin + '/') ? x.url.slice(origin.length) : x.url} (${x.mcp ? 'yes, ' : ''}${x.r.ok ? `HTTP ${x.r.status}` : x.r.error?.code})`).join(', ')}`,
  };
}
