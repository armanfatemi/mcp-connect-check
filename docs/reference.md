# Reference

Start with the [README](../README.md) if you have a connector that does not
work. To look up an error message, see [errors.md](errors.md).

## One check, no questions

```sh
npx mcp-connect-check https://your-server.example.com/mcp
```

This runs once and prints every step, for scripts and for a closer look.

Real output, from a server whose firewall blocks Claude's user agent (one of
the test fixtures):

```text
mcp-connect-check http://127.0.0.1:61819/mcp
as: Claude custom connector (claude.ai, Desktop, mobile, Cowork)

  ok    reach          Reachable (HTTP 401 in 10 ms).
  FAIL  firewall       A firewall blocks the user agent Claude sends ("Claude-User"): POST /mcp returns 403 to it and 401 to a neutral one.
                      Why: The user agent is the name a program gives itself in each
                      request. A rule against bots or AI crawlers (AWS WAF Bot Control
                      "CategoryAI", Cloudflare bot rules, ModSecurity) stops requests
                      with this name before your app sees them, so your app's log shows
                      nothing. Sign-in can still work, because Claude uses another user
                      agent for it.
                      Fix: Exempt your MCP path and /.well-known/* from that rule, or
                      allow the addresses Anthropic sends from, 160.79.104.0/21 and
                      153.61.208.0/20. Look for the refused requests in the log of your
                      firewall or CDN, not in your app's log.
                      (Host behaviour inferred from issue reports, not host documentation.)
                      Seen in: https://github.com/anthropics/claude-ai-mcp/issues/1320
                      Seen in: https://github.com/anthropics/claude-ai-mcp/issues/1244
                      Docs: https://claude.com/docs/connectors/building/troubleshooting
                      Docs: https://platform.claude.com/docs/en/api/ip-addresses
                      > POST /mcp as "mcp-connect-check/0.3": HTTP 401
                      (application/json) {"error":"unauthorized"}
                      > POST /mcp as "Claude-User": HTTP 403 (text/html)
                      <html><body><h1>403 Forbidden</h1>Request blocked by bot
                      control.</body></html>

Result: fails at "firewall". Fix that first, then run again.
```

Real output against a public server (DeepWiki, no sign-in), 2026-12-23:

```text
mcp-connect-check https://mcp.deepwiki.com/mcp
as: Claude custom connector (claude.ai, Desktop, mobile, Cowork)

  ok    reach          Reachable (TLS valid, HTTP 200 in 100 ms).
  ok    firewall       No user-agent block: requests as "Claude-User" and "python-httpx/0.28.1" get the same answer as a neutral client.
  ok    transport      Streamable HTTP endpoint, no sign-in required (text/event-stream).
  skip  auth.challenge No sign-in required.
  skip  auth.resource  No sign-in required.
  skip  auth.server    No sign-in required.
  skip  register       No sign-in required.
  skip  redirect       No sign-in required.
  skip  authorize      No sign-in required.
  skip  token          No sign-in required.
  skip  refresh        No sign-in required.
  ok    initialize     initialize OK (protocol 2025-11-25, server {"name":"DeepWiki","version":"4.0.2"}).
  ok    tools.list     tools/list returned 3 tools.
  ok    capabilities   Every advertised capability answers (prompts/list, resources/list, resources/templates/list).

Result: no problems found for Claude custom connector (claude.ai, Desktop, mobile, Cowork).
```

"No problems found" does not prove that the host can connect. Claude and ChatGPT
use their own networks, and a firewall at your web host may block only those.
The run ends with a message about that, which you can send to your web host.

## In your browser

`npx mcp-connect-check web` serves the check as a page at
`http://127.0.0.1:8788/`. It uses plainer words than the command line, and shows
the exact ones on request.

It can also start from an error message. Each known message has its own address,
such as `http://127.0.0.1:8788/#could-not-reach`. The text you paste stays in your
browser.

The page never registers a client and never signs in. A server without sign-in
is checked to the end. For one with sign-in, the page shows the command that
tests the rest. It connects to public addresses only, unless you start it with
`--allow-local`.

To run it for other people, read [hosting.md](hosting.md) first.

## Pick the host

