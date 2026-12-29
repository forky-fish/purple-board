# Agent handoff

Short resume block for agents working in this repository. Keep it to a few lines.

## Tests

`node --test tests/*.test.mjs` (Node 18+, no dependencies). Tests use a throwaway `SESSION_DOCK_HOME`
and project folder; they never touch `~/.claude/session-dock`.

## Mutation

`node scripts/mutate.mjs <file> [--jobs 8] [--negate|--extra] [--list]` mutates a scratch copy (never the checkout), per
the orchestrator's `docs/mutation-contract.md` (baseline first, neutral control, killed/survived/timeout/invalid).
Survivors that no test should kill go into `docs/survivors.json`; `tests/survivors.test.mjs` fails on a stale line.
Never mutate code that sends signals or deletes: here that is `killGroup` and its callers in `scripts/mutate.mjs`.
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

## Resume (2026-12-29, noon)

Audit lines: #12-#16 merged. In review: #17, #18 (PBQ2-3, -4), #19-#22 (PBq1224b-4, -5, -6, -8), purple-orchestrator #885 (new rows
PBq1224b-9 and PBQ2-5 from the reviews of #15 and #16; claim them once it is merged and the register is rebuilt).
Pushed, no PR yet: `claude/pbq1228-1` (`c17b01d`), `claude/pbq1228-2` (`d248ad5`, PR base is `claude/pbq1228-1`), `claude/pbq1224b-7` (`18e3c17`).
Gates in heavy-run: `pb-q1229-gate15` (suite of every open branch on `main` `656f836`, mutants of #17), `-gate13z` and `-mut7` (PBq1228-1,
after the red `-gate13y` and `-mut6`: gaps in the tests, closed in `c17b01d`), `-gate17` (PBq1224b-7). A second reading of PBq1228-1 and -2 runs
as a subagent. On green and with its findings settled: open the PRs and request the review (PBq1228: tier sec). Worktrees:
`~/Workspaces/.worktrees/{pbq2-3,pbq2-4,pbq1228-*,pbq1224b-*,pb-orch-row}`, remove after the merge.
PBq1228-1 was rebuilt after a second reading: the first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
