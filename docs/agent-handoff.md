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

Audit lines: #12-#27 merged (`main` `449571c`). In review: #28 (PBq1224b-9), #29 (test after #21), #30 (PBq1229-4), purple-orchestrator #904
(new row PBq1229-5). brain:1: merge main into the other branches and run the whole suite on the merge; PBq1229-5 may be built now.
Before a push check that the branch's PR is still open. Built, PR on a green gate, all in heavy-run (`pb-q1229-` before each name):
- PBq1229-3, `claude/pbq1229-3`, main merged in: `gate28`. `gate22`, `24`, `26` were red: with one mutant the run hung on a server no test
  ended; `probe27` compares the old and the new state per test file.
- PBq1229-5, `claude/pbq1229-5` (red `347b228`): `gate30`; `mut31new` and `mut31old` measure every mutant of the listed lines with the new and
  the old script. Put the counts in the PR and update `docs/survivors.json` (`measured`).
- PBq1228-3, `claude/pbq1228-3` (red `a654560`): `gate32`. Not claimed: the register did not know the merge of #24 yet.
- `gate29`: the suites of #28 to #30 on the present `main`; put the result in their texts.
Then PBq1229-2 (the plugin's own writes, `$.fs.rename`). Worktrees: `~/Workspaces/.worktrees/{pbq122*,pb-orch-row}`, remove after the merge.
PBq1228-1 was rebuilt after two second readings. The first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off; the second missed a NUL byte in a section name and a line break in a value (git-lfs reads the config by line), and
called a failed status "Not a git repository". The third version (`febb411`) has had no second reading. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
