// One check, in a thread of its own: whatever the tested server answers, the
// page can end the check at its time limit and keep serving others.
import { parentPort, workerData } from 'node:worker_threads';
import type { CloudOptions } from '../check/cloud.ts';
import { isPublicAddress, refusalFor, type Guard } from '../check/guard.ts';
import { guardRequests } from '../check/http.ts';
import { runCheck } from '../check/run.ts';
import { HOSTS, type HostId } from '../hosts.ts';
import { command, plan, resultView, stepView, type Message } from './view.ts';

export interface Job {
  url: string;
  host: HostId;
  cloud?: CloudOptions;
  allowLocal: boolean;
  ports?: number[];
  timeoutMs: number;
}

/** Cut every string short: a server can put megabytes into a field that ends up in a finding. */
function clip<T>(v: T): T {
  if (typeof v === 'string') return (v.length > 2000 ? `${v.slice(0, 2000)}…` : v) as T;
  if (Array.isArray(v)) return v.map(clip) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x)])) as T;
  return v;
}

const job = workerData as Job;
const post = (m: Message) => parentPort!.postMessage(m);
const guard: Guard = { allow: job.allowLocal ? () => true : isPublicAddress, ports: job.ports };
guardRequests(guard);

const refused = await refusalFor(job.url, guard);
if (refused) {
  const name = HOSTS[job.host].short;
  post({
    type: 'error',
    title: refused.code === 'PORT_REFUSED' ? 'This page does not check that port' : 'This address is not on the public internet',
    text:
      refused.code === 'PORT_REFUSED'
        ? `It checks only ports ${job.ports!.join(', ')}. To check another one, run this in a terminal on a computer with Node.js 22.18 or later:`
        : `This page connects only to public addresses.${HOSTS[job.host].hosted ? ` So does ${name}, so it cannot connect until the server has a public one.` : ''} To check a server on your own computer or network, run this in a terminal there, with Node.js 22.18 or later:`,
    command: command(job.url, job.host, refused.code === 'PORT_REFUSED' ? '' : ' --allow-local'),
  });
} else {
  const steps = plan(job.host, !!job.cloud);
  post({ type: 'plan', steps });
  const report = await runCheck(job.url, {
    host: job.host,
    timeoutMs: job.timeoutMs,
    allowLocal: job.allowLocal,
    noRegister: true,
    cloud: job.cloud,
    onFinding: (f) => {
      if (steps.some((s) => s.id === f.step)) post({ type: 'step', step: stepView(clip(f), job.host) });
    },
  });
  post({ type: 'done', result: resultView(clip(report), job.url, job.allowLocal) });
}
