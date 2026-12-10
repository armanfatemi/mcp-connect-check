# Handback: mcp-connect-check v1

Built 2026-12-09 from `brainstorm/handoffs/A-mcp-connection-debugger.md`.
Folder: `brainstorm/mcp-connect-check` (local git only; nothing pushed or
published).

## What works

- **Check mode.** `node src/cli.ts <url> [--host …]` (or `npx` once
  published) walks 14 steps in the order a host connects and stops at the
  first failure, with why, fix, the hosts affected, and the issue thread.
  Profiles: `claude` (default), `claude-code`, `chatgpt`, `cursor`,
  `vscode`, `codex`. Zero runtime dependencies.
- **Fixtures and tests.** 21 failing fixtures (all eight required, plus
  13 more) and 7 that must pass (healthy servers, and edge cases that are
  warnings only). `npm test` runs 34 tests: each fixture must fail at the
  right step and give a fix; clean fixtures must report exactly the
  expected warnings; record mode must capture a real SDK client
  session and redact secrets; every step must cite a confirmed issue.
- **Record mode.** `node src/cli.ts record` runs a probe MCP server with
  its own auto-consent OAuth server and writes `transcript.md` and
  `.json`. `examples/` holds real sessions from the official client SDK
  2.5.0 and MCP Inspector 2.18.0, with and without OAuth.
- **Real servers.** Discovery-only runs (`--no-register`) against DeepWiki,
  Notion, Linear, GitLab and Meta came back clean, which is correct as of
  today. DeepWiki passed the full authless sequence.

Definition of done: items 1 to 6 met. See `PROGRESS.md`.

An independent review found ten correctness problems (false positives on
root URLs, Entra-style metadata without `code_challenge_methods_supported`,
held-open SSE bodies, and misattributed steps). All ten are fixed, each
with a fixture; see decision 21.

## What is inferred or unverified

- **Claude's user agents** (`Claude-User` for MCP, `python-httpx/0.28.1`
  for OAuth) come from server logs posted in claude-ai-mcp#1320 and #1237,
  not from Anthropic's docs. If Claude changes them, the firewall check
  tests the wrong string.
- **Claude's CIMD client ID** (`https://claude.ai/oauth/mcp-oauth-client-metadata`)
  comes from claude-ai-mcp#1110. Claude's docs only describe when CIMD is used.
- **clientInfo and protocol version** for ChatGPT, Cursor, VS Code and
  Codex are placeholders; their docs do not say. All are assumed to send a
  legacy `initialize` at `2025-11-25`, which is what the two local clients
  and claude.ai do.
- **Legacy SSE behaviour per host** is from docs (Claude: only for URLs
  ending in `/sse`; VS Code: fallback; Cursor: listed) plus claude-ai-mcp#981.
- **The steps after sign-in** (token, refresh, authenticated initialize,
  tools/list, capabilities) are proven against fixtures only. Against a
  real server the tool stops at the sign-in page.
- **The `tools.list` "never answers" diagnosis** names plausible causes
  (held response, lost session state). claude-ai-mcp#1214 itself looks like
  a host-side change, which no server-side check can confirm.
- **Not tested at all:** blocks by source IP; whether a host really skips
  the path-specific metadata URL (claude-ai-mcp#1212 says yes, Claude's docs
  say no; the tool warns).

## Needs the owner

- Point real hosts (claude.ai, ChatGPT, Cursor) at the probe: run
  `record --public-url https://<tunnel>` behind a public tunnel and add it
  as a connector with your accounts. This would confirm the inferred user
  agents, the CIMD URL and the protocol versions, and replace the
  placeholders in `src/hosts.ts`.
- Run it against your own remote MCP server, with sign-in, in each host.
- Choose the name, the licence (package.json says MIT; there is no LICENSE
  file), remove `"private": true`, and publish to npm.
- Post in the issue threads where people are stuck. The README's step
  table links each one.

## Name ideas

`mcp-connect-check` is the working name. Alternatives that say what it does
for the stuck developer: `why-wont-it-connect`, `mcp-host-check`,
`connector-doctor`, `mcp-preflight`. `mcp-preflight` is short and matches
the "run before you file an issue" use; check npm for collisions first.

## Risks to watch

- **CanMCP** (Python, `canmcp check`) pitches the same sentence. It has no
  traction yet (0 stars, one day of commits) and leaves out the
  host-specific checks this tool leads with, but the README should keep
  that difference clear.
- **Host behaviour changes often.** Claude's broker changed at least twice
  in November 2026 (claude-ai-mcp#1214, #1320). The profiles are data in one
  file so they can be updated quickly, and record mode is how to learn the
  new values.
