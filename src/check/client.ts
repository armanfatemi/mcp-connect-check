// Clients registered by hand: a person created one at the sign-in server and
// types its ID (and perhaps a secret) into the host. This file knows how a
// host sends the secret, keeps it out of everything we show, and explains the
// answers a sign-in server gives when the settings of such a client are wrong.
import type { HostProfile } from '../hosts.ts';
import type { Cause } from './run.ts';
import { DOCS, type SourceKey } from './sources.ts';

/** The only way to give the secret: a flag would end up in shell histories and process lists. */
export const SECRET_ENV = 'MCP_CLIENT_SECRET';

export interface ManualClient {
  id: string;
  secret?: string;
  /** The exact callback allowed at the sign-in server, if it is not the host's usual one. */
  redirectUri?: string;
}

export interface ClientAuth {
  method: 'none' | 'client_secret_post' | 'client_secret_basic';
  headers: Record<string, string>;
  params: Record<string, string>;
}

const listed = (as: Record<string, unknown>): string[] => (Array.isArray(as.token_endpoint_auth_methods_supported) ? (as.token_endpoint_auth_methods_supported as string[]) : []);
const formEncode = (s: string) => new URLSearchParams({ s }).toString().slice(2);
const basic = (id: string, secret: string) => Buffer.from(`${id}:${secret}`).toString('base64');

/** What this host adds to a token request for a typed client ID and secret. */
export function clientAuth(host: HostProfile, as: Record<string, unknown>, client: ManualClient): ClientAuth {
  const { id, secret } = client;
  const rule = host.typedClient?.secret;
  const methods = listed(as);
  let method: ClientAuth['method'] = 'client_secret_post';
  if (!secret) method = 'none';
  else if (rule === 'sdk') {
    if (!methods.length || methods.includes('client_secret_basic')) method = 'client_secret_basic';
    else if (!methods.includes('client_secret_post') && methods.includes('none')) method = 'none';
  } else if (rule === 'codex' && (methods.includes('client_secret_basic') || !methods.includes('client_secret_post'))) method = 'client_secret_basic';
  if (method === 'client_secret_basic') {
    // RFC 6749 asks for form encoding first. The TypeScript SDK leaves it out, Codex does it.
    const value = rule === 'codex' ? basic(formEncode(id), formEncode(secret!)) : basic(id, secret!);
    return { method, headers: { authorization: `Basic ${value}` }, params: {} };
  }
  return { method, headers: {}, params: method === 'none' ? { client_id: id } : { client_id: id, client_secret: secret! } };
}

/** Every form the secret is sent in. How a server escapes them when it repeats one is not listed here: `Secrets` sees through that. */
export function secretForms(client: ManualClient | undefined): string[] {
  const { id = '', secret } = client ?? {};
  if (!secret) return [];
  const encoded = [Buffer.from(secret).toString('base64'), basic(id, secret), basic(formEncode(id), formEncode(secret))].map((b) => b.replace(/=+$/, ''));
  return [secret, ...encoded, ...encoded.map((b) => b.replaceAll('+', '-').replaceAll('/', '_'))];
}

/** A secret goes out over https only, or to this computer. */
export function safeForSecret(endpoint: URL, allowLocal: boolean): boolean {
  return endpoint.protocol === 'https:' || allowLocal || ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
}

/** For VS Code, which leaves out `resource` and sends `scope` on refresh when it knows the sign-in server as Microsoft's. */
export function isMicrosoft(url: unknown): boolean {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  return /(^|\.)(login\.(microsoftonline\.(com|de|us)|partner\.microsoftonline\.cn|microsoft\.com|windows\.net)|sts\.windows\.net)$/.test(new URL(url).hostname);
}

/** The setting in the Google Cloud console, in Google's words. */
export const GOOGLE_AGENT = 'Use this client for an AI-powered agent';

/** Google's own MCP servers, such as gmailmcp.googleapis.com. */
export const isGoogleApi = (url: URL): boolean => url.hostname.endsWith('.googleapis.com');

/** Whether the token can be read by a server that expects a JWT. Encrypted ones (five parts) count too. */
export function isJwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 5) return false;
  try {
    return typeof (JSON.parse(Buffer.from(parts[0], 'base64url').toString()) as { alg?: unknown }).alg === 'string';
  } catch {
    return false;
  }
}

export interface Refusal {
  cause: Cause;
  /** Completes "Code exchange failed: …". */
  what: string;
  why?: string;
  fix: string;
  sources?: SourceKey[];
  docs?: string[];
}

