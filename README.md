# mcp-connect-check

Your remote MCP server works in curl and the Inspector, but Claude (or
ChatGPT, Cursor, VS Code, Codex) won't connect. Run this in your server's
project folder:

```sh
npx mcp-connect-check fix https://your-server.example.com/mcp
```

It connects the way the host does and stops at the first problem. It says what
is wrong and shows the change to make for your setup. Make the change, press
Enter, and it checks again, until the host can connect:

```text
Problem: The server refuses requests for the hostname mcp.example.com (HTTP 421).

  MCP SDKs accept only localhost as the hostname until you name others, to protect local
  servers from DNS rebinding. Behind a proxy, tunnel or public domain the hostname is a
  different one, so every request is refused.

How to fix it:

  FastMCP: accept your public hostname

  Pass the public hostname where you run the server:

      mcp.run(transport="http", allowed_hosts=["mcp.example.com"])

[Enter] check again   [a] let Claude Code fix it in this folder   [p] show a prompt for a coding agent   [q] quit:
```

It works out your setup from the project files, the response headers and your
sign-in server's address. It has specific fixes for:

- **SDKs:** the MCP TypeScript SDK (v1, v2), the MCP Python SDK (1.x, 2.x) and FastMCP
- **Firewalls and proxies:** Cloudflare, AWS WAF, Vercel, LiteSpeed's CAPTCHA and nginx
- **Sign-in servers:** Auth0, Keycloak, Microsoft Entra, WorkOS AuthKit and Clerk

For anything else you get general advice. Nothing is changed for you unless
you choose `[a]`, which starts Claude Code in the current folder with the
problem and the suggested fix. The check itself may register a test client on
your sign-in server.

## One check, no questions

```sh
npx mcp-connect-check https://your-server.example.com/mcp
```

This runs once and prints every step, for scripts and for a closer look.

Real output, from a server whose firewall blocks Claude's user agent (one of
the test fixtures):

```text
mcp-connect-check http://127.0.0.1:57288/mcp
as: Claude custom connector (claude.ai, Desktop, mobile, Cowork)

  ok    reach          Reachable (HTTP 401 in 10 ms).
  FAIL  firewall       A firewall blocks the user agent Claude sends ("Claude-User"): POST /mcp returns 403 to it and 401 to a neutral one.
                      Why: Claude sends "Claude-User". A bot or AI-crawler rule at your
                      edge (AWS WAF Bot Control "CategoryAI", Cloudflare bot rules,
                      ModSecurity) stops the request before your app sees it, so your
                      app logs show nothing. Sign-in can succeed and the connection
                      still fail, because OAuth and MCP requests carry different user
                      agents.
                      Fix: Exempt your MCP path and /.well-known/* from the bot rule, or
                      allow Anthropic's egress ranges 160.79.104.0/21 and
                      153.61.208.0/20. Check your edge or CDN logs, not your app logs,
                      for the 403s.
                      (Host behaviour inferred from issue reports, not host documentation.)
                      Seen in: https://github.com/anthropics/claude-ai-mcp/issues/1320
                      Seen in: https://github.com/anthropics/claude-ai-mcp/issues/1244
                      Docs: https://claude.com/docs/connectors/building/troubleshooting
                      Docs: https://platform.claude.com/docs/en/api/ip-addresses
                      > POST /mcp as "mcp-connect-check/0.1": HTTP 401
                      (application/json) {"error":"unauthorized"}
                      > POST /mcp as "Claude-User": HTTP 403 (text/html)
                      <html><body><h1>403 Forbidden</h1>Request blocked by bot
                      control.</body></html>

Result: fails at "firewall". Fix that first, then run again.
```

Real output against a public server (DeepWiki, no sign-in), 2026-12-09:

```text
mcp-connect-check https://mcp.deepwiki.com/mcp
as: Claude custom connector (claude.ai, Desktop, mobile, Cowork)

  ok    reach          Reachable (TLS valid, HTTP 200 in 138 ms).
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

## In your browser

```sh
npx mcp-connect-check web
```

Open the address it prints, `http://127.0.0.1:8788/`, in your browser. Paste your server's address, choose the app and press
Check. You get the first problem, how to fix it, and a report to copy.

