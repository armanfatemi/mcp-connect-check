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

/** The eight groups of an IPv6 address, without leading zeros. */
function groups6(ip: string): string[] {
  const [head, tail] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  return [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
}

/** The IPv4 address in the last 32 bits of an IPv6 address. */
function lastV4(ip: string): string {
  const [hi, lo] = groups6(ip).slice(-2).map((g) => parseInt(g, 16));
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

/** What a limit counts an address as: IPv4 as it is, IPv6 by its first 64 bits (or 48), since one customer has at least that many. */
export function networkOf(ip: string, bits: 64 | 48 = 64): string {
  if (!net.isIPv6(ip) || ip.includes('%')) return ip;
  if (wrapped4.check(ip, 'ipv6')) return lastV4(ip);
  return `${groups6(ip).slice(0, bits / 16).join(':')}::/${bits}`;
}

/**
 * This machine's own addresses, and the others in the same subnet: those may
 * trust it more than they trust the internet, even with public addresses.
 */
function inOwnNetwork(ip: string): boolean {
  const family = net.isIPv6(ip) ? 'ipv6' : 'ipv4';
  return Object.values(os.networkInterfaces()).some((all) =>
    all?.some((a) => {
      if (a.address === ip) return true;
      const prefix = Number(a.cidr?.split('/')[1]);
      // A /0 (some tunnels) says nothing about neighbours, and would refuse the whole internet.
      if (!prefix || a.family.toLowerCase() !== family) return false;
      const own = new net.BlockList();
      own.addSubnet(a.address, prefix, family);
      return own.check(ip, family);
    }),
  );
}

/** True for an address on the public internet that is not in this machine's own network. */
export function isPublicAddress(ip: string): boolean {
  if (net.isIP(ip) && !ip.includes('%') && inOwnNetwork(ip)) return false;
  if (net.isIPv6(ip) && !ip.includes('%') && wrapped4.check(ip, 'ipv6')) return isPublicAddress(lastV4(ip));
  return isGlobalAddress(ip);
}

/** The same, but the public addresses of this machine and its neighbours count too: people run the check next to their own server. */
export function isGlobalAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return !reserved4.check(ip, 'ipv4');
  if (!net.isIPv6(ip) || ip.includes('%')) return false;
  if (wrapped4.check(ip, 'ipv6')) return isGlobalAddress(lastV4(ip));
  return global6.check(ip, 'ipv6') && !reserved6.check(ip, 'ipv6');
}

export type Resolve = (hostname: string) => Promise<dns.LookupAddress[]>;

/** The system's resolver: it knows the hosts file and a VPN's names. It runs on 4 threads that the whole process shares. */
export const systemNames: Resolve = (hostname) => dns.promises.lookup(hostname, { all: true });

/**
 * Names for a page that strangers use. It asks DNS directly, without those
 * threads, so names with a slow DNS server cannot hold up other checks.
 *
 * Every failure looks the same and takes the same time. Otherwise a stranger
 * could learn which names exist in the internal DNS of the page's network.
 */
export function publicNames(o: { servers?: string[]; ms?: number } = {}): Resolve {
  return async (hostname) => {
    const resolver = new dns.promises.Resolver({ timeout: 1000, tries: 2 });
    if (o.servers) resolver.setServers(o.servers);
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((r) => (timer = setTimeout(() => (resolver.cancel(), r()), o.ms ?? 3000)));
    const ask = (family: 4 | 6) =>
      (family === 4 ? resolver.resolve4(hostname) : resolver.resolve6(hostname)).then(
        (all) => all.map((address) => ({ address, family })),
        () => [],
      );
    const found = (await Promise.all([ask(4), ask(6)])).flat();
    if (found.length && found.every((a) => isPublicAddress(a.address))) {
      clearTimeout(timer);
      return found.slice(0, 8); // a connection tries them all, so a long list would reach many machines
    }
    await deadline;
    throw Object.assign(new Error('no public address was found for this name, so nothing was sent to it'), { code: NO_PUBLIC_ADDRESS });
  };
}
export const NO_PUBLIC_ADDRESS = 'NO_PUBLIC_ADDRESS';

export interface Guard {
  allow(address: string, port: number): boolean;
  /** The only ports to connect to. Leave out for any. */
  ports?: number[];
  resolve?: Resolve;
  /** Says why an address is refused, in place of the usual text. */
  explain?(host: string, addresses: string[]): string;
  /** Called before each request, once its addresses are allowed. The request waits for it, and uses only the addresses it gives back, if any. */
  admit?(host: string, addresses: string[]): Promise<string[] | void>;
  /** Called for each address that a request really goes to. */
  contacted?(address: string): void;
}

export interface Refusal {
  code: 'NOT_PUBLIC' | 'PORT_REFUSED' | 'NOT_HTTP';
  message: string;
}

const NOT_PUBLIC: Refusal = { code: 'NOT_PUBLIC', message: 'the address is not on the public internet, or is in the same network as this page, so nothing was sent to it' };
const notPublic = (g: Guard, host: string, addresses: string[]): Refusal => ({ ...NOT_PUBLIC, message: g.explain?.(host, addresses) ?? NOT_PUBLIC.message });
const portOf = (u: URL) => Number(u.port) || (u.protocol === 'https:' ? 443 : 80);

/** What can be refused from the URL alone. An IP address in it must be checked here: Node never looks one up. */
export function refuseUrl(url: string, g: Guard): Refusal | undefined {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return { code: 'NOT_HTTP', message: 'not an http or https address, so nothing was sent to it' };
  const u = new URL(url);
  if (g.ports && !g.ports.includes(portOf(u))) return { code: 'PORT_REFUSED', message: `only ports ${g.ports.join(', ')} are checked, so nothing was sent to it` };
  const ip = literalIp(url);
  if (ip && !g.allow(ip, portOf(u))) return notPublic(g, ip, [ip]);
  return undefined;
}

/** The IP address written in a URL, if it has one in place of a name. */
export function literalIp(url: string): string | undefined {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  return net.isIP(host) ? host : undefined;
}

/** A DNS lookup for one connection. The socket connects to the addresses checked here, so a second answer cannot differ. */
export function guardedLookup(url: string, g: Guard): LookupFunction {
  const port = portOf(new URL(url));
  return (hostname, options, callback) => {
    const checked = async () => {
      const found = await (g.resolve ?? systemNames)(hostname);
      if (!found.length || !found.every((a) => g.allow(a.address, port))) {
        const { code, message } = notPublic(g, hostname, found.map((a) => a.address));
        throw Object.assign(new Error(message), { code });
      }
      const admitted = await g.admit?.(hostname, found.map((a) => a.address));
      return admitted ? found.filter((a) => admitted.includes(a.address)) : found;
    };
    // On the next tick, when the request has its socket and can see which address it tries.
    checked().then(
      (found) => process.nextTick(() => (options.all ? callback(null, found) : callback(null, found[0].address, found[0].family))),
      (err) => process.nextTick(() => callback(err, '', 0)),
    );
  };
}

/** Would a request to this URL be refused right now? For a clear message up front; every request is still checked. */
export async function refusalFor(url: string, g: Guard): Promise<Refusal | undefined> {
  const refused = refuseUrl(url, g);
  if (refused || literalIp(url)) return refused;
  const { hostname } = new URL(url);
  return new Promise((resolve) => guardedLookup(url, g)(hostname, { all: true }, (e) => resolve(e?.code === NOT_PUBLIC.code ? { ...NOT_PUBLIC, message: e.message } : undefined)));
}

/** A VPN app that answers DNS itself gives names made-up addresses from here, and passes the traffic on to the real ones. */
const madeUp = (ip: string) => /^198\.1[89]\./.test(ip);

export interface Network {
  resolve?: Resolve;
  isPublic?(address: string, port: number): boolean;
}

/**
 * Which addresses a check at the command line may connect to. A server on the
 * internet must not send it to the machine or network it runs on, so nothing
 * such a server names may be private. For a server that is private itself,
 * its sign-in server may be too.
 *
 * The entered address is looked up once to tell which of these it is, and is
 * held to the answer: a name that looked private cannot become public later,
 * and with it lift the rule for everything else.
 */
export function networkRules(entered: URL, o: Network & { waitMs: number; refused(host: string, addresses: string[]): void }): (url: string) => Promise<Guard | undefined> {
  const { resolve = systemNames, isPublic = (ip) => isGlobalAddress(ip) || madeUp(ip) } = o;
  /** A name with both kinds is used through those that are allowed. */
  const guard = (allow: Guard['allow'], port: number, explain: (host: string, addresses: string[]) => string): Guard => ({
    allow,
    resolve: async (name) => {
      const all = await resolve(name);
      const allowed = all.filter((a) => allow(a.address, port));
      return allowed.length ? allowed : all;
    },
    explain,
  });
  const lookUp = async (): Promise<'public' | 'private' | 'typed'> => {
    const ip = literalIp(entered.href);
    const port = portOf(entered);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<[]>((r) => (timer = setTimeout(r, o.waitMs, [])));
    const found = ip ? [{ address: ip }] : await Promise.race([resolve(entered.hostname).catch(() => []), late]);
    clearTimeout(timer);
    if (!found.length || found.some((a) => isPublic(a.address, port))) return 'public';
    return ip || /(^|\.)localhost$/.test(entered.hostname) ? 'typed' : 'private';
  };
  let kind: ReturnType<typeof lookUp> | undefined;
  return async (url) => {
    const is = await (kind ??= lookUp());
    if (is === 'typed' || !URL.canParse(url)) return undefined;
    const u = new URL(url);
    if (is === 'private') {
      if (u.hostname !== entered.hostname) return undefined;
      return guard((ip, port) => !isPublic(ip, port), portOf(u), (host) => `${host} led to a private address first and now leads to a public one, so nothing was sent to it`);
    }
    // Its certificate proves that this is still the same server.
    if (u.protocol === 'https:' && u.origin === entered.origin) return undefined;
    return guard(isPublic, portOf(u), (host, addresses) => {
      if (host !== addresses[0]) o.refused(host, addresses);
      return `${host}${host === addresses[0] ? ' is' : ` leads to ${addresses.join(', ')}, which is`} not a public address, so nothing was sent to it`;
    });
  };
}