export interface RefusalInput {
  error: string;
  description: string;
  host: HostProfile;
  as: Record<string, unknown>;
  client: ManualClient;
  redirectUri: string;
}

const ENTRA_APP = 'App registrations > your app';

/** Entra's codes, only those that its documentation, or a confirmed thread, explains. */
function entraRefusal(code: string, i: RefusalInput): Refusal | undefined {
  const { host, redirectUri } = i;
  const say = (cause: Cause, what: string, fix: string, more: Partial<Refusal> = {}): Refusal => ({ cause, what: `${what} (AADSTS${code})`, fix, docs: [DOCS.entraCodes], ...more });
  switch (code) {
    case '7000218':
      return say(
        'client-refused',
        'Microsoft Entra wants a client secret, and none was sent',
        `Enter the client secret in ${host.short} too. Or connect without a secret: under ${ENTRA_APP} > Authentication, move ${redirectUri} from the platform "Web" to "Mobile and desktop applications".`,
        { why: 'The callback is registered under the platform "Web". Entra then treats the client as one that has a secret, and refuses it without one.', sources: ['entraNoSecret'], docs: [DOCS.entraCodes, DOCS.entraRedirect] },
      );
    case '7000215':
      return say('client-refused', 'Microsoft Entra says the client secret is wrong', `Under ${ENTRA_APP} > Certificates & secrets, copy the column "Value", not "Secret ID". It is shown only once, so create a new secret if you no longer have it.`, { docs: [DOCS.entraCodes, DOCS.entraMcp] });
    case '7000222':
      return say('client-refused', 'The client secret has expired', `Under ${ENTRA_APP} > Certificates & secrets, create a new one and enter it in ${host.short}.`);
    case '700025':
      return say('client-refused', 'Microsoft Entra has this client as a public one, and a secret was sent', `Leave the secret empty in ${host.short}. Or, to use a secret, register ${redirectUri} under the platform "Web".`);
    case '700016':
      return say('client-refused', 'Microsoft Entra does not know this client ID in this tenant', `Copy "Application (client) ID" from ${ENTRA_APP} > Overview, and check that the tenant in your server's authorization_servers is the one the app is registered in.`);
    case '9002327':
      return say('client-refused', 'The callback is registered as a single-page app', `Under ${ENTRA_APP} > Authentication, move ${redirectUri} from the platform "Single-page application" to "Web" (with a secret) or "Mobile and desktop applications" (without one).`, {
        why: 'Entra redeems codes for a single-page app only when a page in the browser asks. Hosts ask from a program.',
        sources: ['entraPlatform'],
        docs: [DOCS.entraFlow],
      });
    case '50011':
      return say('redirect-refused', `Microsoft Entra does not have ${redirectUri} as a redirect URI of this client`, `Add ${redirectUri} under ${ENTRA_APP} > Authentication.`, { docs: [DOCS.entraCodes, DOCS.entraRedirect] });
    case '70011':
    case '28002':
    case '28003':
      return say('scopes', 'Microsoft Entra refuses the scope', 'List the full scope, "<Application ID URI>/<scope name>", in "scopes_supported" in the protected resource metadata.', { docs: [DOCS.entraCodes, DOCS.entraMcp] });
    case '9010010':
      return say('scopes', 'The resource and the scope do not belong to the same app in Microsoft Entra', 'Under App registrations > the app of your MCP server > Expose an API, set the Application ID URI to the address of your MCP server, exactly as users enter it. List the scope as "<that address>/<scope name>" in "scopes_supported".', {
        sources: ['resourceTrailingSlash'],
        docs: [DOCS.claudeTroubleshooting, DOCS.entraMcp],
      });
    case '500011':
      return say('scopes', 'Microsoft Entra finds no app for the resource in this tenant', 'The Application ID URI (App registrations > the app of your MCP server > Expose an API) has to be the resource the host asks for: the address of your MCP server.', { docs: [DOCS.entraCodes, DOCS.entraMcp] });
    case '65001':
      return say('client-grant', 'Nobody has consented to this client using your MCP server', 'Consent on the sign-in page, or let an administrator grant it: App registrations > the client > API permissions > Grant admin consent.');
    case '90009':
      return say('refresh-refused', 'Microsoft Entra thinks the app asks for a token for itself', 'Use two app registrations: one for the MCP server, which exposes the scope, and one for the host, which has the client ID you enter.', {
        why: `The client ID and the scope belong to the same app registration, and ${host.short} names a resource but no scope when it refreshes. Sign-in works, and the connection breaks when the first token expires.`,
        sources: ['entraRefreshScope'],
      });
    default:
      return undefined;
  }
}

