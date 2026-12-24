// Which addresses a check may connect to when it runs for someone else: the
// web page fetches URLs that the tested server names, so a server could point
// it at the machine or network the page runs on.
import dns from 'node:dns';
import net, { type LookupFunction } from 'node:net';
import os from 'node:os';

// IANA special-purpose registries, and 168.63.129.16, a public address that is Azure's own host agent.
const RESERVED_V4 =
  '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4 168.63.129.16/32';
// Inside 2000::/3. 2001::/23 includes Teredo and 2002::/16 is 6to4: both wrap an IPv4 address.
const RESERVED_V6 = '2001::/23 2001:db8::/32 2002::/16 3fff::/20';

function list(ranges: string, family: 'ipv4' | 'ipv6'): net.BlockList {
  const l = new net.BlockList();
  for (const r of ranges.split(' ')) {
    const [address, prefix] = r.split('/');
    l.addSubnet(address, Number(prefix), family);
  }
  return l;
}

const reserved4 = list(RESERVED_V4, 'ipv4');
const reserved6 = list(RESERVED_V6, 'ipv6');
const global6 = list('2000::/3', 'ipv6');
// Forms that carry an ordinary IPv4 address in their last 32 bits: IPv4-mapped, and NAT64 on IPv6-only networks.
const wrapped4 = list('::ffff:0:0/96 64:ff9b::/96', 'ipv6');

/** The IPv4 address in the last 32 bits of an IPv6 address. */
function lastV4(ip: string): string {
  const groups = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split(':');
  const [hi, lo] = groups.slice(-2).map((g) => parseInt(g || '0', 16));
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

/** True for an address on the public internet that is not one of this machine's own. */
export function isPublicAddress(ip: string): boolean {
  if (Object.values(os.networkInterfaces()).some((all) => all?.some((a) => a.address === ip))) return false;
  if (net.isIPv4(ip)) return !reserved4.check(ip, 'ipv4');
  if (!net.isIPv6(ip) || ip.includes('%')) return false;
  if (wrapped4.check(ip, 'ipv6')) return isPublicAddress(lastV4(ip));
  return global6.check(ip, 'ipv6') && !reserved6.check(ip, 'ipv6');
}

export interface Guard {
  allow(address: string, port: number): boolean;
  /** The only ports to connect to. Leave out for any. */
  ports?: number[];
  resolve?: typeof dns.lookup;
}

export interface Refusal {
  code: 'NOT_PUBLIC' | 'PORT_REFUSED' | 'NOT_HTTP';
  message: string;
}

const NOT_PUBLIC: Refusal = { code: 'NOT_PUBLIC', message: 'the address is not on the public internet, so nothing was sent to it' };
const portOf = (u: URL) => Number(u.port) || (u.protocol === 'https:' ? 443 : 80);

/** What can be refused from the URL alone. An IP address in it must be checked here: Node never looks one up. */
export function refuseUrl(url: string, g: Guard): Refusal | undefined {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return { code: 'NOT_HTTP', message: 'not an http or https address, so nothing was sent to it' };
  const u = new URL(url);
  if (g.ports && !g.ports.includes(portOf(u))) return { code: 'PORT_REFUSED', message: `only ports ${g.ports.join(', ')} are checked, so nothing was sent to it` };
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !g.allow(host, portOf(u))) return NOT_PUBLIC;
  return undefined;
}

/** A DNS lookup for one connection. The socket connects to the addresses checked here, so a second answer cannot differ. */
export function guardedLookup(url: string, g: Guard): LookupFunction {
  const port = portOf(new URL(url));
  return (hostname, options, callback) => {
    (g.resolve ?? dns.lookup)(hostname, { ...options, all: true }, (err, found) => {
      if (err) return callback(err, '', 0);
      if (!found.length || !found.every((a) => g.allow(a.address, port))) return callback(Object.assign(new Error(NOT_PUBLIC.message), { code: NOT_PUBLIC.code }), '', 0);
      if (options.all) callback(null, found);
      else callback(null, found[0].address, found[0].family);
    });
  };
}

/** Would a request to this URL be refused right now? For a clear message up front; every request is still checked. */
export async function refusalFor(url: string, g: Guard): Promise<Refusal | undefined> {
  const refused = refuseUrl(url, g);
  const { hostname } = new URL(url);
  if (refused || net.isIP(hostname) || hostname.startsWith('[')) return refused;
  return new Promise((resolve) => guardedLookup(url, g)(hostname, { all: true }, (e) => resolve(e?.code === NOT_PUBLIC.code ? NOT_PUBLIC : undefined)));
}
