# Progress

Handoff: `brainstorm/handoffs/A-mcp-connection-debugger.md`. Updated 2026-12-09.

## Definition of done

| # | Item | State |
|---|---|---|
| 1 | Fixture set, at least eight real failures | **Done.** 21 failing fixtures plus 7 that must pass (`test/fixtures.ts`); all eight required failures present. |
| 2 | Check mode names the failing step for each; clean on healthy; automated tests | **Done.** `npm test`: 34/34 pass. |
| 3 | Record mode captures sessions from two real local clients; transcripts committed | **Done.** `examples/`: official client SDK 2.5.0 (OAuth) and MCP Inspector 2.18.0 CLI (OAuth and authless). |
| 4 | Every check cites a re-opened, confirmed source URL | **Done.** 17 issue threads re-opened 2026-12-09 (`src/check/sources.ts`, `FINDINGS.md`); `test/sources.test.ts` enforces it. |
| 5 | README quickstart with real output | **Done.** `README.md`. |
| 6 | PROGRESS.md current, DECISIONS.md complete | **Done.** |

Step 5 of the handoff (HANDBACK.md) is written.

## Log

- Stop gate: links re-opened, prior art searched, decided to build (`FINDINGS.md`).
- Spec (2025-11-25, 2026-07-28) and host docs read; host facts in `src/hosts.ts`.
- `docs/design.md`.
- Check mode, probe server and fixtures; first commit with 17 tests green.
- Record mode and real-client captures.
- Per-step issue citations and a test for them; `reach` and `token` fixtures.
- Read-only runs against public servers.
- README, HANDBACK.
- Independent review of the check engine: 10 findings, all fixed with a fixture each (decision 21).
