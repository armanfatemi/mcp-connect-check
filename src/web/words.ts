// What a check found, for someone who runs a site and does not know the terms.
// The CLI keeps the exact words of src/check/run.ts and src/fix/recipes.ts; the
// page shows those one level deeper.
import type { Cause, Finding, Report, StepId } from '../check/run.ts';
import type { Recipe } from '../fix/recipes.ts';
import type { Stack } from '../fix/stack.ts';
import { ANTHROPIC_EGRESS, HOSTS, type HostId } from '../hosts.ts';
import { shareableText } from '../share.ts';

/** A message to send to someone else. */
export interface Letter {
  to: string;
  text: string;
}

export interface Words {
  title: string;
  why: string;
  /** Who has to do it. */
  who: string;
  steps: string[];
  /** The address to enter in the app instead. */
  enter?: string;
  letter?: Letter;
}

/** The step names, and what it means that a step worked. */
export const STEPS: Partial<Record<StepId, { label: (n: string) => string; works: string }>> = {
  reach: { label: () => 'Find your server', works: 'The address leads to a server, and the server answers.' },
  network: { label: (n) => `Reach it from the network ${n} uses`, works: "The server also answers Google's network, where Claude connects from." },
  firewall: { label: () => 'Get past the firewall', works: 'No firewall turns the app away because of its name.' },
  transport: { label: () => 'Get an answer from the MCP server', works: 'There is an MCP server at this address.' },
  'auth.challenge': { label: () => 'Be asked to sign in', works: 'The server asks for a sign-in and says where to find out more.' },
  'auth.resource': { label: () => 'Find out where to sign in', works: 'The server names its sign-in service.' },
  'auth.server': { label: () => 'Read how the sign-in works', works: 'The sign-in service explains how to use it.' },
  register: { label: (n) => `Introduce ${n} to the sign-in service`, works: 'The sign-in service accepts new apps.' },
  redirect: { label: () => 'Sign in', works: 'Signing in works.' },
  initialize: { label: () => 'Start the conversation', works: 'The app and the server understand each other.' },
  'tools.list': { label: () => 'Ask for the list of tools', works: 'The server says which tools it has.' },
  capabilities: { label: () => 'Try the other features it offers', works: 'Everything the server says it offers gives an answer.' },
};

/** Why a step was passed over. */
export function skipped(f: Finding, host: HostId): string {
  if (f.summary === 'No sign-in required.') return 'This server needs no sign-in.';
  if (f.step === 'firewall') return `${HOSTS[host].short} connects from your own computer, so there is nothing to test here.`;
  if (f.step === 'network') return "The test from Google's network could not be done this time.";
  return 'This was not tested.';
}

interface Context {
  f: Finding;
  /** The app's name. */
  n: string;
  id: HostId;
  /** The server's hostname, its whole address, and the folder where sign-in starts. */
  host: string;
  url: string;
  wellKnown: string;
  wp: boolean;
  edge: Stack['edge'];
  recipe?: Recipe['id'];
  /** Where the sign-in service sends people back to. */
  callback: string;
}

type Draft = Omit<Words, 'who' | 'letter'> & { who: keyof typeof WHO; /** What to ask the web host or the developer. */ ask?: string };

const WHO = {
  you: () => 'You can do this yourself.',
  wordpress: () => 'You can do this yourself, in WordPress.',
  host: () => 'Your web host has to do this, or whoever runs the server.',
  firewall: (c: Context) =>
    c.edge === 'cloudflare'
      ? 'You can do this yourself if you have the Cloudflare account of this site. If not, your web host has to do it.'
      : c.edge === 'vercel'
        ? 'Whoever has the Vercel account of this site has to do this.'
        : 'Your web host has to do this, or you, if you set up the firewall yourself.',
  developer: (c: Context) => (c.wp ? 'The developer of your MCP plugin has to fix this.' : 'Whoever built the MCP server has to fix this.'),
  signIn: () => 'Whoever runs the sign-in service has to do this.',
};
const toHost = (who: Draft['who']) => who === 'host' || who === 'firewall' || who === 'wordpress' || who === 'you';

/** Please let the app in: which addresses, and for whom. */
function letIn(c: Context): string {
  const from = c.id === 'claude' ? ` It is enough to allow the addresses of Anthropic, the company behind Claude: ${ANTHROPIC_EGRESS}.` : HOSTS[c.id].egressUrl ? ` It is enough to allow the addresses that OpenAI, the company behind ChatGPT, lists at ${HOSTS[c.id].egressUrl}` : '';
  const what = blockedElsewhere(c.f, c.host) ?? `${c.url} and everything under ${c.wellKnown}`;
  const signIn = c.f.step === 'auth.server' && !blockedElsewhere(c.f, c.host) ? ', and to the addresses for sign-in on the same site,' : '';
  return `Please let its requests to ${what}${signIn} through.${from}`;
}

