# Findings from the stop gate (step 1)

Date: 2026-12-09. Outcome: **build it**. No maintained tool diagnoses
host-specific connection failures. Details below.

## 1. Source links re-opened

All fetched from the public GitHub REST API without signing in, and every
quote checked against the issue body or comments.

| Link | Status | What it really says |
|---|---|---|
| https://github.com/anthropics/claude-ai-mcp/issues/1320 | open | OAuth completes, then claude.ai never sends an MCP request. **Resolved by the reporter on 2026-11-19**: their AWS WAF `AWSManagedRulesBotControlRuleSet` (`CategoryAI`) blocked `User-Agent: Claude-User` on `POST /mcp`. OAuth requests come from `python-httpx/0.28.1` and were not blocked. This is the firewall check's source. |
| https://github.com/anthropics/claude-ai-mcp/issues/1244 | open | "Couldn't check the server". The reporter's edge (ModSecurity) returns 403 to UA `Mozilla/5.0`. On 2026-11-30 the reporter said that was **not** the cause of their failure. Kept as a secondary source only. |
| https://github.com/anthropics/claude-ai-mcp/issues/1214 | open | "initialize 200 OK, Claude never sends tools/list". Many reporters; the main cause looks like a host-side change on 2026-11-03. A helper's hypothesis is response delivery (truncated or held body). |
| https://github.com/openai/codex/issues/40885 | open | `Authorization server issuer mismatch: expected https://gitlab.com/api/v4/mcp, received https://gitlab.com`. A Codex bug (fixed in 0.165.0 per a later comment). Real mismatches (Meta) are in openai/codex#38944. |
| https://github.com/anthropics/claude-code/issues/91846 | open | Loopback redirect host: `localhost` breaks Atlassian/Azure/Okta allowlists; `127.0.0.1` breaks Salesforce/Slack. "We're still looking for this" (2026-12-01). |
| https://github.com/anthropics/claude-code/issues/65036 | open, 50 +1 | Daily "Connection expired"; refresh not used. Quotes confirmed. Several comments show server-side causes too (refresh grant requiring a secret for a public client; Entra consent). |

The research report's counts and quotes held up. One correction: the
1244 quote about the bot-screening rule is real, but the reporter later
withdrew it as the cause.

## 2. Existing tools searched

| Tool | What it does | Why it is not this tool |
|---|---|---|
| CanMCP (github.com/OlegNickeshin/canmcp, PyPI 0.2.0) | Closest. "Your MCP server can be spec-compliant and still fail in ChatGPT or Claude." Metadata, DCR/CIMD, optional interactive OAuth, ChatGPT and Claude profiles based on documented rules. | 0 stars, created and last pushed 2026-09-09. Its README rules out WAF detection ("cannot ... detect every WAF rule"), refresh ("never refreshes tokens"), loopback targets, legacy SSE, and recording host behaviour. It does not send host user agents or host redirect URIs, which are the causes in the evidence. |
| MCPJam Inspector CLI (`server doctor`, `server probe`, `oauth login`, conformance) | Mature general inspector (2.3k stars, active). Guided OAuth conformance per spec version. | Checks the spec, not a host. No host profiles for OAuth, user agent or redirect URI. |
| MCP Inspector (`--oauth-debug`) | Official inspector. | Same: spec-level, from the developer's machine. |
| giantswarm/mcp-debug, wolfeidau/mcp-oauth-cli, mcp-oauth-compliance, mcp-auth-doctor (repo gone), remote-mcp-server-tester | Discovery and OAuth compliance checks. | Spec compliance only. |
| modelcontextprotocol/conformance | Official server and SDK-client conformance suite. | Tests implementations against the spec, not shipped hosts. |

**Gap this tool fills:** replay a named host's request shape (user agents,
redirect URI, registration body, protocol version, discovery order) and
name the first step that fails, plus a probe server that records what a
client really sends.

**Risk noted:** CanMCP is close enough in pitch that the README should say
plainly what is different (host user agents, redirect allowlists, refresh,
legacy transport, record mode).
