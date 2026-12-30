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
Never mutate code that sends signals or deletes: here that is `killGroup` and its callers in `scripts/mutate.mjs`,
`pruneRecords` and `replaceFile` in `hooks/register.js`, and `startRun` in `tests/helpers.mjs` (its mutants ran only in a clone with a temporary folder of its own).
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

## Resume (2026-12-30, night)

Read round q1229b (report `docs/audits/purple-board-q1229b-2026-12.md` in purple-orchestrator): lines -1 to -24 are built, -25 is free.
Merged: #12-#59 (`main` `3578c5e`). All runs in heavy-run, `pb-q1229b-` before each name; logs, scripts and texts in
`/tmp/claude-1000/s/787149332299/scratchpad/tools`. Nothing of this session is running or waiting in the queue, no worktree is left.

- Delta review of purple-management-assistant #705 (`398e2adb`, claimed): both conditions of Part P1230-062724-p3.7 are met in the code, read. Own run `rv-pma705d-pb` (`~/Workspaces/.heavy-logs/rv-pma705-pb/d/job.log`). That run is green (19 mutants, 11 killed, 8 survivors as in the first Part; repeats 10/10). `pma-pg5c` was red in one test that is not from the pull request: a bramble daemon took its port; registered as FT-29 in purple-orchestrator #987 (reviewed: ja, PASS sent to brain:1). Open: the new gate `pma-pg5d` (end about 08:55). When it is green: Part ja with "Supersedes: P1230-062724-p3.7", "C1 met", "C2 met" (draft: `part705d.md` one folder up, fill @ID@, @TREE@, @FULL@; release the claim before premerge-check), part-lint, premerge-check with `PRQ_FILE=<text>`, `VERDICT_REPO=~/Workspaces/purple-orchestrator verdict.sh`, PASS to brain:1.
- Next block: PBq1229b-25, an unstable test in `tests/mutate-cli.test.mjs` (FT-28 in the orchestrator's `docs/flaky-tests.md`).
- Gates: `gatemerge.sh <ref> <mutants.json>` for suite and mutants, `redrun.sh` for the red commits in a job of their own. A red run inside a gate makes heavy-run call it suspect, and the merge check stops there.
- An unstable test fell twice with only a comment added (`gate6o`, `gate1e`). `handmut90.mjs` names it the next time (`UNSTABLE`); then a register line.

Task tools are off by default in 2.1.358, so the Plan tab stays empty in a usual session (told to the owner, no decision yet).
Next: read the verdicts, answer conditions on the same branch (first check that the PR is still open),
remove the worktrees `~/Workspaces/.worktrees/pbq1229b-*` after the merges. FR2l-pb-1, A8d-x-3, A8d-pb-1 and
G-pb-1 wait for an owner decision. In a `git clone --shared` of the primary checkout `origin/main` is the stale local `main`: use the SHA.
For PBq1229-2 (#32) measured in the real host 2.1.358 with a
throwaway plugin: `$.fs.rename` came with 2.1.333, refuses a link, replaces a read-only file and leaves mode 600; a missing file ends its
message with "failed: ENOENT"; an unknown call is a TypeError, and a plugin that only names `$.fs.rename` without calling it does not load.
PBq1228-1 was rebuilt after two second readings. The first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off; the second missed a NUL byte in a section name and a line break in a value (git-lfs reads the config by line), and
called a failed status "Not a git repository". The third version (`febb411`) has had no second reading. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
