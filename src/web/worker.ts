// One check, in a thread of its own: whatever the tested server answers, the
// page can end the check at its time limit and keep serving others.
import { parentPort, workerData } from 'node:worker_threads';
import type { CloudOptions } from '../check/cloud.ts';
import { isPublicAddress, publicNames, refusalFor, refuseUrl, type Guard } from '../check/guard.ts';
import { guardRequests } from '../check/http.ts';
import { runCheck } from '../check/run.ts';
import { HOSTS, type HostId } from '../hosts.ts';
import { command, plan, resultView, stepView, type Message } from './view.ts';

export interface Job {
  url: string;
  host: HostId;
  cloud?: CloudOptions;
  allowLocal: boolean;
  /** Set on a page that strangers use. */
  forStrangers?: { ports: number[]; dns?: Parameters<typeof publicNames>[0] };
  timeoutMs: number;
}

/** Asks the page whether one more request to this destination is fine. It answers with the addresses that may be used, or ends the check. */
export interface Connect {
  type: 'connect';
  host: string;
  addresses: string[];
}

/** Tells the page which address a request went to. */
export interface Contacted {
  type: 'contacted';
  address: string;
}

/** Cut every string short: a server can put megabytes into a field that ends up in a finding. */
function clip<T>(v: T): T {
  if (typeof v === 'string') return (v.length > 2000 ? `${v.slice(0, 2000)}…` : v) as T;
  if (Array.isArray(v)) return v.map(clip) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x)])) as T;
  return v;
}

const job = workerData as Job;
const post = (m: Message | Connect | Contacted) => parentPort!.postMessage(m);
const strangers = job.forStrangers;
const guard: Guard = { allow: job.allowLocal ? () => true : isPublicAddress, ports: strangers?.ports };
if (strangers) {
  guard.resolve = publicNames(strangers.dns);
  const waiting: ((addresses: string[]) => void)[] = []; // answered in the order asked
  parentPort!.on('message', (addresses: string[]) => waiting.shift()!(addresses));
  guard.admit = (host, addresses) =>
    new Promise((r) => {
      waiting.push(r);
      post({ type: 'connect', host, addresses });
    });
  guard.contacted = (address) => post({ type: 'contacted', address });
}
guardRequests(guard);

// For strangers a private name must look like one that does not exist, so the check itself reports both.
const refused = strangers ? refuseUrl(job.url, guard) : await refusalFor(job.url, guard);
if (refused) {
  const name = HOSTS[job.host].short;
  post({
    type: 'error',
    title: refused.code === 'PORT_REFUSED' ? 'This page does not check that port' : 'This address is not on the public internet',
    text:
      refused.code === 'PORT_REFUSED'
        ? `It checks only ports ${strangers!.ports.join(', ')}. To check another one, run this in a terminal on a computer with Node.js 22.18 or later:`
        : `This page connects only to public addresses.${HOSTS[job.host].hosted ? ` So does ${name}, so it cannot connect until the server has a public one.` : ''} To check a server on your own computer or network, run this in a terminal there, with Node.js 22.18 or later:`,
    command: command(job.url, job.host, refused.code === 'PORT_REFUSED' ? '' : ' --allow-local'),
  });
} else {
  const steps = plan(job.host, !!job.cloud);
  post({ type: 'plan', steps });
  const report = await runCheck(job.url, {
    host: job.host,
    timeoutMs: job.timeoutMs,
    wakeMs: 25_000, // the page stops the whole check after a minute
    allowLocal: job.allowLocal,
    noRegister: true,
    cloud: job.cloud,
    onFinding: (f) => {
      if (steps.some((s) => s.id === f.step)) post({ type: 'step', step: stepView(clip(f), job.host) });
    },
  });
  post({ type: 'done', result: resultView(clip(report), job.url, job.allowLocal) });
}
