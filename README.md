# mcp-connect-check

Your remote MCP server works in curl and the Inspector, but Claude (or
ChatGPT, Cursor, VS Code, Codex) won't connect. Run this:

```sh
npx mcp-connect-check https://your-server.example.com/mcp
```

It acts as the host, walks the connection in the same order the host does,
and stops at the first step that fails. It tells you why that step fails, how
to fix it, and which issue thread has other people with the same problem.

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
                      allow Anthropic's egress range 160.79.104.0/21. Check your edge or
                      CDN logs, not your app logs, for the 403s.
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

## Pick the host

```sh
npx mcp-connect-check <url> --host claude        # claude.ai custom connector (default)
npx mcp-connect-check <url> --host claude-code
npx mcp-connect-check <url> --host chatgpt
npx mcp-connect-check <url> --host cursor
npx mcp-connect-check <url> --host vscode
npx mcp-connect-check <url> --host codex
```

Each host differs in user agent, redirect URI, how it registers itself, and
what it tolerates. The values are in [`src/hosts.ts`](src/hosts.ts), with
the ones the host does not document marked as inferred and linked to the
issue they came from.

## What it checks, in order

| Step | Fails when | Issue it came from |
|---|---|---|
| `reach` | DNS gives no public IPv4 address; TLS is invalid; the URL redirects to another host (the host drops your token). A same-host 307/308 is a warning | [claude-ai-mcp#1121](https://github.com/anthropics/claude-ai-mcp/issues/1121) |
| `firewall` | Your edge blocks the host's user agent (`Claude-User`, `python-httpx/0.28.1`) but not a neutral one | [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320), [#1244](https://github.com/anthropics/claude-ai-mcp/issues/1244) |
| `transport` | Legacy HTTP+SSE only; server speaks only the 2026-07-28 revision; `initialize` errors; the response body never arrives (proxy buffering); POST answers neither 200 nor 401 | [claude-ai-mcp#981](https://github.com/anthropics/claude-ai-mcp/issues/981) |
| `auth.challenge` | The 401 has no `resource_metadata` pointer (warning) | [claude-ai-mcp#1212](https://github.com/anthropics/claude-ai-mcp/issues/1212) |
| `auth.resource` | No protected resource metadata, or the 401's `resource_metadata` URL is broken; `resource` differs from the URL you enter (exact for Claude; a trailing slash or shorter path is a warning for SDK-based hosts) | [claude-code#52871](https://github.com/anthropics/claude-code/issues/52871) |
| `auth.server` | No authorization server metadata; a firewall blocks the host's sign-in user agent there; issuer differs from `authorization_servers`; PKCE methods listed without S256 (an absent list fails only for ChatGPT) | [codex#40885](https://github.com/openai/codex/issues/40885), [codex#38944](https://github.com/openai/codex/issues/38944), [claude-ai-mcp#1301](https://github.com/anthropics/claude-ai-mcp/issues/1301) |
| `register` | No dynamic registration and no usable client ID metadata document; the registration endpoint errors | [claude-ai-mcp#705](https://github.com/anthropics/claude-ai-mcp/issues/705) |
| `redirect` | The host's redirect URI is not allowed (claude.ai callback; `localhost` vs `127.0.0.1`), including IdP error pages | [claude-code#91846](https://github.com/anthropics/claude-code/issues/91846) |
| `authorize` | The authorization endpoint errors or 404s | [claude-ai-mcp#962](https://github.com/anthropics/claude-ai-mcp/issues/962) |
| `token` | The token endpoint rejects form-encoded requests, or the code exchange fails | [claude-ai-mcp#176](https://github.com/anthropics/claude-ai-mcp/issues/176) |
| `refresh` | Tokens expire and no refresh token is issued; refresh demands a secret from a public client | [claude-code#65036](https://github.com/anthropics/claude-code/issues/65036), [claude-ai-mcp#1237](https://github.com/anthropics/claude-ai-mcp/issues/1237) |
| `initialize` | The first authenticated request fails | [claude-ai-mcp#1320](https://github.com/anthropics/claude-ai-mcp/issues/1320) |
| `tools.list` | `initialize` works but `tools/list` errors or never answers | [claude-ai-mcp#1214](https://github.com/anthropics/claude-ai-mcp/issues/1214) |
| `capabilities` | A capability you advertise (prompts, resources) answers "Method not found" (`resources/templates/list` is a warning) | [tableau-mcp#1326](https://github.com/tableau/tableau-mcp/issues/1326) |

## Things to know before you run it

- **It does not sign in.** On a real server it stops at your sign-in page
  and says so. Everything before sign-in has been checked by then. The
  token, refresh and authenticated steps run only against servers that
  consent automatically (test servers).
- **It may register one test client** on your authorization server through
  dynamic registration, as the host would. Use `--no-register` to stop
  before registration and sign-in (discovery only).
- **It cannot send from the host's IP range.** A firewall that blocks by
  source IP (Anthropic sends from `160.79.104.0/21`) will not show up here.
  User-agent blocks will.
- `--verbose` shows every request and response, `--json` gives a
  machine-readable report, and the exit code is 1 when a step fails.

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
npm test                 # 34 tests: each fixture must fail at the right step
node src/cli.ts <url>    # run from source
node scripts/demo.ts blockHostUserAgent   # run the CLI against one fixture
node scripts/capture.ts  # re-record examples/ (set INSPECTOR_BIN for the Inspector)
```

The fixtures (`test/fixtures.ts`) are one probe server with fault switches,
each reproducing a failure from a real issue thread.
