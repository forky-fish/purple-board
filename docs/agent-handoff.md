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
Round H1 (2026-12-24), kill rate (census before -> after): util 0 -> 98 %, plan 0 -> 100 %, notes 0 -> 100 % (PR #8);
overview, agents, command, help, ports, sessions, artifacts 0 -> 100 % (round 2). Still low: git.js 6 %, register.js 14 %,
bin/session-dock 36 %, file.js 63 % (all sampled at 150 mutants; run `--jobs 8`, about 2 min per file locally).

## Resume

Audit lines G-pb-2 to G-pb-6 (FR4-gaps, purple-orchestrator `docs/audits/FR4-gaps-2026-12.md`), one PR each
from a worktree of `origin/main`:

All five are PRs, stacked in order (each based on the previous branch; retarget to `main` as they merge).
Review requests are in the orchestrator `docs/pr-queue.md`.

- G-pb-2 `claude/g-pb-2` PR #1: serve Host/Origin/content-type guard
- G-pb-3 `claude/g-pb-3` PR #2: strip control characters in the terminal view
- G-pb-4 `claude/g-pb-4` PR #3: no automatic nested repository, safe git options
- G-pb-5 `claude/g-pb-5` PR #4: project file tabs confined to the session folder
- G-pb-6 `claude/g-pb-6` PR #5: prune records after 30 days, views read the last 24 h

Next: after review and merge, G-pb-1 (owner question FR4g-Q1) is the only open purple-board line of this set.
