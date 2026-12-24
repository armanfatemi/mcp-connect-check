# mcp-connect-check

Your remote MCP server works in curl or the Inspector, but Claude, ChatGPT,
Cursor, VS Code or Codex won't connect. Run this in your server's project
folder, with your own address:

```sh
npx mcp-connect-check fix https://your-server.example.com/mcp
```

It connects the way Claude does, stops at the first problem, and shows how to
fix it. If the server runs only on your own computer (`http://localhost…`), add
`--allow-local`. Claude itself needs a public `https://` address. For another app, add `--host chatgpt`, `cursor`, `vscode`, `codex` or
`claude-code`. You need Node 22.18 or later.

## I see this message

`URL` stands for the address of your server. Click a message for all known
causes, with sources.

<!-- errors:start, made from src/errors.ts by scripts/errors-doc.ts -->
| You see | Likely causes | Run `npx mcp-connect-check` with |
|---|---|---|
| [Couldn't reach the MCP server](docs/errors.md#couldnt-reach-the-mcp-server) | sign-in setup missing or broken; a port other than 443; server down, asleep or failing TLS | `fix URL` |
| [Authorization with the MCP server failed](docs/errors.md#authorization-with-the-mcp-server-failed) | firewall blocks Claude after sign-in; server refuses the new token; code exchange refused | `URL --login` |
| [You signed in to \[name\], but it then refused Claude's request](docs/errors.md#you-signed-in-to-name-but-it-then-refused-claudes-request) | firewall blocks Claude after sign-in; trycloudflare.com address; your account has no access | `URL --login` |
| [Couldn't register with \[name\]'s sign-in service](docs/errors.md#couldnt-register-with-names-sign-in-service) | registration refused or rate limited; address is not the MCP endpoint; sign-in documents missing or wrong | `fix URL` |
| [The sign-in service for \[name\] turned down Claude's request to connect](docs/errors.md#the-sign-in-service-for-name-turned-down-claudes-request-to-connect) | scopes the sign-in server refuses; an admin has to allow Claude | `URL --login` |
| [Couldn't find \[name\]'s sign-in configuration](docs/errors.md#couldnt-find-names-sign-in-configuration) | issuer does not match its address; Claude's request never arrived | `fix URL` |
| [Couldn't start sign-in](docs/errors.md#couldnt-start-sign-in) | client ID not allowed; a listed sign-in method is refused; Claude's request never arrived | `fix URL` |
| [Claude couldn't complete the connection to \[name\]](docs/errors.md#claude-couldnt-complete-the-connection-to-name) | code exchange fails | `URL --login` |
| [The sign-in service for \[name\] had a problem](docs/errors.md#the-sign-in-service-for-name-had-a-problem) | token endpoint fails | `URL --login` |
| [Server not responding](docs/errors.md#server-not-responding) | server refuses the token; trycloudflare.com address; a fault that went away | `URL --login` |
| [Error POSTing to endpoint: Bad Gateway](docs/errors.md#error-posting-to-endpoint-bad-gateway) | call lost before your server; fault on Claude's side | `URL --from-cloud` |
| [Incompatible auth server: does not support dynamic client registration](docs/errors.md#incompatible-auth-server-does-not-support-dynamic-client-registration) | server needs a client ID or token from you; your token was refused | `fix URL --host claude-code` |
| [connected · tools fetch failed](docs/errors.md#connected--tools-fetch-failed) | Google client not marked for AI agents; tool list sent with an error status | `URL --host claude-code --login` |
| [tool parameters array type must have items](docs/errors.md#tool-parameters-array-type-must-have-items) | an array parameter without items | `URL --host vscode` |
| [MCP startup failed: handshaking with MCP server failed](docs/errors.md#mcp-startup-failed-handshaking-with-mcp-server-failed) | OpenAI's own server (codex_apps); server does not answer 202; antivirus reads HTTPS | `fix URL --host codex` |
| [MCP server \[url\] does not implement OAuth](docs/errors.md#mcp-server-url-does-not-implement-oauth) | firewall blocks ChatGPT; server has no sign-in; sign-in documents missing | `fix URL --host chatgpt` |
| [It works in Claude Code but not in claude.ai](docs/errors.md#it-works-in-claude-code-but-not-in-claudeai) | firewall blocks Claude; hostname not public; scopes the sign-in server refuses | `fix URL` |
| [No request reaches my server](docs/errors.md#no-request-reaches-my-server) | a port other than 443; requests are on other paths; firewall blocks Claude first | `URL --from-cloud` |
| [I approved, and then nothing](docs/errors.md#i-approved-and-then-nothing) | consent page blocks the way back; redirect with 307 or 308; answer names another issuer | `relay URL` |
| [A token is issued, then nothing](docs/errors.md#a-token-is-issued-then-nothing) | firewall blocks Claude after sign-in; server refuses the new token; trycloudflare.com address | `URL --login` |
<!-- errors:end -->

One message can have many causes, so run the command before you change
anything. You can also look a message up in the terminal:

```sh
npx mcp-connect-check explain "Couldn't reach the MCP server"
```

## What you get

Real output, from a test server whose firewall blocks Claude:

```text
Checking http://127.0.0.1:62976/mcp as Claude …

Problem: A firewall blocks the user agent Claude sends ("Claude-User"): POST /mcp returns 403 to it and 401 to a neutral one.

  The user agent is the name a program gives itself in each request. A rule against bots
  or AI crawlers (AWS WAF Bot Control "CategoryAI", Cloudflare bot rules, ModSecurity)
  stops requests with this name before your app sees them, so your app's log shows
  nothing. Sign-in can still work, because Claude uses another user agent for it.

How to fix it:

  Let the host through your firewall

  1. Find the rule: look in the log of your firewall, CDN or proxy for the refused
     request. Your app log will not show it.
  2. Exempt /mcp and /.well-known/ from that rule, or allow 160.79.104.0/21 and
     153.61.208.0/20.

  https://platform.claude.com/docs/en/api/ip-addresses

[Enter] check again   [a] let Claude Code fix it in this folder   [p] show a prompt for a coding agent   [q] quit:
```

Make the change, press Enter, and it checks again, until the host can connect.

It works out your setup from the project files, the response headers and the
address of your sign-in server. It has specific fixes for:

- **SDKs:** the MCP TypeScript SDK (v1, v2), the MCP Python SDK (1.x, 2.x) and FastMCP
- **Firewalls and proxies:** Cloudflare, AWS WAF, Vercel, LiteSpeed's CAPTCHA and nginx
- **WordPress:** the official MCP Adapter and MCP plugins, on Apache, nginx or LiteSpeed: lost
  `Authorization` headers, a blocked `/.well-known/`, permalinks, a closed REST API, no OAuth
- **Self-hosted:** n8n and Home Assistant: public address, proxies, tokens
- **Sign-in servers:** Auth0, Keycloak, Microsoft Entra, WorkOS AuthKit, Clerk, Salesforce,
  Google and GitHub

For anything else you get general advice.

- **Your files are not changed** unless you choose `[a]`. That starts Claude
  Code in the current folder with the problem and the suggested fix.
- **It may register one or two test clients** on your sign-in server, as the host
  would. To avoid that, run the plain check with `--no-register`.
- **It never calls your tools.** It only lists them.

## In your browser

Open **[mcp-connect.nullius.dev](https://mcp-connect.nullius.dev)**. There is nothing
to install. To run the same page on your own computer:

```sh
npx mcp-connect-check web
```

Never used a terminal? Install [Node.js](https://nodejs.org) (22.18 or later),
open the app Terminal (Mac) or PowerShell (Windows), paste the line above and
press Enter. If it asks whether to install the package, type `y`.

Then open the address it prints. Paste the error message to see its likely causes,
or your server's address to check it. You get the first problem in plain words,
who has to fix it, and a message to send to your web host or developer.
The page never registers a client and never signs in.

## Other commands

| To do this | Run `npx mcp-connect-check` with |
|---|---|
| See every step once, without questions | `URL` |
| Test the steps after sign-in too | `URL --login` |
| Test a client ID you created yourself (Entra, Salesforce, Google, GitHub) | `URL --client-id ID --login` |
| Check all hosts | `URL --host all` |
| Test from Google Cloud, the network Claude connects from | `URL --from-cloud` |
| Find out which side stopped, when every check passes | `relay URL` |
| Write a report to share, with secrets removed | `URL --report report.md` |
| See what a client really sends | `record` |

[docs/reference.md](docs/reference.md) explains each of these, lists
[what is checked](docs/reference.md#what-it-checks-in-order), and shows how to
[run it in CI](docs/reference.md#run-it-in-ci).

## What it cannot see

- **Blocks of the host's own IP addresses.** The check runs from your computer.
  `--from-cloud` runs from Google Cloud, but not from Claude's addresses. If
  your firewall or web host blocks those, everything here can pass. Look in
  the firewall log, or ask your web host.
- **Outages and faults on the host's side.** If everything passes, look at the
  host's status page, and use `relay` to get proof of which side stopped.
- **Servers that run on your own computer** and are started by the host (stdio).

## How this differs from other tools

- **[MCP Inspector](https://github.com/modelcontextprotocol/inspector)** lets
  you try your server by hand, as a general client.
- **[MCPJam](https://docs.mcpjam.com/cli/reference.md)** has a command line
  tool that can also act as a host: `--host claude`, `chatgpt`, `cursor`,
  `copilot`, `codex`, `goose` and others. It sends that host's client name,
  capabilities and protocol version. It also tells you whether your tools and
  widgets work on each host, which this tool does not do. If your server
  connects and a tool misbehaves, use MCPJam or the Inspector.

This tool is only about getting connected. It adds:

- **Claude's user agents.** Claude uses one for sign-in and another for MCP
  requests, and firewalls often block only the second. The other hosts do not
  document theirs, so they are not tested.
- **The hosts' real redirect addresses**, to see whether your sign-in server
  accepts them.
- **Fixes for your setup**, not only the name of the failed step.
- **The relay**, which sits between the real host and your server and says
  which side stopped.

MCPJam's reference, read on 2026-12-23, does not mention user agents or the
hosts' redirect addresses. Tell us if that has changed.

## Develop

Node 22.18 or later. No runtime dependencies.

```sh
npm install
npm test                 # each fixture must fail at the right step
node src/cli.ts <url>    # run from source
node scripts/demo.ts blockHostUserAgent   # run the CLI against one fixture
node scripts/errors-doc.ts   # rebuild docs/errors.md and the table above from src/errors.ts
node scripts/verify-recipes.ts   # run the fix recipes against the real SDKs and nginx
node scripts/verify-wordpress.ts # run the WordPress recipes against real sites in Docker
node scripts/capture.ts  # re-record examples/ (set INSPECTOR_BIN for the Inspector)
```

The fixtures (`test/fixtures.ts`) are one probe server with fault switches,
each reproducing a failure from a real issue thread.
