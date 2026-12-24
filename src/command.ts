// Commands people copy into a shell, or hand to a coding agent to run.
import type { HostId } from './hosts.ts';

/** An address as one shell word: it can hold characters that a shell acts on. */
export function shellWord(url: string): string {
  const s = url.replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  return /^[\w:/.~%-]+$/.test(s) ? s : `'${s.replace(/'/g, '%27')}'`;
}

export function command(url: string, host: HostId, flags = '', sub = ''): string {
  return `npx mcp-connect-check ${sub && `${sub} `}${shellWord(url)}${host === 'claude' ? '' : ` --host ${host}`}${flags}`;
}
