// The messages and causes of src/errors.ts, for people who run a site and do
// not know the terms. The page shows these first and the exact text below.
import type { Cause } from '../check/run.ts';
import type { HostId } from '../hosts.ts';

export interface PlainCause {
  text: string;
  /** What the check on this page reports when this is the cause. Empty when the page cannot see it. */
  finds: Cause[];
}

/** By `short` in src/errors.ts. */
export const PLAIN_CAUSES: Record<string, PlainCause> = {
  'sign-in setup missing or broken': {
    text: 'Claude did reach the server, but the information it needs to sign in is missing or wrong.',
    finds: ['no-challenge', 'resource-metadata', 'resource-mismatch', 'server-metadata', 'issuer-mismatch', 'no-registration', 'needs-client-id'],
  },
  'a port other than 443': { text: 'The address has a port number in it, such as :8443. Claude cannot use those, although a browser can.', finds: ['port'] },
  'server down, asleep or failing TLS': {
    text: 'The server did not answer at that moment. It was down, asleep on a free hosting plan, or its secure connection failed.',
    finds: ['dns', 'tls', 'unreachable', 'asleep'],
  },
  'firewall or web host blocks Claude': { text: 'A firewall, or your web host, turns Claude away before it gets to your site.', finds: ['ua-blocked', 'bot-challenge', 'blocked', 'cloud-blocked'] },
  'wrong saved token': { text: 'You entered a token or key for the connector, and the server does not accept it. A copying mistake is enough.', finds: [] },
  'private or IPv6-only address': { text: 'The address works only inside your own network, or only over IPv6, the newer kind of internet address.', finds: ['dns'] },
  'firewall blocks Claude after sign-in': { text: 'A firewall lets you sign in, and then blocks the first request that Claude makes by itself.', finds: ['ua-blocked', 'bot-challenge'] },
  'server refuses the new token': { text: 'Sign-in worked, but your server does not accept the key that Claude got from it.', finds: [] },
  'code exchange refused': { text: 'The sign-in service let you in, and then refused to give Claude its key.', finds: [] },
  'scopes the sign-in server refuses': { text: 'Claude asks for more permissions than the sign-in service allows, because your server does not say which ones it needs.', finds: ['scopes'] },
  'hostname not public': { text: 'The address works only inside your own network. Your browser can open it, but Claude cannot.', finds: ['dns'] },
  'URL redirects to another host': { text: 'The address sends visitors on to another address, and the sign-in gets lost on the way.', finds: ['url-redirect', 'redirect-to-http'] },
  'trycloudflare.com address': { text: 'The server has a temporary trycloudflare.com address. Some people report that the connection breaks off after sign-in with those.', finds: ['quick-tunnel'] },
  'your account has no access': { text: 'Your account on that service is not allowed to use it with Claude.', finds: [] },
  'registration refused or rate limited': { text: 'The sign-in service does not accept Claude as a new app, or got too many requests.', finds: ['no-registration', 'needs-client-id'] },
  'a listed sign-in method is refused': { text: 'The sign-in service says that it takes apps with a password of their own, and then refuses Claude when it asks for one. This page cannot see that. Whoever runs the sign-in service can.', finds: [] },
  'address is not the MCP endpoint': { text: 'The address is not the exact address of the MCP server. Often its last part is missing, such as /mcp.', finds: ['not-mcp', 'legacy-sse', 'url-redirect', 'redirect-to-http'] },
  'sign-in documents missing or wrong': {
    text: 'The information about how to sign in is missing, or belongs to another address than the one you entered.',
    finds: ['no-challenge', 'resource-metadata', 'resource-mismatch', 'server-metadata', 'issuer-mismatch'],
  },
  'server not reachable': { text: 'Claude could not connect to the server at all.', finds: ['dns', 'tls', 'unreachable', 'asleep', 'port', 'cloud-blocked'] },
  'firewall blocks Claude': { text: 'A firewall, or your web host, turns Claude away.', finds: ['ua-blocked', 'bot-challenge', 'blocked', 'cloud-blocked'] },
  'an admin has to allow Claude': { text: 'An administrator of that service has to allow Claude, or you, first.', finds: [] },
  'issuer does not match its address': { text: 'The sign-in service gives another name for itself than the one your server uses for it.', finds: ['issuer-mismatch', 'server-metadata'] },
  "Claude's request never arrived": { text: 'The request from Claude never got to the server. A web host may block it.', finds: ['ua-blocked', 'bot-challenge', 'cloud-blocked'] },
  'client ID not allowed': { text: 'The client ID entered in the connector may not be used with this server.', finds: [] },
  'code exchange fails': { text: 'You signed in, but the last step between Claude and the sign-in service did not finish.', finds: [] },
  'token endpoint fails': { text: 'The sign-in service has a fault in the step after you sign in.', finds: [] },
  'server refuses the token': { text: 'The server does respond, but it does not accept the key Claude got when you signed in.', finds: [] },
  'a fault that went away': { text: 'A passing fault. It stopped by itself.', finds: [] },
  'call lost before your server': { text: 'The request got lost between Claude and your server. A limit at the web host is suspected.', finds: [] },
  "fault on Claude's side": { text: "A passing fault on Claude's side.", finds: [] },
  'server needs a client ID or token from you': { text: 'The service does not let apps introduce themselves. You have to get a client ID or a token there, and enter it in the app.', finds: ['no-registration', 'needs-client-id'] },
  'your token was refused': { text: 'You did enter a token, but the server does not accept it. It may have expired.', finds: [] },
  "OpenAI's own server (codex_apps)": { text: "If the message names codex_apps, it is about OpenAI's own server, not yours. An update or some patience solved it.", finds: [] },
  'server does not answer 202': { text: 'The server gives an unusual answer to one of the first messages, and Codex stops there.', finds: [] },
  'antivirus reads HTTPS': { text: 'On Windows, an antivirus program that reads along with secure connections damages the answer.', finds: [] },
  'not signed in': { text: 'Codex is not signed in to this server yet.', finds: [] },
  'firewall blocks ChatGPT': { text: 'A firewall blocks ChatGPT when it looks for the sign-in information.', finds: ['bot-challenge', 'blocked'] },
  'server has no sign-in': { text: 'The server needs no sign-in, but Authentication is set to OAuth in ChatGPT. Choose "No authentication".', finds: [] },
  'sign-in documents missing': { text: 'The information about how to sign in is missing or broken.', finds: ['no-challenge', 'resource-metadata', 'server-metadata'] },
  'requests are on other paths': { text: 'Claude did visit, but other addresses on your site than the one you watched. Look at the log of the whole site.', finds: [] },
  'consent page blocks the way back': { text: 'The page where you approve does not let your browser go back to Claude. Chrome, Edge and Safari then do nothing, without saying so. Trying it once in Firefox shows whether this is it.', finds: [] },
  'redirect with 307 or 308': { text: 'Your server sends you back to Claude in a way that Claude does not accept. You may see "Method Not Allowed".', finds: [] },
  'answer names another issuer': { text: 'When you come back from the sign-in, the answer carries the name of another service than Claude expects, so Claude stops.', finds: [] },
  'Google client not marked for AI agents': { text: 'Google lets an app use these servers only if a box is ticked in the settings of its access: "Use this client for an AI-powered agent".', finds: [] },
  'tool list sent with an error status': { text: 'The server sends its list of tools, but marks it as an error, so the app throws it away. Google does this when its MCP service is not switched on for your project.', finds: [] },
  'an array parameter without items': { text: 'One tool does not say what a list it takes is made of. VS Code can then refuse it, or stop the whole chat.', finds: ['tool-schema'] },
  'firewall blocks Claude first': { text: "A firewall, or your web host, stops Claude before your site sees it. Look at the firewall's own log.", finds: ['ua-blocked', 'bot-challenge', 'blocked', 'cloud-blocked'] },
};

