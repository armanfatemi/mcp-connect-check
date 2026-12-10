# Progress

Handoff: `brainstorm/handoffs/A-mcp-connection-debugger.md`. Updated 2026-12-09.

## Definition of done

| # | Item | State |
|---|---|---|
| 1 | Fixture set, at least eight real failures | **Done.** 14 failing fixtures plus 2 healthy references in `test/fixtures.ts`; all eight required failures present. |
| 2 | Check mode names the failing step for each; clean on healthy; automated tests | **Done.** `npm test`: 17/17 pass. |
| 3 | Record mode captures sessions from two real local clients; transcripts committed | In progress. |
| 4 | Every check cites a re-opened, confirmed source URL | Sources re-opened 2026-12-09 (`FINDINGS.md`, `src/check/sources.ts`). Test that enforces it: to do. |
| 5 | README quickstart with real output | To do. |
| 6 | PROGRESS.md current, DECISIONS.md complete | Ongoing. |

## Done so far

- Step 1 stop gate: links re-opened, prior art searched, decision to build (`FINDINGS.md`).
- Step 2: MCP spec (2025-11-25 and 2026-07-28) and host docs for Claude,
  ChatGPT, Cursor, VS Code and Codex read; facts in `src/hosts.ts` with the
  undocumented ones marked inferred.
- Step 3: `docs/design.md`.
- Check mode (14 steps), probe server with 14 fault switches, test suite.

## Next

1. Record mode against the official TypeScript SDK client and the MCP
   Inspector CLI; commit transcripts in `examples/`.
2. Source-citation test.
3. Try check mode read-only against a few public MCP servers.
4. README, HANDBACK.md.