/** The block can be at a sign-in service on another host. */
function blockedElsewhere(f: Finding, host: string): string | undefined {
  const other = /in front of ([^\s"]+) blocks/.exec(f.summary)?.[1] ?? /^GET https?:\/\/([^/\s]+)\S* is answered/.exec(f.summary)?.[1];
  return other && other.replace(/:\d+$/, '') !== host ? `https://${other}/` : undefined;
}

function filterSteps(c: Context, what: string): string[] {
  const elsewhere = blockedElsewhere(c.f, c.host);
  if (elsewhere) return [`The block is not on your site but at its sign-in service, ${elsewhere}. Send the message below to whoever runs that.`];
  if (c.edge === 'cloudflare') return [`This site uses Cloudflare. If you have the account, the exact settings are below, under "The exact change".`, 'If you have no Cloudflare account, your web host does. Send them the message below.'];
  if (c.edge === 'vercel') return ['The exact settings are below, under "The exact change".'];
  return [`Did you install a security ${c.wp ? 'plugin, such as Wordfence,' : 'service'} yourself? Look there first for blocked requests, and allow ${c.n}.`, `If not, ${what} belongs to your web host. Send them the message below.`];
}

/** The text between quotes that follows `before` in a finding. */
function quoted(before: RegExp, text: string): string {
  const m = new RegExp(`${before.source}("(?:[^"\\\\]|\\\\.)*")`).exec(text);
  try {
    return m ? String(JSON.parse(m[1])) : '';
  } catch {
    return '';
  }
}

const copyAddress = (c: Context) => (c.wp ? 'Open the settings of the MCP plugin, and copy the address from there. Every character counts.' : 'Look up the exact address in the settings or the instructions of your MCP server. It often ends in /mcp. On a WordPress site, the settings of the MCP plugin show it.');
const updatePlugin = (c: Context) => (c.wp ? 'In WordPress, open Plugins and update the MCP plugin. A newer version may have solved it.' : 'If you did not build it yourself, look for a newer version.');
const sendDeveloper = (c: Context) => `If that does not help, send the message below to ${c.wp ? 'the developer of the plugin' : 'whoever built it'}.`;
const developer = (c: Context): Pick<Draft, 'who' | 'steps'> => ({ who: 'developer', steps: [updatePlugin(c), sendDeveloper(c)] });

/** The check found the MCP server at another address. */
const elsewhere = (c: Context, title: string): Draft => ({
  title,
  why: `But there is one close by. ${c.n} needs the exact address, and does not look for it.`,
  who: 'you',
  steps: [`Enter this address in ${c.n} instead, if you recognise it as yours:`],
  enter: c.f.endpoint,
});

const DRAFTS: Partial<Record<Cause, (c: Context) => Draft>> = {
  https: (c) => ({
    title: 'The address does not start with https.',
    why: `${c.n} connects only to addresses that start with https://. Those are encrypted, so nobody on the way can read along.`,
    who: 'you',
    steps: [`Open https://${c.host}/ in your browser.`, `If it opens without a warning, enter the address in ${c.n} again, with https:// in front.`, 'If you get a warning, your site has no certificate yet. Most web hosts turn one on for free: send them the message below.'],
    ask: `Please turn on HTTPS for ${c.host}, with a certificate that browsers trust. ${c.n} cannot connect to my site without it.`,
  }),
  dns: (c) => {
    if (/no IPv4/.test(c.f.summary)) {
      return {
        title: 'Claude cannot use the kind of internet address your server has.',
        why: `There are two kinds of internet address, IPv4 and the newer IPv6. ${c.host} has only the newer kind, and Claude can use only the older one.`,
        who: 'host',
        steps: ['Send your web host the message below.'],
        ask: `Please give ${c.host} an IPv4 address too (an A record in DNS). It has only an IPv6 address now, and Claude cannot use that.`,
      };
    }
    if (/^DNS lookup|^No public address/.test(c.f.summary)) {
      const hidden = c.f.summary.startsWith('No public');
      return {
        title: hidden ? `The name ${c.host} does not lead to a public server.` : `There is no server with the name ${c.host}.`,
        why: `The internet has a kind of phone book for names, called DNS. This name is not in it, or the phone book did not answer.${hidden ? ' It is also possible that the name works only inside a private network.' : ''}`,
        who: 'you',
        steps: ['Look for a typing mistake in the address.', `Open https://${c.host}/ in your browser. If that does not work either, the name is not set up yet. A new name can take a day or two.`, 'If the name should work, send the message below to your web host, or to the company where you bought the name.'],
        ask: `The name ${c.host} cannot be found on the internet. Please check its DNS settings: it needs a public A record with the address of the server.`,
      };
    }
    return {
      title: 'This address works only inside a private network.',
      why: `Your own devices may be able to open ${c.f.address ?? c.host}, but ${c.n} connects from the internet and cannot.`,
      who: 'host',
      steps: ['The server needs an address that everyone on the internet can reach.', 'Ask whoever set up the server or your network. You can send them the message below.'],
      ask: `${c.host} leads to a private address, so ${c.n} cannot reach it from the internet. Please give the server a public address, for example through a hosting service or a tunnel, and check what public DNS answers for this name.`,
    };
  },
  tls: (c) => ({
    title: 'The security certificate is not valid.',
    why: `A certificate proves that a site is really the one it says it is. The one for ${c.host} has expired, is incomplete, or belongs to another name. ${c.n} then refuses to connect. A browser is sometimes less strict.`,
    who: 'host',
    steps: ["In your web host's control panel, look for SSL or HTTPS, and renew the certificate there.", 'If you find nothing there, send your web host the message below.'],
    ask: `Please repair the HTTPS certificate of ${c.host}. It has to be valid, cover this name, and be installed with its full chain (the certificate and the intermediates).`,
  }),
  asleep: (c) => ({
    title: 'The server was asleep, and took long to wake up.',
    why: `Free hosting plans stop a site that nobody visits, and start it again at the next visit. ${c.n} may give up before the server is awake.`,
    who: 'you',
    steps: [`For now: open https://${c.host}/ in your browser, wait until something appears, and connect in ${c.n} right after.`, 'To solve it for good, choose a plan at your web host that does not put the site to sleep.'],
  }),
  unreachable: (c) => {
    const { summary } = c.f;
    if (/answers at \/, but not|the gateway in front of it/.test(summary)) {
      return {
        title: 'Your site works, but its MCP server does not answer.',
        why: 'Something at this address does respond. Only the part behind this address stays silent, so that part is probably stopped or stuck.',
        who: 'host',
        steps: [c.wp ? 'In WordPress, open Plugins, and turn the MCP plugin off and on again.' : 'Restart the MCP server, if you can.', 'If that does not help, send your web host the message below.'],
        ask: `Requests to ${c.url} get no answer from the MCP server, although ${c.host} can be reached. Please check that the program behind that address is running and that the web server passes requests on to it. The error log of the web server should say more.`,
      };
    }
    if (/does answer Google Cloud/.test(summary)) {
      return {
        title: 'The server answers others, but not this page.',
        why: `It does answer Google's network, where Claude connects from. So Claude may be able to connect, but this page cannot test the rest.`,
        who: 'you',
        steps: ['Wait an hour and check again. A firewall may block this page for a while after many requests.', 'If it stays like this, ask your web host whether the firewall blocks some visitors. You can send them the message below.'],
        ask: `The site ${c.host} answers some networks and not others. Please check whether the firewall blocks visitors by their address.`,
      };
    }
    return {
      title: /answers some networks only/.test(summary) ? 'The server answers only some visitors.' : 'The server did not answer.',
      why: 'It may be down, asleep, overloaded, or closed to visitors from outside.',
      who: 'host',
      steps: [`Open https://${c.host}/ in your browser. On some free plans a site falls asleep, and the first visit wakes it up. Then check again.`, 'If your site does not open, or this keeps happening, send your web host the message below.'],
      ask: `${c.url} does not answer. Please check that the server is running and that its firewall lets visitors in on the standard HTTPS port, 443.`,
    };
  },
  port: (c) => {
    const at = c.f.address && URL.canParse(c.f.address) ? new URL(c.f.address) : undefined;
    const own = !at || at.hostname === c.host;
    return {
      title: `Claude cannot use an address with :${at?.port || 'a number'} in it.`,
      why: `The number is a port, a sort of side door. Claude always uses the main door, port 443, which needs no number in the address. Other apps may still work.${own ? '' : ` This is about the sign-in service, ${at.hostname}.`}`,
      who: 'host',
      steps: ['Send the message below to your web host, or to whoever set up the server.', `When that is done, enter the address in Claude again, without :${at?.port || 'the number'}.`],
      ask: `Claude connects only on port 443, but ${at?.origin ?? c.url} uses port ${at?.port ?? 'another one'}. Please make the same service available at https://${at?.hostname ?? c.host}/ on port 443, for example through the web server that already runs there, and take the port out of any address in its settings.`,
    };
  },
  'quick-tunnel': () => ({
    title: 'Claude sometimes fails with temporary trycloudflare.com addresses.',
    why: 'These addresses are meant for short tests. In several reports the connection broke off after sign-in. One of those servers worked at once under its own name.',
    who: 'you',
    steps: ['Give the server an address under a domain name of your own. In Cloudflare this is called a named tunnel.'],
  }),
  'url-redirect': (c) => {
    if (c.f.endpoint) return elsewhere(c, 'The address sends visitors on, and there is no MCP server at it.');
    const text = `${c.f.summary}\n${c.f.fix ?? ''}`;
    const to = /really answers on \((\S+)\), not/.exec(text)?.[1] ?? /redirects \(\d+\) to (\S+) on the same host/.exec(text)?.[1];
    const target = to && URL.canParse(to, c.url) ? new URL(to, c.url) : undefined;
    const enter = target?.protocol === 'https:' || target?.hostname === c.host ? target.href : undefined;
    return {
      title: 'The address sends visitors on to another address.',
      why: 'A browser follows along without a word. An app can lose its request, or its sign-in, on the way.',
      who: 'you',
      steps: enter ? [`Enter this address in ${c.n} instead, if you recognise it as yours:`] : [copyAddress(c), `Enter that address here to check it, and then in ${c.n}.`],
      enter,
    };
  },
  'redirect-to-http': (c) => ({
    title: 'The address sends visitors on to one without encryption.',
    why: `You entered an address with https, but the server sends ${c.n} on to one with http. Others could read along there, so the sign-in must not go that way.`,
    who: 'host',
    steps: ['Look in the settings of your site or server for its own address. It has to start with https://.', 'If it already does, send the message below to your web host, or to whoever set up the server.'],
    ask: `${c.url} redirects to an address that starts with http instead of https. Please make every redirect there lead to https. If the server runs behind a proxy, the proxy has to tell it that visitors use https (X-Forwarded-Proto).`,
  }),
  'cloud-blocked': (c) => ({
    title: c.f.status === 'warn' ? "The server answers Google's network only some of the time." : "The server does not answer Google's network, where Claude connects from.",
    why: 'It does answer this page. Something blocks visitors from that network, and most often that is the protection against attacks at the web host.',
    who: 'host',
    steps: ['If you set up a firewall yourself, look there first.', 'If not, send your web host the message below.'],
    ask: `Connections to ${c.host} from Google Cloud (AS396982) are dropped before they reach my site. The same connections work from other networks. Claude connects from there. Please check your network filters and DDoS protection, and allow ${ANTHROPIC_EGRESS}.`,
  }),
  'ua-blocked': (c) => ({
    title: `A firewall turns ${c.n} away.`,
    why: `A firewall is a filter in front of a site. This one lets ordinary visitors in, but refuses requests that say they come from ${c.n}. Many firewalls treat AI apps this way. It has nothing to do with your password.`,
    who: 'firewall',
    steps: filterSteps(c, 'the firewall'),
    ask: `A firewall blocks ${c.n}, the app I use with my site. It is not a crawler: it acts only when I ask it to. ${letIn(c)}`,
  }),
  'bot-challenge': (c) => ({
    title: `A page that asks "are you human?" stops ${c.n}.`,
    why: `Something in front of the site asks visitors to prove that they are human, with a CAPTCHA or a short waiting page. ${c.n} is a program and cannot do that. You may never see that page yourself, because it remembers visitors who passed.`,
    who: c.f.challenge === 'litespeed' ? 'host' : 'firewall',
    steps:
      c.f.challenge === 'litespeed' && !blockedElsewhere(c.f, c.host)
        ? ['The page comes from LiteSpeed, the web server of your web host. It is a setting of the whole server, so you cannot turn it off in WordPress or in a file on your site.', 'Send your web host the message below.']
        : filterSteps({ ...c, edge: c.f.challenge === 'cloudflare' ? 'cloudflare' : c.edge }, 'this check'),
    ask:
      c.f.challenge === 'litespeed'
        ? `LiteSpeed shows its CAPTCHA to ${c.n}, the app I use with ${c.host}. A program cannot solve it. ${c.id === 'claude' ? `Please add these addresses to the server's Allowed List as trusted, with the T at the end: ${ANTHROPIC_EGRESS.split(' and ').map((r) => `${r}T`).join(', ')}` : 'Please turn CAPTCHA protection off for this site.'}`
        : `A check for humans (a CAPTCHA or challenge page) stops ${c.n}, the app I use with my site. A program cannot pass it. ${letIn(c)}`,
  }),
  blocked: (c) => ({
    title: 'The server refuses every visitor.',
    why: 'It turned this page away before it even asked for a sign-in. A firewall, or a limit on the number of visits, usually does that.',
    who: 'firewall',
    steps: ['Wait ten minutes and check again, in case it is a limit on visits.', ...filterSteps(c, 'the firewall')],
    ask: `Requests from ${c.n} and from other programs to my site are refused. ${letIn(c)}`,
  }),
  'host-check': (c) => ({
    title: 'The server does not accept its own public name.',
    why: `The MCP server answers only to names on its list, and ${c.host} is not on it. That is a safety setting. It often shows up when a server moves from someone's computer to the internet.`,
    ...developer(c),
    ask: `The MCP server refuses requests for its public name, ${c.host}. Please add this name to the allowed hosts in the server's settings (the protection against DNS rebinding in the MCP SDK).`,
  }),
  'modern-only': (c) => ({
    title: `The server only accepts a newer version of MCP than ${c.n} uses.`,
    why: `MCP is the language that ${c.n} and the server speak. It has several versions, and these two have none in common.`,
    ...developer(c),
    ask: `The MCP server accepts only the newest version of the protocol. ${c.n} starts with an older one (${HOSTS[c.id].protocolVersion}). Please support both.`,
  }),
  'modern-broken': (c) => ({
    title: 'The server says it speaks the newest version of MCP, but it does not manage to.',
    why: `MCP is the language that ${c.n} and the server speak. ${c.n} believes the server and uses the newest version, and then ${c.f.status === 'warn' ? 'may get stuck' : 'gets stuck'}.`,
    ...developer(c),
    ask: 'The MCP server announces the protocol version 2026-07-28 in its answer to server/discover, but does not work with it. Please update the MCP SDK, or name only the versions that work.',
  }),
  'discover-spoils': (c) => ({
    title: `The server turns down ${c.n}'s first question, and then its next message too.`,
    why: `${c.n} first asks whether the server knows the newest version of MCP. A "no" is fine, but this server then stumbles over the message that follows.${c.f.status === 'warn' ? ` ${c.n} may be able to deal with that.` : ''}`,
    ...developer(c),
    ask: 'When the MCP server refuses server/discover, the next request on the same connection fails too. Please read the whole request body before you answer with an error, or close the connection after it. A proxy in front of the server can also cause this.',
  }),
  'discover-slow': (c) => ({
    title: `The server leaves ${c.n}'s first question without an answer.`,
    why: `${c.n} first asks whether the server knows the newest version of MCP. It waits for a while and then goes on, so connecting works but takes longer.`,
    ...developer(c),
    ask: 'The MCP server never answers server/discover. Please answer methods it does not know at once, with the JSON-RPC error -32601 (Method not found).',
  }),
  'initialize-error': (c) => ({
    title: `The server refuses ${c.n}'s first message.`,
    why: 'There is an MCP server at this address, but it answers the very first message with an error.',
    ...developer(c),
    ask: `The MCP server answers the first message of ${c.n} (initialize) with an error. Please make it accept that message.`,
  }),
  'reply-unreadable': (c) => ({
    title: `The server answers, but ${c.n} cannot read the answer.`,
    why: 'The answer is empty, incomplete or in the wrong form. The MCP server can cause that, or a program between it and the internet that holds the answer back.',
    ...developer(c),
    ask: 'The MCP server answers "200 OK" to the first message (initialize), but without an answer that can be read. Please return the full JSON-RPC result as application/json or text/event-stream, and check that no proxy holds it back.',
  }),
  'legacy-sse': (c) => {
    if (c.f.endpoint) return elsewhere(c, `This address uses an old way of connecting that ${c.n} does not try here.`);
    const works = c.f.status === 'warn';
    return {
      title: works ? 'The server uses an old way of connecting.' : `The server uses an old way of connecting that ${c.n} does not try here.`,
      why: `The way apps and MCP servers connect was replaced in 2025. This server still uses the old one.${works ? ` ${c.n} can still use it. Newer apps cannot.` : ''}`,
      ...developer(c),
      steps: [updatePlugin(c), ...(c.id === 'claude' && !works ? ['If the server also has an address that ends in /sse, enter that one in Claude for now.'] : []), sendDeveloper(c)],
      ask: `The MCP server offers only the old HTTP+SSE transport. ${works ? 'Newer apps need' : `${c.n} needs`} Streamable HTTP at this address. Please add it.`,
    };
  },
  'sse-endpoint': (c) => ({
    title: `The server sends ${c.n} on to an address that does not work.`,
    why: `The server first tells ${c.n} where to send its messages. That second address is wrong, or something in front of the server does not let the messages through.`,
    ...developer(c),
    ask: `The event stream of the MCP server opens, but the address it names for messages does not work from outside. It has to be on https://${c.host}, and the proxy in front has to pass it on. Moving to Streamable HTTP solves this too.`,
  }),
  'not-mcp': (c) => {
    if (c.f.endpoint) return elsewhere(c, 'There is no MCP server at this exact address.');
    const status = /got HTTP (5\d\d)/.exec(c.f.summary)?.[1];
    if (status) {
      return {
        title: 'The server answers with an error of its own.',
        why: `It says "HTTP ${status}". That means that something broke on the server, or that the program behind the address is not running.`,
        who: 'host',
        steps: ['Wait a few minutes and check again.', c.wp ? 'If it stays, turn the MCP plugin off and on again under Plugins in WordPress.' : 'If it stays, restart the MCP server, if you can.', 'If that does not help, send your web host the message below.'],
        ask: `Requests to ${c.url} get HTTP ${status}. Please look in the error log for the reason, and check that the program behind that address is running.`,
      };
    }
    const copy = copyAddress(c);
    return {
      title: 'There is no MCP server at this exact address.',
      why: 'The site answers, but with something else: an ordinary web page, or "not found".',
      who: c.wp ? 'wordpress' : 'you',
      steps: c.wp
        ? [
            'Open Plugins, and check that the MCP plugin is active. Some also have a switch for the MCP server in their own settings.',
            copy,
            ...(c.recipe === 'wp-permalinks' ? ['If the address is right, open Settings > Permalinks, choose anything except Plain, and press Save Changes. With Plain, addresses like this one do not work.'] : []),
          ]
        : [copy, `Enter that address here to check it, and then in ${c.n}.`],
    };
  },
  'no-challenge': (c) => {
    if (c.recipe === 'wp-rest-closed') return restClosed(c);
    return {
      title: 'The server asks for a sign-in, but does not say where.',
      why: `Apps then have to guess where to sign in, and some guess wrong. ${c.n} may still find it.`,
      ...developer(c),
      ask: 'The MCP server answers 401 without saying where its sign-in information is. Please add a WWW-Authenticate header: Bearer, with resource_metadata set to the address of the protected resource metadata (RFC 9728).',
    };
  },
  'resource-metadata': (c) => {
    if (c.recipe === 'wp-well-known') return wellKnownClosed(c);
    if (c.recipe === 'wp-no-sign-in') {
      return {
        title: `Your MCP plugin gives ${c.n} no way to sign in.`,
        why: `The plugin wants to know who is asking, and that is good. But ${c.n} needs a sign-in page for that, of a kind called OAuth, and this plugin does not offer one here.`,
        who: 'wordpress',
        steps: [
          'Open the settings of the MCP plugin, and look for OAuth or sign-in. If it has that setting, turn it on.',
          'Update the plugin. A newer version may have it.',
          'If it has no such setting, you need a plugin that adds it. Agent Connector for WP does that for the official MCP Adapter. Or ask the developer, with the message below.',
        ],
        ask: `I would like to use your plugin with ${c.n}, which signs in with OAuth. My site has no OAuth information for ${c.url}. Does your plugin support this, and how do I turn it on?`,
      };
    }
    if (c.f.status === 'warn') {
      return {
        title: 'The server explains its sign-in in an older way.',
        why: `${c.n} still understands it. A stricter app may stop here.`,
        ...developer(c),
        ask: 'The MCP server has no protected resource metadata (RFC 9728). Apps fall back to an older way to find the sign-in. Please add it, and point to it from the 401 answer.',
      };
    }
    return {
      title: 'The server does not say where to sign in.',
      why: `It asks for a sign-in, but the page that tells ${c.n} where to do that is missing or broken.`,
      ...developer(c),
      ask: 'The MCP server asks for a sign-in, but its protected resource metadata (RFC 9728) is missing or incomplete. Please publish it, with "resource" and "authorization_servers", and point to it from the 401 answer.',
    };
  },
  'resource-mismatch': (c) => {
    const says = quoted(/"resource" is /, c.f.summary);
    const same = URL.canParse(says) && new URL(says).hostname === c.host;
    const minor = c.f.status === 'warn';
    return {
      title: minor ? 'The server writes its own address a little differently.' : 'The server gives a different address for itself than the one you entered.',
      why: minor ? `It says ${says}. The difference is small, and ${c.n} probably connects anyway. Some sign-in services are stricter.` : `It says ${says || 'nothing'}. ${c.n} compares the two, so that nobody can lead it to a wrong server.`,
      who: 'developer',
      steps: [...(same && !minor ? [`Try the server's own version of the address in ${c.n}. It is shown below.`] : []), minor ? 'If you can connect, leave it as it is. If not, send the message below.' : same ? 'If that does not work, send the message below.' : 'Check that you entered the address of the right server. If you did, send the message below.'],
      enter: same && !minor ? says : undefined,
      ask: `The MCP server says that its address is ${says || '(empty)'}, but people enter ${c.url}. Please make "resource" in the protected resource metadata exactly the address that people enter.`,
    };
  },
  'server-metadata': (c) => {
    if (c.recipe === 'wp-well-known') return wellKnownClosed(c);
    return {
      title: 'The sign-in service does not explain how to use it.',
      why: `The server names a sign-in service, but the information that ${c.n} needs from it is missing or incomplete.`,
      ...developer(c),
      ask: 'The metadata of the authorization server (RFC 8414) is missing or incomplete. Please publish it where apps look for it, with whole addresses that start with https://.',
    };
  },
  'issuer-mismatch': (c) => ({
    title: 'The sign-in service goes by two different names.',
    why: c.f.status === 'warn' ? `The two names differ only by a slash at the end. ${c.n} probably accepts that, and a stricter app may not.` : 'The server uses one name for it, and the service itself another. Apps then stop, because it could be a trick to steal a sign-in.',
    ...developer(c),
    ask: 'The MCP server and its authorization server give different names for the issuer. Please make "authorization_servers" and "issuer" the same, character for character.',
  }),
  'issuer-origin': (c) => ({
    title: `${c.n} does not trust the sign-in page.`,
    why: 'The page is on another address than the sign-in service it belongs to, and nothing proves that they belong together.',
    ...developer(c),
    ask: `${c.n} refuses the sign-in because the authorization endpoint is on another origin than the issuer. Please return the iss parameter (RFC 9207) and set "authorization_response_iss_parameter_supported": true, or serve both on the same origin.`,
  }),
  scopes: (c) => ({
    title: `${c.n} may ask for too many permissions.`,
    why: `The server does not say which permissions it needs, so ${c.n} asks for every one that exists. Some sign-in services refuse that. If you can sign in, there is nothing to do.`,
    ...developer(c),
    ask: `The MCP server does not name the scopes it needs, so ${c.n} asks for every scope the authorization server lists. Please list the needed ones in "scopes_supported" in the protected resource metadata.`,
  }),
  'no-pkce': (c) => ({
    title: 'The sign-in service does not mention a safety feature.',
    why: `The feature protects a sign-in from being stolen on the way. It is called PKCE. ${c.f.status === 'warn' ? `${c.n} connects without the mention, and some other apps do not.` : `${c.n} refuses a service that does not say it has it.`}`,
    ...developer(c),
    ask: 'The metadata of the authorization server does not list S256 PKCE. Please support it, and add "code_challenge_methods_supported": ["S256"].',
  }),
  'no-registration': (c) => ({
    title: `The sign-in service does not know ${c.n}.`,
    why: `A sign-in service lets only known apps ask people to sign in. This one gives ${c.n} no way to introduce itself. It can be on purpose.`,
    who: 'developer',
    steps: [
      'Look for "client ID" in the instructions of the server. If you can get one there, enter it in ' + (c.id === 'claude' ? 'the settings of the connector in Claude.' : `${c.n}'s settings for this server.`),
      `If you find nothing, send the message below to ${c.wp ? 'the developer of the plugin' : 'whoever built the server'}.`,
    ],
    ask: `${c.n} cannot register with the sign-in service of the MCP server. Please turn on dynamic client registration or client ID metadata documents, or tell me which client ID to enter in ${c.n}.`,
  }),
  'needs-client-id': (c) => ({
    title: `The sign-in service has to know ${c.n} first.`,
    why: `A sign-in service lets only known apps ask people to sign in. At many services an app introduces itself. At this one a person has to do it, once: you add ${c.n} there and get a client ID, a kind of user name for the app.`,
    who: 'you',
    steps: [
      'Look for "client ID" in the instructions of the server. Some services give you one, and at others you create it in the settings for developers.',
      `When it asks for a callback or redirect address, enter ${c.callback}.`,
      `Enter the client ID in ${c.n}, ${HOSTS[c.id].typedClient?.where ?? 'in the settings for this server'}. If you also got a secret, it goes there too. Never send the secret to anyone.`,
      'If you cannot find out how, send the message below to whoever runs the server.',
    ],
    ask: `I would like to connect ${c.n} to your server, but it cannot register itself with the sign-in service. Please tell me which client ID to use, or how to create one. ${c.n} needs this callback address (redirect URI): ${c.callback}.`,
  }),
  'tools-hang': (c) => ({
    title: 'The server connects, but never lists its tools.',
    why: `Tools are what ${c.n} can do with your server. It asked which ones there are, and got no answer.`,
    ...developer(c),
    ask: 'The MCP server accepts the connection, but never answers tools/list. Please make it answer quickly and without depending on a session, and check that no proxy holds the answer back.',
  }),
  'tools-error': (c) => ({
    title: 'The server connects, but fails to list its tools.',
    why: `Tools are what ${c.n} can do with your server. It asked which ones there are, and got an error.`,
    ...developer(c),
    ask: 'The MCP server accepts the connection, but answers tools/list with an error. This is often a lost session. Please make it answer without one, or share sessions between all instances.',
  }),
  'tool-schema': (c) => ({
    title: 'One of the tools is described in a way that some apps do not accept.',
    why: 'Tools are what an app can do with your server. Some versions of some apps then show none of them, not even the good ones. If you see the tools, there is nothing to do.',
    ...developer(c),
    ask: 'A tool of the MCP server has an input schema that some apps refuse, and they may then drop all tools. Please give every inputSchema "type": "object" at the top level, and every array parameter "items".',
  }),
  'sign-in-forced': (c) => ({
    title: `${c.n} may ask you to sign in, although the server is open.`,
    why: `Another program at ${c.host} offers a sign-in. ${c.n} finds it, and thinks that it belongs to this server too. If you can connect, there is nothing to do.`,
    ...developer(c),
    ask: `The MCP server is open, but ${c.host} also offers a sign-in for something else, and ${c.n} then asks for it. Please turn on sign-in for the MCP server too, or give it a hostname of its own.`,
  }),
  capability: (c) => ({
    title: 'The server offers a feature that does not work.',
    why: c.f.status === 'warn' ? 'The tools work. A strict app may still see this as a fault.' : 'It says that it has the feature, and then gives an error when an app uses it. Some apps then give up on the whole server.',
    ...developer(c),
    ask: 'What the MCP server says it offers (its capabilities) and what it answers do not match. Please make every listed feature answer, or stop listing it.',
  }),
};

function restClosed(c: Context): Draft {
  return {
    title: `Your site is closed to ${c.n} before it can sign in.`,
    why: 'WordPress has a door for apps, called the REST API. Something on your site opens it only for people who are already signed in, and an app cannot sign in without going through it.',
    who: 'wordpress',
    steps: [
      'Open the settings of your security plugin, and look for "REST API". Allow the MCP plugin there. If it has no exceptions, you can turn the limit off, but that opens the door for every visitor.',
      'If you have no such plugin, someone added a line of code to your site for this. Send the message below to whoever built the site.',
    ],
    ask: `The WordPress REST API of ${c.host} is closed to visitors who are not signed in. This also stops ${c.n}, because its sign-in starts there. Please make an exception for the MCP plugin. The limit usually sits in a security plugin, or in code that uses rest_authentication_errors.`,
  };
}

function wellKnownClosed(c: Context): Draft {
  return {
    title: 'Your site hides the information about how to sign in.',
    why: `${c.n} looks for it in a folder on your site with the name .well-known. The site refuses to show that folder. Usually a rule that protects hidden files, whose names start with a dot, does that by accident.`,
    who: 'host',
    steps: ['If you have a security plugin, look there for a rule about hidden files or files that start with a dot, and allow .well-known.', 'If not, send your web host the message below. The exact change is below too.'],
    ask: `Requests to ${c.wellKnown} on my site get "403 Forbidden". Please let them reach WordPress. A rule that blocks files starting with a dot is probably the cause. It can stay, with an exception for /.well-known/.`,
  };
}

/** n8n and Home Assistant: the person who runs it can change it, and the recipe says where. */
function ownSetting(c: Context, title: string): Draft {
  return { title, why: `The program itself is fine. One of its settings, or the address you entered, keeps ${c.n} out.`, who: 'you', steps: ['Follow the exact change below. If someone else runs the program for you, send it to them.'] };
}

/** Findings that have no cause of their own. */
function other(c: Context): Draft {
  const { f } = c;
  if (f.status === 'fail') {
    return { title: 'This page could not finish the check.', why: 'Something unexpected happened at this step. The fault may be in this page.', who: 'you', steps: ['Check again. If it happens again, open "Source code" at the end of this page and report it there.'] };
  }
  if (/empty list/.test(f.summary)) {
    return { title: 'The server has no tools.', why: `${c.n} can connect, but will find nothing that it can do.`, who: 'you', steps: [`Look in the settings of the ${c.wp ? 'MCP plugin' : 'MCP server'}. You may have to turn the tools on there first.`] };
  }
  if (/notifications\/initialized/.test(f.summary)) {
    return { title: 'The server gives an unusual answer.', why: `${c.n} probably connects anyway. Codex is known to stop here.`, ...developer(c), ask: 'The MCP server should answer the message notifications/initialized with HTTP 202 and no body.' };
  }
  if (/asks for sign-in at initialize/.test(f.summary)) {
    return { title: 'The server shows its tools, but probably wants a sign-in to use them.', why: `${c.n} can connect. This page did not test the sign-in, because the server did not ask for one yet.`, who: 'you', steps: [`Use one of the tools in ${c.n}. If you get an error message, paste it at the top of this page.`] };
  }
  return { title: 'Something here is unusual.', why: `${c.n} probably connects anyway. A developer can see below what it is.`, who: 'you', steps: ['If you can connect, leave it as it is.'] };
}

const TO = { host: 'your web host', builder: 'whoever built your site', developer: 'the developer', signIn: 'the sign-in service' };

export function wordsFor(f: Finding, r: Report, stack: Stack, recipes: Recipe[]): Words {
  const u = new URL(r.url);
  const c: Context = { f, n: HOSTS[r.host].short, id: r.host, host: u.hostname, url: r.url, wellKnown: `${u.origin}/.well-known/`, wp: !!stack.wordpress, edge: stack.edge, recipe: recipes.find((x) => x.id)?.id, callback: callback(r) };
  const { who, ask, ...draft } = c.recipe === 'own-setting' ? ownSetting(c, recipes[0].title) : ((f.cause && DRAFTS[f.cause]?.(c)) ?? other(c));
  const elsewhere = ['ua-blocked', 'bot-challenge'].includes(f.cause ?? '') && blockedElsewhere(f, c.host);
  const to = elsewhere ? TO.signIn : c.recipe === 'wp-rest-closed' ? TO.builder : c.recipe === 'wp-no-sign-in' || f.cause === 'needs-client-id' || !toHost(who) ? TO.developer : TO.host;
  return { ...draft, who: WHO[elsewhere ? 'signIn' : who](c), letter: ask ? letter(r, to, ask, f.summary) : undefined };
}

function callback(r: Report): string {
  const uri = r.facts?.redirectUri;
  return !uri || uri.includes('{') ? `the one that ${HOSTS[r.host].short} shows for your server` : uri;
}

/** A whole message, with nothing secret in it. */
function letter(r: Report, to: string, ask: string, saw?: string): Letter {
  const detail = saw && `\n\nTechnical detail, from a test of ${r.url}:\n${shareableText(r.url, saw).replace(/\s+/g, ' ').slice(0, 400)}`;
  return { to, text: shareableText(r.url, `Hello,\n\n${ask}${detail ?? ''}\n\nThank you.`) };
}

/** Everything passed, and it still does not connect: a block that this page cannot see. */
export function hiddenBlock(r: Report): { text: string; letter?: Letter } {
  const host = HOSTS[r.host];
  const u = new URL(r.url);
  if (!host.hosted) return { text: `${host.short} connects from your own computer, and this page does not. If it still fails, look for something on your computer or network that gets in the way, such as a VPN or an antivirus program. Restarting ${host.short} can help too.` };
  const from = r.host === 'claude' ? `${ANTHROPIC_EGRESS} (Anthropic, the company behind Claude)` : `the addresses that OpenAI lists at ${host.egressUrl}`;
  return {
    text: `This page cannot test from ${host.short}'s own network. If ${host.short} still can't connect, a firewall at your web host may block that network. Send them this message.`,
    letter: letter(r, TO.host, `${host.short} cannot connect to ${r.url}, although the same requests work from another network. Please look in your firewall and bot protection for blocked requests from ${from}, and let them through to that address and to ${u.origin}/.well-known/.`),
  };
}
