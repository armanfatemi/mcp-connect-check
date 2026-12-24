// What the page shows, in plain words, built from a report. Everything here is
// text: the page never treats any of it as HTML.
import type { Cause, Finding, Report, Status, StepId } from '../check/run.ts';
import { recipesFor, type Recipe } from '../fix/recipes.ts';
import { detectEdge, detectIdp, detectWordPress, type ProjectKind } from '../fix/stack.ts';
import { HOSTS, type HostId } from '../hosts.ts';
import { likelySide, shareableMarkdown } from '../share.ts';

export interface StepView {
  id: StepId;
  label: string;
  status: Status;
  summary: string;
  evidence: string[];
}

export interface Advice {
  title: string;
  saw: string;
  why?: string;
  inferred: boolean;
  recipes: Recipe[];
  /** The same fix for particular SDKs: the page cannot see which one the server uses. */
  perSdk: Recipe[];
  links: string[];
}

export interface Result {
  verdict: Report['verdict'];
  title: string;
  lead: string;
  problem?: Advice;
  warnings: Advice[];
  /** What to run for the part this page does not do. */
  next?: { text: string; command: string };
  markdown: string;
}

export type Message =
  | { type: 'plan'; steps: { id: StepId; label: string }[] }
  | { type: 'step'; step: StepView }
  | { type: 'done'; result: Result }
  | { type: 'error'; title: string; text: string; command?: string };

const LABELS: Partial<Record<StepId, (name: string) => string>> = {
  reach: () => 'Find the server',
  network: () => "Reach it from Google's cloud",
  firewall: () => 'Get past the firewall',
  transport: () => 'Get an MCP answer',
  'auth.challenge': () => 'Be asked to sign in',
  'auth.resource': () => 'Learn what the sign-in is for',
  'auth.server': () => 'Find the sign-in server',
  register: (n) => `Find a way for ${n} to register`,
  redirect: () => 'Sign in',
  initialize: () => 'Start a session',
  'tools.list': () => 'List the tools',
  capabilities: () => 'Try the other features it offers',
};

const label = (id: StepId, host: HostId) => LABELS[id]?.(HOSTS[host].short) ?? id;

export function plan(host: HostId, cloud: boolean): { id: StepId; label: string }[] {
  return (Object.keys(LABELS) as StepId[]).filter((id) => id !== 'network' || cloud).map((id) => ({ id, label: label(id, host) }));
}

const TITLES: Partial<Record<Cause, (name: string) => string>> = {
  https: () => 'The address does not use https.',
  dns: () => 'The address does not lead to a public server.',
  tls: () => 'The security certificate is not valid.',
  unreachable: () => 'The server did not answer.',
  port: (n) => `${n} connects only to port 443, and this address uses another one.`,
  'quick-tunnel': (n) => `${n} often fails with temporary trycloudflare.com addresses.`,
  'url-redirect': () => 'The address sends visitors on to another address.',
  'cloud-blocked': (n) => `The server does not answer the network ${n} connects from.`,
  'ua-blocked': (n) => `A firewall turns ${n} away.`,
  'bot-challenge': (n) => `A page that asks "are you human?" stops ${n}.`,
  'host-check': () => 'The server does not accept its own public name.',
  'modern-only': (n) => `The server only accepts a newer version of MCP than ${n} uses.`,
  'modern-broken': () => 'The server says it accepts the newest version of MCP, but fails when it is used.',
  'discover-spoils': (n) => `The server turns down ${n}'s first question, and then its next message too.`,
  'discover-slow': (n) => `The server leaves ${n}'s first question without an answer.`,
  'initialize-error': (n) => `The server refuses ${n}'s first message.`,
  'reply-unreadable': (n) => `The server answers, but ${n} cannot read the answer.`,
  'legacy-sse': (n) => `The server uses an old way of connecting that ${n} does not try here.`,
  blocked: () => 'The server refuses every visitor.',
  'not-mcp': () => 'There is no MCP server at this exact address.',
  'no-challenge': () => 'The server asks for a sign-in, but does not say where.',
  'resource-metadata': () => 'The server does not say where to sign in.',
  'resource-mismatch': () => 'The server gives a different address for itself than the one you entered.',
  'server-metadata': () => 'The sign-in server does not publish its settings.',
  'issuer-mismatch': () => 'The sign-in server goes by two different names.',
  'issuer-origin': (n) => `${n} does not trust the sign-in page, because it is on another address than the sign-in server.`,
  scopes: (n) => `The sign-in server refuses the permissions ${n} asks for.`,
  'no-pkce': () => 'The sign-in server does not list a security feature (PKCE).',
  'no-registration': (n) => `${n} has no way to register with your sign-in server.`,
  'needs-client-id': (n) => `${n} cannot register itself here, so you create a client and enter its ID.`,
  'tools-hang': () => 'The server connects, but never lists its tools.',
  'tools-error': () => 'The server connects, but fails to list its tools.',
  capability: () => 'The server offers a feature that does not work.',
};

