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

Audit lines: #12-#36 merged (`main` `b3fdad3`). In review: #37 (PBq1229b-7),
and the read round q1229b is merged (purple-orchestrator #922). Built and pushed, PR only on a green gate, all in heavy-run (`pb-q1229b-` before each name):
- PBq1229b-3 (`claude/pbq1229b-3`, red `8c355b5`): `gate3c`, `gate3e`. `gate3` was red for three surviving mutants, tests added; its suite was green.
- PBq1229b-6 (`claude/pbq1229b-6`, red `5adc77e`, claimed): `gate6d`, `gate6e`, `gate6n`, `gate6o` (mutate.mjs on the changed
  lines: judge survivors, add tests or ledger entries). Stacked on -3: PR after its merge, take main in and run the suite again.
A gate runs the red commit first: its `not ok` lines are wanted, only the part "suite on the merge" and the mutants count.
Scripts: `/tmp/claude-1000/s/787149332299/scratchpad/tools/gate.sh <branch> <red> <mutants.json> <tests>`, jobs `jobb*.sh`, PR texts `pb*.md` as templates.
#37 (PBq1229b-7) has main `b3fdad3` in it (`778c3fd`, its reviewer knows); its suite is `suite2`: note the result in the PR.
- PBq1229b-1 (`/clear`; `claude/pbq1229b-1`, red `1d9894e`, second reading red `ea22e06`): `gate1a`, `gate1b`, `gate1c`. Not claimed yet: the register had not seen the merge of #32, run
  `next.sh --claim PBq1229b-1` again. It touches the lines of #37 in `ui.render`: whoever merges later takes main in and runs the suite again.
Reviewer's notes N1-N3 on #32 (tests for replacing a file through a link): `~/Workspaces/.heavy-logs/pb3132-p23/part32.md`, still to become a register line.
- PBq1229b-10 (docs, `claude/pbq1229b-10`): `gate10`. PBq1229-6 (one test, `claude/pbq1229-6`): `pb-q1229-gate6`, the run queued at 18:13. Claim both too.
PR texts ready: `pb3.md` (-3, put the suite of `gate3e` in). Next: -4 after -3; -8 after -6; -9 after -8.
Task tools are off by default in 2.1.358, so the Plan tab stays empty in a usual session (told to the owner, no decision yet).
PBq1229-6 (one more test, 0.25 h) is free after the merge of #31. Next: read the verdicts, answer conditions on the same branch (first check that the PR is still open),
remove the worktrees `~/Workspaces/.worktrees/{pbq1229-2,pbq1229-3,pbq1229b-*}` after the merges. FR2l-pb-1, A8d-x-3, A8d-pb-1 and
G-pb-1 wait for an owner decision. In a `git clone --shared` of the primary checkout `origin/main` is the stale local `main`: use the SHA.
For PBq1229-2 (#32) measured in the real host 2.1.358 with a
throwaway plugin: `$.fs.rename` came with 2.1.333, refuses a link, replaces a read-only file and leaves mode 600; a missing file ends its
message with "failed: ENOENT"; an unknown call is a TypeError, and a plugin that only names `$.fs.rename` without calling it does not load.
PBq1228-1 was rebuilt after two second readings. The first version missed raw-byte filter names and `lfs.extension.*`, and its status wrote the
index with the filter off; the second missed a NUL byte in a section name and a line break in a value (git-lfs reads the config by line), and
called a failed status "Not a git repository". The third version (`febb411`) has had no second reading. Known limit: a global filter other than git-lfs that takes a program from the repository's config is not covered.
`$.process.run` sets `env` over the host's environment, and the host appends its own `GIT_CONFIG_*` entries after ours (probed, 2.1.358).