/** By `id` in src/errors.ts: what the message really tells, and the app to check as. */
export const PLAIN_MESSAGES: Record<string, { means: string; host?: HostId }> = {
  'could-not-reach': { means: 'The message is misleading. Often Claude did reach the server, but got an answer it could not use.' },
  'authorization-failed': { means: 'Your password is probably fine. In most reports the sign-in itself worked, and the step after it failed.' },
  'refused-request': { means: 'You did sign in. Then something refused Claude, and that may be a firewall in front of your site, not the site itself.' },
  'could-not-register': { means: 'Claude shows this whenever it finds no way to sign in. It can also mean that the address is wrong.' },
  'turned-down': { means: 'The sign-in service said no to Claude, not to you. The reason is in the log of that service.' },
  'no-sign-in-configuration': { means: 'Claude looked for information about how to sign in to your server, and could not use what it found.' },
  'could-not-start-sign-in': { means: 'Claude stopped before it could open a sign-in page. The message gives no reason.' },
  'could-not-complete': { means: 'You signed in, but Claude did not get its key from the sign-in service.' },
  'sign-in-service-problem': { means: 'The fault is at the sign-in service, after you signed in. If it is not your service, only its owner can see more.' },
  'server-not-responding': { means: 'Your server is probably not down. In the reports it was up, and the connection failed for another reason.' },
  'bad-gateway': { means: 'A single request got lost on the way. Often the same request works a moment later.' },
  'no-dynamic-registration': { means: 'This is often not a fault. Many services want you to create the access for the app yourself.', host: 'claude-code' },
  'tools-fetch-failed': { means: 'Claude Code is connected, and often you did sign in. What failed is the next step, asking which tools there are.', host: 'claude-code' },
  'array-must-have-items': { means: 'VS Code reached the server and got its tools. It does not accept how one of them is described.', host: 'vscode' },
  'codex-handshake': { means: 'Codex could not start a conversation with the server. The useful part of the message comes after this text.', host: 'codex' },
  'does-not-implement-oauth': { means: 'ChatGPT did not find out how to sign in. It also says this when a firewall blocked its question.', host: 'chatgpt' },
  'works-in-claude-code': { means: 'Claude Code connects from your own computer. Claude on the web connects from the internet, so a firewall can treat the two differently.' },
  'no-request': { means: 'Something stops Claude before it gets to the place that writes your log.' },
  'approved-then-nothing': { means: 'Your approval probably worked. The way back from the sign-in page to Claude did not.' },
  'token-then-nothing': { means: 'Claude has usually sent its next request, but something in front of your site refused it.' },
};
