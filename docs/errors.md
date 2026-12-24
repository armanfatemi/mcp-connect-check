<!-- Made from src/errors.ts by scripts/errors-doc.ts. Do not edit by hand. -->

# Error messages and their causes

Find the message you see. In a terminal, `npx mcp-connect-check explain "<message>"`
shows the same text.

One message can have many causes. They are listed by how many reports confirmed
each one: the reporter found it, or a maintainer named it. These are small
numbers from the threads we read, not a measure of how common a cause is.

In the commands, `URL` is the address of your MCP server, such as
`https://your-server.example.com/mcp`.

Messages:

- [Couldn't reach the MCP server](#couldnt-reach-the-mcp-server)
- [Authorization with the MCP server failed](#authorization-with-the-mcp-server-failed)
- [You signed in to \[name\], but it then refused Claude's request](#you-signed-in-to-name-but-it-then-refused-claudes-request)
- [Couldn't register with \[name\]'s sign-in service](#couldnt-register-with-names-sign-in-service)
- [The sign-in service for \[name\] turned down Claude's request to connect](#the-sign-in-service-for-name-turned-down-claudes-request-to-connect)
- [Couldn't find \[name\]'s sign-in configuration](#couldnt-find-names-sign-in-configuration)
- [Couldn't start sign-in](#couldnt-start-sign-in)
- [Claude couldn't complete the connection to \[name\]](#claude-couldnt-complete-the-connection-to-name)
- [The sign-in service for \[name\] had a problem](#the-sign-in-service-for-name-had-a-problem)
- [Server not responding](#server-not-responding)
- [Error POSTing to endpoint: Bad Gateway](#error-posting-to-endpoint-bad-gateway)
- [Incompatible auth server: does not support dynamic client registration](#incompatible-auth-server-does-not-support-dynamic-client-registration)
- [connected · tools fetch failed](#connected--tools-fetch-failed)
- [tool parameters array type must have items](#tool-parameters-array-type-must-have-items)
- [MCP startup failed: handshaking with MCP server failed](#mcp-startup-failed-handshaking-with-mcp-server-failed)
- [MCP server \[url\] does not implement OAuth](#mcp-server-url-does-not-implement-oauth)

No message, but a symptom:

- [It works in Claude Code but not in claude.ai](#it-works-in-claude-code-but-not-in-claudeai)
- [No request reaches my server](#no-request-reaches-my-server)
- [I approved, and then nothing](#i-approved-and-then-nothing)
- [A token is issued, then nothing](#a-token-is-issued-then-nothing)

## Couldn't reach the MCP server

> Couldn't reach the MCP server. You can check the server URL and verify the server is running.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** After you click Connect, usually before a sign-in page opens. Newer versions put the name of the connector or "the server" in place of "the MCP server".

**Likely causes:**

1. Claude did reach the server, but its sign-in details are missing or broken: the /.well-known/ documents return 404, or there is no way for Claude to register. *(confirmed in 6 reports: [claude-ai-mcp#145](https://github.com/anthropics/claude-ai-mcp/issues/145), [claude-ai-mcp#249](https://github.com/anthropics/claude-ai-mcp/issues/249), [claude-ai-mcp#276](https://github.com/anthropics/claude-ai-mcp/issues/276), [claude-ai-mcp#306](https://github.com/anthropics/claude-ai-mcp/issues/306), [claude-ai-mcp#345](https://github.com/anthropics/claude-ai-mcp/issues/345), [claude-ai-mcp#355](https://github.com/anthropics/claude-ai-mcp/issues/355))*
2. The address has a port in it, such as :8443. Claude connects only on port 443. *(confirmed in 4 reports: [claude-ai-mcp#470](https://github.com/anthropics/claude-ai-mcp/issues/470), [claude-ai-mcp#541](https://github.com/anthropics/claude-ai-mcp/issues/541), [claude-ai-mcp#605](https://github.com/anthropics/claude-ai-mcp/issues/605), [claude-ai-mcp#1197](https://github.com/anthropics/claude-ai-mcp/issues/1197))*
3. The server did not answer Claude at that moment: it was asleep on a free hosting plan, DNS was down, or the TLS connection was reset. The check waits up to 45 seconds for a sleeping server and says how long it took. *(confirmed in 3 reports: [claude-ai-mcp#449](https://github.com/anthropics/claude-ai-mcp/issues/449), [claude-ai-mcp#475](https://github.com/anthropics/claude-ai-mcp/issues/475), [claude-ai-mcp#953](https://github.com/anthropics/claude-ai-mcp/issues/953))*
4. A firewall, CDN or web host blocks Claude's addresses or its user agent. Your own log can stay empty. *(confirmed in 2 reports: [claude-ai-mcp#205](https://github.com/anthropics/claude-ai-mcp/issues/205), [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458))*
5. You saved a token or header in the connector, and the server refuses it. A copy and paste error is enough. *(confirmed in 2 reports: [claude-ai-mcp#1001](https://github.com/anthropics/claude-ai-mcp/issues/1001), [claude-ai-mcp#1026](https://github.com/anthropics/claude-ai-mcp/issues/1026))*
6. The hostname gives a private address, or no IPv4 address, outside your own network. *(not confirmed in a report we read; first in the list in Claude's troubleshooting page)*

**What it does not tell you:** It does not say that the server is unreachable. In many of these reports Claude did get an answer, but not one it could use.

**Run this next:**

```sh
npx mcp-connect-check fix URL
```

If nothing is found, test from Google Cloud, the network Claude connects from: npx mcp-connect-check URL --from-cloud (this sends your hostname to globalping.io)

**Seen in:** [claude-ai-mcp#541](https://github.com/anthropics/claude-ai-mcp/issues/541), [claude-ai-mcp#1026](https://github.com/anthropics/claude-ai-mcp/issues/1026), [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458), <https://claude.com/docs/connectors/building/troubleshooting>. **Docs:** <https://claude.com/docs/connectors/building/troubleshooting>. Read on 2026-12-23.

## Authorization with the MCP server failed

> Authorization with the MCP server failed. You can check your credentials and permissions.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** Usually after you signed in and approved, when the browser returns to Claude. Some people see it before the sign-in page opens.

**Likely causes:**

1. A bot rule (Cloudflare "Block AI bots", the Vercel firewall and others) lets sign-in through, then blocks the first real request, which comes from the user agent "Claude-User". Your app's log shows nothing. *(confirmed in 9 reports: [claude-ai-mcp#386](https://github.com/anthropics/claude-ai-mcp/issues/386), [claude-ai-mcp#505](https://github.com/anthropics/claude-ai-mcp/issues/505), [claude-ai-mcp#569](https://github.com/anthropics/claude-ai-mcp/issues/569), [claude-ai-mcp#630](https://github.com/anthropics/claude-ai-mcp/issues/630), [claude-ai-mcp#634](https://github.com/anthropics/claude-ai-mcp/issues/634), [claude-ai-mcp#680](https://github.com/anthropics/claude-ai-mcp/issues/680), [claude-ai-mcp#872](https://github.com/anthropics/claude-ai-mcp/issues/872), [claude-ai-mcp#883](https://github.com/anthropics/claude-ai-mcp/issues/883), [claude-ai-mcp#1061](https://github.com/anthropics/claude-ai-mcp/issues/1061))*
2. Your own server, or a gateway in front of it, answers 401, 403 or 500 to the first request with the new token. For Salesforce, turn on JWT-based access tokens in the External Client App. *(confirmed in 8 reports: [claude-ai-mcp#299](https://github.com/anthropics/claude-ai-mcp/issues/299), [claude-ai-mcp#354](https://github.com/anthropics/claude-ai-mcp/issues/354), [claude-ai-mcp#454](https://github.com/anthropics/claude-ai-mcp/issues/454), [claude-ai-mcp#480](https://github.com/anthropics/claude-ai-mcp/issues/480), [claude-ai-mcp#597](https://github.com/anthropics/claude-ai-mcp/issues/597), [claude-ai-mcp#626](https://github.com/anthropics/claude-ai-mcp/issues/626), [claude-ai-mcp#782](https://github.com/anthropics/claude-ai-mcp/issues/782), [claude-ai-mcp#1093](https://github.com/anthropics/claude-ai-mcp/issues/1093))*
3. The sign-in server refuses to turn the code into a token. With a client ID you typed in, the secret may be missing: GitHub always wants one. With Microsoft Entra: the resource and scope do not belong together, the callback is registered as "Web" and no secret is entered, or it is registered as "SPA", which never works. *(confirmed in 6 reports: [claude-ai-mcp#240](https://github.com/anthropics/claude-ai-mcp/issues/240), [claude-ai-mcp#517](https://github.com/anthropics/claude-ai-mcp/issues/517), [claude-ai-mcp#559](https://github.com/anthropics/claude-ai-mcp/issues/559), [claude-ai-mcp#894](https://github.com/anthropics/claude-ai-mcp/issues/894), [claude-ai-mcp#1000](https://github.com/anthropics/claude-ai-mcp/issues/1000), [claude-ai-mcp#1134](https://github.com/anthropics/claude-ai-mcp/issues/1134))*
4. The MCP server or the sign-in server is on a port other than 443. Your browser reaches it, Claude does not. *(confirmed in 2 reports: [claude-ai-mcp#719](https://github.com/anthropics/claude-ai-mcp/issues/719), [claude-ai-mcp#1028](https://github.com/anthropics/claude-ai-mcp/issues/1028))*
5. Your server does not name the scopes it needs, so Claude asks for every scope the sign-in server lists, and that is refused. *(confirmed in 1 report: [claude-ai-mcp#1084](https://github.com/anthropics/claude-ai-mcp/issues/1084))*
6. The browser returns to Claude with an iss that is not the issuer in your metadata, so Claude stops before it asks for a token. This happens when your server gives Claude's callback to Google or another provider, instead of one of its own. *(confirmed in 1 report: [claude-ai-mcp#1154](https://github.com/anthropics/claude-ai-mcp/issues/1154))*
7. The hostname works on your network only. Your browser can open the sign-in page, but Claude cannot reach the token endpoint. *(confirmed in 1 report: [claude-ai-mcp#124](https://github.com/anthropics/claude-ai-mcp/issues/124))*
8. The server address redirects to another hostname, and the token is dropped on the way. *(not confirmed in a report we read; listed in Claude's troubleshooting page)*

**What it does not tell you:** It does not say that your password or permissions are wrong. In most of these reports sign-in itself had worked.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

If nothing is found, put the relay in between to see which side stops: npx mcp-connect-check relay URL

**Seen in:** [claude-ai-mcp#569](https://github.com/anthropics/claude-ai-mcp/issues/569), [claude-ai-mcp#883](https://github.com/anthropics/claude-ai-mcp/issues/883), <https://claude.com/docs/connectors/building/troubleshooting>. **Docs:** <https://claude.com/docs/connectors/building/troubleshooting>, [claude-ai-mcp#125](https://github.com/anthropics/claude-ai-mcp/issues/125). Read on 2026-12-23.

## You signed in to [name], but it then refused Claude's request

> You signed in to [name], but it then refused Claude's request. Your account there may not allow access from Claude, or a firewall may be blocking Claude.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** Right after you signed in and approved. Claude has a token, and the first request with it did not work.

**Likely causes:**

1. A bot or managed rule (Cloudflare, Vercel, AWS WAF) lets sign-in through and blocks the requests that follow. *(confirmed in 3 reports: [claude-ai-mcp#1311](https://github.com/anthropics/claude-ai-mcp/issues/1311), [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [claude-ai-mcp#1420](https://github.com/anthropics/claude-ai-mcp/issues/1420))*
2. The server is on a temporary trycloudflare.com address. The same server worked on its own domain. *(confirmed in 1 report: [claude-ai-mcp#1231](https://github.com/anthropics/claude-ai-mcp/issues/1231))*
3. Your account on that service may not use the MCP server, or the server refuses the token. *(not confirmed in a report we read; named in the message itself)*

**What it does not tell you:** It does not say who refused. The answer may come from a firewall in front of your server, so your app may never have seen a request.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

If nothing is found, put the relay in between to see which side stops: npx mcp-connect-check relay URL

**Seen in:** [claude-ai-mcp#1311](https://github.com/anthropics/claude-ai-mcp/issues/1311), [claude-ai-mcp#1420](https://github.com/anthropics/claude-ai-mcp/issues/1420). **Docs:** [claude-ai-mcp#125](https://github.com/anthropics/claude-ai-mcp/issues/125). Read on 2026-12-23.

## Couldn't register with [name]'s sign-in service

> Couldn't register with [name]'s sign-in service. You can try again, or add an OAuth Client ID in the connector settings.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** After you click Connect, before a sign-in page opens. Claude tried to register itself with the sign-in server.

**Likely causes:**

1. The sign-in server refused the registration: too many requests (429), or sign-up by apps is not open to everyone (Salesforce). *(confirmed in 5 reports: [claude-ai-mcp#413](https://github.com/anthropics/claude-ai-mcp/issues/413), [claude-ai-mcp#436](https://github.com/anthropics/claude-ai-mcp/issues/436), [claude-ai-mcp#794](https://github.com/anthropics/claude-ai-mcp/issues/794), [claude-ai-mcp#983](https://github.com/anthropics/claude-ai-mcp/issues/983), [claude-ai-mcp#1114](https://github.com/anthropics/claude-ai-mcp/issues/1114))*
2. The address is not an MCP endpoint: the path (often /mcp) is missing, or it is an ordinary web page. Such a server may need no sign-in at all. The check looks for the right address on the same site and names it if it finds one. *(confirmed in 5 reports: [claude-ai-mcp#402](https://github.com/anthropics/claude-ai-mcp/issues/402), [claude-ai-mcp#425](https://github.com/anthropics/claude-ai-mcp/issues/425), [claude-ai-mcp#426](https://github.com/anthropics/claude-ai-mcp/issues/426), [claude-ai-mcp#489](https://github.com/anthropics/claude-ai-mcp/issues/489), [claude-ai-mcp#1017](https://github.com/anthropics/claude-ai-mcp/issues/1017))*
3. The /.well-known/ documents are missing, are not JSON, or name a different server than the address you entered. *(confirmed in 5 reports: [claude-ai-mcp#430](https://github.com/anthropics/claude-ai-mcp/issues/430), [claude-ai-mcp#466](https://github.com/anthropics/claude-ai-mcp/issues/466), [claude-ai-mcp#560](https://github.com/anthropics/claude-ai-mcp/issues/560), [claude-ai-mcp#565](https://github.com/anthropics/claude-ai-mcp/issues/565), [claude-ai-mcp#766](https://github.com/anthropics/claude-ai-mcp/issues/766))*
4. Claude could not connect to the server at all. Registration is only the last thing it tried. *(confirmed in 3 reports: [claude-ai-mcp#435](https://github.com/anthropics/claude-ai-mcp/issues/435), [claude-ai-mcp#457](https://github.com/anthropics/claude-ai-mcp/issues/457), [claude-ai-mcp#724](https://github.com/anthropics/claude-ai-mcp/issues/724))*
5. A firewall or hosting platform answers 403 to Claude, including on the registration request. *(confirmed in 2 reports: [claude-ai-mcp#594](https://github.com/anthropics/claude-ai-mcp/issues/594), [claude-ai-mcp#824](https://github.com/anthropics/claude-ai-mcp/issues/824))*
6. The sign-in server lists client_secret_post in token_endpoint_auth_methods_supported, so Claude registers with it, but the server registers only clients without a secret. List only "none", or accept the method. *(confirmed in 2 reports: [claude-ai-mcp#1043](https://github.com/anthropics/claude-ai-mcp/issues/1043), [ai-budget-assistant#931](https://github.com/micode-ai/ai-budget-assistant/issues/931))*

**What it does not tell you:** It does not say that registration is the problem. Claude also tries to register when it found no sign-in details at all, and then shows this message.

**Run this next:**

```sh
npx mcp-connect-check fix URL
```

If your sign-in server has no open registration (Microsoft Entra, Salesforce), create a client there yourself and enter its client ID in the connector. The check shows how, and tests the client with --client-id.

**Seen in:** [claude-ai-mcp#426](https://github.com/anthropics/claude-ai-mcp/issues/426), [claude-ai-mcp#436](https://github.com/anthropics/claude-ai-mcp/issues/436). **Docs:** <https://claude.com/docs/connectors/building/authentication>, <https://claude.com/docs/connectors/building/troubleshooting>. Read on 2026-12-23.

## The sign-in service for [name] turned down Claude's request to connect

> The sign-in service for [name] turned down Claude's request to connect. An admin of that service at your organization may need to allow Claude there first.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** Right after you click Connect, or on the sign-in page. The sign-in server sent the browser back with an error.

**Likely causes:**

1. Your server does not list scopes_supported in its resource metadata, so Claude asks for every scope the sign-in server lists, and that is refused (invalid_scope). *(confirmed in 1 report: [claude-ai-mcp#1399](https://github.com/anthropics/claude-ai-mcp/issues/1399))*
2. An admin of the service has to allow Claude, or your user, first. *(not confirmed in a report we read; named in the message itself)*

**What it does not tell you:** It does not say what was refused. The reason (such as invalid_scope) is in the log of the sign-in server.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

Look in the log of your sign-in server for the refused request. The check may ask for fewer scopes than Claude does, so it can pass while Claude is refused.

**Seen in:** [claude-ai-mcp#1399](https://github.com/anthropics/claude-ai-mcp/issues/1399), [claude-ai-mcp#1422](https://github.com/anthropics/claude-ai-mcp/issues/1422). **Docs:** <https://claude.com/docs/connectors/building/authentication>. Read on 2026-12-23.

## Couldn't find [name]'s sign-in configuration

> Couldn't find [name]'s sign-in configuration. The server's OAuth setup may be incomplete or not publicly reachable.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** After you click Connect, before a sign-in page opens. Claude was looking for the /.well-known/ documents.

**Likely causes:**

1. The issuer has a path in it, and the document Claude read names an issuer that does not belong to that address. Using the bare origin as issuer fixed it. *(confirmed in 1 report: [claude-ai-mcp#1413](https://github.com/anthropics/claude-ai-mcp/issues/1413))*
2. The request from Claude never reached the server, although the documents are fine. *(not confirmed in a report we read; reported in claude-ai-mcp#1467, which is still open)*

**What it does not tell you:** It does not say which document is wrong, or whether Claude got an answer at all.

**Run this next:**

```sh
npx mcp-connect-check fix URL
```

If nothing is found, test from Google Cloud, the network Claude connects from: npx mcp-connect-check URL --from-cloud (this sends your hostname to globalping.io)

**Seen in:** [claude-ai-mcp#1413](https://github.com/anthropics/claude-ai-mcp/issues/1413), [claude-ai-mcp#1467](https://github.com/anthropics/claude-ai-mcp/issues/1467). **Docs:** <https://claude.com/docs/connectors/building/authentication>, <https://claude.com/docs/connectors/building/troubleshooting>. Read on 2026-12-23.

## Couldn't start sign-in

> Couldn't start sign-in. Try again.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** After you click Connect. The browser never opens a sign-in page.

**Likely causes:**

1. The client ID entered in the connector may not be used for this server. One Microsoft Dataverse connector used an ID that belongs to another Microsoft connector; registering its own Entra app fixed it. The page itself showed "Couldn't reach" there; this text was in the answer behind it. *(confirmed in 1 report: [claude-ai-mcp#1255](https://github.com/anthropics/claude-ai-mcp/issues/1255))*
2. The sign-in server lists client_secret_post, and then refuses to register Claude with it. Claude Code still connects, because it asks for no secret. *(confirmed in 1 report: <https://github.com/memroot/plugins/issues/15>)*
3. The request from Claude never reached the server, for example because the web host blocks some of its addresses. *(not confirmed in a report we read; reported for a WordPress site in claude-ai-mcp#1453, which is still open)*

**What it does not tell you:** It gives no reason. In Claude on the web, the answer to the start-auth request in your browser's network tab has an error_code that says more.

**Run this next:**

```sh
npx mcp-connect-check fix URL
```

If nothing is found, test from Google Cloud, the network Claude connects from: npx mcp-connect-check URL --from-cloud (this sends your hostname to globalping.io)

**Seen in:** [claude-ai-mcp#1255](https://github.com/anthropics/claude-ai-mcp/issues/1255), [claude-ai-mcp#1453](https://github.com/anthropics/claude-ai-mcp/issues/1453). **Docs:** <https://claude.com/docs/connectors/building/troubleshooting>. Read on 2026-12-23.

## Claude couldn't complete the connection to [name]

> Claude couldn't complete the connection to [name]. Try again. If the problem persists, share this reference with support: ofid_…

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** After you signed in and approved, when the browser returns to Claude.

**Likely causes:**

1. The sign-in server gave Claude a code, but the code was never turned into a token. *(not confirmed in a report we read; seen in claude-ai-mcp#1407, which is still open. Someone else found that this server blocks the user agent Claude uses for sign-in)*

**What it does not tell you:** It does not say whether Claude never asked for the token, or asked and was refused.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

If nothing is found, put the relay in between to see which side stops: npx mcp-connect-check relay URL

**Seen in:** [claude-ai-mcp#1407](https://github.com/anthropics/claude-ai-mcp/issues/1407). **Docs:** <https://claude.com/docs/connectors/building/authentication>. Read on 2026-12-23.

## The sign-in service for [name] had a problem

> The sign-in service for [name] had a problem. Try again in a few minutes.

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** After you signed in and approved, when the browser returns to Claude.

**Likely causes:**

1. The token endpoint fails, for example because it does not accept the way a client was registered. *(not confirmed in a report we read; suggested in claude-ai-mcp#1448, which is still open)*

**What it does not tell you:** It does not say what the sign-in server answered. If you do not run that server, only its operator can see that.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

If this is a connector from the directory, report it to the service with the ofid_ reference and the time.

**Seen in:** [claude-ai-mcp#1448](https://github.com/anthropics/claude-ai-mcp/issues/1448). **Docs:** <https://claude.com/docs/connectors/building/authentication>. Read on 2026-12-23.

## Server not responding

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** In Settings > Connectors, next to a connector, or in a chat that uses it. A longer form is "Your account was authorized, but [name] didn't respond".

**Likely causes:**

1. The server does respond, but answers 403 to requests with your token. *(confirmed in 1 report: [claude-ai-mcp#1149](https://github.com/anthropics/claude-ai-mcp/issues/1149))*
2. The server is on a temporary trycloudflare.com address, and Claude stops after sign-in. *(confirmed in 1 report: [claude-ai-mcp#1343](https://github.com/anthropics/claude-ai-mcp/issues/1343))*
3. It stopped by itself, with nothing changed on the server. *(confirmed in 1 report: [claude-ai-mcp#1326](https://github.com/anthropics/claude-ai-mcp/issues/1326))*

**What it does not tell you:** It does not say that your server is down. In these reports it was up.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

If nothing is found, put the relay in between to see which side stops: npx mcp-connect-check relay URL

**Seen in:** [claude-ai-mcp#1149](https://github.com/anthropics/claude-ai-mcp/issues/1149), [claude-ai-mcp#1343](https://github.com/anthropics/claude-ai-mcp/issues/1343), [claude-ai-mcp#1358](https://github.com/anthropics/claude-ai-mcp/issues/1358). **Docs:** <https://claude.com/docs/connectors/building/troubleshooting>. Read on 2026-12-23.

## Error POSTing to endpoint: Bad Gateway

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** In a chat, when Claude calls a tool of a connector that is already connected. Often the same call works a moment later.

**Likely causes:**

1. The call was lost between Claude and your server. The server's log has no line for it. *(not confirmed in a report we read; reported in claude-ai-mcp#1185, #1444 and #1460, all still open. Several sites are on the same web host (DreamHost), so a limit at the host is suspected)*
2. A fault on Claude's side that ended by itself. *(not confirmed in a report we read; the reporter of claude-ai-mcp#1326 saw it end with nothing changed)*

**What it does not tell you:** It does not say whose gateway failed. Look for the call in your access log first: if it is there, your own proxy or app sent the error.

**Run this next:**

```sh
npx mcp-connect-check URL --from-cloud
```

The check connects once and never calls a tool, so it can miss a fault that comes and goes. Compare the times of failed calls with your access log, and send both to your web host and to Anthropic. (--from-cloud sends your hostname to globalping.io.)

**Seen in:** [claude-ai-mcp#1185](https://github.com/anthropics/claude-ai-mcp/issues/1185), [claude-ai-mcp#1444](https://github.com/anthropics/claude-ai-mcp/issues/1444), [claude-ai-mcp#1460](https://github.com/anthropics/claude-ai-mcp/issues/1460). **Docs:** <https://platform.claude.com/docs/en/api/ip-addresses>. Read on 2026-12-23.

## Incompatible auth server: does not support dynamic client registration

**Shown by:** Claude Code. Codex says "Dynamic client registration not supported".

**When:** When you authenticate a server, in /mcp or with "codex mcp login". No browser opens.

**Likely causes:**

1. The sign-in server does not let apps register themselves (GitHub and Slack were reported). Give Claude Code a client ID with --client-id, or a token with --header. *(confirmed in 3 reports: [claude-code#3273](https://github.com/anthropics/claude-code/issues/3273), [claude-code#3433](https://github.com/anthropics/claude-code/issues/3433), [claude-code#18009](https://github.com/anthropics/claude-code/issues/18009))*
2. You did set up a token, but the server refused it, for example because it expired. Claude Code then tries to sign in instead. *(confirmed in 1 report: [claude-code#78534](https://github.com/anthropics/claude-code/issues/78534))*

**What it does not tell you:** It does not say that the server is broken. Many services want you to create the client yourself. It also does not say that a token you configured was refused first.

**Run this next:**

```sh
npx mcp-connect-check fix URL --host claude-code
```

For Codex, use --host codex. When you have a client ID, add --client-id to test it. If it is not your server, look in its documentation for a client ID or an access token.

**Seen in:** [claude-code#18009](https://github.com/anthropics/claude-code/issues/18009), [claude-code#3433](https://github.com/anthropics/claude-code/issues/3433), [codex#15818](https://github.com/openai/codex/issues/15818), <https://code.claude.com/docs/en/mcp>. **Docs:** <https://code.claude.com/docs/en/mcp>, <https://learn.chatgpt.com/docs/extend/mcp>. Read on 2026-12-23.

## connected · tools fetch failed

**Shown by:** Claude Code

**When:** In /mcp, next to a server, often right after "Authentication successful". The tools are missing, and calls ask you to sign in again.

**Likely causes:**

1. Google's Workspace MCP servers (Gmail, Calendar, Drive and others) answer 401 invalid_token to clients without this setting. In the Google Cloud console, open the client, tick "Use this client for an AI-powered agent", save, and sign in again. *(confirmed in 1 report: [claude-code#112640](https://github.com/anthropics/claude-code/issues/112640))*
2. The server answers tools/list with the tools, but with an HTTP error status, and Claude Code throws them away. Google does this with 403 while the MCP API is not enabled in your Google Cloud project, or the project is not in the preview program that a server needs. *(confirmed in 1 report: [claude-code#112072](https://github.com/anthropics/claude-code/issues/112072))*

**What it does not tell you:** It does not give the HTTP status. It does not say that you have to sign in again, although a tool call may ask for that.

**Run this next:**

```sh
npx mcp-connect-check URL --host claude-code --login
```

For a server that needs a client ID, such as those of Google, add --client-id. The check shows which status the tool list came with.

**Seen in:** [claude-code#112640](https://github.com/anthropics/claude-code/issues/112640), [claude-code#112072](https://github.com/anthropics/claude-code/issues/112072). **Docs:** <https://developers.google.com/workspace/guides/configure-mcp-servers>, <https://code.claude.com/docs/en/mcp>. Read on 2026-12-24.

## tool parameters array type must have items

> Failed to validate tool [name]: Error: tool parameters array type must have items

**Shown by:** VS Code (Copilot chat)

**When:** In chat, once the server has started and its tools were found. In some versions no message works while the server is on, not even one that has nothing to do with it.

**Likely causes:**

1. A parameter of the tool is declared as {"type": "array"} without "items". Add what the array holds, for example "items": {"type": "string"}. If the server is not yours, turn the named tool off in the tool picker, or update VS Code: 1.148 and later handle it better. *(confirmed in 3 reports: [vscode#325618](https://github.com/microsoft/vscode/issues/325618), [cms#20329](https://github.com/craftcms/cms/issues/20329), [godot-mcp#31](https://github.com/tugcantopaloglu/godot-mcp/issues/31))*

**What it does not tell you:** It names one tool, but there can be more. The connection and the sign-in are fine.

**Run this next:**

```sh
npx mcp-connect-check URL --host vscode
```

If the server needs sign-in, add --login: the tools are only visible after it.

**Seen in:** [vscode#325618](https://github.com/microsoft/vscode/issues/325618), [cms#20329](https://github.com/craftcms/cms/issues/20329). **Docs:** <https://code.visualstudio.com/api/extension-guides/ai/mcp>. Read on 2026-12-24.

## MCP startup failed: handshaking with MCP server failed

**Shown by:** Codex (CLI, desktop app and IDE extension)

**When:** When Codex starts and connects to its servers. The useful part comes after this text, such as "Auth required" or "error decoding response body".

**Likely causes:**

1. The server named in the message is codex_apps. That is OpenAI's own server, not yours. It went away by itself or with an update. *(confirmed in 3 reports: [codex#27002](https://github.com/openai/codex/issues/27002), [codex#34177](https://github.com/openai/codex/issues/34177), [codex#42561](https://github.com/openai/codex/issues/42561))*
2. "when send initialized notification": the server has to answer that notification with HTTP 202 and no body. The check shows a warning for this. *(confirmed in 1 report: [codex#20982](https://github.com/openai/codex/issues/20982))*
3. "error decoding response body" on Windows: HTTPS scanning in an antivirus program (Avast in the confirmed case) breaks the answer. *(confirmed in 1 report: [codex#48504](https://github.com/openai/codex/issues/48504))*
4. "Auth required": Codex has no valid sign-in for this server. Run "codex mcp login" with the name of the server. *(not confirmed in a report we read; the command is in OpenAI's documentation; in codex#53467 it did not help)*

**What it does not tell you:** It does not say whether the server is remote. Codex shows the same text for a program on your own computer that failed to start, and this tool cannot help with those.

**Run this next:**

```sh
npx mcp-connect-check fix URL --host codex
```

If nothing is found, see what Codex really sends: npx mcp-connect-check relay URL

**Seen in:** [codex#6020](https://github.com/openai/codex/issues/6020), [codex#20982](https://github.com/openai/codex/issues/20982), [codex#53467](https://github.com/openai/codex/issues/53467). **Docs:** <https://learn.chatgpt.com/docs/extend/mcp>. Read on 2026-12-23.

## MCP server [url] does not implement OAuth

**Shown by:** ChatGPT

**When:** When you add a custom MCP server and ChatGPT looks for its sign-in details.

**Likely causes:**

1. A firewall blocked the request for the sign-in details. One site owner saw it arrive with the user agent "curl/8.5.0". The check does not send that user agent, so look in your firewall log. *(confirmed in 1 report: <https://community.openai.com/t/1394731>)*
2. The server really has no sign-in, and Authentication is set to OAuth in ChatGPT. Choose "No authentication". *(not confirmed in a report we read; suggested by another user in the same thread)*
3. The /.well-known/ documents are missing or broken. *(not confirmed in a report we read; follows from OpenAI's documentation)*

**What it does not tell you:** It does not say that your server lacks OAuth. ChatGPT also showed it when its request was blocked, and in one report when no request arrived.

**Run this next:**

```sh
npx mcp-connect-check fix URL --host chatgpt
```

If nothing is found, look in the log of your firewall or CDN for the time you added the server.

**Seen in:** <https://community.openai.com/t/1394731>, <https://community.openai.com/t/1386102>. **Docs:** <https://developers.openai.com/plugins/build/auth>. Read on 2026-12-23.

## It works in Claude Code but not in claude.ai

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** Claude Code, curl and the MCP Inspector connect from your computer. claude.ai, also inside the Desktop app, connects from servers of Anthropic.

**Likely causes:**

1. A firewall, CDN or web host lets your computer through and blocks the addresses or the user agent of Claude. *(confirmed in 3 reports: [claude-ai-mcp#386](https://github.com/anthropics/claude-ai-mcp/issues/386), [claude-ai-mcp#872](https://github.com/anthropics/claude-ai-mcp/issues/872), [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458))*
2. The hostname works on your network only. *(confirmed in 1 report: [claude-ai-mcp#124](https://github.com/anthropics/claude-ai-mcp/issues/124))*
3. claude.ai asks the sign-in server for more scopes than Claude Code does, and that is refused. *(confirmed in 1 report: [claude-ai-mcp#1399](https://github.com/anthropics/claude-ai-mcp/issues/1399))*
4. The server address redirects to another hostname, and claude.ai drops the token on the way. *(not confirmed in a report we read; listed in Claude's troubleshooting page)*

**What it does not tell you:** It does not prove that Claude is at fault. It does show that your server works for a client on your own computer.

**Run this next:**

```sh
npx mcp-connect-check fix URL
```

If nothing is found, test from Google Cloud, the network Claude connects from: npx mcp-connect-check URL --from-cloud (this sends your hostname to globalping.io)

**Seen in:** [claude-ai-mcp#1399](https://github.com/anthropics/claude-ai-mcp/issues/1399), [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458). **Docs:** <https://claude.com/docs/connectors/building/troubleshooting>. Read on 2026-12-23.

## No request reaches my server

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** You click Connect, Claude shows an error, and your log has no line for it.

**Likely causes:**

1. The address has a port in it, such as :8443. Claude connects only on port 443. *(confirmed in 4 reports: [claude-ai-mcp#470](https://github.com/anthropics/claude-ai-mcp/issues/470), [claude-ai-mcp#541](https://github.com/anthropics/claude-ai-mcp/issues/541), [claude-ai-mcp#605](https://github.com/anthropics/claude-ai-mcp/issues/605), [claude-ai-mcp#1197](https://github.com/anthropics/claude-ai-mcp/issues/1197))*
2. Claude did ask, but on other paths than your MCP endpoint: /.well-known/ or /register. Look at the log of the whole host. *(confirmed in 3 reports: [claude-ai-mcp#276](https://github.com/anthropics/claude-ai-mcp/issues/276), [claude-ai-mcp#306](https://github.com/anthropics/claude-ai-mcp/issues/306), [claude-ai-mcp#355](https://github.com/anthropics/claude-ai-mcp/issues/355))*
3. A firewall, CDN or web host stops the request before your app. Look at the log there. *(confirmed in 2 reports: [claude-ai-mcp#1061](https://github.com/anthropics/claude-ai-mcp/issues/1061), [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458))*
4. The hostname gives a private address, or no IPv4 address, so Claude never sends anything. *(not confirmed in a report we read; described in Claude's troubleshooting page)*

**What it does not tell you:** An empty log does not prove that Claude sent nothing. It shows only that nothing got as far as the place that writes the log.

**Run this next:**

```sh
npx mcp-connect-check URL --from-cloud
```

--from-cloud tests from Google Cloud, the network Claude connects from, and sends your hostname to globalping.io. It does not use the addresses of Claude itself, so a block on those stays invisible: ask your web host.

**Seen in:** [claude-ai-mcp#541](https://github.com/anthropics/claude-ai-mcp/issues/541), [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458). **Docs:** <https://claude.com/docs/connectors/building/troubleshooting>, <https://platform.claude.com/docs/en/api/ip-addresses>. Read on 2026-12-23.

## I approved, and then nothing

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** You pressed Approve on the sign-in page. The page seems to do nothing, or Claude says the sign-in did not finish, and your token endpoint gets no request.

**Likely causes:**

1. The consent page has a Content-Security-Policy with form-action, and it does not list https://claude.ai. Chrome, Edge and Safari then drop the redirect without a message. Firefox follows it. *(confirmed in 1 report: [claude-ai-mcp#815](https://github.com/anthropics/claude-ai-mcp/issues/815))*
2. The consent form is answered with 307 or 308 (the default in Next.js and FastAPI), so the browser repeats the POST at Claude's callback, which says "Method Not Allowed". Use 302 or 303. *(confirmed in 1 report: [claude-ai-mcp#250](https://github.com/anthropics/claude-ai-mcp/issues/250))*
3. The browser returns with an iss that is not the issuer in your metadata, for example because your server gave Claude's callback to Google. *(confirmed in 1 report: [claude-ai-mcp#1154](https://github.com/anthropics/claude-ai-mcp/issues/1154))*

**What it does not tell you:** A redirect in your server log does not prove that the browser followed it.

**Run this next:**

```sh
npx mcp-connect-check relay URL
```

The relay sits between Claude and your server. After one attempt it names each of these causes when it sees it.

**Seen in:** [claude-ai-mcp#683](https://github.com/anthropics/claude-ai-mcp/issues/683), [claude-ai-mcp#815](https://github.com/anthropics/claude-ai-mcp/issues/815). **Docs:** <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action>, <https://www.rfc-editor.org/rfc/rfc9207>. Read on 2026-12-24.

## A token is issued, then nothing

**Shown by:** Claude (claude.ai, Desktop, mobile)

**When:** The token endpoint answered 200, and your log shows no request with that token.

**Likely causes:**

1. A bot rule lets sign-in through and blocks the next request, because it comes from another user agent ("Claude-User"). *(confirmed in 9 reports: [claude-ai-mcp#386](https://github.com/anthropics/claude-ai-mcp/issues/386), [claude-ai-mcp#505](https://github.com/anthropics/claude-ai-mcp/issues/505), [claude-ai-mcp#630](https://github.com/anthropics/claude-ai-mcp/issues/630), [claude-ai-mcp#680](https://github.com/anthropics/claude-ai-mcp/issues/680), [claude-ai-mcp#872](https://github.com/anthropics/claude-ai-mcp/issues/872), [claude-ai-mcp#1061](https://github.com/anthropics/claude-ai-mcp/issues/1061), [claude-ai-mcp#1311](https://github.com/anthropics/claude-ai-mcp/issues/1311), [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [claude-ai-mcp#1420](https://github.com/anthropics/claude-ai-mcp/issues/1420))*
2. The request did arrive, and your server or a gateway answered 401, 403 or 500. *(confirmed in 5 reports: [claude-ai-mcp#299](https://github.com/anthropics/claude-ai-mcp/issues/299), [claude-ai-mcp#354](https://github.com/anthropics/claude-ai-mcp/issues/354), [claude-ai-mcp#454](https://github.com/anthropics/claude-ai-mcp/issues/454), [claude-ai-mcp#480](https://github.com/anthropics/claude-ai-mcp/issues/480), [claude-ai-mcp#597](https://github.com/anthropics/claude-ai-mcp/issues/597))*
3. The server is on a temporary trycloudflare.com address. The same server worked on its own domain. *(confirmed in 2 reports: [claude-ai-mcp#1231](https://github.com/anthropics/claude-ai-mcp/issues/1231), [claude-ai-mcp#1343](https://github.com/anthropics/claude-ai-mcp/issues/1343))*

**What it does not tell you:** It does not prove that Claude stopped. When Anthropic traced such reports, Claude had often sent the request, and something in front of the app had refused it.

**Run this next:**

```sh
npx mcp-connect-check URL --login
```

If nothing is found, put the relay in between to see which side stops: npx mcp-connect-check relay URL

**Seen in:** [claude-ai-mcp#680](https://github.com/anthropics/claude-ai-mcp/issues/680), [claude-ai-mcp#1061](https://github.com/anthropics/claude-ai-mcp/issues/1061). **Docs:** [claude-ai-mcp#125](https://github.com/anthropics/claude-ai-mcp/issues/125). Read on 2026-12-23.
