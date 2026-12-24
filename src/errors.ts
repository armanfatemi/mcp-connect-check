// What people see when a host cannot connect, and what turned out to be behind
// it. The CLI, docs/errors.md and the README table are all made from this file.
//
// Rules for an entry:
// - `heading` and `full` are the host's own words, seen in the `seen` links.
//   Names are replaced by [name], addresses by [url].
// - `confirmed` lists only threads where the reporter found the cause, or a
//   maintainer named it from a trace. Causes are sorted by how many there are.
// - A cause without such a thread says why it is listed, in `basis`.
import { DOCS } from './check/sources.ts';

export interface LikelyCause {
  /** A few words, for the table in the README. */
  short: string;
  text: string;
  /** "repo#number", see issueUrl(). A full URL for anything that is not a GitHub issue. */
  confirmed: string[];
  /** Why it is listed when no thread confirmed it. */
  basis?: string;
}

export interface KnownError {
  id: string;
  kind: 'message' | 'symptom';
  heading: string;
  /** The whole message, where the heading is only a part of it. */
  full?: string;
  app: string;
  when: string;
  /** Phrases to look for, in the form normalize() gives. `*` stands for a few words. */
  match: string[];
  causes: LikelyCause[];
  notSaid: string;
  /** What to run first, then what to do if that finds nothing. URL stands for the server's address. */
  run: string;
  then: string;
  /** Where the exact words were seen. */
  seen: string[];
  docs: string[];
  /** The day the links were opened and read. */
  checked: string;
}

const NPX = 'npx mcp-connect-check';
const RELAY = `If nothing is found, put the relay in between to see which side stops: ${NPX} relay URL`;
const CLAUDE = 'Claude (claude.ai, Desktop, mobile)';
const checked = '2026-12-23';

