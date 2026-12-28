# Agent handoff

Short resume block for agents working in this repository. Keep it to a few lines.

## Tests

`node --test tests/*.test.mjs` (Node 18+, no dependencies). Tests use a throwaway `SESSION_DOCK_HOME`
and project folder; they never touch `~/.claude/session-dock`.

## Mutation

`node scripts/mutate.mjs <file> [--jobs 8] [--negate|--extra] [--list]` mutates a scratch copy (never the checkout), per
the orchestrator's `docs/mutation-contract.md` (baseline first, neutral control, killed/survived/timeout/invalid).
Survivors that no test should kill go into `docs/survivors.json`; `tests/survivors.test.mjs` fails on a stale line.
Never mutate code that sends signals or deletes (none exists in this repository today).
Round H1 (2026-12-24), kill rate before the round -> now (`--jobs 8`, base operators; `--negate` and `--extra` also run):

| module | before | now |
| --- | --- | --- |
| util, plan, notes (PR #8) | 0 % | 98 / 100 / 100 % |
| overview, agents, command, help, ports, sessions, artifacts (PR #9) | 0 % | 100 % |
| file.js | 63 % | 100 % |
| git.js | 6 % | 100 % |
| register.js | 14 % | 100 % |
| bin/session-dock | 36 % | 95 % + 9 ledgered (equivalent) |

Not covered by mutants: the inline-style renderer of `bin/session-dock` mixes up lines that combine `**bold**` with a link
(the link pattern matches the `[` of an ANSI sequence); it is not pinned by a test. `watch` is covered by `watch.test.mjs` only.

## Resume (2026-12-28, evening)

H1 mutation round merged (#8-#10). Audit lines claimed and fixed: PBQ2-1 (#12), PBq1224b-1 (#13), PBq1224b-2 (#14), review requested;
PBq1224b-3 (#15) is a draft until its first test run. Gates in heavy-run: `pb-q1228-gate` (#12-#14), `pb-q1228-gate3` (#15); on green,
comment the result and request the review of #15. Worktrees: `~/Workspaces/.worktrees/pb-q1224b-{1,2,3}`, remove after the merge.
Open: `filter.<name>.clean` from a repository's config still runs on `git status` (measured, see #14); it has no audit line yet.
`tests/watch.test.mjs` waits a fixed 800 ms and failed once at a load of about 80. Next free line: PBQ2-2.
