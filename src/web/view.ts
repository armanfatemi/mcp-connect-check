// What the page shows, in plain words, built from a report. Everything here is
// text: the page never treats any of it as HTML.
import type { Cause, Finding, Report, Status, StepId } from '../check/run.ts';
import { recipesFor, type Recipe } from '../fix/recipes.ts';
import { detectEdge, detectIdp, detectSelfHosted, detectWordPress, type ProjectKind } from '../fix/stack.ts';
import { HOSTS, type HostId } from '../hosts.ts';
import { likelySide, shareableMarkdown } from '../share.ts';
import { STEPS, hiddenBlock, skipped, wordsFor, type Letter, type Words } from './words.ts';

export interface StepView {
  id: StepId;
  label: string;
  status: Status;
  /** For everyone. */
  plain: string;
  /** The exact words of the check. */
  summary: string;
  evidence: string[];
}

export interface Advice extends Words {
  /** What the check saw and why it matters, in its exact words. */
  saw: string;
  reason?: string;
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
  /** The causes of the problem and the warnings, to compare with the message the visitor saw. */
  causes: Cause[];
  /** What to do about the part this page cannot test. */
  next?: { title: string; text: string; letter?: Letter; command?: string };
  markdown: string;
}

export type Message =
  | { type: 'plan'; steps: { id: StepId; label: string }[] }
  | { type: 'step'; step: StepView }
  | { type: 'done'; result: Result }
  | { type: 'error'; title: string; text: string; command?: string };

const label = (id: StepId, host: HostId) => STEPS[id]?.label(HOSTS[host].short) ?? id;

export function plan(host: HostId, cloud: boolean): { id: StepId; label: string }[] {
  return (Object.keys(STEPS) as StepId[]).filter((id) => id !== 'network' || cloud).map((id) => ({ id, label: label(id, host) }));
}

const SDKS: ProjectKind[] = ['ts-v2', 'ts-v1', 'python-v2', 'python-v1', 'fastmcp'];

/** In these texts "the host" is the app. Next to "web host" that would confuse. */
function named(x: Recipe, host: HostId): Recipe {
  const name = (s: string) => s.replace(/\bthe host\b/g, HOSTS[host].short);
  return { ...x, title: name(x.title), steps: x.steps.map(name) };
}

function advice(f: Finding, r: Report): Advice {
  const stack = { edge: detectEdge(r.facts?.headers ?? {}), idp: detectIdp(r.facts?.issuer), projects: [], wordpress: detectWordPress(r.facts?.headers ?? {}, r.url), selfHosted: detectSelfHosted(r) };
  const recipes = recipesFor({ finding: f, report: r, stack });
  const known = new Set(recipes.map((x) => x.title));
  const perSdk = (stack.wordpress || stack.selfHosted ? [] : SDKS).flatMap((kind) => recipesFor({ finding: f, report: r, stack: { ...stack, projects: [{ kind, file: '' }] } })).filter((x) => !known.has(x.title));
  return {
    ...wordsFor(f, r, stack, recipes),
    saw: f.summary,
    reason: f.why,
    inferred: !!f.inferred,
    recipes: recipes.map((x) => named(x, r.host)),
    perSdk,
    links: [...(f.sources ?? []), ...(f.docs ?? [])],
  };
}

const PLAIN_STATUS: Record<Status, string> = {
  pass: 'This works.',
  fail: 'This is where the connection breaks. The answer above says what to do.',
  warn: 'This works, but it could be better. The answer above says how.',
  skip: 'This was not tested.',
  stop: 'The check stops here.',
  need: 'Nothing is broken here. The app needs something from you first. The answer above says what.',
};

export function stepView(f: Finding, host: HostId): StepView {
  const signIn = f.step === 'redirect' && f.status === 'stop';
  return {
    id: f.step,
    label: label(f.step, host),
    status: f.status,
    plain: signIn
      ? 'This page never signs in, so it stops here. The steps after this were not tested.'
      : f.status === 'pass'
        ? (STEPS[f.step]?.works ?? PLAIN_STATUS.pass)
        : f.status === 'skip'
          ? skipped(f, host)
          : PLAIN_STATUS[f.status],
    summary: signIn ? 'Stopped before registration and sign-in.' : f.summary,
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
  let problem = last;
  let warned = r.findings.filter((f) => f.status === 'warn');
  if (last.cause === 'resource-metadata') {
    // One fault, seen twice. When the site is closed to visitors, only the first sighting shows it.
    const first = warned.find((f) => f.cause === 'no-challenge');
    if (first && advice(first, r).recipes.some((x) => x.id === 'wp-rest-closed')) problem = first;
    warned = warned.filter((f) => f !== first);
  }
  const common = {
    verdict: r.verdict,
    warnings: warned.map((f) => advice(f, r)),
    causes: [...(r.verdict === 'fail' || r.verdict === 'needs-client-id' ? [problem] : []), ...warned].flatMap((f) => f.cause ?? []),
    markdown: shareableMarkdown([r]),
  };
  if (r.verdict === 'fail') {
    const lead = likelySide(r).side === 'network' ? 'Something between the internet and your MCP server is in the way.' : 'Your MCP server can be reached, but something about its setup is not right.';
    return { ...common, title: `${name} can't connect`, lead, problem: advice(problem, r) };
  }
  if (r.verdict === 'needs-client-id') {
    return {
      ...common,
      title: `${name} needs a client ID for this server`,
      lead: 'Nothing is broken up to here. Someone has to fill in a setting first.',
      problem: advice(problem, r),
      next: {
        title: `Then connect in ${name}`,
        text: `Remove the connection in ${name}, add it again with the client ID, and sign in. If you get an error message, paste it at the top of this page.`,
        command: command(entered, r.host, ` --client-id YOUR_CLIENT_ID --login${allowLocal ? ' --allow-local' : ''}`),
      },
    };
  }
  if (r.verdict === 'pass') {
    return { ...common, title: `${name} can connect`, lead: 'Every step worked from here.', next: { title: 'Does it still fail?', ...hiddenBlock(r) } };
  }
  if (!signIn) {
    return { ...common, title: 'No problem found so far', lead: 'The server uses an old way of connecting. It still works, but this page cannot test the rest of it. If you can, move to a newer version of the server.' };
  }
  return {
    ...common,
    title: 'No problem found before the sign-in',
    lead: `${name} can reach your server and find out how to sign in. This page never signs in, so it stops there.`,
    next: {
      title: `Now try it in ${name}`,
      text: `Connect in ${name} and sign in. If you get an error message, paste it at the top of this page to see what usually causes it.`,
      letter: hiddenBlock(r).letter,
      command: command(entered, r.host, ` --login${allowLocal ? ' --allow-local' : ''}`),
    },
  };
}