export const ERRORS: KnownError[] = [
  {
    id: 'could-not-reach',
    kind: 'message',
    heading: "Couldn't reach the MCP server",
    full: "Couldn't reach the MCP server. You can check the server URL and verify the server is running.",
    app: CLAUDE,
    when: 'After you click Connect, usually before a sign-in page opens. Newer versions put the name of the connector or "the server" in place of "the MCP server".',
    match: ['couldnt reach'],
    causes: [
      {
        short: 'sign-in setup missing or broken',
        text: 'Claude did reach the server, but its sign-in details are missing or broken: the /.well-known/ documents return 404, or there is no way for Claude to register.',
        confirmed: ['claude-ai-mcp#145', 'claude-ai-mcp#249', 'claude-ai-mcp#276', 'claude-ai-mcp#306', 'claude-ai-mcp#345', 'claude-ai-mcp#355'],
      },
      {
        short: 'a port other than 443',
        text: 'The address has a port in it, such as :8443. Claude connects only on port 443.',
        confirmed: ['claude-ai-mcp#470', 'claude-ai-mcp#541', 'claude-ai-mcp#605', 'claude-ai-mcp#1197'],
      },
      {
        short: 'server down, asleep or failing TLS',
        text: 'The server did not answer Claude at that moment: it was asleep on a free hosting plan, DNS was down, or the TLS connection was reset. The check waits up to 45 seconds for a sleeping server and says how long it took.',
        confirmed: ['claude-ai-mcp#449', 'claude-ai-mcp#475', 'claude-ai-mcp#953'],
      },
      {
        short: 'firewall or web host blocks Claude',
        text: "A firewall, CDN or web host blocks Claude's addresses or its user agent. Your own log can stay empty.",
        confirmed: ['claude-ai-mcp#205', 'claude-ai-mcp#1458'],
      },
      {
        short: 'wrong saved token',
        text: 'You saved a token or header in the connector, and the server refuses it. A copy and paste error is enough.',
        confirmed: ['claude-ai-mcp#1001', 'claude-ai-mcp#1026'],
      },
      {
        short: 'private or IPv6-only address',
        text: 'The hostname gives a private address, or no IPv4 address, outside your own network.',
        confirmed: [],
        basis: "first in the list in Claude's troubleshooting page",
      },
    ],
    notSaid: 'It does not say that the server is unreachable. In many of these reports Claude did get an answer, but not one it could use.',
    run: `${NPX} fix URL`,
    then: `If nothing is found, test from Google Cloud, the network Claude connects from: ${NPX} URL --from-cloud (this sends your hostname to globalping.io)`,
    seen: ['claude-ai-mcp#541', 'claude-ai-mcp#1026', 'claude-ai-mcp#1458', DOCS.claudeTroubleshooting],
    docs: [DOCS.claudeTroubleshooting],
    checked,
  },
  {
    id: 'authorization-failed',
    kind: 'message',
    heading: 'Authorization with the MCP server failed',
    full: 'Authorization with the MCP server failed. You can check your credentials and permissions.',
    app: CLAUDE,
    when: 'Usually after you signed in and approved, when the browser returns to Claude. Some people see it before the sign-in page opens.',
    match: ['authorization with * failed'],
    causes: [
      {
        short: 'firewall blocks Claude after sign-in',
        text: 'A bot rule (Cloudflare "Block AI bots", the Vercel firewall and others) lets sign-in through, then blocks the first real request, which comes from the user agent "Claude-User". Your app\'s log shows nothing.',
        confirmed: ['claude-ai-mcp#386', 'claude-ai-mcp#505', 'claude-ai-mcp#569', 'claude-ai-mcp#630', 'claude-ai-mcp#634', 'claude-ai-mcp#680', 'claude-ai-mcp#872', 'claude-ai-mcp#883', 'claude-ai-mcp#1061'],
      },
      {
        short: 'server refuses the new token',
        text: 'Your own server, or a gateway in front of it, answers 401, 403 or 500 to the first request with the new token. For Salesforce, turn on JWT-based access tokens in the External Client App.',
        confirmed: ['claude-ai-mcp#299', 'claude-ai-mcp#354', 'claude-ai-mcp#454', 'claude-ai-mcp#480', 'claude-ai-mcp#597', 'claude-ai-mcp#626', 'claude-ai-mcp#782', 'claude-ai-mcp#1093'],
      },
      {
        short: 'code exchange refused',
        text: 'The sign-in server refuses to turn the code into a token. With a client ID you typed in, the secret may be missing: GitHub always wants one. With Microsoft Entra: the resource and scope do not belong together, the callback is registered as "Web" and no secret is entered, or it is registered as "SPA", which never works.',
        confirmed: ['claude-ai-mcp#240', 'claude-ai-mcp#517', 'claude-ai-mcp#559', 'claude-ai-mcp#894', 'claude-ai-mcp#1000', 'claude-ai-mcp#1134'],
      },
      {
        short: 'a port other than 443',
        text: 'The MCP server or the sign-in server is on a port other than 443. Your browser reaches it, Claude does not.',
        confirmed: ['claude-ai-mcp#719', 'claude-ai-mcp#1028'],
      },
      {
        short: 'scopes the sign-in server refuses',
        text: 'Your server does not name the scopes it needs, so Claude asks for every scope the sign-in server lists, and that is refused.',
        confirmed: ['claude-ai-mcp#1084'],
      },
      {
        short: 'answer names another issuer',
        text: 'The browser returns to Claude with an iss that is not the issuer in your metadata, so Claude stops before it asks for a token. This happens when your server gives Claude\'s callback to Google or another provider, instead of one of its own.',
        confirmed: ['claude-ai-mcp#1154'],
      },
      {
        short: 'hostname not public',
        text: 'The hostname works on your network only. Your browser can open the sign-in page, but Claude cannot reach the token endpoint.',
        confirmed: ['claude-ai-mcp#124'],
      },
      {
        short: 'URL redirects to another host',
        text: 'The server address redirects to another hostname, and the token is dropped on the way.',
        confirmed: [],
        basis: "listed in Claude's troubleshooting page",
      },
    ],
    notSaid: 'It does not say that your password or permissions are wrong. In most of these reports sign-in itself had worked.',
    run: `${NPX} URL --login`,
    then: RELAY,
    seen: ['claude-ai-mcp#569', 'claude-ai-mcp#883', DOCS.claudeTroubleshooting],
    docs: [DOCS.claudeTroubleshooting, 'claude-ai-mcp#125'],
    checked,
  },
  {
    id: 'refused-request',
    kind: 'message',
    heading: "You signed in to [name], but it then refused Claude's request",
    full: "You signed in to [name], but it then refused Claude's request. Your account there may not allow access from Claude, or a firewall may be blocking Claude.",
    app: CLAUDE,
    when: 'Right after you signed in and approved. Claude has a token, and the first request with it did not work.',
    match: ['refused claudes request', 'claudes request was refused'],
    causes: [
      {
        short: 'firewall blocks Claude after sign-in',
        text: 'A bot or managed rule (Cloudflare, Vercel, AWS WAF) lets sign-in through and blocks the requests that follow.',
        confirmed: ['claude-ai-mcp#1311', 'claude-ai-mcp#1320', 'claude-ai-mcp#1420'],
      },
      {
        short: 'trycloudflare.com address',
        text: 'The server is on a temporary trycloudflare.com address. The same server worked on its own domain.',
        confirmed: ['claude-ai-mcp#1231'],
      },
      {
        short: 'your account has no access',
        text: 'Your account on that service may not use the MCP server, or the server refuses the token.',
        confirmed: [],
        basis: 'named in the message itself',
      },
    ],
    notSaid: 'It does not say who refused. The answer may come from a firewall in front of your server, so your app may never have seen a request.',
    run: `${NPX} URL --login`,
    then: RELAY,
    seen: ['claude-ai-mcp#1311', 'claude-ai-mcp#1420'],
    docs: ['claude-ai-mcp#125'],
    checked,
  },
  {
    id: 'could-not-register',
    kind: 'message',
    heading: "Couldn't register with [name]'s sign-in service",
    full: "Couldn't register with [name]'s sign-in service. You can try again, or add an OAuth Client ID in the connector settings.",
    app: CLAUDE,
    when: 'After you click Connect, before a sign-in page opens. Claude tried to register itself with the sign-in server.',
    match: ['couldnt register'],
    causes: [
      {
        short: 'registration refused or rate limited',
        text: 'The sign-in server refused the registration: too many requests (429), or sign-up by apps is not open to everyone (Salesforce).',
        confirmed: ['claude-ai-mcp#413', 'claude-ai-mcp#436', 'claude-ai-mcp#794', 'claude-ai-mcp#983', 'claude-ai-mcp#1114'],
      },
      {
        short: 'address is not the MCP endpoint',
        text: 'The address is not an MCP endpoint: the path (often /mcp) is missing, or it is an ordinary web page. Such a server may need no sign-in at all. The check looks for the right address on the same site and names it if it finds one.',
        confirmed: ['claude-ai-mcp#402', 'claude-ai-mcp#425', 'claude-ai-mcp#426', 'claude-ai-mcp#489', 'claude-ai-mcp#1017'],
      },
      {
        short: 'sign-in documents missing or wrong',
        text: 'The /.well-known/ documents are missing, are not JSON, or name a different server than the address you entered.',
        confirmed: ['claude-ai-mcp#430', 'claude-ai-mcp#466', 'claude-ai-mcp#560', 'claude-ai-mcp#565', 'claude-ai-mcp#766'],
      },
      {
        short: 'server not reachable',
        text: 'Claude could not connect to the server at all. Registration is only the last thing it tried.',
        confirmed: ['claude-ai-mcp#435', 'claude-ai-mcp#457', 'claude-ai-mcp#724'],
      },
      {
        short: 'firewall blocks Claude',
        text: 'A firewall or hosting platform answers 403 to Claude, including on the registration request.',
        confirmed: ['claude-ai-mcp#594', 'claude-ai-mcp#824'],
      },
      {
        short: 'a listed sign-in method is refused',
        text: 'The sign-in server lists client_secret_post in token_endpoint_auth_methods_supported, so Claude registers with it, but the server registers only clients without a secret. List only "none", or accept the method.',
        confirmed: ['claude-ai-mcp#1043', 'ai-budget-assistant#931'],
      },
    ],
    notSaid: 'It does not say that registration is the problem. Claude also tries to register when it found no sign-in details at all, and then shows this message.',
    run: `${NPX} fix URL`,
    then: 'If your sign-in server has no open registration (Microsoft Entra, Salesforce), create a client there yourself and enter its client ID in the connector. The check shows how, and tests the client with --client-id.',
    seen: ['claude-ai-mcp#426', 'claude-ai-mcp#436'],
    docs: [DOCS.claudeAuth, DOCS.claudeTroubleshooting],
    checked,
  },
  {
    id: 'turned-down',
    kind: 'message',
    heading: "The sign-in service for [name] turned down Claude's request to connect",
    full: "The sign-in service for [name] turned down Claude's request to connect. An admin of that service at your organization may need to allow Claude there first.",
    app: CLAUDE,
    when: 'Right after you click Connect, or on the sign-in page. The sign-in server sent the browser back with an error.',
    match: ['turned down claudes request', 'sign in service for * turned down'],
    causes: [
      {
        short: 'scopes the sign-in server refuses',
        text: 'Your server does not list scopes_supported in its resource metadata, so Claude asks for every scope the sign-in server lists, and that is refused (invalid_scope).',
        confirmed: ['claude-ai-mcp#1399'],
      },
      {
        short: 'an admin has to allow Claude',
        text: 'An admin of the service has to allow Claude, or your user, first.',
        confirmed: [],
        basis: 'named in the message itself',
      },
    ],
    notSaid: 'It does not say what was refused. The reason (such as invalid_scope) is in the log of the sign-in server.',
    run: `${NPX} URL --login`,
    then: 'Look in the log of your sign-in server for the refused request. The check may ask for fewer scopes than Claude does, so it can pass while Claude is refused.',
    seen: ['claude-ai-mcp#1399', 'claude-ai-mcp#1422'],
    docs: [DOCS.claudeAuth],
    checked,
  },
  {
    id: 'no-sign-in-configuration',
    kind: 'message',
    heading: "Couldn't find [name]'s sign-in configuration",
    full: "Couldn't find [name]'s sign-in configuration. The server's OAuth setup may be incomplete or not publicly reachable.",
    app: CLAUDE,
    when: 'After you click Connect, before a sign-in page opens. Claude was looking for the /.well-known/ documents.',
    match: ['couldnt find * sign in configuration', 'couldnt find sign in configuration'],
    causes: [
      {
        short: 'issuer does not match its address',
        text: 'The issuer has a path in it, and the document Claude read names an issuer that does not belong to that address. Using the bare origin as issuer fixed it.',
        confirmed: ['claude-ai-mcp#1413'],
      },
      {
        short: "Claude's request never arrived",
        text: 'The request from Claude never reached the server, although the documents are fine.',
        confirmed: [],
        basis: 'reported in claude-ai-mcp#1467, which is still open',
      },
    ],
    notSaid: 'It does not say which document is wrong, or whether Claude got an answer at all.',
    run: `${NPX} fix URL`,
    then: `If nothing is found, test from Google Cloud, the network Claude connects from: ${NPX} URL --from-cloud (this sends your hostname to globalping.io)`,
    seen: ['claude-ai-mcp#1413', 'claude-ai-mcp#1467'],
    docs: [DOCS.claudeAuth, DOCS.claudeTroubleshooting],
    checked,
  },
  {
    id: 'could-not-start-sign-in',
    kind: 'message',
    heading: "Couldn't start sign-in",
    full: "Couldn't start sign-in. Try again.",
    app: CLAUDE,
    when: 'After you click Connect. The browser never opens a sign-in page.',
    match: ['couldnt start sign in'],
    causes: [
      {
        short: 'client ID not allowed',
        text: 'The client ID entered in the connector may not be used for this server. One Microsoft Dataverse connector used an ID that belongs to another Microsoft connector; registering its own Entra app fixed it. The page itself showed "Couldn\'t reach" there; this text was in the answer behind it.',
        confirmed: ['claude-ai-mcp#1255'],
      },
      {
        short: 'a listed sign-in method is refused',
        text: 'The sign-in server lists client_secret_post, and then refuses to register Claude with it. Claude Code still connects, because it asks for no secret.',
        confirmed: ['https://github.com/memroot/plugins/issues/15'],
      },
      {
        short: "Claude's request never arrived",
        text: 'The request from Claude never reached the server, for example because the web host blocks some of its addresses.',
        confirmed: [],
        basis: 'reported for a WordPress site in claude-ai-mcp#1453, which is still open',
      },
    ],
    notSaid: "It gives no reason. In Claude on the web, the answer to the start-auth request in your browser's network tab has an error_code that says more.",
    run: `${NPX} fix URL`,
    then: `If nothing is found, test from Google Cloud, the network Claude connects from: ${NPX} URL --from-cloud (this sends your hostname to globalping.io)`,
    seen: ['claude-ai-mcp#1255', 'claude-ai-mcp#1453'],
    docs: [DOCS.claudeTroubleshooting],
    checked,
  },
  {
    id: 'could-not-complete',
    kind: 'message',
    heading: "Claude couldn't complete the connection to [name]",
    full: "Claude couldn't complete the connection to [name]. Try again. If the problem persists, share this reference with support: ofid_…",
    app: CLAUDE,
    when: 'After you signed in and approved, when the browser returns to Claude.',
    match: ['couldnt complete the connection'],
    causes: [
      {
        short: 'code exchange fails',
        text: 'The sign-in server gave Claude a code, but the code was never turned into a token.',
        confirmed: [],
        basis: 'seen in claude-ai-mcp#1407, which is still open. Someone else found that this server blocks the user agent Claude uses for sign-in',
      },
    ],
    notSaid: 'It does not say whether Claude never asked for the token, or asked and was refused.',
    run: `${NPX} URL --login`,
    then: RELAY,
    seen: ['claude-ai-mcp#1407'],
    docs: [DOCS.claudeAuth],
    checked,
  },
  {
    id: 'sign-in-service-problem',
    kind: 'message',
    heading: 'The sign-in service for [name] had a problem',
    full: 'The sign-in service for [name] had a problem. Try again in a few minutes.',
    app: CLAUDE,
    when: 'After you signed in and approved, when the browser returns to Claude.',
    match: ['sign in service for * had a problem'],
    causes: [
      {
        short: 'token endpoint fails',
        text: 'The token endpoint fails, for example because it does not accept the way a client was registered.',
        confirmed: [],
        basis: 'suggested in claude-ai-mcp#1448, which is still open',
      },
    ],
    notSaid: 'It does not say what the sign-in server answered. If you do not run that server, only its operator can see that.',
    run: `${NPX} URL --login`,
    then: 'If this is a connector from the directory, report it to the service with the ofid_ reference and the time.',
    seen: ['claude-ai-mcp#1448'],
    docs: [DOCS.claudeAuth],
    checked,
  },
  {
    id: 'server-not-responding',
    kind: 'message',
    heading: 'Server not responding',
    app: CLAUDE,
    when: 'In Settings > Connectors, next to a connector, or in a chat that uses it. A longer form is "Your account was authorized, but [name] didn\'t respond".',
    match: ['server not responding', 'account was authorized but * didnt respond'],
    causes: [
      {
        short: 'server refuses the token',
        text: 'The server does respond, but answers 403 to requests with your token.',
        confirmed: ['claude-ai-mcp#1149'],
      },
      {
        short: 'trycloudflare.com address',
        text: 'The server is on a temporary trycloudflare.com address, and Claude stops after sign-in.',
        confirmed: ['claude-ai-mcp#1343'],
      },
      {
        short: 'a fault that went away',
        text: 'It stopped by itself, with nothing changed on the server.',
        confirmed: ['claude-ai-mcp#1326'],
      },
    ],
    notSaid: 'It does not say that your server is down. In these reports it was up.',
    run: `${NPX} URL --login`,
    then: RELAY,
    seen: ['claude-ai-mcp#1149', 'claude-ai-mcp#1343', 'claude-ai-mcp#1358'],
    docs: [DOCS.claudeTroubleshooting],
    checked,
  },
  {
    id: 'bad-gateway',
    kind: 'message',
    heading: 'Error POSTing to endpoint: Bad Gateway',
    app: CLAUDE,
    when: 'In a chat, when Claude calls a tool of a connector that is already connected. Often the same call works a moment later.',
    match: ['bad gateway'],
    causes: [
      {
        short: 'call lost before your server',
        text: "The call was lost between Claude and your server. The server's log has no line for it.",
        confirmed: [],
        basis: 'reported in claude-ai-mcp#1185, #1444 and #1460, all still open. Several sites are on the same web host (DreamHost), so a limit at the host is suspected',
      },
      {
        short: "fault on Claude's side",
        text: "A fault on Claude's side that ended by itself.",
        confirmed: [],
        basis: 'the reporter of claude-ai-mcp#1326 saw it end with nothing changed',
      },
    ],
    notSaid: 'It does not say whose gateway failed. Look for the call in your access log first: if it is there, your own proxy or app sent the error.',
    run: `${NPX} URL --from-cloud`,
    then: 'The check connects once and never calls a tool, so it can miss a fault that comes and goes. Compare the times of failed calls with your access log, and send both to your web host and to Anthropic. (--from-cloud sends your hostname to globalping.io.)',
    seen: ['claude-ai-mcp#1185', 'claude-ai-mcp#1444', 'claude-ai-mcp#1460'],
    docs: [DOCS.claudeIps],
    checked,
  },
  {
    id: 'no-dynamic-registration',
    kind: 'message',
    heading: 'Incompatible auth server: does not support dynamic client registration',
    app: 'Claude Code. Codex says "Dynamic client registration not supported".',
    when: 'When you authenticate a server, in /mcp or with "codex mcp login". No browser opens.',
    match: ['doesnt support dynamic client registration', 'dynamic client registration not supported'],
    causes: [
      {
        short: 'server needs a client ID or token from you',
        text: 'The sign-in server does not let apps register themselves (GitHub and Slack were reported). Give Claude Code a client ID with --client-id, or a token with --header.',
        confirmed: ['claude-code#3273', 'claude-code#3433', 'claude-code#18009'],
      },
      {
        short: 'your token was refused',
        text: 'You did set up a token, but the server refused it, for example because it expired. Claude Code then tries to sign in instead.',
        confirmed: ['claude-code#78534'],
      },
    ],
    notSaid: 'It does not say that the server is broken. Many services want you to create the client yourself. It also does not say that a token you configured was refused first.',
    run: `${NPX} fix URL --host claude-code`,
    then: 'For Codex, use --host codex. When you have a client ID, add --client-id to test it. If it is not your server, look in its documentation for a client ID or an access token.',
    seen: ['claude-code#18009', 'claude-code#3433', 'codex#15818', 'https://code.claude.com/docs/en/mcp'],
    docs: ['https://code.claude.com/docs/en/mcp', DOCS.codexMcp],
    checked,
  },
  {
    id: 'tools-fetch-failed',
    kind: 'message',
    heading: 'connected · tools fetch failed',
    app: 'Claude Code',
    when: 'In /mcp, next to a server, often right after "Authentication successful". The tools are missing, and calls ask you to sign in again.',
    match: ['tools fetch failed'],
    causes: [
      {
        short: 'Google client not marked for AI agents',
        text: "Google's Workspace MCP servers (Gmail, Calendar, Drive and others) answer 401 invalid_token to clients without this setting. In the Google Cloud console, open the client, tick \"Use this client for an AI-powered agent\", save, and sign in again.",
        confirmed: ['claude-code#112640'],
      },
      {
        short: 'tool list sent with an error status',
        text: 'The server answers tools/list with the tools, but with an HTTP error status, and Claude Code throws them away. Google does this with 403 while the MCP API is not enabled in your Google Cloud project, or the project is not in the preview program that a server needs.',
        confirmed: ['claude-code#112072'],
      },
    ],
    notSaid: 'It does not give the HTTP status. It does not say that you have to sign in again, although a tool call may ask for that.',
    run: `${NPX} URL --host claude-code --login`,
    then: 'For a server that needs a client ID, such as those of Google, add --client-id. The check shows which status the tool list came with.',
    seen: ['claude-code#112640', 'claude-code#112072'],
    docs: [DOCS.googleWorkspaceMcp, DOCS.claudeCodeMcp],
    checked: '2026-12-24',
  },
  {
    id: 'array-must-have-items',
    kind: 'message',
    heading: 'tool parameters array type must have items',
    full: 'Failed to validate tool [name]: Error: tool parameters array type must have items',
    app: 'VS Code (Copilot chat)',
    when: 'In chat, once the server has started and its tools were found. In some versions no message works while the server is on, not even one that has nothing to do with it.',
    match: ['array type must have items'],
    causes: [
      {
        short: 'an array parameter without items',
        text: 'A parameter of the tool is declared as {"type": "array"} without "items". Add what the array holds, for example "items": {"type": "string"}. If the server is not yours, turn the named tool off in the tool picker, or update VS Code: 1.148 and later handle it better.',
        confirmed: ['vscode#325618', 'cms#20329', 'godot-mcp#31'],
      },
    ],
    notSaid: 'It names one tool, but there can be more. The connection and the sign-in are fine.',
    run: `${NPX} URL --host vscode`,
    then: 'If the server needs sign-in, add --login: the tools are only visible after it.',
    seen: ['vscode#325618', 'cms#20329'],
    docs: [DOCS.vscodeMcp],
    checked: '2026-12-24',
  },
  {
    id: 'codex-handshake',
    kind: 'message',
    heading: 'MCP startup failed: handshaking with MCP server failed',
    app: 'Codex (CLI, desktop app and IDE extension)',
    when: 'When Codex starts and connects to its servers. The useful part comes after this text, such as "Auth required" or "error decoding response body".',
    match: ['handshaking with mcp server failed'],
    causes: [
      {
        short: "OpenAI's own server (codex_apps)",
        text: "The server named in the message is codex_apps. That is OpenAI's own server, not yours. It went away by itself or with an update.",
        confirmed: ['codex#27002', 'codex#34177', 'codex#42561'],
      },
      {
        short: 'server does not answer 202',
        text: '"when send initialized notification": the server has to answer that notification with HTTP 202 and no body. The check shows a warning for this.',
        confirmed: ['codex#20982'],
      },
      {
        short: 'antivirus reads HTTPS',
        text: '"error decoding response body" on Windows: HTTPS scanning in an antivirus program (Avast in the confirmed case) breaks the answer.',
        confirmed: ['codex#48504'],
      },
      {
        short: 'not signed in',
        text: '"Auth required": Codex has no valid sign-in for this server. Run "codex mcp login" with the name of the server.',
        confirmed: [],
        basis: "the command is in OpenAI's documentation; in codex#53467 it did not help",
      },
    ],
    notSaid: 'It does not say whether the server is remote. Codex shows the same text for a program on your own computer that failed to start, and this tool cannot help with those.',
    run: `${NPX} fix URL --host codex`,
    then: `If nothing is found, see what Codex really sends: ${NPX} relay URL`,
    seen: ['codex#6020', 'codex#20982', 'codex#53467'],
    docs: [DOCS.codexMcp],
    checked,
  },
  {
    id: 'does-not-implement-oauth',
    kind: 'message',
    heading: 'MCP server [url] does not implement OAuth',
    app: 'ChatGPT',
    when: 'When you add a custom MCP server and ChatGPT looks for its sign-in details.',
    match: ['doesnt implement oauth'],
    causes: [
      {
        short: 'firewall blocks ChatGPT',
        text: 'A firewall blocked the request for the sign-in details. One site owner saw it arrive with the user agent "curl/8.5.0". The check does not send that user agent, so look in your firewall log.',
        confirmed: ['https://community.openai.com/t/1394731'],
      },
      {
        short: 'server has no sign-in',
        text: 'The server really has no sign-in, and Authentication is set to OAuth in ChatGPT. Choose "No authentication".',
        confirmed: [],
        basis: 'suggested by another user in the same thread',
      },
      {
        short: 'sign-in documents missing',
        text: 'The /.well-known/ documents are missing or broken.',
        confirmed: [],
        basis: "follows from OpenAI's documentation",
      },
    ],
    notSaid: 'It does not say that your server lacks OAuth. ChatGPT also showed it when its request was blocked, and in one report when no request arrived.',
    run: `${NPX} fix URL --host chatgpt`,
    then: 'If nothing is found, look in the log of your firewall or CDN for the time you added the server.',
    seen: ['https://community.openai.com/t/1394731', 'https://community.openai.com/t/1386102'],
    docs: [DOCS.chatgptAuth],
    checked,
  },
  {
    id: 'works-in-claude-code',
    kind: 'symptom',
    heading: 'It works in Claude Code but not in claude.ai',
    app: CLAUDE,
    when: 'Claude Code, curl and the MCP Inspector connect from your computer. claude.ai, also inside the Desktop app, connects from servers of Anthropic.',
    match: ['works * claude code', 'claude code works', 'works * inspector', 'inspector works', 'works * curl', 'curl works', 'works locally'],
    causes: [
      {
        short: 'firewall blocks Claude',
        text: 'A firewall, CDN or web host lets your computer through and blocks the addresses or the user agent of Claude.',
        confirmed: ['claude-ai-mcp#386', 'claude-ai-mcp#872', 'claude-ai-mcp#1458'],
      },
      {
        short: 'hostname not public',
        text: 'The hostname works on your network only.',
        confirmed: ['claude-ai-mcp#124'],
      },
      {
        short: 'scopes the sign-in server refuses',
        text: 'claude.ai asks the sign-in server for more scopes than Claude Code does, and that is refused.',
        confirmed: ['claude-ai-mcp#1399'],
      },
      {
        short: 'URL redirects to another host',
        text: 'The server address redirects to another hostname, and claude.ai drops the token on the way.',
        confirmed: [],
        basis: "listed in Claude's troubleshooting page",
      },
    ],
    notSaid: 'It does not prove that Claude is at fault. It does show that your server works for a client on your own computer.',
    run: `${NPX} fix URL`,
    then: `If nothing is found, test from Google Cloud, the network Claude connects from: ${NPX} URL --from-cloud (this sends your hostname to globalping.io)`,
    seen: ['claude-ai-mcp#1399', 'claude-ai-mcp#1458'],
    docs: [DOCS.claudeTroubleshooting],
    checked,
  },
  {
    id: 'no-request',
    kind: 'symptom',
    heading: 'No request reaches my server',
    app: CLAUDE,
    when: 'You click Connect, Claude shows an error, and your log has no line for it.',
    match: ['no request', 'no requests', 'zero requests', 'zero inbound', 'nothing reaches', 'never reaches', 'nothing in * log', 'log* empty'],
    causes: [
      {
        short: 'a port other than 443',
        text: 'The address has a port in it, such as :8443. Claude connects only on port 443.',
        confirmed: ['claude-ai-mcp#470', 'claude-ai-mcp#541', 'claude-ai-mcp#605', 'claude-ai-mcp#1197'],
      },
      {
        short: 'requests are on other paths',
        text: 'Claude did ask, but on other paths than your MCP endpoint: /.well-known/ or /register. Look at the log of the whole host.',
        confirmed: ['claude-ai-mcp#276', 'claude-ai-mcp#306', 'claude-ai-mcp#355'],
      },
      {
        short: 'firewall blocks Claude first',
        text: 'A firewall, CDN or web host stops the request before your app. Look at the log there.',
        confirmed: ['claude-ai-mcp#1061', 'claude-ai-mcp#1458'],
      },
      {
        short: 'private or IPv6-only address',
        text: 'The hostname gives a private address, or no IPv4 address, so Claude never sends anything.',
        confirmed: [],
        basis: "described in Claude's troubleshooting page",
      },
    ],
    notSaid: 'An empty log does not prove that Claude sent nothing. It shows only that nothing got as far as the place that writes the log.',
    run: `${NPX} URL --from-cloud`,
    then: '--from-cloud tests from Google Cloud, the network Claude connects from, and sends your hostname to globalping.io. It does not use the addresses of Claude itself, so a block on those stays invisible: ask your web host.',
    seen: ['claude-ai-mcp#541', 'claude-ai-mcp#1458'],
    docs: [DOCS.claudeTroubleshooting, DOCS.claudeIps],
    checked,
  },
  {
    id: 'approved-then-nothing',
    kind: 'symptom',
    heading: 'I approved, and then nothing',
    app: CLAUDE,
    when: 'You pressed Approve on the sign-in page. The page seems to do nothing, or Claude says the sign-in did not finish, and your token endpoint gets no request.',
    match: ['approved * then nothing', 'approve * nothing', 'started connecting to * but didnt finish', 'never calls * token', 'never called * token', 'token * never called', 'method not allowed'],
    causes: [
      {
        short: 'consent page blocks the way back',
        text: 'The consent page has a Content-Security-Policy with form-action, and it does not list https://claude.ai. Chrome, Edge and Safari then drop the redirect without a message. Firefox follows it.',
        confirmed: ['claude-ai-mcp#815'],
      },
      {
        short: 'redirect with 307 or 308',
        text: 'The consent form is answered with 307 or 308 (the default in Next.js and FastAPI), so the browser repeats the POST at Claude\'s callback, which says "Method Not Allowed". Use 302 or 303.',
        confirmed: ['claude-ai-mcp#250'],
      },
      {
        short: 'answer names another issuer',
        text: 'The browser returns with an iss that is not the issuer in your metadata, for example because your server gave Claude\'s callback to Google.',
        confirmed: ['claude-ai-mcp#1154'],
      },
    ],
    notSaid: 'A redirect in your server log does not prove that the browser followed it.',
    run: `${NPX} relay URL`,
    then: 'The relay sits between Claude and your server. After one attempt it names each of these causes when it sees it.',
    seen: ['claude-ai-mcp#683', 'claude-ai-mcp#815'],
    docs: [DOCS.formAction, DOCS.rfc9207],
    checked: '2026-12-24',
  },
  {
    id: 'token-then-nothing',
    kind: 'symptom',
    heading: 'A token is issued, then nothing',
    app: CLAUDE,
    when: 'The token endpoint answered 200, and your log shows no request with that token.',
    match: ['token * issued', 'issued * token', 'token * then nothing', 'oauth completes', 'never sends the token', 'never calls'],
    causes: [
      {
        short: 'firewall blocks Claude after sign-in',
        text: 'A bot rule lets sign-in through and blocks the next request, because it comes from another user agent ("Claude-User").',
        confirmed: ['claude-ai-mcp#386', 'claude-ai-mcp#505', 'claude-ai-mcp#630', 'claude-ai-mcp#680', 'claude-ai-mcp#872', 'claude-ai-mcp#1061', 'claude-ai-mcp#1311', 'claude-ai-mcp#1320', 'claude-ai-mcp#1420'],
      },
      {
        short: 'server refuses the new token',
        text: 'The request did arrive, and your server or a gateway answered 401, 403 or 500.',
        confirmed: ['claude-ai-mcp#299', 'claude-ai-mcp#354', 'claude-ai-mcp#454', 'claude-ai-mcp#480', 'claude-ai-mcp#597'],
      },
      {
        short: 'trycloudflare.com address',
        text: 'The server is on a temporary trycloudflare.com address. The same server worked on its own domain.',
        confirmed: ['claude-ai-mcp#1231', 'claude-ai-mcp#1343'],
      },
    ],
    notSaid: "It does not prove that Claude stopped. When Anthropic traced such reports, Claude had often sent the request, and something in front of the app had refused it.",
    run: `${NPX} URL --login`,
    then: RELAY,
    seen: ['claude-ai-mcp#680', 'claude-ai-mcp#1061'],
    docs: ['claude-ai-mcp#125'],
    checked,
  },
];