const SDKS: ProjectKind[] = ['ts-v2', 'ts-v1', 'python-v2', 'python-v1', 'fastmcp'];

function advice(f: Finding, r: Report): Advice {
  const stack = { edge: detectEdge(r.facts?.headers ?? {}), idp: detectIdp(r.facts?.issuer), projects: [], wordpress: detectWordPress(r.facts?.headers ?? {}, r.url) };
  const recipes = recipesFor({ finding: f, report: r, stack });
  const known = new Set(recipes.map((x) => x.title));
  const perSdk = (stack.wordpress ? [] : SDKS).flatMap((kind) => recipesFor({ finding: f, report: r, stack: { ...stack, projects: [{ kind, file: '' }] } })).filter((x) => !known.has(x.title));
  return {
    title: (f.cause && TITLES[f.cause]?.(HOSTS[r.host].short)) ?? `It stops at this step: ${label(f.step, r.host)}.`,
    saw: f.summary,
    why: f.why,
    inferred: !!f.inferred,
    recipes,
    perSdk,
    links: [...(f.sources ?? []), ...(f.docs ?? [])],
  };
}

export function stepView(f: Finding, host: HostId): StepView {
  const signIn = f.step === 'redirect' && f.status === 'stop';
  return {
    id: f.step,
    label: label(f.step, host),
    status: f.status,
    summary: signIn ? 'This page never registers or signs in, so it stops here. The steps after this were not tested.' : f.summary,
    evidence: f.evidence ?? [],
  };
}

/** Quoted when needed: an address can hold characters a shell acts on. */
export function command(url: string, host: HostId, flags = ''): string {
  const arg = /^[\w:/.~%-]+$/.test(url) ? url : `'${url.replace(/'/g, '%27')}'`;
  return `npx mcp-connect-check ${arg}${host === 'claude' ? '' : ` --host ${host}`}${flags}`;
}

export function resultView(r: Report, entered: string, allowLocal: boolean): Result {
  const name = HOSTS[r.host].short;
  const last = r.findings.at(-1)!;
  const signIn = r.verdict === 'stopped' && last.step === 'redirect';
  const side = likelySide(r);
  const markdown = shareableMarkdown([r]);
  const warnings = r.findings.filter((f) => f.status === 'warn').map((f) => advice(f, r));
  if (r.verdict === 'fail') {
    return { verdict: 'fail', title: `${name} can't connect`, lead: side.side === 'network' ? 'Something in front of your server is in the way.' : 'The server gives an answer that does not work.', problem: advice(last, r), warnings, markdown };
  }
  if (r.verdict === 'needs-client-id') {
    return {
      verdict: r.verdict,
      title: `${name} needs a client ID for this server`,
      lead: 'Nothing is broken up to here. This is a setting to fill in, not a fault in the server.',
      problem: advice(last, r),
      warnings,
      next: {
        text: 'When you have the client ID, run this in a terminal on a computer with Node.js 22.18 or later. It opens the sign-in page in your browser. If the client has a secret, set the environment variable MCP_CLIENT_SECRET first. Never enter a secret on this page.',
        command: command(entered, r.host, ` --client-id YOUR_CLIENT_ID --login${allowLocal ? ' --allow-local' : ''}`),
      },
      markdown,
    };
  }
  if (r.verdict === 'pass') return { verdict: 'pass', title: `${name} can connect`, lead: side.text, warnings, markdown };
  return {
    verdict: 'stopped',
    title: signIn ? 'No problem found before the sign-in' : 'No problem found so far',
    lead: signIn ? `${name} can reach your server and find its sign-in. This page stops there, because it never registers or signs in.` : last.summary,
    warnings,
    next: signIn
      ? {
          text: 'To test the sign-in and everything after it, run this in a terminal on a computer with Node.js 22.18 or later. It registers a test client on your sign-in server and opens the sign-in page in your browser.',
          command: command(entered, r.host, ` --login${allowLocal ? ' --allow-local' : ''}`),
        }
      : undefined,
    markdown,
  };
}
