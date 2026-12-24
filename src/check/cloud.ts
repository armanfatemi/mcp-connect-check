// Ask Globalping (a public network of probes, globalping.io) whether the
// server answers connections from cloud networks. Claude's outbound range is
// announced by Google Cloud (claude-ai-mcp#1458), and some hosting providers
// drop that network. Only the hostname and port are sent.
import type { Finding } from './run.ts';
import { ANTHROPIC_EGRESS } from '../hosts.ts';
import { DOCS, SOURCES } from './sources.ts';

export interface CloudOptions {
  apiBase?: string;
  pollMs?: number;
  timeoutMs?: number;
  /** Do not ask, and give this reason instead. */
  skip?: string;
}

interface Row {
  probe: { tags?: string[] };
  result: { status: string; statusCode?: number | null };
}

const NOT_ANTHROPIC = "Probes run in the same cloud as Claude, not from Claude's own addresses, so a rule for those exact addresses would not show here.";

export const CLOUD_FIX = `Ask your hosting provider whether it filters Google Cloud (AS396982), and have it allow Anthropic's ranges ${ANTHROPIC_EGRESS}. Check the host firewall and any DDoS protection too.`;

interface Count {
  ok: number;
  all: number;
}
export type CloudReach = { google: Count; rest: Count; evidence: string[] } | { skipped: string };

/** How many probes get any HTTP answer, on Google Cloud and on other clouds. */
export async function cloudReach(url: URL, o: CloudOptions = {}): Promise<CloudReach> {
  const api = `${o.apiBase ?? 'https://api.globalping.io'}/v1/measurements`;
  const skip = (skipped: string) => ({ skipped });
  if (o.skip) return skip(o.skip);
  let rows: Row[];
  try {
    const res = await fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'http',
        target: url.hostname,
        locations: [
          { magic: 'gcp', limit: 5 },
          { magic: 'aws', limit: 3 },
          { magic: 'azure', limit: 2 },
        ],
        measurementOptions: {
          protocol: url.protocol === 'https:' ? 'HTTPS' : 'HTTP',
          port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
          request: { method: 'HEAD', path: '/' },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 429) return skip('Globalping limits free use per hour; try again later');
    if (res.status !== 202) return skip(`Globalping answered HTTP ${res.status}`);
    const { id } = (await res.json()) as { id: string };
    const deadline = Date.now() + (o.timeoutMs ?? 45_000);
    for (;;) {
      await new Promise((r) => setTimeout(r, o.pollMs ?? 1000));
      const m = (await (await fetch(`${api}/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15_000) })).json()) as { status: string; results: Row[] };
      if (m.status !== 'in-progress') {
        rows = m.results;
        break;
      }
      if (Date.now() > deadline) return skip('Globalping did not finish in time');
    }
  } catch (e) {
    return skip(`Globalping could not be used (${(e as Error).message})`);
  }

  const count = (google: boolean) => {
    const mine = rows.filter((r) => !!r.probe.tags?.includes('gcp') === google && (r.result.status === 'finished' || r.result.status === 'failed'));
    // Any HTTP status means the connection got through.
    return { ok: mine.filter((r) => r.result.status === 'finished' && !!r.result.statusCode).length, all: mine.length };
  };
  const g = count(true);
  const rest = count(false);
  const evidence = [`Connected from Google Cloud: ${g.ok} of ${g.all}. From other clouds: ${rest.ok} of ${rest.all}. (Globalping, HEAD / on ${url.hostname})`, NOT_ANTHROPIC];
  if (g.all === 0) return skip('no Google Cloud probe was available');
  return { google: g, rest, evidence };
}

export async function cloudFinding(url: URL, o: CloudOptions = {}): Promise<Finding> {
  const step = 'network' as const;
  const reach = await cloudReach(url, o);
  if ('skipped' in reach) return { step, status: 'skip', summary: `Not tested from other networks: ${reach.skipped}.` };
  const { google: g, rest, evidence } = reach;
  if (g.ok === g.all) return { step, status: 'pass', summary: `Reachable from Google Cloud, the network Claude connects from (${g.ok} of ${g.all} probes).`, evidence };

  const common = { step, cause: 'cloud-blocked' as const, hosts: ['claude' as const], sources: [SOURCES.cloudBlocked.url], docs: [DOCS.claudeIps], inferred: true, evidence, fix: CLOUD_FIX };
  if (g.ok > 0) {
    return { ...common, status: 'warn', summary: `Only ${g.ok} of ${g.all} Google Cloud probes could connect. Claude connects from that network, so it may fail some of the time.` };
  }
  if (rest.ok === 0) {
    return { ...common, status: 'fail', summary: 'The server answers from here, but not from any cloud network tested.', why: 'Hosted connectors come from cloud networks. Your access logs show nothing, because the connection is dropped before your web server sees it.' };
  }
  return {
    ...common,
    status: 'fail',
    summary: `The server does not answer connections from Google Cloud (0 of ${g.all}), but does from other clouds (${rest.ok} of ${rest.all}).`,
    why: "Claude's servers connect from Google Cloud's network. The connection is dropped before your web server sees it, so your access logs show no request at all.",
  };
}