```sh
npx mcp-connect-check <url> --host claude        # claude.ai custom connector (default)
npx mcp-connect-check <url> --host claude-code
npx mcp-connect-check <url> --host chatgpt
npx mcp-connect-check <url> --host cursor
npx mcp-connect-check <url> --host vscode
npx mcp-connect-check <url> --host codex
npx mcp-connect-check <url> --host all           # every host, one line each
```

Each host differs in user agent, redirect URI, how it registers itself, and
what it tolerates. The values are in [`src/hosts.ts`](../src/hosts.ts), with
their sources and the date they were last checked. Values that the host does
not document are marked as inferred.

ChatGPT and Codex use a different callback address for each server, unless
your sign-in server supports
[issuer identification](https://www.rfc-editor.org/rfc/rfc9207). The check
picks the right one. For ChatGPT it has to make up the ID in the address,
which only ChatGPT knows.

## What it checks, in order

| Step | Fails when | Issue it came from |
|---|---|---|
| `reach` | DNS gives no public IPv4 address; TLS is invalid; the URL redirects to another host (the host drops your token), or from https to http (anyone on the way could read the token, so the check does not follow it); for Claude, the URL uses a port other than 443. A same-host 307/308 is a warning, and so are a `trycloudflare.com` address for Claude and a server that [has to wake up first](#slow-and-unsteady-servers) | [claude-ai-mcp#1121](https://github.com/anthropics/claude-ai-mcp/issues/1121), [#1319](https://github.com/anthropics/claude-ai-mcp/issues/1319), [#1231](https://github.com/anthropics/claude-ai-mcp/issues/1231), [#475](https://github.com/anthropics/claude-ai-mcp/issues/475) |
| `network` | Google Cloud, the network Claude connects from, cannot reach your server (only with `--from-cloud`). If your own computer gets no answer, `reach` uses the same test to say whether the server is down or only blocked for you | [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458) |
| `firewall` | Your edge blocks the host's user agent (`Claude-User`, `python-httpx/0.28.1`) but not a neutral one, or answers with a CAPTCHA or bot-check page | [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [#1244](https://github.com/anthropics/claude-ai-mcp/issues/1244), [#1442](https://github.com/anthropics/claude-ai-mcp/issues/1442) |
| `transport` | The server accepts only `localhost` as its hostname; legacy HTTP+SSE only and the host does not use that, or its address for messages does not work ([more](#the-old-httpsse-transport)); the server speaks only 2026-07-28 and the host cannot use that ([more](#how-hosts-open-the-connection)); after a refused `server/discover`, the next request on the same connection fails (Claude Code; a warning for Claude and ChatGPT); `initialize` errors; the response body never arrives (proxy buffering); POST answers neither 200 nor 401, or answers with a web page ([it then looks for the right address](#the-right-address)) | [claude-ai-mcp#426](https://github.com/anthropics/claude-ai-mcp/issues/426), [#981](https://github.com/anthropics/claude-ai-mcp/issues/981), [claude-code#116260](https://github.com/anthropics/claude-code/issues/116260) |
| `auth.challenge` | The 401 has no `resource_metadata` pointer (warning) | [claude-ai-mcp#1212](https://github.com/anthropics/claude-ai-mcp/issues/1212) |
| `auth.resource` | No protected resource metadata, or the 401's `resource_metadata` URL is broken; `resource` names a different server (a trailing slash or a shorter path is a warning). Missing metadata is only a warning when the MCP origin has authorization server metadata | [claude-code#52871](https://github.com/anthropics/claude-code/issues/52871) |
| `auth.server` | No authorization server metadata; a firewall blocks the host's sign-in user agent there; issuer differs from `authorization_servers`; PKCE methods listed without S256 (an absent list fails only for ChatGPT); for Claude, a sign-in endpoint it calls is not on port 443; for Codex, the sign-in page is on another origin than the issuer and the token endpoint, without issuer identification. For Claude, naming no scopes is a warning | [codex#40885](https://github.com/openai/codex/issues/40885), [codex#38944](https://github.com/openai/codex/issues/38944), [codex#52997](https://github.com/openai/codex/issues/52997), [claude-ai-mcp#1301](https://github.com/anthropics/claude-ai-mcp/issues/1301), [#1155](https://github.com/anthropics/claude-ai-mcp/issues/1155) |
| `register` | The registration endpoint errors; client ID metadata documents are advertised but unusable; for Claude, the sign-in server lists `client_secret_post` and then refuses to register a client that asks for it. A server that offers no registration, or not to everyone, [needs a client ID](#when-a-server-needs-a-client-id), which is a result of its own | [claude-ai-mcp#705](https://github.com/anthropics/claude-ai-mcp/issues/705), [#1043](https://github.com/anthropics/claude-ai-mcp/issues/1043) |
| `redirect` | The host's redirect URI is not allowed (claude.ai callback; `localhost` vs `127.0.0.1`), including IdP error pages | [claude-code#91846](https://github.com/anthropics/claude-code/issues/91846) |
| `authorize` | The authorization endpoint errors or 404s, does not know the client ID you typed, or refuses the scopes the host asks for; with `--login`, the browser comes back with a POST because the consent form was answered with 307 or 308. A sign-in page whose `form-action` policy leaves out the host's callback is a warning | [claude-ai-mcp#962](https://github.com/anthropics/claude-ai-mcp/issues/962), [#1399](https://github.com/anthropics/claude-ai-mcp/issues/1399), [#250](https://github.com/anthropics/claude-ai-mcp/issues/250), [#815](https://github.com/anthropics/claude-ai-mcp/issues/815) |
| `token` | The token endpoint rejects form-encoded requests, or the code exchange fails, for example over a missing or wrong client secret | [claude-ai-mcp#176](https://github.com/anthropics/claude-ai-mcp/issues/176), [#1134](https://github.com/anthropics/claude-ai-mcp/issues/1134), [#1000](https://github.com/anthropics/claude-ai-mcp/issues/1000) |
| `refresh` | Tokens expire and no refresh token is issued; refresh demands a secret from a public client | [claude-code#65036](https://github.com/anthropics/claude-code/issues/65036), [claude-ai-mcp#1237](https://github.com/anthropics/claude-ai-mcp/issues/1237) |
| `initialize` | The first authenticated request fails, for example because a firewall let sign-in through and blocks what follows, or because the server expects JWT access tokens and gets opaque ones (Salesforce), or because a Google client is not marked for AI agents | [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [#1420](https://github.com/anthropics/claude-ai-mcp/issues/1420), [#1093](https://github.com/anthropics/claude-ai-mcp/issues/1093), [claude-code#112640](https://github.com/anthropics/claude-code/issues/112640) |
| `tools.list` | The connection opens but `tools/list` errors, refuses the token, never answers, or sends the tools with an error status. A tool whose `inputSchema` is not an object is a warning, and for VS Code so is an array without `items`: some versions then drop every tool. A server that says it speaks 2026-07-28 and then refuses it fails for Claude Code; it is a warning for Claude and ChatGPT if `initialize` works | [claude-ai-mcp#1214](https://github.com/anthropics/claude-ai-mcp/issues/1214), [claude-code#112072](https://github.com/anthropics/claude-code/issues/112072), [#88049](https://github.com/anthropics/claude-code/issues/88049), [vscode#325618](https://github.com/microsoft/vscode/issues/325618) |
| `capabilities` | A capability you advertise (prompts, resources) answers "Method not found" (`resources/templates/list` is a warning) | [tableau-mcp#1326](https://github.com/tableau/tableau-mcp/issues/1326) |

### How hosts open the connection

MCP 2026-07-28 has no `initialize`. Some hosts ask with `server/discover`
whether a server speaks it, and go on with `initialize` if not. The check opens
the connection the way the host you choose does, and then uses the version that
host would use.

| Host | Opens with | A server that speaks only 2026-07-28 |
|---|---|---|
| Claude | `server/discover` ([docs](https://claude.com/docs/connectors/building/elicitation)) | Fails: some Claude connections send `initialize` without asking |
| Claude Code | `server/discover`, from v2.1.323 ([docs](https://code.claude.com/docs/en/mcp)) | Works |
| ChatGPT | `server/discover` (seen in [user reports](https://community.openai.com/t/1409169), not documented) | Not known: a warning |
| Cursor | `initialize` | Works from 3.30, if `initialize` gets error -32022 that names 2026-07-28 in `data.supported` ([staff in the forum](https://forum.cursor.com/t/172536)) |
| VS Code, Codex | `initialize` (read in their source; Codex has 2026-07-28 behind a flag) | Fails |

You do not have to support `server/discover`. Any quick error is fine, such as
the HTTP 400 of the older SDKs. Not answering at all is a warning, because
the host waits for it on every connection.

### Behind a company proxy

If your computer reaches the internet only through a proxy, set
`HTTPS_PROXY=http://proxy.example:8080` and `NODE_USE_ENV_PROXY=1` before you
run the check. This needs Node 22.21 or later, or 24.5 or later. Your computer
still has to be able to look up the server's name itself.

### The right address

When the address answers with a web page, 404, 405 or a redirect that hosts
cannot use, the check looks for the MCP server: where the redirect leads, the
`resource` in the site's resource metadata, the same address with or without
the slash at the end, `/mcp` below it, `/mcp`, `/api/mcp`, `/`, and `/sse` for
hosts that use the old transport. That is about eight small requests, all to
the same site except for the redirect. An address is named only if it answers
`initialize` as an MCP server does, or with a 401 that points at MCP sign-in
metadata. `fix` then offers to go on with it. A site can have more than one
MCP server, so check that it is the one you mean.

### The old HTTP+SSE transport

Claude uses it when the address ends in `/sse`
([docs](https://claude.com/docs/connectors/custom/add-unlisted)). Claude Code,
Cursor and VS Code use it when the server does not accept Streamable HTTP. For
these hosts the check does the same, says that the transport is deprecated, and
runs the later steps over it. ChatGPT and Codex do not use it.

### Slow and unsteady servers

- A request that changes nothing is sent once more when it gets no answer, or
  502, 503 or 504. A note at the end lists the requests that worked only the
  second time. This happens at most three times in a run, after the first
  request. Registering a client and exchanging a code are never repeated.
- If the first request gets no answer in time, but the server takes the
  connection, the check waits up to 45 seconds more (25 on the web page). A
  server that then answers was probably asleep. That is a warning, because a
  host may not wait that long.

## Things to know before you run it

- **It stops at your sign-in page unless you pass `--login`.** See
  [Test the steps after sign-in](#test-the-steps-after-sign-in).
- **It may register one or two test clients** on your authorization server through
  dynamic registration, as the host would. Use `--no-register` to stop
  before registration and sign-in (discovery only).
- **It cannot send from the host's IP range.** A firewall that blocks by
  source IP (Anthropic sends from `160.79.104.0/21` and `153.61.208.0/20`)
  will not show up here. User-agent blocks will. `--from-cloud` comes closer:
  it tests from Google Cloud, the network Claude connects from. It sends your
  server's hostname, and nothing else about it, to
  [Globalping](https://globalping.io).
- `--verbose` shows every request and response, `--json` gives a
  machine-readable report. The exit code is 1 when the host cannot connect as
  things are: a step failed (`"verdict": "fail"`), or the server
  [needs a client ID](#when-a-server-needs-a-client-id)
  (`"verdict": "needs-client-id"`). It is 0 when no problem was found, and 2
  when the command itself is wrong.

## Test the steps after sign-in

```sh
npx mcp-connect-check <url> --login
```

This opens your server's sign-in page in your browser. After you approve, the
check goes on to the token, refresh, `initialize` and `tools/list` steps. It
lists tools and never calls one. Tokens stay in memory and are revoked at the
end if your server supports that.

The host's own redirect URI is tested first. For Claude and ChatGPT, the
sign-in itself then uses a separately registered client with a `localhost`
callback. If your server does not allow that, you are asked to paste the
address the browser ends on. With `--client-id` no other client is used.

## When a server needs a client ID

Some sign-in servers do not let hosts register themselves: Microsoft Entra,
Google, GitHub and Salesforce, for example. That is not a fault. You create a
client there yourself and type its ID into the host. The check then says
"needs a client ID" instead of failing, and shows how to create the client,
which callback address to allow, and where to enter the ID. The exit code is
still 1, because the host cannot connect until you do.

To test the client you created:

```sh
export MCP_CLIENT_SECRET=…   # only if the client has a secret
npx mcp-connect-check <url> --client-id <id> --login
```

`fix` takes `--client-id` too. Nothing is registered in this mode.

**The secret** is read from the environment variable `MCP_CLIENT_SECRET` and
from nowhere else. There is no flag for it, because flags stay in the shell
history. It is sent only with `--login`, and only to the token endpoint that
your server names. The check shows that address first, so that you can stop if
you do not know it. It is sent over https only, or to your own computer (with
`--allow-local`, also over http). It is removed from everything this tool prints
or writes, also when the server repeats it, and the programs it starts (your
browser, a coding agent) do not get it.

**The callback** is the host's own, because that is the one your client allows.
- Claude Code, Cursor, VS Code and Codex use an address on your computer. The
  check receives the answer there, so close the host first if the port is in use.
- For Claude and ChatGPT, the browser ends on their website, which shows an
  error. Paste the address of that page into the terminal. The code in it is
  useless without a key that never leaves this tool, but do not post it anywhere.
- ChatGPT shows its callback only on your server's page in ChatGPT. Pass it with
  `--callback <address>`. Use the same option for the port you chose for Claude
  Code, such as `--callback http://localhost:8080/callback`.

What each host does with a client ID you type in:

| Host | Where you enter it | How it sends the secret |
|---|---|---|
| Claude | "OAuth client", when you add the connector | in the form (`client_secret_post`), whatever your server lists. Not documented, [seen in a server log](https://github.com/anthropics/claude-ai-mcp/issues/667) |
| Claude Code | [`claude mcp add --client-id … --client-secret`](https://code.claude.com/docs/en/mcp) | not documented; assumed to be as in the official TypeScript SDK: `client_secret_basic`, or `client_secret_post` if only that is listed |
| ChatGPT | OAuth settings of the app | [both ways are documented](https://developers.openai.com/plugins/build/auth), but not which comes first; assumed as in the SDK |
| Cursor | [`auth.CLIENT_ID`, `auth.CLIENT_SECRET`](https://docs.grok.com/build/agents-window/mcp) in `mcp.json` | not documented; assumed as in the SDK. [Its staff](https://forum.cursor.com/t/in-oauth-secret-prevents-mcp-authorization/174111) say that a `+` in the secret can break it |
| VS Code | [`oauth.clientId`](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) in `mcp.json`, then "Set Client Secret" | in the form (from its source code) |
| Codex | [`codex mcp add --oauth-client-id … --oauth-client-secret`](https://learn.chatgpt.com/docs/extend/mcp) | `client_secret_basic`, or `client_secret_post` if only that is listed (from its source code) |

**What this cannot test:**

- What is saved in the host. A typing mistake there does not show here.
- Without `--login`: the secret. A sign-in server checks it only after you
  signed in, and some say only then that the client ID is wrong.
- A client that the host's maker holds. Claude has one for GitHub's own MCP
  server, for example, so Claude connects there without a client ID from you.

The tokens from this sign-in are not revoked, because the host uses the same
client and could lose its connection. They are never written anywhere. In other
runs with `--login`, tokens are revoked at the end, but only at a server that
took part in the sign-in.

## Find out which side stopped

When every check passes and the host still fails, put the relay between them:

```sh
npx mcp-connect-check relay https://your-server.example.com/mcp \
  --port 8787 --public-url https://relay.example.com
```

Point a public HTTPS address at port 8787, add
`https://relay.example.com/mcp` to the host as a new connector, and try to
connect once. Then press Ctrl+C:

```text
Probably the host: The host got a token at 10:05:12 UTC and never used it.
The host sent nothing more before the recording ended.
```

It also writes a recording you can attach to a bug report. Tokens, codes, form
fields, tool arguments and results are never recorded. The files are updated
every second while the relay runs, so they are there even if it is killed.

A broken answer does not end the relay. It names what is wrong with it: a
`Content-Length` that counts characters instead of bytes, a body that is not
compressed as its header says, a body with HTTP 204, or a status that does not
exist. The host gets the answer as far as it can be passed on, and otherwise a
502.

When you approved and then nothing happened, it looks at how your server sent
the browser back, and names these causes:

| What it sees | Why the host gets nothing | Change |
|---|---|---|
| The consent page has a `Content-Security-Policy` whose `form-action` does not list the host's callback | Chrome, Edge and Safari apply `form-action` to the redirect after a form too, and drop it without a message. Firefox does not | Add the host, for example `form-action 'self' https://claude.ai` ([#815](https://github.com/anthropics/claude-ai-mcp/issues/815)) |
| The consent form is answered with 307 or 308 | The browser repeats the POST at the callback, which expects a GET | Answer with 302 or 303 ([#250](https://github.com/anthropics/claude-ai-mcp/issues/250)) |
| `iss` in the callback is not the `issuer` in your metadata, or is missing although the metadata promises it | The host stops before it asks for a token ([RFC 9207](https://www.rfc-editor.org/rfc/rfc9207)) | Send your own issuer, character for character ([#1154](https://github.com/anthropics/claude-ai-mcp/issues/1154)) |
| Your server gives the host's callback to another provider, such as Google | The answer comes with that provider's `iss` | Let the provider return to your server, and send the browser on from there ([#1154](https://github.com/anthropics/claude-ai-mcp/issues/1154)) |
| `state` is missing or changed | The host cannot match the answer to its request | Return it as it came |

Requests of one sign-in share a number in the recording. If two connections run
at the same time, each is judged by its own requests.

- Use a stable hostname if you can. Some people report that claude.ai fails with
  `trycloudflare.com` addresses ([claude-ai-mcp#1214](https://github.com/anthropics/claude-ai-mcp/issues/1214)).
  In our own test it connected through one.
- Anyone with the address can reach your server through the relay while it runs.
- A recording keeps the first 200 requests and the latest 1800, and says how
  many it left out. Token requests and registrations may have 64 kB, other
  requests 10 MB.
- Each request goes to your server on a new connection. A fault that needs two
  requests on one connection does not show here. `npx mcp-connect-check` tests
  for that.
- If your sign-in server is on another host, its requests do not pass through
  the relay. If your own server hands sign-in to another provider, the browser
  returns to your server's own address, past the relay, and sign-in may fail
  for that reason only. The result says so. Use `--login` there.

## What a server cannot make the check do

Your server names other addresses: where to sign in, where to get a token. The
check does not trust them blindly.

- **Private addresses.** If your server is on the internet, the check does not
  connect to a private address that it names, such as `10.0.0.5` or a cloud
  machine's metadata service. Claude and ChatGPT cannot reach one either, so
  for them it is a failure. For a host on your own computer the check stops and
  says why. If the address is your own, run again with `--allow-local`. A server
  that is itself on `localhost` or in your network is checked as before.
- **https.** Codes, tokens and the client secret go over https only, or to your
  own computer.
- **Text from the server** is shown without control characters. In a prompt for
  a coding agent it stands in one marked block, as data.

## Share a report

`--report report.md` or `--report report.html` writes the result with a line
saying where to look: your server, your network or the host. Known secret
fields and keys in the address are removed, also where the server repeats them.
Links and mentions in the server's text are switched off. Read it before you
post it all the same.

## Run it in CI

To check every deployment, save this as `.github/workflows/mcp.yml` on your
default branch. It runs when your hosting platform tells GitHub that a
deployment is ready, as Vercel does:

```yaml
name: MCP connect check
on: deployment_status
permissions: {}
jobs:
  check:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: armanfatemi/mcp-connect-check@v0.3.1
        with:
          url: ${{ github.event.deployment_status.environment_url }}/mcp
```

If you deploy from a workflow of your own, add only the `uses` step after the
deploy step, with your address as `url`. The address must be public: a preview
behind a login, such as Vercel's Deployment Protection, fails the check.

It checks every host, fails the job when a step fails, and adds the report to
the job summary. To check one host, set `host`, for example to `claude`.

By default it stops before client registration, so runs do not leave test
clients on your server. Each host then shows `stop`, and the job passes if
nothing failed before that. **A server that refuses registration, or the host's
callback address, still passes.** Set `register: true` to test those too. It
goes no further than your sign-in page. To test the steps after it, run
`--login` on your computer.

A server that offers no registration at all needs a client ID, and fails the
job. If you mean it to, create a client and set `client-id`. The check then stops
at the sign-in page, so it takes no secret.

## See what a client really sends

```sh
npx mcp-connect-check record --port 8787
```

This starts a probe MCP server, with its own auto-consent OAuth server, and
logs every request a connecting client makes. Press Ctrl+C to write
`transcript.md` and `transcript.json`. Tokens and codes are redacted. To
record a hosted client such as claude.ai, put the port behind a public HTTPS
tunnel and pass `--public-url https://<tunnel-host>`. The
[`examples/`](../examples/) folder has sessions recorded from the official
TypeScript SDK client and the MCP Inspector.
