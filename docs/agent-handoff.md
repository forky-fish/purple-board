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

Audit lines: #12-#16 and #18 merged. In review: #17 (PBQ2-3), #19-#22 (PBq1224b-4, -5, -6, -8), #23 (PBq1224b-7), purple-orchestrator #896 (new row
PBq1229-2, the plugin's own writes). Before a push check that the branch's PR is still open.
Pushed, no PR yet: `claude/pbq1228-1` (`febb411`), `claude/pbq1228-2` (`e8fbc02`, PR base is `claude/pbq1228-1`).
Gates in heavy-run: `pb-q1229-gate19` (#17, #19-#22 on `main` `412b57c`, mutants of #17; replaces the red `-gate15`, which had one wrong
test of PBq1228-2 and one equivalent mutant), `-gate13v` and `-gate13u` (PBq1228-1, the last 36 mutants), `-mut8a` and `-mut8b` (`mutate.mjs` on
`hooks/lib/util.js`), `-gate20a` and `-gate20b` (PBq1229-1). Green: `-gate13w` (PBq1228-1, 37 mutants), `-gate18` (PBq1228-2). On green open the PRs and
request the review (PBq1228: tier sec). PBq1229-1 (medium, a failed note write loses old notes): `claude/pbq1229-1` (`4f7e829`), built on the branch of #17; open its PR when #17 is
merged, claim it once the register knows it. Built, gate `pb-q1229-gate21`, no PR yet: `claude/pbq2-5` (`c3cf2a8`) and `claude/pbq1224b-9`
(`bd720aa`). Claim PBq1229-1, PBQ2-5 and PBq1224b-9 once the register knows them. Then PBq1228-3 (after PBq1228-1). Worktrees:
`~/Workspaces/.worktrees/{pbq2-3,pbq1228-*,pbq1224b-*,pb-orch-row}`, remove after the merge.
PBq1228-1 was rebuilt after two second readings. The first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off; the second missed a NUL byte in a section name and a line break in a value (git-lfs reads the config by line), and
called a failed status "Not a git repository". The third version (`febb411`) has had no second reading. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
