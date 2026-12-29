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

## Resume (2026-12-29, morning)

Audit lines: #12-#14 merged; #15-#18 (PBq1224b-3, PBQ2-2, -3, -4) in review. Fixed and pushed, no PR yet: `claude/pbq1228-1`,
`claude/pbq1228-2` (stacked on -1, PR base is that branch), `claude/pbq1224b-{4,5,6,8}`. Their gates in heavy-run: `pb-q1229-gate12`
(PBq1224b), `-gate13x`/`-gate13y` (PBq1228-1), `-gate14` (PBq1228-2), `-mut6` (`mutate.mjs` on `hooks/lib/util.js`). On green open the PR
and request the review (PBq1228: tier sec). Then PBq1224b-7. Worktrees: `~/Workspaces/.worktrees/{pb-q1224b-3,pbq2-*,pbq1228-*,pbq1224b-*}`,
remove after the merge.
PBq1228-1 was rebuilt after a second reading: the first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