The page never registers a client and never signs in. A server without sign-in
is checked to the end. For one with sign-in, the page shows the command that
tests the rest. It connects to public addresses only, unless you start it with
`--allow-local`.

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
what it tolerates. The values are in [`src/hosts.ts`](src/hosts.ts), with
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
| `reach` | DNS gives no public IPv4 address; TLS is invalid; the URL redirects to another host (the host drops your token); for Claude, the URL uses a port other than 443. A same-host 307/308 is a warning, and so is a `trycloudflare.com` address for Claude | [claude-ai-mcp#1121](https://github.com/anthropics/claude-ai-mcp/issues/1121), [#1319](https://github.com/anthropics/claude-ai-mcp/issues/1319), [#1231](https://github.com/anthropics/claude-ai-mcp/issues/1231) |
| `network` | Google Cloud, the network Claude connects from, cannot reach your server (only with `--from-cloud`). If your own computer gets no answer, `reach` uses the same test to say whether the server is down or only blocked for you | [claude-ai-mcp#1458](https://github.com/anthropics/claude-ai-mcp/issues/1458) |
| `firewall` | Your edge blocks the host's user agent (`Claude-User`, `python-httpx/0.28.1`) but not a neutral one, or answers with a CAPTCHA or bot-check page | [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [#1244](https://github.com/anthropics/claude-ai-mcp/issues/1244), [#1442](https://github.com/anthropics/claude-ai-mcp/issues/1442) |
| `transport` | The server accepts only `localhost` as its hostname; legacy HTTP+SSE only; server speaks only the 2026-07-28 revision; `initialize` errors; the response body never arrives (proxy buffering); POST answers neither 200 nor 401, or answers with a web page | [claude-ai-mcp#981](https://github.com/anthropics/claude-ai-mcp/issues/981) |
| `auth.challenge` | The 401 has no `resource_metadata` pointer (warning) | [claude-ai-mcp#1212](https://github.com/anthropics/claude-ai-mcp/issues/1212) |
| `auth.resource` | No protected resource metadata, or the 401's `resource_metadata` URL is broken; `resource` names a different server (a trailing slash or a shorter path is a warning). Missing metadata is only a warning when the MCP origin has authorization server metadata | [claude-code#52871](https://github.com/anthropics/claude-code/issues/52871) |
| `auth.server` | No authorization server metadata; a firewall blocks the host's sign-in user agent there; issuer differs from `authorization_servers`; PKCE methods listed without S256 (an absent list fails only for ChatGPT); for Claude, a sign-in endpoint it calls is not on port 443; for Codex, the sign-in page is on another origin than the issuer and the token endpoint, without issuer identification. For Claude, naming no scopes is a warning | [codex#40885](https://github.com/openai/codex/issues/40885), [codex#38944](https://github.com/openai/codex/issues/38944), [codex#52997](https://github.com/openai/codex/issues/52997), [claude-ai-mcp#1301](https://github.com/anthropics/claude-ai-mcp/issues/1301), [#1155](https://github.com/anthropics/claude-ai-mcp/issues/1155) |
| `register` | No dynamic registration and no usable client ID metadata document; the registration endpoint errors | [claude-ai-mcp#705](https://github.com/anthropics/claude-ai-mcp/issues/705) |
| `redirect` | The host's redirect URI is not allowed (claude.ai callback; `localhost` vs `127.0.0.1`), including IdP error pages | [claude-code#91846](https://github.com/anthropics/claude-code/issues/91846) |
| `authorize` | The authorization endpoint errors or 404s, or refuses the scopes the host asks for | [claude-ai-mcp#962](https://github.com/anthropics/claude-ai-mcp/issues/962), [#1399](https://github.com/anthropics/claude-ai-mcp/issues/1399) |
| `token` | The token endpoint rejects form-encoded requests, or the code exchange fails | [claude-ai-mcp#176](https://github.com/anthropics/claude-ai-mcp/issues/176) |
| `refresh` | Tokens expire and no refresh token is issued; refresh demands a secret from a public client | [claude-code#65036](https://github.com/anthropics/claude-code/issues/65036), [claude-ai-mcp#1237](https://github.com/anthropics/claude-ai-mcp/issues/1237) |
| `initialize` | The first authenticated request fails, for example because a firewall let sign-in through and blocks what follows | [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [#1420](https://github.com/anthropics/claude-ai-mcp/issues/1420) |
| `tools.list` | `initialize` works but `tools/list` errors or never answers | [claude-ai-mcp#1214](https://github.com/anthropics/claude-ai-mcp/issues/1214) |
| `capabilities` | A capability you advertise (prompts, resources) answers "Method not found" (`resources/templates/list` is a warning) | [tableau-mcp#1326](https://github.com/tableau/tableau-mcp/issues/1326) |

## Things to know before you run it

- **It stops at your sign-in page unless you pass `--login`.** See
  [Test the steps after sign-in](#test-the-steps-after-sign-in).
- **It may register one test client** on your authorization server through
  dynamic registration, as the host would. Use `--no-register` to stop
  before registration and sign-in (discovery only).
- **It cannot send from the host's IP range.** A firewall that blocks by
  source IP (Anthropic sends from `160.79.104.0/21` and `153.61.208.0/20`)
  will not show up here. User-agent blocks will. `--from-cloud` comes closer:
  it tests from Google Cloud, the network Claude connects from. It sends your
  server's hostname, and nothing else about it, to
  [Globalping](https://globalping.io).
- `--verbose` shows every request and response, `--json` gives a
  machine-readable report, and the exit code is 1 when a step fails.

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
address the browser ends on.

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
fields, tool arguments and results are never recorded.

- Use a stable hostname. claude.ai has trouble with `trycloudflare.com`
  addresses ([claude-ai-mcp#1214](https://github.com/anthropics/claude-ai-mcp/issues/1214)).
- Anyone with the address can reach your server through the relay while it runs.
- If your sign-in server is on another host, its requests do not pass through
  the relay. If your own server hands sign-in to another provider, sign-in
  through the relay may fail.

## Share a report

`--report report.md` or `--report report.html` writes the result with a line
saying where to look: your server, your network or the host. Known secret
fields and key-like URL parts are removed, but read it before you post it.

## Run it in CI

```yaml
- uses: armanfatemi/mcp-connect-check@v0.2.1
  with:
    url: https://preview.example.com/mcp
```

It checks every host, fails the job when one cannot connect, and adds the
report to the job summary. By default it stops before client registration,
so runs do not leave test clients on your server. Set `register: true` to
include it.

## See what a client really sends

```sh
npx mcp-connect-check record --port 8787
```

This starts a probe MCP server, with its own auto-consent OAuth server, and
logs every request a connecting client makes. Press Ctrl+C to write
`transcript.md` and `transcript.json`. Tokens and codes are redacted. To
record a hosted client such as claude.ai, put the port behind a public HTTPS
tunnel and pass `--public-url https://<tunnel-host>`. The
[`examples/`](examples/) folder has sessions recorded from the official
TypeScript SDK client and the MCP Inspector.

## How this differs from the Inspector and conformance tools

MCP Inspector, MCPJam and the conformance suite test your server against
the spec, from your machine, as a generic client. This tool replays a
specific host's request shape: its user agents, redirect URI, client
registration choice, protocol version and timeouts. Those are what differ
when "it works in the Inspector" and fails in the host.

## Develop

Node 22.18 or later. No runtime dependencies.

```sh
npm install
npm test                 # each fixture must fail at the right step
node src/cli.ts <url>    # run from source
node scripts/demo.ts blockHostUserAgent   # run the CLI against one fixture
node scripts/verify-recipes.ts   # run the fix recipes against the real SDKs and nginx
node scripts/capture.ts  # re-record examples/ (set INSPECTOR_BIN for the Inspector)
```

The fixtures (`test/fixtures.ts`) are one probe server with fault switches,
each reproducing a failure from a real issue thread.
