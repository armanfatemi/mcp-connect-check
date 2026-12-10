# Recorded sessions

Real sessions captured by record mode on 2026-12-09. Each `.md` file is the
readable transcript; the `.json` beside it is the same data. Tokens,
authorization codes, PKCE verifiers and secrets are redacted.

| File | Client | Auth |
|---|---|---|
| `sdk-client-oauth` | Official TypeScript client SDK, `@modelcontextprotocol/client` 2.5.0 | OAuth: discovery, dynamic registration, PKCE, token |
| `inspector-cli-oauth` | MCP Inspector 2.18.0, `--cli --method tools/list` | OAuth |
| `inspector-cli-authless` | MCP Inspector 2.18.0, `--cli --method tools/list` | none |

How they were made: `node scripts/capture.ts` starts the probe on a random
loopback port and drives each client against it. The probe's authorization
endpoint consents automatically. For the SDK client the script follows the
consent redirect itself. For the Inspector, a stand-in `open` command
(`scripts/fake-browser/open`) follows it with `curl`, so request 5 in the
Inspector OAuth transcript carries `User-Agent: curl`, not a browser's.

What they show:

- Both clients open with a legacy `initialize` at `2025-11-25`, not the
  2026-07-28 `server/discover`.
- Both register with dynamic client registration even though the probe
  also advertises client ID metadata documents: neither was configured with
  a metadata document URL.
- Both send `resource` and `scope` on the authorization request, and use
  `127.0.0.1` loopback redirects.
- Both open a GET stream after `notifications/initialized` (the probe
  answers 405, which they accept); the Inspector ends with a `DELETE`.

To record a host yourself: `npx mcp-connect-check record --port 8787`, put
the port behind a public HTTPS tunnel, start the probe with
`--public-url https://<tunnel-host>`, and add `https://<tunnel-host>/mcp` as
a connector in the host.
