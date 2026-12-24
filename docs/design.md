# Design: mcp-connect-check v1

**User:** one developer whose remote MCP server works in curl or the
Inspector but fails in Claude, ChatGPT, Cursor, VS Code or Codex.
**Promise:** one command names the first step that fails, says why, and
gives the fix and the issue thread where others hit it.

## Commands

```
npx mcp-connect-check <server-url> [--host claude|chatgpt|cursor|vscode|codex] [--json] [--timeout ms]
npx mcp-connect-check record [--port 8787] [--out ./transcripts]
```

Default host: `claude` (custom connector), the host with the most reports.

## Check mode: the step sequence

Each step returns `pass`, `fail`, `warn`, `skip`, `stop` or `need`. The run
ends at the first `fail`, `stop` or `need`. Steps run in the order a host performs them:

| # | Step id | What it does |
|---|---|---|
| 1 | `reach` | DNS, TCP, TLS (certificate valid, not expired, hostname matches). HTTPS required for hosted connectors; plain HTTP allowed only on loopback, for fixtures. |
| 2 | `firewall` | Sends the same unauthenticated request with a neutral user agent and with each user agent the host sends (Claude: `Claude-User` for MCP, `python-httpx/0.28.1` for OAuth). If the neutral one passes and a host one is blocked (403, 429, 5xx from an edge, HTML challenge), fail. |
| 3 | `transport` | Opens as the host does (`opens` in `src/hosts.ts`): `server/discover` first and then `initialize`, both over one connection, or only `initialize`, with `Accept: application/json, text/event-stream`. Accepts 200 (JSON or SSE) or 401. Detects legacy HTTP+SSE (POST 404/405, GET returns `text/event-stream` with an `endpoint` event), and uses it for the later steps if the host does (`src/check/sse.ts`). If nothing speaks MCP here, looks for the right address (`src/check/endpoint.ts`) and modern-only servers (-32022 or -32020 to a legacy `initialize`). |
| 4 | `auth.challenge` | On 401: `WWW-Authenticate: Bearer` with `resource_metadata`. Missing parameter is a warning for Claude (it does not try the path-specific well-known URI). |
| 5 | `auth.resource` | RFC 9728 metadata: fetched, JSON, `resource` identical to the server URL, `authorization_servers` present. |
| 6 | `auth.server` | RFC 8414 / OIDC metadata via path insertion. `issuer` must equal the `authorization_servers` entry exactly. `S256` must be in `code_challenge_methods_supported`. |
| 7 | `register` | Client ID metadata document support, or a `registration_endpoint`. If neither: `need`, a result of its own (the user types in a client ID), or fail for a host without a field for one. |
| 8 | `redirect` | DCR with the host's real redirect URI(s). For loopback hosts, tries both `localhost` and `127.0.0.1`. A rejected redirect fails. |
| 9 | `authorize` | GET the authorization endpoint with PKCE S256, `resource`, scope; no redirects followed. If the server redirects straight back with a code (test servers, auto-consent), continue. If it shows a sign-in page, stop: everything before sign-in passed; the rest needs a real account. |
| 10 | `token` | Code exchange with PKCE and `resource`. |
| 11 | `refresh` | Token response has `refresh_token` (or AS metadata lists the `refresh_token` grant); the refresh grant works for a public client without a secret. |
| 12 | `initialize` | Authenticated (or authless) `initialize` with the host's protocol version and client info. |
| 13 | `tools.list` | `notifications/initialized` (expects 202), then `tools/list` within the timeout; must return a `tools` array. |
| 14 | `capabilities` | Every advertised capability (`prompts`, `resources`) must answer its list method; `-32601` fails. |

Every step carries: hosts it matters for, source issue URL(s), and
whether the host behaviour is documented or **inferred** from issue
threads.

## Host profiles

A profile is data, not code: user agents, redirect URIs, client metadata
document URL, protocol version, registration body, and which steps are
fatal versus warnings for that host. The Claude profile comes first and is
the most complete; other profiles reuse the steps and change the data.
Facts come from host docs where documented, otherwise from issue threads,
and are marked inferred.

## Record mode

A local MCP server with a built-in auto-consent OAuth server (discovery,
DCR, CIMD fetch, authorize, token, refresh) and a small set of tools. It
logs every request in order: method, path, query, headers (secrets
redacted), body, and its own response status. On exit (or after
`--once` sees a complete session) it writes `transcript.md` and
`transcript.json`. Pointing a real host at it needs a public URL and the
owner's account, so v1 captures local clients only (official TypeScript SDK
client, MCP Inspector CLI).

## Fixtures and tests

`test/fixtures/server.ts` is one configurable server (same code as the
record-mode probe) with fault switches. Each fixture is one switch,
reproducing one failure from the evidence. Tests start each fixture on a
random loopback port, run check mode, and assert the failing step id. A
healthy fixture must report all clear.

## Added after v1 (2026-12-23)

- `fix`: one problem at a time, with the change for the detected stack (`src/fix/`).
- `--login`: a person signs in, so the steps after sign-in run on real servers (`src/login.ts`).
- `--client-id`: a client registered by hand, with its secret from the environment (`src/check/client.ts`).
- `relay`: a recording reverse proxy in front of the real server, with a diagnosis of which side stopped (`src/relay/`).
- `--from-cloud`: the `network` step, through Globalping (`src/check/cloud.ts`).
- `explain`: from an error message to its likely causes (`src/errors.ts`, `src/explain.ts`).
- `web`: the discovery part of the check as a page (`src/web/`). Each check runs in a worker thread, which reports steps as they finish. `src/check/guard.ts` decides which addresses it may connect to. Its wording for site owners is in `src/web/words.ts` (what a check found) and `src/web/messages.ts` (the messages of `src/errors.ts`). See [hosting.md](hosting.md) for running it for others.
- `--report`, `--host all` and `action.yml` (`src/share.ts`).

## Not in v1

Hosted service, compatibility matrix site, fixing the server,
stdio, anything needing an account. We cannot send from the hosts' egress
IP ranges, so IP-based blocks are named as a possibility, not tested.

## Technology

TypeScript on Node 22+, run with Node's built-in type stripping; zero
runtime dependencies for check mode (`fetch`, `node:tls`, `node:http`).
Tests use `node:test`. The official SDK and Inspector are dev dependencies
used only to capture record-mode transcripts.