/** What a sign-in server's error means for a client registered by hand. Undefined: nothing certain to say. */
export function explainRefusal(i: RefusalInput): Refusal | undefined {
  const { error, description, host, as, client, redirectUri } = i;
  const aad = /AADSTS(\d+)/.exec(description)?.[1];
  const entra = aad && entraRefusal(aad, i);
  if (entra) return entra;

  const text = `${error} ${description}`;
  if (/redirect[_ ]?ur[il][^&=]{0,60}(match|invalid|not |differ|unregistered|unknown)|(invalid|unregistered|unknown)[_ ]redirect/i.test(text)) {
    return {
      cause: 'redirect-refused',
      what: `the sign-in server does not have ${redirectUri} as a callback of this client`,
      fix: `Allow exactly ${redirectUri} for this client.`,
      docs: [DOCS.rfc6749Errors],
    };
  }
  if (error === 'unauthorized_client') {
    return {
      cause: 'client-grant',
      what: 'the client exists, but may not sign in this way (unauthorized_client)',
      fix: `In the client's settings at the sign-in server, allow the grant types "authorization code" and "refresh token".`,
      docs: [DOCS.rfc6749Errors],
    };
  }
  const aboutClient = /^(invalid_client|incorrect_client_credentials|deleted_client)$/.test(error) || /client[_ ]?(secret|authentication|credentials|assertion)|consumer key/i.test(description);
  if (!aboutClient) return undefined;
  const docs = [DOCS.rfc6749Errors];
  const { method } = clientAuth(host, as, client);
  if (method === 'none') {
    return client.secret
      ? {
          cause: 'client-refused',
          what: `${host.short} would send no secret, because the sign-in server lists only "none", and the server refuses that`,
          fix: 'Add "client_secret_basic" or "client_secret_post" to token_endpoint_auth_methods_supported in the sign-in server’s metadata, whichever it accepts.',
          docs,
        }
      : {
          cause: 'client-refused',
          what: 'the sign-in server wants a client secret, or does not know this client ID, and no secret was sent',
          fix: `Enter the secret in ${host.short}. To test it here, set ${SECRET_ENV} and run again. If the client has no secret, make it a public client at the sign-in server, and check the client ID.`,
          sources: ['githubNoSecret'],
          docs,
        };
  }
  const methods = listed(as);
  if (methods.length && !methods.includes(method)) {
    return {
      cause: 'client-refused',
      what: `${host.short} sends the secret as ${method}, and the sign-in server lists only ${methods.join(', ')}`,
      fix: `Accept ${method} at the token endpoint too. If you cannot, use a public client without a secret.`,
      sources: host.id === 'claude' ? ['claudeSecretPost'] : undefined,
      docs,
    };
  }
  const notEncoded = method === 'client_secret_basic' && host.typedClient?.secret === 'sdk' && formEncode(client.secret!) !== client.secret;
  return {
    cause: 'client-refused',
    what: 'the sign-in server refuses the client ID with this secret',
    why: 'The secret is wrong, expired or belongs to another client. Some servers also answer this when a secret is sent for a public client.',
    fix: `Copy the client ID and the secret again, or create a new secret, and enter them in ${host.short}. If the client is a public one, leave the secret empty.${
      notEncoded ? ` Your secret has characters such as + or %, which ${host.short} sends as they are and some servers decode. If it is right, try one with only letters and digits.` : ''
    }`,
    docs,
  };
}

/** Google does not send an error back to the host: it shows a page, with the reason packed into its address. */
export function googleError(at: URL): string | undefined {
  const packed = at.searchParams.get('authError');
  if (!packed || !/\/oauth\/error/.test(at.pathname)) return undefined;
  return Buffer.from(packed, 'base64').toString('utf8').replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 200) || undefined;
}

const NAMES: [RegExp, string][] = [
  [/(^|\.)salesforce\.com$/, 'Salesforce'],
  [/^accounts\.google\.com$/, 'Google'],
  [/^github\.com$/, 'GitHub'],
  [/(^|\.)microsoftonline\.com$/, 'Microsoft Entra'],
  [/\.auth0\.com$/, 'Auth0'],
  [/\.authkit\.app$/, 'WorkOS AuthKit'],
  [/\.clerk\.accounts\.dev$/, 'Clerk'],
];

/** What people call the sign-in server. */
export function providerName(issuer: unknown): string {
  if (typeof issuer !== 'string' || !URL.canParse(issuer)) return 'the sign-in server';
  const { host, hostname } = new URL(issuer);
  return NAMES.find(([re]) => re.test(hostname))?.[1] ?? host;
}
