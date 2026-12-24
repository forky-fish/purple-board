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

## Resume (2026-12-24)

H1 mutation round finished: no module is below 85 % (bin/session-dock 95 %). Open PRs, stacked: #8 `claude/q-mutation-h1`
(base main) <- #9 `claude/q-mutation-h1-2` <- #10 `claude/q-mutation-h1-3`. Review requests: purple-orchestrator PR #540.
Gate tickets `pb-h1-r1-pinned`, `pb-h1-r2-pinned`, `pb-h1-r3-pinned` (worktrees `../pb-h1-gate`, `-gate2`, `-gate3`) were queued
in heavy-run with no result yet: read the logs in the session scratchpad or `~/.local/state/heavy-run.log`; remove the worktrees
afterwards. Next: retarget the stack to `main` as it merges; optional follow-up: fix the `inline()` link/ANSI bug in `bin/session-dock`.
