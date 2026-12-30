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

## Resume (2026-12-29, noon)

Audit lines: #12-#48 and #50 merged (`main` `07d7cd0`; #38 was checked in Firefox by brain:2). In review: #49 (PBq1229b-15), #51 (-18, on -16; head `ad5acd6` with `main`, tree `c1c72a4c`, at brain:7), #52 (-20), #54 (-17, `f8bdb54`; condition C1 of brain:7 is built LOCALLY in the worktree `pbq1229b-17`, `pb-q1229b-gate17c`: push it with `main` after the merge of #53, head to brain:7), #53 (-12; head `2f0e749` after a finding of brain:5, do not move it, `pb-q1229b-gate12l` green and reported)
- Open question: with the temporary folder behind a link (macOS) 12 tests on the git status fail; `pb-q1229b-link` runs them on `main` with their messages. Then a line in the register,
and the read round q1229b is merged (purple-orchestrator #922). Built and pushed, PR only on a green gate, all in heavy-run (`pb-q1229b-` before each name):
Notes of the reviews of #32, #36, #37: lines PBq1229b-11, -12 (after -1), -13 and -14 in purple-orchestrator #937, merged.
- Order: #44 before #45 (brain:1). The overlap is resolved on `prep/pbq1229b-1-on-44` (pushed as a backup, no PR; `openedAt` in `open()`, `cmd?.reset >= c.openedAt` in `start()`, tests adapted, one new). It also has the three points of the review of #45 by brain:7 (model and turns before the check; the state of a session stays in memory, unless another process wrote the record since). `gate1n`: 308/308, brain:7's random runs clean, 9 of 10 mutants; the tenth was built wrongly, `b-1p.json` has it right (twice). The last run is `jobb1p.sh` as `pb-q1229b-gate1p`. After the merge of #44: fast-forward `claude/pbq1229b-1` to it, take `main` in, whole suite, new head to brain:7.
A test is unstable: a run with only a comment added fell twice (`gate6o`, `gate1e`). `handmut90.mjs` names it the next time (`UNSTABLE` in the log); then a register line for it.
`suite4` green: #43, #44, #45 each on `main` `73392ac` (told brain:1).
Register lines to write (one PR in purple-orchestrator, with the unstable test when it has a name), from the review of #41: N1 the rule test does not notice `mkdirSync` right below `tmpdir()`; N2 `remove` stops at the first error (a read-only folder with content) and leaves the rest; N4 SIGKILL on `mutate.mjs` leaves `sd-mutate-*`.
- purple-orchestrator #955: register lines -15 (test folders) and -16 (a table row with an option is dropped in the terminal view), in review.
- #43, #44 and purple-orchestrator #955 are merged (`main` `ce7a35c`). #47 is merged too (`main` `f58c01e`). #45 has all of it at `95e6145`; full run done: 320/320, 38 of 39 mutants, sent to brain:7; the verdict is open.
- PBq1229b-15 (worktree `pbq1229b-15`, red `452d547`, change `6185f49`, fix `b185abd`, `pb-q1229b-gate15b` green, 306/306, text `pb15.md`) and -16 (worktree `pbq1229b-16` on -9, red `bb86d92`, change `8aac8a9`, `pb-q1229b-gate16` green, 305/305, 4/4, text `pb16.md`) are pushed and claimed; PRs after #45.
- purple-orchestrator #957 is merged: lines -17 and -18. PBq1229b-18 (worktree `pbq1229b-18` on -16 with `main`, red `5042fbf`, `pb-q1229b-gate18` green, 306/306, 7/7, text `pb18.md`) is pushed and claimed. PBq1229b-17 (worktree `pbq1229b-17` on #45, red `1cac6bd`, change `b6eddb6`, `pb-q1229b-gate17` and `-gate17n`) is committed locally; it carries the test for the mutant that survives in #45 ("the model is read after the check"): name it in both pull requests. Push after the merge of #45.
- purple-orchestrator #961 is merged: lines -19 (after -18) and -20. #963 (worktree `pb-orch-q1229b6`) has line -21, the notes of the review of #49.
- Merge order (brain:1): #51, #49 (approved), #52, #53. 
`pb-q1229b-suite5` is green: #49, #50, #51 and -17 on `main` `b64b58b`; the numbers are in the texts.
Next: the pull request of -19 (worktree `pbq1229b-19`, head `009e142`, local; `gate19a`, `gate19b` green, 336/336, 20/20, text `pb19.md` complete) after the merge of #51, on which it is built.
Task tools are off by default in 2.1.358, so the Plan tab stays empty in a usual session (told to the owner, no decision yet).
Next: read the verdicts, answer conditions on the same branch (first check that the PR is still open),
remove the worktrees `~/Workspaces/.worktrees/{pbq1229-2,pbq1229-3,pbq1229b-*}` after the merges. FR2l-pb-1, A8d-x-3, A8d-pb-1 and
G-pb-1 wait for an owner decision. In a `git clone --shared` of the primary checkout `origin/main` is the stale local `main`: use the SHA.
For PBq1229-2 (#32) measured in the real host 2.1.358 with a
throwaway plugin: `$.fs.rename` came with 2.1.333, refuses a link, replaces a read-only file and leaves mode 600; a missing file ends its
message with "failed: ENOENT"; an unknown call is a TypeError, and a plugin that only names `$.fs.rename` without calling it does not load.
PBq1228-1 was rebuilt after two second readings. The first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off; the second missed a NUL byte in a section name and a line break in a value (git-lfs reads the config by line), and
called a failed status "Not a git repository". The third version (`febb411`) has had no second reading. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
