# Decisions

Every call made during the build, newest last. The owner opted out of
step-by-step questions, so these were made without asking.

1. **Folder.** The handoff named `/Users/arman/Documents/GitHub/mcp-connect-check`.
   The owner asked mid-run for a subfolder of `brainstorm/` instead, because
   two more projects will run there. Built in
   `/Users/arman/Documents/GitHub/brainstorm/mcp-connect-check`, with its own
   local git repository.
2. **No signed-in GitHub access.** `gh` is signed in as the owner. The rules
   forbid using the owner's tokens, so source issues were read with
   unauthenticated `curl` against the public GitHub REST API (60 requests an
   hour), not `gh`.
3. **Go past the stop gate.** CanMCP is the closest existing tool, but it has
   one day of commits, 0 stars, and its README excludes the checks the
   evidence points to (host user agents/WAF, refresh, redirect allowlists,
   legacy SSE, recording). See `FINDINGS.md`.
4. **Firewall check sources.** claude-ai-mcp#1320 (cause confirmed by the
   reporter: AWS WAF blocking `Claude-User`) is the primary source. #1244 is
   secondary, because its reporter later said the UA rule was not their cause.
5. **Fixture sources.** One per required failure:
   firewall UA → claude-ai-mcp#1320; issuer mismatch → openai/codex#40885 and
   #38944; no refresh token → claude-code#65036 and claude-ai-mcp#1237;
   redirect host not allowlisted → claude-code#91846; `initialize` then
   `tools/list` fails → claude-ai-mcp#1214; dynamic registration missing →
   claude-ai-mcp#1212 and #705; wrong transport → claude-ai-mcp#981;
   capability advertised but not honoured → tableau/tableau-mcp#1326.
6. **Protocol era.** The 2026-07-28 spec drops `initialize` (stateless,
   `server/discover`). Every host in the evidence still sends a legacy
   `initialize` with `2025-11-25` (claude-ai-mcp#1214). Check mode speaks
   legacy by default, as the hosts do, and reports a modern-only server as
   a failure for legacy hosts.
7. **Technology.** TypeScript on Node, run directly with Node's type
   stripping during development, compiled with `tsc` for the package. No
   runtime dependencies in check mode. Tests with `node:test`.
8. **Fixtures share code with record mode.** One configurable server with
   fault switches serves as both the fixture set and the record-mode probe,
   so the probe is exercised by every test.
9. **Auto-consent only.** Check mode continues past `authorize` only when the
   server redirects straight back with a code (test servers). On a real
   sign-in page it stops and says the rest needs a human account. This keeps
   "no real account" true.
10. **Registration side effect.** The `redirect` step performs a real dynamic
    client registration on the user's own server, as the host would. This is
    disclosed in the output; `--no-register` skips it.
