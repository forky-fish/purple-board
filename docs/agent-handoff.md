# Agent handoff

Short resume block for agents working in this repository. Keep it to a few lines.

## Tests

`node --test tests/*.test.mjs` (Node 18+, no dependencies). Tests use a throwaway `SESSION_DOCK_HOME`
and project folder; they never touch `~/.claude/session-dock`.

## Mutation

`node scripts/mutate.mjs <file> [--jobs 8] [--negate|--extra] [--list]` mutates a scratch copy (never the checkout), per
the orchestrator's `docs/mutation-contract.md` (baseline first, neutral control, killed/survived/timeout/invalid).
Survivors that no test should kill go into `docs/survivors.json`; `tests/survivors.test.mjs` fails on a stale line, so `mutate.mjs`
counts every mutant of a listed line as killed, an equivalent one too (seen 2026-12-29, not fixed).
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

Audit lines: #12-#23 merged. In review: #24 (PBq1228-1, tier sec), #25
(PBq1228-2, tier sec, base is the branch of #24), #26 (PBq1229-1, medium), #27 (PBQ2-5), #28 (PBq1224b-9), #29 (test after #21), purple-orchestrator #904 (new row
PBq1229-5, `mutate.mjs` and listed lines: build it only after #24 to #28). Before a push check that the branch's PR is still open.
Built, no PR yet: PBq1229-3 (`claude/pbq1229-3` `a08f5e1`, on top of #26: PR after its merge, gate `pb-q1229-gate24`; `-gate22r` green,
60 of 60 repeats; `-gate22` ended with 124 because a failing helper test hung, fixed in `a08f5e1`) and PBq1229-4 (`claude/pbq1229-4` `9e6cafd`,
gate `pb-q1229-gate25`: PR on green). Then PBq1228-3 (after PBq1228-1), PBq1229-2 (after PBq1229-1). Worktrees:
`~/Workspaces/.worktrees/{pbq2-5,pbq1229-1,pbq1228-*,pbq1224b-*,pb-orch-row}`, remove after the merge.
PBq1228-1 was rebuilt after two second readings. The first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off; the second missed a NUL byte in a section name and a line break in a value (git-lfs reads the config by line), and
called a failed status "Not a git repository". The third version (`febb411`) has had no second reading. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
