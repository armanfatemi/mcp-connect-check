// Work out what the server is built with: from its response headers, its
// sign-in server's address, and the project files in the current folder.
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Report } from '../check/run.ts';

export type Edge = 'cloudflare' | 'aws' | 'vercel' | 'nginx';
export type Idp = 'auth0' | 'keycloak' | 'entra' | 'workos' | 'clerk' | 'salesforce' | 'google' | 'github';
export type SelfHosted = 'n8n' | 'home-assistant';
export type ProjectKind = 'ts-v2' | 'ts-v1' | 'python-v2' | 'python-v1' | 'fastmcp';

export interface Project {
  kind: ProjectKind;
  /** The file it was read from. */
  file: string;
}

export interface Stack {
  edge?: Edge;
  idp?: Idp;
  projects: Project[];
  wordpress?: boolean;
  selfHosted?: SelfHosted;
}

export function detectEdge(h: Record<string, string>): Edge | undefined {
  const server = (h.server ?? '').toLowerCase();
  if (h['cf-ray'] || server === 'cloudflare') return 'cloudflare';
  if (h['x-vercel-id'] || server === 'vercel') return 'vercel';
  if (h['x-amz-cf-id'] || /cloudfront/i.test(h.via ?? '') || server.startsWith('awselb')) return 'aws';
  if (server.startsWith('nginx')) return 'nginx';
  return undefined;
}

export function detectIdp(issuer: string | undefined): Idp | undefined {
  if (!issuer || !URL.canParse(issuer)) return undefined;
  const { hostname, pathname } = new URL(issuer);
  if (hostname.endsWith('.auth0.com')) return 'auth0';
  if (hostname === 'login.microsoftonline.com') return 'entra';
  if (hostname.endsWith('.authkit.app')) return 'workos';
  if (hostname.endsWith('.clerk.accounts.dev')) return 'clerk';
  if (hostname.endsWith('.salesforce.com')) return 'salesforce';
  if (hostname === 'accounts.google.com') return 'google';
  if (hostname === 'github.com') return 'github';
  if (/\/realms\/[^/]+/.test(pathname)) return 'keycloak';
  return undefined;
}

/** From the REST API link WordPress sends, or a REST API address: error pages and some plugins leave the link out. */
export function detectWordPress(h: Record<string, string>, url: string): boolean {
  if (/rel="https:\/\/api\.w\.org\/"/.test(h.link ?? '')) return true;
  const u = new URL(url);
  return /\/wp-json(\/|$)/.test(u.pathname) || u.searchParams.has('rest_route');
}

/** Neither names itself in a header, so this goes by their own addresses and error texts. */
export function detectSelfHosted(r: Report): SelfHosted | undefined {
  const { pathname } = new URL(r.url);
  const seen = r.findings.flatMap((f) => [f.summary, f.address ?? '', ...(f.evidence ?? [])]).join('\n');
  if (pathname.endsWith('/mcp-server/http') || /\/mcp-oauth\/authorize|The requested webhook .*is not registered|Authorization data is wrong!|"MCP access is disabled"/.test(seen)) return 'n8n';
  // 5678 is n8n's own port. It shows up when n8n does not know its public address.
  if (/\/mcp(-test)?\//.test(pathname) && /https?:\/\/[^\s"/]+:5678\/(mcp|\.well-known)\//.test(seen)) return 'n8n';
  if (/home-assistant\.io\//.test(seen)) return 'home-assistant';
  // Many apps use /api/mcp, so its way of writing errors has to be there too.
  if (/\/api\/mcp\/?$/.test(pathname) && /\(text\/plain\) (400: Bad Request|401: Unauthorized|403: Forbidden|404: Not Found)/.test(seen)) return 'home-assistant';
  return undefined;
}

export async function detectStack(r: Report, dir: string): Promise<Stack> {
  const headers = r.facts?.headers ?? {};
  const has = (f: string) => access(path.join(dir, f)).then(() => true, () => false);
  const inSite = () => Promise.any(['wp-config.php', 'wp-content'].map((f) => access(path.join(dir, f)))).then(() => true, () => false);
  return {
    edge: detectEdge(headers),
    idp: detectIdp(r.facts?.issuer),
    projects: await detectProject(dir),
    wordpress: detectWordPress(headers, r.url) || (await inSite()),
    selfHosted: detectSelfHosted(r) ?? ((await has('.HA_VERSION')) ? 'home-assistant' : undefined),
  };
}

export async function detectProject(dir: string): Promise<Project[]> {
  const read = (f: string) => readFile(path.join(dir, f), 'utf8').catch(() => '');
  const [pkg, pyproject, requirements, lock] = await Promise.all(['package.json', 'pyproject.toml', 'requirements.txt', 'uv.lock'].map(read));
  const out: Project[] = [];
  try {
    const j = JSON.parse(pkg || '{}') as { dependencies?: object };
    const deps = Object.keys(j.dependencies ?? {});
    if (deps.includes('@modelcontextprotocol/server')) out.push({ kind: 'ts-v2', file: 'package.json' });
    else if (deps.includes('@modelcontextprotocol/sdk')) out.push({ kind: 'ts-v1', file: 'package.json' });
  } catch {
    /* unreadable package.json: say nothing about it */
  }
  for (const [file, text] of [['pyproject.toml', pyproject], ['requirements.txt', requirements]]) {
    // One dependency per line or per quoted string.
    const wanted = (name: string) => new RegExp(`(?:^|["'])\\s*${name}(?:\\[[^\\]]*\\])?\\s*(?:(?:==|~=|>=|=\\s*")\\s*(\\d+))?[^\\w-]*`, 'm').exec(text);
    if (wanted('fastmcp')) out.push({ kind: 'fastmcp', file });
    else {
      const m = wanted('mcp(?![\\w-])');
      if (!m) continue;
      const locked = /name = "mcp"\nversion = "(\d+)/.exec(lock)?.[1];
      out.push({ kind: (locked ?? m[1]) === '1' ? 'python-v1' : 'python-v2', file });
    }
    break;
  }
  return out;
}
