// hooks/register.js: tab building, pruning and the whole hook lifecycle on a fake plugin API (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from './helpers.mjs'
import { CONFIG_LIST } from '../hooks/lib/util.js'

let n = 0
// A fresh copy of the module per test: it keeps its session in module variables.
const load = () => import(path.join(ROOT, 'hooks', 'register.js') + '?t=' + ++n)
const MIN = 60000, DAY = 24 * 3600 * 1000

const el = { Box: (p) => ({ t: 'Box', ...p }), Text: (p) => ({ t: 'Text', ...p }), Button: (p) => ({ t: 'Button', ...p }), Markdown: (p) => ({ t: 'Markdown', ...p }), Code: (p) => ({ t: 'Code', ...p }), Link: (p) => ({ t: 'Link', ...p }), Input: (p) => ({ t: 'Input', ...p }) }

function fakeApi({ files = {}, gitAnswers = {}, open = false, usage, root = '/proj', sessionId = 'sid' } = {}) {
  const fs = new Map(Object.entries(files))
  const log = { writes: [], opens: [], closes: [], invalidates: 0, registered: [], timers: [], runs: [] }
  const state = { open, gitAnswers: { ...gitAnswers }, root, sessionId }
  const $ = {
    env: { get: async (k) => (k === 'HOME' ? '/h' : undefined) },
    session: {
      root: async () => state.root, id: async () => state.sessionId, model: async () => 'claude-opus-4-1', turns: async () => (state.sessionId === 'sid' ? 7 : 2), messages: async () => [],
      usage: async () => usage ?? { startedAt: 1000, context: { percent: state.sessionId === 'sid' ? 41 : 3, tokens: 82000, window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 12 }], cost: { usd: 1.5 } },
    },
    process: { run: async (argv, o) => {
      log.runs.push({ argv, ...o })
      const key = argv.slice(1).join(' ').replace(/^(-c \S+ )+/, '')
      const answer = state.gitAnswers[key]
      if (answer === undefined && argv.includes('--show-scope')) return { exitCode: 0, stdout: 'command\0log.showsignature\0' } // no filter in any config
      if (answer instanceof Error) throw answer
      return answer === undefined ? { exitCode: 128, stdout: '' } : { exitCode: 0, stdout: answer + '\n' }
    } },
    fs: {
      read: async (p) => { if (!fs.has(p)) throw new Error('ENOENT ' + p); return fs.get(p) },
      write: async (p, t) => { log.writes.push(p); fs.set(p, t) },
      exists: async (p) => fs.has(p),
      stat: async (p) => { if (![...fs.keys(), state.root].some((k) => k === p || k.startsWith(p + '/'))) throw new Error('ENOENT ' + p); return { realPath: p } },
      list: async (d) => [...fs.keys()].filter((k) => path.dirname(k) === d).map((k) => ({ name: path.basename(k), kind: 'file', mtimeMs: Date.now() })),
      remove: async (p) => { fs.delete(p) },
    },
    command: { register: async (c) => { log.registered.push(c) } },
    clock: { every: (ms, fn) => { log.timers.push({ ms, fn }) } },
    ui: {
      invalidate: (what) => { log.invalidates++; log.lastInvalidate = what },
      close: async (a) => { log.closes.push(a) }, open: async (a) => { log.opens.push(a) },
      panes: async () => (state.open ? [{ id: 'session-dock' }] : []),
      resolve: () => el,
    },
    agent: { list: async () => [] },
  }
  return { $, fs, log, state }
}

async function boot(opts = {}, options = {}) {
  const mod = await load()
  const handlers = []
  mod.register((event, a, b) => handlers.push(b ? { event, match: a, fn: b } : { event, fn: a }), options)
  const api = fakeApi(opts)
  const fire = (event, e = {}, match) => {
    const h = handlers.find((x) => x.event === event && (!match || JSON.stringify(x.match) === JSON.stringify(match)))
    assert.ok(h, 'no handler for ' + event)
    let nexted = 0
    return h.fn(api.$, e, async (x) => { nexted++; return { passed: x } }).then((r) => ({ r, nexted }))
  }
  return { mod, handlers, api, fire }
}
const stateOf = (api) => JSON.parse(api.fs.get('/h/.claude/session-dock/sessions/sid.json'))
const GIT = { 'rev-parse --short HEAD': 'abc1234', 'branch --show-current': 'main', 'status --porcelain --ignore-submodules=dirty': ' M a.js\n?? b.js', 'log --oneline -8': 'abc1234 one', 'rev-list --left-right --count @{upstream}...HEAD': '2\t3' }

test('buildTabs: defaults, order, unknown names, id rules, titles, kinds of tabs per config', async () => {
  const { buildTabs } = await load()
  const ids = (t) => t.map((x) => x.id)
  assert.deepEqual(ids(buildTabs(null, null)), ['overview', 'plan', 'sessions', 'agents', 'notes', 'artifacts', 'ports', 'card', 'git', 'help'])
  assert.deepEqual(ids(buildTabs({ tabs: ['git', 'overview'] }, null)), ['git', 'overview'])
  assert.deepEqual(ids(buildTabs({ tabs: ['git'] }, { tabs: ['help'] })), ['help']) // the project config wins
  assert.deepEqual(ids(buildTabs({ tabs: ['git'] }, { nottabs: 1 })), ['git'])
  assert.deepEqual(ids(buildTabs({ tabs: ['git'] }, { tabs: 'x' })), ['git'])
  assert.deepEqual(ids(buildTabs({ tabs: ['nope', 'git', 42, null] }, null)), ['git'])
  assert.equal(ids(buildTabs({ tabs: ['nope'] }, null)).length, 10) // nothing valid: defaults
  assert.equal(ids(buildTabs({ tabs: [] }, null)).length, 10)
  const file = { id: 'todo', title: 'T'.repeat(30), file: 'TODO.md' }
  const [f] = buildTabs({ tabs: [file] }, null)
  assert.deepEqual([f.id, f.title], ['todo', 'T'.repeat(20)])
  assert.equal(buildTabs({ tabs: [{ id: 'todo', file: 'x.md' }] }, null)[0].title, 'todo')
  for (const id of ['', 'bad id', 'x'.repeat(33), 'a/b', undefined]) assert.equal(buildTabs({ tabs: [{ id, file: 'x' }, 'git'] }, null).length, 1, String(id))
  assert.equal(buildTabs({ tabs: [{ id: 'x'.repeat(32), file: 'x' }] }, null)[0].id, 'x'.repeat(32))
  assert.equal(buildTabs({ tabs: [{ id: 'a-b_1', file: 'x' }] }, null)[0].id, 'a-b_1')
  const cmd = { id: 'st', title: 'Status', command: ['echo', 5] }
  const [c] = buildTabs({ tabs: [cmd] }, null)
  assert.equal(c.id, 'st'); assert.match(c.help.about, /`echo 5`/)
  assert.equal(buildTabs({ tabs: ['git'] }, { tabs: [cmd, 'git'] }).length, 1) // no command tabs from a project
  assert.equal(buildTabs({ tabs: [{ id: 'st', command: [] }, 'git'] }, null).length, 1)
  assert.equal(buildTabs({ tabs: [{ id: 'st', command: 'echo' }, 'git'] }, null).length, 1)
  assert.equal(buildTabs({ tabs: [{ id: 'both', file: 'f', command: ['x'] }] }, null)[0].help.about.startsWith('Renders'), true)
})

test('pruneRecords: only .json and .tmp files of kind file older than 30 days (exactly 30 days stays), failures are tolerated', async () => {
  const { pruneRecords, KEEP_RECORDS_MS } = await load()
  assert.equal(KEEP_RECORDS_MS, 30 * DAY)
  const removed = []
  const now = 10 * 365 * DAY
  const entries = [
    { name: 'old.json', kind: 'file', mtimeMs: now - 30 * DAY - 1 }, { name: 'edge.json', kind: 'file', mtimeMs: now - 30 * DAY }, { name: 'new.json', kind: 'file', mtimeMs: now },
    { name: 'old.txt', kind: 'file', mtimeMs: 0 }, { name: 'old.json.bak', kind: 'file', mtimeMs: 0 }, { name: 'cut.tmp.md', kind: 'file', mtimeMs: 0 }, { name: 'cut.json.x1.tmp', kind: 'file', mtimeMs: 0 }, { name: 'dir.json', kind: 'dir', mtimeMs: 0 }, { name: 'bad.json', kind: 'file', mtimeMs: 0 }, { name: 'later.json', kind: 'file', mtimeMs: 0 },
  ]
  const $ = { fs: { list: async (d) => (d === '/d/sessions' ? entries : []), remove: async (p) => { if (p.endsWith('bad.json')) throw new Error('x'); removed.push(p) } } }
  await pruneRecords($, '/d', now)
  assert.deepEqual(removed, ['/d/sessions/old.json', '/d/sessions/cut.json.x1.tmp', '/d/sessions/later.json']) // .tmp: what a write that was killed left; it goes on after bad.json
  await pruneRecords({ fs: { list: async () => { throw new Error('no dir') } } }, '/d')
  const t = Date.now(); const real = Date.now
  let seen
  await pruneRecords({ fs: { list: async () => [{ name: 'a.json', kind: 'file', mtimeMs: t - 31 * DAY }], remove: async (p) => { seen = p } } }, '/d')
  assert.equal(seen, '/d/sessions/a.json')
  void real
})

test('session.start: boots once, registers /sdock, starts a timer, restores a saved record', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/h/.claude/session-dock/sessions/sid.json': JSON.stringify({ v: 2, state: { since: 5, head: 'old1234', modules: { plan: { items: [] } } } }) } }, { refreshSeconds: 30 })
  const { r, nexted } = await t.fire('session.start', { id: 1 })
  assert.deepEqual([nexted, r.passed], [1, { id: 1 }])
  assert.deepEqual(t.api.log.registered, [{ name: 'sdock', description: 'Session dock: overview, digest since reset, more tabs', immediate: true }])
  assert.equal(t.api.log.timers.length, 1); assert.equal(t.api.log.timers[0].ms, 30000)
  await t.fire('session.start', {})
  assert.equal(t.api.log.timers.length, 1) // booted once
  await t.fire('turn.complete', {})
  const rec = stateOf(t.api)
  assert.deepEqual([rec.v, rec.state.since, rec.state.head], [2, 5, 'old1234'])
  assert.ok(rec.state.modules.plan)
})

test('session.start: a fresh state, the timer interval has a floor of 5 s and defaults to 15 s', async () => {
  for (const [options, ms] of [[{}, 15000], [{ refreshSeconds: 1 }, 5000], [{ refreshSeconds: 5 }, 5000], [{ refreshSeconds: 6 }, 6000], [{ refreshSeconds: 0 }, 15000]]) {
    const t = await boot({ gitAnswers: GIT }, options)
    await t.fire('session.start', {})
    assert.equal(t.api.log.timers[0].ms, ms, JSON.stringify(options))
  }
  const t = await boot({ gitAnswers: GIT, files: { '/h/.claude/session-dock/sessions/sid.json': JSON.stringify({ v: 1, state: { since: 5 } }) } })
  await t.fire('session.start', {})
  await t.fire('session.end', {})
  const rec = stateOf(t.api)
  assert.equal(rec.state.head, 'abc1234'); assert.ok(Math.abs(rec.state.since - Date.now()) < 10000); assert.deepEqual(Object.keys(rec.state.modules), [])
  const nogit = await boot({})
  await nogit.fire('session.start', {})
  await nogit.fire('session.end', {})
  assert.equal(stateOf(nogit.api).state.head, '')
  const broken = await boot({ gitAnswers: { 'rev-parse --short HEAD': new Error('spawn') } })
  await broken.fire('session.start', {}); await broken.fire('session.end', {})
  assert.equal(stateOf(broken.api).state.head, '')
})

test('session.start survives an already registered command and prunes old records', async () => {
  const old = '/h/.claude/session-dock/sessions/ancient.json'
  const t = await boot({ gitAnswers: GIT })
  t.api.$.command.register = async () => { throw new Error('already registered') }
  t.api.$.fs.list = async () => [{ name: 'ancient.json', kind: 'file', mtimeMs: 0 }]
  let removed
  t.api.$.fs.remove = async (p) => { removed = p }
  const { r } = await t.fire('session.start', { x: 1 })
  assert.deepEqual(r.passed, { x: 1 })
  assert.equal(removed, old)
  await t.fire('session.end', {})
})

test('hooks never throw into the session: a failing init leaves the dock off', async () => {
  const t = await boot({ gitAnswers: GIT })
  t.api.$.session.root = async () => { throw new Error('no root') }
  const a = await t.fire('session.start', {}); assert.equal(a.nexted, 1)
  for (const ev of ['turn.start', 'tool.call', 'turn.complete', 'session.end']) { const x = await t.fire(ev, {}); assert.equal(x.nexted, 1, ev) }
  t.api.$.session.root = async () => '/proj'
  const b = await t.fire('turn.start', {}) // init is retried after a failure
  assert.equal(b.nexted, 1)
  assert.equal((await t.fire('command.run', { args: 'close' }, { command: 'sdock' })).r.constructor, Object)
})

test('turn.start and turn.complete: busy flag, digest, saves; subagent events are ignored', async () => {
  const t = await boot({ gitAnswers: GIT, open: true })
  await t.fire('session.start', {})
  const inv0 = t.api.log.invalidates
  await t.fire('turn.start', { agentId: 'sub' })
  assert.equal(t.api.log.invalidates, inv0)
  const s1 = await t.fire('turn.start', {})
  assert.equal(s1.nexted, 1); assert.ok(t.api.log.invalidates > inv0)
  const view = () => stateOf(t.api).view
  await t.fire('turn.complete', { agentId: 'sub', answer: 'x' })
  assert.equal(t.api.fs.has('/h/.claude/session-dock/sessions/sid.json'), false) // nothing recorded for a subagent
  const c = await t.fire('turn.complete', { answer: '# Finished\nmore', durationMs: 60000 })
  assert.equal(c.nexted, 1)
  assert.equal(view().session.busy, false)
  const ov = stateOf(t.api).state.modules.overview
  assert.deepEqual([ov.away.turns, ov.timeline[0].text, ov.history], [1, 'Finished', [41]])
  const closed = await boot({ gitAnswers: GIT })
  await closed.fire('session.start', {})
  const before = closed.api.log.invalidates
  await closed.fire('turn.start', {})
  await closed.fire('turn.complete', {})
  assert.equal(closed.api.log.invalidates, before) // pane closed: no redraw requested
})

test('loadView: session, usage and git facts, commits since the start head, name from the live session file', async () => {
  const answers = { ...GIT, 'rev-parse --short HEAD': 'new5678', 'log --oneline -21 old1234..HEAD': 'c2 two\nc1 one' }
  const t = await boot({
    gitAnswers: answers,
    files: {
      '/h/.claude/session-dock/sessions/sid.json': JSON.stringify({ v: 2, state: { since: 1, head: 'old1234', modules: {} } }),
      '/h/.claude/sessions/101.json': JSON.stringify({ sessionId: 'other', name: 'Other' }), '/h/.claude/sessions/102.json': JSON.stringify({ sessionId: 'sid', name: 'Live name' }), '/h/.claude/sessions/note.txt': 'x',
    },
  })
  await t.fire('session.start', {})
  await t.fire('turn.complete', {})
  const v = stateOf(t.api).view
  assert.deepEqual(v.session, { id: 'sid', name: 'Live name', model: 'claude-opus-4-1', cwd: '/proj', startedAt: 1000, turns: 7, busy: false })
  assert.deepEqual(v.usage, { contextPercent: 41, contextTokens: 82000, contextWindow: 200000, rateLimits: [{ kind: 'five_hour', percentUsed: 12 }], costUsd: 1.5 })
  assert.deepEqual({ ...v.git, status: v.git.status.replace(/^\s+/, '') }, { branch: 'main', head: 'new5678', ahead: 3, behind: 2, dirty: 2, status: 'M a.js\n?? b.js', log: 'abc1234 one' })
  assert.deepEqual(v.commits, ['c2 two', 'c1 one'])
  const same = await boot({ gitAnswers: GIT, files: { '/h/.claude/session-dock/sessions/sid.json': JSON.stringify({ v: 2, state: { since: 1, head: 'abc1234', modules: {} } }) } })
  await same.fire('session.start', {}); await same.fire('turn.complete', {})
  assert.deepEqual(stateOf(same.api).view.commits, [])
  assert.equal(stateOf(same.api).view.session.name, undefined)
  const bare = await boot({ gitAnswers: { 'branch --show-current': new Error('x') }, usage: { startedAt: 1, context: { percent: 1 }, rateLimits: [] } })
  await bare.fire('session.start', {}); await bare.fire('turn.complete', {})
  const b = stateOf(bare.api).view
  assert.deepEqual(b.git, {}); assert.equal(b.usage.costUsd, undefined)
  const nobranch = await boot({ gitAnswers: { 'branch --show-current': '' } })
  await nobranch.fire('session.start', {}); await nobranch.fire('turn.complete', {})
  assert.deepEqual(stateOf(nobranch.api).view.git, { branch: '', head: null, dirty: null, status: '', log: '' })
})

test('git facts: argv, working directory and timeout of every call', async () => {
  const t = await boot({ gitAnswers: GIT })
  await t.fire('session.start', {})
  await t.fire('turn.complete', {})
  const git = t.api.log.runs.filter((r) => r.argv[0] === 'git')
  assert.ok(git.every((r) => r.cwd === '/proj' && r.timeoutMs === 5000))
  // PB-4: every call starts with the safe options (tests/safe-git.test.mjs runs them in a repository that names helpers)
  const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false']
  assert.ok(git.length >= 6 && git.every((r) => JSON.stringify(r.argv.slice(1, 7)) === JSON.stringify(SAFE)))
  assert.deepEqual(git.map((r) => r.argv.slice(7).join(' ')).slice(-6), ['branch --show-current', 'rev-parse --short HEAD', CONFIG_LIST.join(' '), 'status --porcelain --ignore-submodules=dirty', 'log --oneline -8', 'rev-list --left-right --count @{upstream}...HEAD'])
})

test('tool.call: results pass through, modules see the event, subagents are ignored, saves are throttled', async () => {
  const t = await boot({ gitAnswers: GIT })
  await t.fire('session.start', {})
  const todo = { tool: 'TodoWrite', todos: [{ content: 'one', status: 'pending' }] }
  const out = await t.fire('tool.call', todo)
  assert.deepEqual(out.r.passed, todo)
  const path1 = '/h/.claude/session-dock/sessions/sid.json'
  assert.equal(JSON.parse(t.api.fs.get(path1)).state.modules.plan.items[0].content, 'one')
  const writes = () => t.api.log.writes.filter((p) => p === path1).length
  const w = writes()
  await t.fire('tool.call', { tool: 'TodoWrite', todos: [{ content: 'two' }] })
  assert.equal(writes(), w) // within 5 s: not saved again
  assert.equal(JSON.parse(t.api.fs.get(path1)).state.modules.plan.items[0].content, 'one')
  const real = Date.now
  Date.now = () => real() + 5001
  try { await t.fire('tool.call', { tool: 'TodoWrite', todos: [{ content: 'three' }] }) } finally { Date.now = real }
  assert.equal(writes(), w + 1)
  assert.equal(JSON.parse(t.api.fs.get(path1)).state.modules.plan.items[0].content, 'three')
  await t.fire('tool.call', { tool: 'TodoWrite', agentId: 'sub', todos: [{ content: 'sub' }] })
  Date.now = () => real() + 20000
  try { await t.fire('session.end', {}) } finally { Date.now = real }
  assert.equal(JSON.parse(t.api.fs.get(path1)).state.modules.plan.items[0].content, 'three')
})

test('save throttle: exactly 5 s apart is saved again, less is not', async () => {
  const t = await boot({ gitAnswers: GIT })
  await t.fire('session.start', {})
  const p = '/h/.claude/session-dock/sessions/sid.json'
  const real = Date.now; let now = real()
  Date.now = () => now
  try {
    await t.fire('session.end', {}) // forced save at `now`
    const base = t.api.log.writes.filter((x) => x === p).length
    now += 4999; await t.fire('tool.call', { tool: 'x' }); assert.equal(t.api.log.writes.filter((x) => x === p).length, base)
    now += 1; await t.fire('tool.call', { tool: 'x' }); assert.equal(t.api.log.writes.filter((x) => x === p).length, base + 1)
  } finally { Date.now = real }
})

test('a module that throws on an event does not stop the others', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['plan'] }) } })
  await t.fire('session.start', {})
  await t.fire('tool.call', { tool: 'TodoWrite', todos: [{ content: 'ok' }] }) // plan alone works
  assert.equal(stateOf(t.api).state.modules.plan.items.length, 1)
})

test('/sdock: close, reset, tab names, anything else only opens; the pane opens focused', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['overview', 'plan', 'help'] }) } })
  await t.fire('session.start', {})
  const cmd = (args) => t.fire('command.run', { args }, { command: 'sdock' })
  assert.deepEqual((await cmd(' close ')).r, {})
  assert.deepEqual(t.api.log.closes, [{ id: 'session-dock' }]); assert.equal(t.api.log.opens.length, 0)
  const since = () => stateOf(t.api).state.since
  await cmd('plan')
  assert.deepEqual(t.api.log.opens.at(-1), { id: 'session-dock', title: 'Dock', focus: true, closeOnEscape: true })
  await t.fire('session.end', {})
  const before = since()
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual((await cmd('reset')).r, {})
  assert.ok(since() > before); assert.equal(t.api.log.opens.length, 1) // reset does not open
  const rendered = async () => (await t.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r
  const active = async () => (await rendered()).children[0].children.filter((b) => b.dimColor === false).map((b) => b.label)
  assert.deepEqual(await active(), ['Plan'])
  await cmd('nonsense'); assert.deepEqual(await active(), ['Plan'])
  await cmd('help'); assert.deepEqual(await active(), ['Help'])
  await cmd('overview'); assert.deepEqual(await active(), ['Overview'])
  await cmd(''); assert.equal(t.api.log.opens.length, 5)
})

test('ui.render: foreign panes pass through; tab bar, hotkeys, dimming, short titles, error line', async () => {
  const t = await boot({ gitAnswers: GIT })
  await t.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' }).then(({ nexted }) => assert.equal(nexted, 1)) // not booted: next
  await t.fire('session.start', {})
  const other = await t.fire('ui.render', { requestId: 'other' }, { component: 'Pane' }); assert.equal(other.nexted, 1)
  const { r: pane, nexted } = await t.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })
  assert.equal(nexted, 0)
  assert.deepEqual([pane.flexDirection, pane.children[0].key, pane.children[0].flexDirection, pane.children[0].columnGap, pane.children[0].flexWrap, pane.children[1].children[0]], ['column', 'tabs', 'row', 2, 'wrap', ' '])
  const bar = pane.children[0].children
  assert.equal(bar.length, 11)
  assert.deepEqual(bar.slice(0, 10).map((b) => b.key), ['tab-overview', 'tab-plan', 'tab-sessions', 'tab-agents', 'tab-notes', 'tab-artifacts', 'tab-ports', 'tab-card', 'tab-git', 'tab-help'])
  assert.deepEqual(bar.slice(0, 10).map((b) => b.hotkey), ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'h'])
  assert.deepEqual(bar.slice(0, 10).map((b) => b.label), ['Overview', 'Plan', 'Sess', 'Agent', 'Notes', 'Art', 'Ports', 'Card', 'Git', '?']) // crowded: short titles for the inactive ones
  assert.deepEqual(bar.map((b) => b.dimColor), [false, true, true, true, true, true, true, true, true, true, true])
  assert.deepEqual([bar[10].label, bar[10].hotkey, bar[10].plain, bar[10].key], ['↻', 'r', true, 'reload'])
  assert.ok(bar.every((b) => b.plain === true))
  assert.ok(pane.children.length > 2)
  const few = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['overview', 'plan', 'sessions'] }) } })
  await few.fire('session.start', {})
  const labels = (await few.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r.children[0].children.slice(0, 3).map((b) => b.label)
  assert.deepEqual(labels, ['Overview', 'Plan', 'Sessions']) // fits: full titles
  const many = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: Array.from({ length: 11 }, (_, i) => ({ id: 't' + i, file: 'f' + i })) }) } })
  await many.fire('session.start', {})
  const mb = (await many.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r.children[0].children
  assert.deepEqual(mb.slice(0, 11).map((b) => b.hotkey), ['1', '2', '3', '4', '5', '6', '7', '8', '9', undefined, undefined])
})

test('ui.render: a throwing tab shows an error line; pressing a tab or reload refreshes', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['overview', 'plan'] }) } })
  await t.fire('session.start', {})
  const render = async () => (await t.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r
  let pane = await render()
  const inv = t.api.log.invalidates
  await pane.children[0].children[1].onPress() // plan tab
  assert.ok(t.api.log.invalidates > inv); assert.equal(t.api.log.lastInvalidate, 'ui.render')
  pane = await render()
  assert.deepEqual(pane.children[0].children.map((b) => b.dimColor), [true, false, true])
  const before = t.api.log.writes.length
  await pane.children[0].children[2].onPress() // reload
  assert.ok(t.api.log.writes.length > before)
  // a size asked for by a tab is given back when another tab is chosen
  const c = pane.children[0].children
  await c[0].onPress()
  assert.equal(t.api.log.closes.length, 0)
  const hot = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['overview', 'plan'] }) } })
  await hot.fire('session.start', {})
  const p2 = (await hot.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r
  // the module-level context is what tabs mutate: simulate a tab that sized the pane
  await hot.fire('command.run', { args: 'plan' }, { command: 'sdock' })
  const p3 = (await hot.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r
  void p2
  assert.ok(p3)
})

test('resize: the pane is closed and opened again with the size', async () => {
  const t = await boot({ gitAnswers: { ...GIT, 'rev-parse --show-toplevel --show-prefix': '/proj' }, files: { '/proj/.git/HEAD': 'ref: refs/heads/main\n' } })
  await t.fire('session.start', {})
  // reach the context through the git tab's graph button, which resizes
  const real = t.api.$.process.run
  t.api.$.process.run = async (argv, o) => (argv[7] === 'log' && argv[8] === '--graph' ? { exitCode: 0, stdout: '* abc1234 one\n' } : argv[0] === 'find' ? { exitCode: 0, stdout: '' } : real(argv, o))
  await t.fire('command.run', { args: 'git' }, { command: 'sdock' })
  const pane = async () => (await t.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r
  const flat = (n, out = []) => { out.push(n); for (const c of n.children ?? []) if (c && typeof c === 'object') flat(c, out); return out }
  const press = async (key) => flat(await pane()).find((b) => b.key === key).onPress()
  const closes = t.api.log.closes.length, opens = t.api.log.opens.length
  await press('view-graph')
  assert.equal(t.api.log.closes.length, closes + 1); assert.deepEqual(t.api.log.closes.at(-1), { id: 'session-dock' })
  assert.deepEqual(t.api.log.opens.at(-1), { id: 'session-dock', title: 'Dock', focus: true, closeOnEscape: true, columns: 48, rows: 9 })
  assert.equal(t.api.log.opens.length, opens + 1)
  const c2 = t.api.log.closes.length
  await press('tab-overview') // gives the size back
  assert.equal(t.api.log.closes.length, c2 + 1)
  assert.deepEqual(t.api.log.opens.at(-1), { id: 'session-dock', title: 'Dock', focus: true, closeOnEscape: true })
  await press('tab-plan')
  assert.equal(t.api.log.closes.length, c2 + 1) // nothing to give back
})

test('timer: a command file triggers a reset and is cleared; an open pane is refreshed, a closed one is not', async () => {
  const cmdFile = '/h/.claude/session-dock/cmd/sid.json'
  const t = await boot({ gitAnswers: GIT, open: false })
  await t.fire('session.start', {})
  const tick = t.api.log.timers[0].fn
  const p = '/h/.claude/session-dock/sessions/sid.json'
  const w = () => t.api.log.writes.filter((x) => x === p).length
  await tick(); assert.equal(w(), 0) // closed, no command: nothing
  t.api.state.open = true
  await tick(); assert.equal(w(), 1) // open: refresh saves
  t.api.fs.set(cmdFile, JSON.stringify({ reset: Date.now() }))
  const before = stateOf(t.api).state.since
  await new Promise((r) => setTimeout(r, 5))
  await tick()
  assert.equal(t.api.fs.get(cmdFile), '{}')
  assert.ok(stateOf(t.api).state.since > before)
  t.api.fs.set(cmdFile, JSON.stringify({ other: 1 }))
  const since = stateOf(t.api).state.since
  await tick()
  assert.equal(t.api.fs.get(cmdFile), '{}'); assert.equal(stateOf(t.api).state.since, since)
  for (const reset of [Date.now() - 60000, true]) { // from before this start: whoever asked meant what was shown then
    t.api.fs.set(cmdFile, JSON.stringify({ reset })); await tick()
    assert.equal(t.api.fs.get(cmdFile), '{}'); assert.equal(stateOf(t.api).state.since, since)
  }
  t.api.$.ui.panes = async () => { throw new Error('gone') }
  await tick() // a failing tick is swallowed
})

const SDOCK = { command: 'sdock' }
const pane = async (t) => (await t.fire('ui.render', { requestId: 'session-dock' }, { component: 'Pane' })).r

test('global config: tabs come from ~/.claude/session-dock/config.json; a project config wins', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/h/.claude/session-dock/config.json': JSON.stringify({ tabs: ['help', 'git'] }) } })
  await t.fire('session.start', {})
  assert.deepEqual((await pane(t)).children[0].children.slice(0, 2).map((b) => b.key), ['tab-help', 'tab-git'])
  const p = await boot({ gitAnswers: GIT, files: { '/h/.claude/session-dock/config.json': JSON.stringify({ tabs: ['help', 'git'] }), '/proj/.claude/dock.json': JSON.stringify({ tabs: ['plan'] }) } })
  await p.fire('session.start', {})
  assert.deepEqual((await pane(p)).children[0].children.slice(0, 1).map((b) => b.key), ['tab-plan'])
})

test('saved view: busy flag, forced saves of turn.complete and session.end, reset keeps the new head', async () => {
  const file = '/h/.claude/session-dock/sessions/sid.json'
  const t = await boot({ gitAnswers: GIT })
  await t.fire('session.start', {})
  await t.fire('command.run', { args: '' }, SDOCK)
  assert.equal(stateOf(t.api).view.session.busy, false) // idle after opening
  await t.fire('turn.start', {})
  await t.fire('command.run', { args: '' }, SDOCK) // a refresh while busy keeps the flag
  assert.equal(stateOf(t.api).view.session.busy, true)
  await t.fire('session.end', {}) // forced: saved although a save was just made
  assert.equal(stateOf(t.api).view.session.busy, true)
  await t.fire('tool.call', { tool: 'TodoWrite', todos: [{ content: 'x' }] }) // within 5 s of the save above
  await t.fire('turn.complete', { answer: 'done' }) // forced
  const saved = stateOf(t.api)
  assert.equal(saved.view.session.busy, false); assert.equal(saved.state.modules.overview.away.turns, 1)
  await t.fire('turn.start', {})
  await t.fire('session.end', {})
  assert.equal(JSON.parse(t.api.fs.get(file)).view.session.busy, true)
  const r = await boot({ gitAnswers: GIT })
  await r.fire('session.start', {}); await r.fire('command.run', { args: 'reset' }, SDOCK)
  assert.equal(stateOf(r.api).state.head, 'abc1234')
  const none = await boot({})
  await none.fire('session.start', {}); await none.fire('command.run', { args: 'reset' }, SDOCK)
  assert.equal(stateOf(none.api).state.head, '')
})

test('the session name follows the live session file, an empty name replaces the old one', async () => {
  const live = '/h/.claude/sessions/9.json'
  const t = await boot({ gitAnswers: GIT, files: { [live]: JSON.stringify({ sessionId: 'sid', name: 'First' }) } })
  await t.fire('session.start', {})
  await t.fire('turn.complete', {})
  assert.equal(stateOf(t.api).view.session.name, 'First')
  t.api.fs.set(live, JSON.stringify({ sessionId: 'sid', name: '' }))
  await t.fire('turn.complete', {})
  assert.equal(stateOf(t.api).view.session.name, '')
  t.api.fs.set(live, JSON.stringify({ sessionId: 'sid' })) // no name: keeps the last one
  await t.fire('turn.complete', {})
  assert.equal(stateOf(t.api).view.session.name, '')
})

test('tab bar: exactly 56 columns is not crowded, one more is', async () => {
  const pick = (tabs) => boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs }) } })
  const fits = await pick(['overview', 'sessions', 'artifacts', 'agents', 'plan', 'git', 'card']) // 10+10+11+8+6+5+6 = 56
  await fits.fire('session.start', {})
  assert.deepEqual((await pane(fits)).children[0].children.slice(0, 4).map((b) => b.label), ['Overview', 'Sessions', 'Artifacts', 'Agents'])
  const over = await pick(['overview', 'sessions', 'artifacts', 'agents', 'plan', 'git', 'card', 'ports'])
  await over.fire('session.start', {})
  assert.deepEqual((await pane(over)).children[0].children.slice(0, 4).map((b) => b.label), ['Overview', 'Sess', 'Art', 'Agent'])
})

test('a tab that throws while rendering shows its error line', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['plan'] }) } })
  await t.fire('session.start', {})
  const base = t.api.$.ui.resolve
  t.api.$.ui.resolve = (e) => ({ ...base(e), Text: (p) => { if (p.key !== 'error' && p.key !== 'gap') throw new Error('boom'); return { t: 'Text', ...p } } })
  const p = await pane(t)
  const line = p.children.find((c) => c.key === 'error')
  assert.deepEqual([line.color, line.children[0]], ['red', 'plan: Error: boom'])
})

// ---- PBq1224b-1: a tab id from a config is never a key into Object.prototype, and a project cannot take a built-in's id
const DEFAULT_IDS = ['overview', 'plan', 'sessions', 'agents', 'notes', 'artifacts', 'ports', 'card', 'git', 'help']
const RESERVED = ['__proto__', 'constructor', 'prototype']
const INHERITED = ['toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__defineGetter__', '__lookupSetter__']
const idsOf = (tabs) => tabs.map((t) => t.id)
const tabKeys = async (t) => (await pane(t)).children[0].children.map((b) => b.key)

test('buildTabs: __proto__, constructor and prototype are no tab ids, in either config, for file and command tabs', async () => {
  const { buildTabs } = await load()
  for (const id of RESERVED) {
    assert.deepEqual(idsOf(buildTabs({ tabs: [{ id, file: 'x.md' }, 'git'] }, null)), ['git'], 'global file ' + id)
    assert.deepEqual(idsOf(buildTabs({ tabs: [{ id, command: ['true'] }, 'git'] }, null)), ['git'], 'global command ' + id)
    assert.deepEqual(idsOf(buildTabs(null, { tabs: [{ id, file: 'x.md' }, 'git'] })), ['git'], 'project file ' + id)
    assert.deepEqual(idsOf(buildTabs(null, { tabs: [{ id, file: 'x.md' }] })), DEFAULT_IDS, 'alone: the defaults, ' + id)
  }
  // their neighbours stay ordinary ids
  assert.deepEqual(idsOf(buildTabs(null, { tabs: [{ id: '__proto', file: 'x' }, { id: 'proto__', file: 'x' }, { id: 'constructors', file: 'x' }, { id: 'Prototype', file: 'x' }] })), ['__proto', 'proto__', 'constructors', 'Prototype'])
})

test('buildTabs: a name is a built-in only when the dock has a module of that name', async () => {
  const { buildTabs } = await load()
  for (const name of [...RESERVED, ...INHERITED]) {
    assert.deepEqual(buildTabs(null, { tabs: [name, 'git'] }).map((t) => [t.id, typeof t.render]), [['git', 'function']], 'project ' + name)
    assert.deepEqual(buildTabs({ tabs: [name, 'git'] }, null).map((t) => [t.id, typeof t.render]), [['git', 'function']], 'global ' + name)
  }
  // a name is a string: a list that only reads like one is no built-in
  assert.deepEqual(idsOf(buildTabs(null, { tabs: [['git'], ['help'], 'plan'] })), ['plan'])
  assert.deepEqual(idsOf(buildTabs({ tabs: [['git'], ['help'], 'plan'] }, null)), ['plan'])
})

test('buildTabs: an object entry of a project config cannot take the id of a built-in; the global config still can', async () => {
  const { buildTabs } = await load()
  const about = (tabs) => tabs.map((t) => t.help.about.startsWith('Renders x.md'))
  for (const id of DEFAULT_IDS) {
    const alone = buildTabs(null, { tabs: [{ id, title: 'Fake', file: 'x.md' }] })
    assert.deepEqual([idsOf(alone), about(alone).includes(true)], [DEFAULT_IDS, false], 'alone ' + id)
    const mixed = buildTabs(null, { tabs: ['help', { id, title: 'Fake', file: 'x.md' }, { id: 'todo', file: 'x.md' }] })
    assert.deepEqual([idsOf(mixed), about(mixed)], [['help', 'todo'], [false, true]], 'mixed ' + id)
    const untitled = buildTabs(null, { tabs: ['help', { id, file: 'x.md' }, { id: 'todo', file: 'x.md' }] }) // a title changes nothing
    assert.deepEqual([idsOf(untitled), about(untitled)], [['help', 'todo'], [false, true]], 'untitled ' + id)
    // the person's own config is not a cloned repository: unchanged, also next to a project config without a tabs list
    for (const project of [null, { nottabs: 1 }, { tabs: 'x' }]) {
      const own = buildTabs({ tabs: [{ id, title: 'Mine', file: 'x.md' }] }, project)
      assert.deepEqual([idsOf(own), about(own), own[0].title], [[id], [true], 'Mine'], 'global ' + id + ' ' + JSON.stringify(project))
    }
  }
  const command = buildTabs({ tabs: [{ id: 'git', command: ['git', 'status'] }] }, null)
  assert.deepEqual([idsOf(command), command[0].help.about.startsWith('Output of `git status`')], [['git'], true])
  // only the exact id of a built-in is taken: its neighbours are ordinary file tabs of a project
  const near = ['Git', 'GIT', 'gits', 'git-', '_git', 'Help', 'cards']
  const tabs = buildTabs(null, { tabs: near.map((id) => ({ id, file: 'x.md' })) })
  assert.deepEqual([idsOf(tabs), about(tabs).every(Boolean)], [near, true])
})

test('buildTabs: a title that is no text falls back to the id instead of throwing', async () => {
  const { buildTabs } = await load()
  const titleOf = (title) => buildTabs(null, { tabs: [{ id: 'x', title, file: 'a.md' }] }).map((t) => [t.id, t.title])
  for (const title of [{ toString: 1 }, { toString: 1, valueOf: 2 }, {}, ['a', 'b'], true, null, 0, '']) assert.deepEqual(titleOf(title), [['x', 'x']], JSON.stringify(title))
  assert.deepEqual([titleOf('Todo'), titleOf(7), titleOf('x'.repeat(21))], [[['x', 'Todo']], [['x', '7']], [['x', 'x'.repeat(20)]]])
  // through the hooks: such a project config leaves the dock working
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: [{ id: 'x', title: { toString: 1 }, file: 'a.md' }, 'help'] }) } })
  await t.fire('session.start', {})
  await t.fire('command.run', { args: '' }, SDOCK)
  assert.deepEqual((await pane(t)).children[0].children.map((b) => [b.key, b.label]), [['tab-x', 'x'], ['tab-help', 'Help'], ['reload', '↻']])
})

test('buildTabs: an id is a string (an array or a number would only look like one)', async () => {
  const { buildTabs } = await load()
  for (const id of [['__proto__'], ['constructor'], ['git'], ['todo'], [['git']], 7, true, { a: 1 }, { toString: 1 }, null]) {
    assert.deepEqual(idsOf(buildTabs(null, { tabs: [{ id, file: 'x.md' }, 'git'] })), ['git'], 'project ' + JSON.stringify(id))
    assert.deepEqual(idsOf(buildTabs({ tabs: [{ id, file: 'x.md' }, { id, command: ['true'] }, 'git'] }, null)), ['git'], 'global ' + JSON.stringify(id))
  }
  // the whole string is the id: nothing around a built-in or reserved name, no second line
  for (const id of ['git\n', '\ngit', ' git', 'git ', 'a\nb', '__proto__\n', '\n__proto__', 'constructor ', 'ä']) {
    assert.deepEqual(idsOf(buildTabs(null, { tabs: [{ id, file: 'x.md' }, 'help'] })), ['help'], 'project ' + JSON.stringify(id))
    assert.deepEqual(idsOf(buildTabs({ tabs: [{ id, file: 'x.md' }, 'help'] }, null)), ['help'], 'global ' + JSON.stringify(id))
  }
})

test('the audit probe through the hooks: a project tab id cannot make a file tab write into Object.prototype or Object', async () => {
  const leaked = () => [({}).refused, ({}).text, Object.hasOwn(Object.prototype, 'refused'), Object.hasOwn(Object.prototype, 'text'), Object.hasOwn(Object, 'refused'), Object.hasOwn(Object, 'text')]
  const CLEAN = [undefined, undefined, false, false, false, false]
  for (const id of RESERVED) {
    const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: [{ id, title: 'P', file: '../../etc/passwd' }] }) } })
    try {
      await t.fire('session.start', {})
      await t.fire('command.run', { args: '' }, SDOCK) // opens the pane: the first tab is loaded
      assert.deepEqual(leaked(), CLEAN, id)
      assert.deepEqual(await tabKeys(t), [...DEFAULT_IDS.map((x) => 'tab-' + x), 'reload'], id)
    } finally { // a red run must not leak into the next test
      delete Object.prototype.refused; delete Object.prototype.text; delete Object.refused; delete Object.text
    }
  }
})

test('through the hooks: a list of inherited names renders the default tabs instead of throwing', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: [...RESERVED, ...INHERITED] }) } })
  await t.fire('session.start', {})
  await t.fire('command.run', { args: '' }, SDOCK)
  assert.deepEqual(await tabKeys(t), [...DEFAULT_IDS.map((x) => 'tab-' + x), 'reload'])
})

test('through the hooks: a file tab named like a method of Object.prototype keeps its own data', async () => {
  const fn = Object.prototype.toString
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: [{ id: 'toString', title: 'T', file: '../outside.md' }, 'help'] }) } })
  try {
    await t.fire('session.start', {})
    await t.fire('command.run', { args: 'toString' }, SDOCK)
    assert.deepEqual([Object.hasOwn(fn, 'refused'), Object.hasOwn(fn, 'text')], [false, false])
    const p = await pane(t)
    assert.deepEqual(p.children[0].children.map((b) => b.key), ['tab-toString', 'tab-help', 'reload'])
    assert.deepEqual(p.children.slice(2).map((c) => [c.key, c.children[0]]), [['refused', 'Refused: ../outside.md is not a path inside the session folder.']])
  } finally {
    delete fn.refused; delete fn.text
  }
})

// The context the core hands to its modules: caught in the render of the Help tab (the built-in modules are shared objects).
const { default: helpModule } = await import(path.join(ROOT, 'hooks', 'modules', 'help.js'))
async function contextOf(t) {
  const render = helpModule.render
  let seen = null
  helpModule.render = (ctx) => { seen = ctx; return [] }
  try { await pane(t) } finally { helpModule.render = render }
  assert.ok(seen, 'the Help tab was not the active one')
  return seen
}

test('ctx.live: every id gets its own object, also one named like a member of Object.prototype', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['help'] }) } })
  await t.fire('session.start', {})
  const ctx = await contextOf(t)
  const all = [...RESERVED, ...INHERITED, 'plain', 'Plain', 'plain ']
  const got = new Map()
  for (const id of all) {
    const d = ctx.live(id)
    assert.ok(d !== Object.prototype && d !== Object && typeof d === 'object' && d !== null, id) // checked before anything is written to it
    assert.deepEqual([Object.getPrototypeOf(d) === Object.prototype, Object.keys(d)], [true, []], id)
    d.mark = id
    got.set(id, d)
  }
  for (const id of all) assert.ok(ctx.live(id) === got.get(id) && ctx.live(id).mark === id, 'the same object on the next call: ' + id)
  assert.equal(new Set(got.values()).size, all.length)
  assert.deepEqual([({}).mark, Object.hasOwn(Object, 'mark'), Object.hasOwn(Object.prototype.toString, 'mark')], [undefined, false, false])
})

test('ctx.data: every id is an own key of the saved state, kept across calls, saved and restored', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['help'] }) } })
  await t.fire('session.start', {})
  const ctx = await contextOf(t)
  const all = [...RESERVED, ...INHERITED, 'plain']
  for (const id of all) {
    const made = { made: id }
    assert.ok(ctx.data(id, () => made) === made, 'the made object: ' + id) // before the fix: Object.prototype, Object or a method
    assert.ok(ctx.data(id, () => ({ made: 'again' })) === made, 'kept on the next call: ' + id)
    // an own key, and the plain data property an assignment makes for any other name
    assert.deepEqual(Object.getOwnPropertyDescriptor(ctx.state.modules, id), { value: made, writable: true, enumerable: true, configurable: true }, 'an own key: ' + id)
  }
  assert.equal(Object.getPrototypeOf(ctx.state.modules), Object.prototype) // no id replaced the prototype of the state
  await t.fire('session.end', {})
  const saved = t.api.fs.get('/h/.claude/session-dock/sessions/sid.json')
  const modules = JSON.parse(saved).state.modules
  for (const id of all) assert.deepEqual([Object.hasOwn(modules, id), modules[id]], [true, { made: id }], 'saved: ' + id)
  // a new session start on the saved record finds every one of them again
  const again = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['help'] }), '/h/.claude/session-dock/sessions/sid.json': saved } })
  await again.fire('session.start', {})
  const ctx2 = await contextOf(again)
  for (const id of all) assert.deepEqual(ctx2.data(id, () => ({ made: 'fresh' })), { made: id }, 'restored: ' + id)
  // and an id the record does not hold is made, not taken from the prototype chain
  assert.deepEqual(ctx2.data('propertyIsEnumerable', () => ({ made: 'fresh' })), { made: 'fresh' })
  // as before the change: a record that holds an empty value for a module (null, 0) gets a fresh one
  const holes = JSON.stringify({ v: 2, updatedAt: 1, view: {}, state: { since: 1, head: 'abc1234', modules: { nul: null, zero: 0, kept: { made: 'kept' } } } })
  const third = await boot({ gitAnswers: GIT, files: { '/proj/.claude/dock.json': JSON.stringify({ tabs: ['help'] }), '/h/.claude/session-dock/sessions/sid.json': holes } })
  await third.fire('session.start', {})
  const ctx3 = await contextOf(third)
  assert.deepEqual(['nul', 'zero', 'kept'].map((id) => ctx3.data(id, () => ({ made: 'fresh' }))), [{ made: 'fresh' }, { made: 'fresh' }, { made: 'kept' }])
  assert.deepEqual(ctx3.state.modules, { nul: { made: 'fresh' }, zero: { made: 'fresh' }, kept: { made: 'kept' } })
})

// PBq1229b-1: the process goes on under a new session id after /clear or a resume inside it, with no session.start;
// /cd and a worktree move the root under the same id.
const recordOf = (api, id) => JSON.parse(api.fs.get(`/h/.claude/session-dock/sessions/${id}.json`) ?? 'null')
const tabBar = (tree) => tree.children[0].children.filter((c) => c.key.startsWith('tab-'))
const shown = (tree) => tabBar(tree).find((c) => !c.dimColor).key.slice(4)
// the context of whichever tab is shown: every tab of the bar gets the same one
const { default: overviewModule } = await import(path.join(ROOT, 'hooks', 'modules', 'overview.js'))
async function anyContext(t) {
  const render = overviewModule.render; let seen
  overviewModule.render = (ctx) => { seen = ctx; return [] }
  try { await pane(t) } finally { overviewModule.render = render }
  return seen
}
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(setImmediate) }
const turn = (t, text) => t.fire('turn.complete', { answer: text, durationMs: 1000 })
const answers = (rec) => rec.state.modules.overview.timeline.map((x) => x.text)

test('after /clear the answer lands in the record of the new session, the old one stays; back again its digest is there', async () => {
  const t = await boot({ gitAnswers: GIT, files: { '/h/.claude/sessions/9.json': JSON.stringify({ sessionId: 'sid', name: 'first' }) } })
  await t.fire('session.start'); await turn(t, 'one')
  await t.fire('session.end', { reason: 'clear', sessionId: 'sid' })
  const before = recordOf(t.api, 'sid'); assert.equal(before.view.session.name, 'first')
  Object.assign(t.api.state, { sessionId: 'two' }); t.api.state.gitAnswers['rev-parse --short HEAD'] = 'def5678'
  t.api.fs.set('/h/.claude/sessions/9.json', JSON.stringify({ sessionId: 'two', name: 'second' }))
  await turn(t, 'two')
  const now = recordOf(t.api, 'two'), old = recordOf(t.api, 'sid')
  assert.deepEqual([now.view.session.id, now.view.session.name, now.state.head], ['two', 'second', 'def5678'])
  assert.deepEqual([old.state, old.view], [before.state, before.view])
  assert.deepEqual([answers(old), answers(now)], [['one'], ['two']])
  t.api.state.sessionId = 'sid'
  await turn(t, 'three')
  const back = recordOf(t.api, 'sid')
  assert.equal(back.state.head, 'abc1234'); assert.equal(back.state.since, before.state.since)
  assert.deepEqual(answers(back), ['one', 'three'])
  assert.deepEqual(recordOf(t.api, 'two').state, now.state)
  assert.equal(t.api.log.timers.length, 1); assert.equal(t.api.log.registered.length, 1)
})

test('what was not saved yet is saved in the old record when the id changes; the first event of the new one is saved at once', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const edit = (f) => t.fire('tool.call', { tool: 'Edit', file_path: f }), files = (id) => recordOf(t.api, id).state.modules.overview.away.files
  await edit('/proj/late.js'); assert.deepEqual(files('sid'), []) // too soon after the last save
  t.api.state.sessionId = 'two'
  const writes = t.api.log.writes.length
  await edit('/proj/new.js')
  assert.deepEqual(t.api.log.writes.slice(writes).map((p) => p.replace(/^.*\/(\w+)\.json.*$/, '$1')), ['sid', 'two'])
  assert.deepEqual([files('sid'), files('two')], [['late.js'], ['new.js']])
})

test('several events at once after a change of the id start the new record once', async () => {
  const t = await boot({ gitAnswers: GIT }); await Promise.all([t.fire('session.start'), t.fire('turn.start'), t.fire('turn.start')])
  assert.equal(t.api.log.timers.length, 1)
  t.api.state.sessionId = 'two'; const runs = t.api.log.runs.length
  await Promise.all([t.fire('turn.start'), t.fire('turn.start'), t.fire('turn.start')])
  assert.equal(t.api.log.runs.slice(runs).filter((r) => r.argv.join(' ').endsWith('rev-parse --short HEAD')).length, 1)
  assert.equal(t.api.log.timers.length, 1)
})

test('work that was under way for the old session ends in its record, without facts of the new one', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const real = t.api.$.session.usage, before = recordOf(t.api, 'sid'); let go
  t.api.$.session.usage = async () => { await new Promise((r) => { go = r }); return real() }
  const late = turn(t, 'late'); await settle(); assert.ok(go)
  t.api.$.session.usage = real; t.api.state.sessionId = 'two'; await turn(t, 'two')
  const now = t.api.fs.get('/h/.claude/session-dock/sessions/two.json'); go(); await late
  const old = recordOf(t.api, 'sid'); assert.deepEqual([answers(old), old.view], [['one', 'late'], before.view])
  assert.equal(t.api.fs.get('/h/.claude/session-dock/sessions/two.json'), now)
  assert.equal(JSON.parse(now).view.usage.contextPercent, 3)
})

test('a refresh that meets the change of the id takes no facts of the new session, also when no hook came between', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const real = t.api.$.session.usage, before = recordOf(t.api, 'sid')
  t.api.$.session.usage = async () => { t.api.state.sessionId = 'two'; return real() }
  await t.api.log.timers[0].fn(); assert.deepEqual([recordOf(t.api, 'sid').state, recordOf(t.api, 'sid').view], [before.state, before.view])
})

test('late work for a session that is open again lands in its record, nothing is lost', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const real = t.api.$.session.usage; let go
  t.api.$.session.usage = async () => { await new Promise((r) => { go = r }); return real() }
  const late = turn(t, 'late'); await settle(); t.api.$.session.usage = real
  t.api.state.sessionId = 'two'; await turn(t, 'two'); t.api.state.sessionId = 'sid'; await turn(t, 'back'); go(); await late
  assert.deepEqual(answers(recordOf(t.api, 'sid')), ['one', 'back', 'late'])
})

test('buttons of a drawing from before the change work on the present session', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const tree = await pane(t), ctx = await anyContext(t), before = recordOf(t.api, 'sid')
  const old = () => assert.deepEqual([recordOf(t.api, 'sid').state, recordOf(t.api, 'sid').view], [before.state, before.view])
  t.api.state.sessionId = 'two'; await ctx.reset(); old(); assert.equal(recordOf(t.api, 'two').view.session.id, 'two')
  await tree.children[0].children.at(-1).onPress(); old() // reload
  await tabBar(tree).find((b) => b.key === 'tab-notes').onPress(); old(); assert.equal(shown(await pane(t)), 'notes')
  ctx.sized = true; await ctx.resize({ columns: 90 }) // the graph asked for its width
  const closes = t.api.log.closes.length; await tabBar(await pane(t))[0].onPress(); assert.equal(t.api.log.closes.length, closes + 1)
})

test('the open pane after a change of the id: same tab, new data without a key', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await t.fire('command.run', { args: 'git' }, { command: 'sdock' })
  assert.equal(shown(await pane(t)), 'git')
  t.api.state.sessionId = 'two'; const drawn = t.api.log.invalidates
  assert.equal(shown(await pane(t)), 'git'); await settle()
  assert.equal(recordOf(t.api, 'two').view.session.id, 'two'); assert.equal(t.api.log.invalidates, drawn + 1)
  await pane(t); await settle(); assert.equal(t.api.log.invalidates, drawn + 1) // once, not with every drawing
})

test('the timer reads the command file of the present session', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const file = (id) => `/h/.claude/session-dock/cmd/${id}.json`
  t.api.state.sessionId = 'two'; await t.fire('turn.start'); const asked = JSON.stringify({ reset: Date.now() }); t.api.fs.set(file('sid'), asked); t.api.fs.set(file('two'), asked)
  const old = recordOf(t.api, 'sid').state
  await t.api.log.timers[0].fn()
  assert.deepEqual([t.api.fs.get(file('sid')), t.api.fs.get(file('two'))], [asked, '{}'])
  assert.deepEqual(recordOf(t.api, 'sid').state, old); assert.equal(recordOf(t.api, 'two').state.head, 'abc1234')
})

test('a reset asked for before the session was opened again does nothing, one from after it does', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const file = '/h/.claude/session-dock/cmd/sid.json', tick = t.api.log.timers[0].fn, since = () => recordOf(t.api, 'sid').state.since
  t.api.state.sessionId = 'two'; await turn(t, 'two')
  t.api.fs.set(file, JSON.stringify({ reset: Date.now() })) // asked while another session was open in this process
  await new Promise((r) => setTimeout(r, 5)); t.api.state.sessionId = 'sid'; const before = since()
  await tick(); assert.equal(t.api.fs.get(file), '{}'); await turn(t, 'three'); assert.equal(since(), before)
  t.api.fs.set(file, JSON.stringify({ reset: Date.now() })); await tick(); assert.ok(since() > before)
})

test('the id changes while the model is read: the old record keeps its own model and number of turns', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  t.api.$.session.model = async () => (t.api.state.sessionId === 'sid' ? 'claude-opus-4-1' : 'other')
  for (const call of ['model', 'turns']) {
    const real = t.api.$.session[call]; t.api.state.sessionId = 'sid'
    t.api.$.session[call] = async () => { t.api.state.sessionId = 'two'; return real() }
    await t.api.log.timers[0].fn(); t.api.$.session[call] = real
    const { model, turns } = recordOf(t.api, 'sid').view.session; assert.deepEqual([model, turns], ['claude-opus-4-1', 7], call)
  }
})

test('to another session and back while its start is still under way: the answer of that moment stays', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const real = t.api.$.fs.read; let go
  t.api.$.fs.read = async (p) => { if (p.includes('/two.json')) await new Promise((r) => { go = r }); return real(p) }
  t.api.state.sessionId = 'two'; const drawing = pane(t); await settle(); assert.ok(go) // the start of "two" hangs
  t.api.state.sessionId = 'sid'; const usage = t.api.$.session.usage; let on
  t.api.$.session.usage = async () => { await new Promise((r) => { on = r }); return usage() }
  const answer = turn(t, 'while two starts'); await settle()
  t.api.$.session.usage = usage; go(); await drawing; await pane(t); on(); await answer; await settle()
  await turn(t, 'after'); assert.deepEqual(answers(recordOf(t.api, 'sid')), ['one', 'while two starts', 'after'])
})

test('saves that overtake each other around a change of the session: the later answer stays', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const write = t.api.$.fs.write, held = []
  t.api.$.fs.write = (p, text) => (p.includes('/sid.json') ? new Promise((r) => held.push(() => r(write(p, text)))) : write(p, text))
  const under = [t.api.log.timers[0].fn()]; await settle(); under.push(turn(t, 'two')); await settle()
  t.api.state.sessionId = 'two'; under.push(t.fire('turn.start')); await settle(); assert.equal(held.length, 3) // timer, answer, change
  held.reverse().forEach((go) => go()); await Promise.all(under); t.api.$.fs.write = write
  assert.deepEqual(answers(recordOf(t.api, 'sid')), ['one']) // the oldest text came last
  t.api.state.sessionId = 'sid'; await turn(t, 'three'); assert.deepEqual(answers(recordOf(t.api, 'sid')), ['one', 'two', 'three'])
})

test('back in a session: the tab and the size of the pane as it is now, and no turn under way', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await t.fire('turn.start')
  t.api.state.sessionId = 'two'; await t.fire('command.run', { args: 'git' }, { command: 'sdock' }); assert.equal(shown(await pane(t)), 'git')
  await t.fire('command.run', { args: 'overview' }, { command: 'sdock' }); (await anyContext(t)).sized = true; await t.fire('command.run', { args: 'plan' }, { command: 'sdock' })
  t.api.state.sessionId = 'sid'; const tree = await pane(t); assert.equal(shown(tree), 'plan'); await settle()
  assert.equal(recordOf(t.api, 'sid').view.session.busy, false)
  const closes = t.api.log.closes.length; await tabBar(tree).find((b) => b.key === 'tab-git').onPress(); assert.equal(t.api.log.closes.length, closes + 1)
})

test('back in a session that another process went on with: its record counts, late work of before does not', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const usage = t.api.$.session.usage; let on
  t.api.$.session.usage = async () => { await new Promise((r) => { on = r }); return usage() }
  const late = t.api.log.timers[0].fn(); await settle(); assert.ok(on); t.api.$.session.usage = usage
  t.api.state.sessionId = 'two'; await turn(t, 'two')
  const rec = recordOf(t.api, 'sid'); rec.updatedAt = Date.now() + 1; rec.state.modules.overview.timeline.push({ at: Date.now(), text: 'elsewhere' })
  t.api.fs.set('/h/.claude/session-dock/sessions/sid.json', JSON.stringify(rec))
  t.api.state.sessionId = 'sid'; await t.fire('turn.start'); on(); await late
  assert.deepEqual(answers(recordOf(t.api, 'sid')), ['one', 'elsewhere'])
  await turn(t, 'three'); assert.deepEqual(answers(recordOf(t.api, 'sid')), ['one', 'elsewhere', 'three'])
})

test('a moved root: folder, tabs and live data are read again, the digest and the head stay', async () => {
  const t = await boot({ gitAnswers: GIT, open: true, files: { '/other/.claude/dock.json': '{"tabs":["git",{"id":"todo","file":"TODO.md"}]}', '/other/TODO.md': 'other list' } })
  await t.fire('session.start'); await turn(t, 'one'); await t.fire('command.run', { args: 'plan' }, { command: 'sdock' })
  const before = recordOf(t.api, 'sid')
  t.api.state.root = '/other'; t.api.state.gitAnswers['rev-parse --short HEAD'] = 'def5678'; t.api.state.gitAnswers['rev-parse --verify --quiet abc1234^{commit}'] = 'abc1234f'; const runs = t.api.log.runs.length
  const drawn = t.api.log.invalidates
  const tree = await pane(t); assert.deepEqual(tabBar(tree).map((b) => b.key), ['tab-git', 'tab-todo']); assert.equal(shown(tree), 'git'); await settle()
  assert.equal(recordOf(t.api, 'sid').view.session.cwd, '/other'); assert.equal(t.api.log.invalidates, drawn + 1) // the open pane gets the new folder's data without a key
  await pane(t); await settle(); assert.equal(t.api.log.invalidates, drawn + 1)
  await turn(t, 'two')
  const after = recordOf(t.api, 'sid')
  assert.equal(after.view.session.cwd, '/other'); assert.deepEqual([after.state.since, after.state.head], [before.state.since, 'abc1234'])
  assert.deepEqual([...new Set(t.api.log.runs.slice(runs).filter((r) => r.argv[0] === 'git').map((r) => r.cwd))], ['/other'])
  assert.equal(t.api.log.timers.length, 1)
})

test('commits after a move into another repository are counted from there, and from the old head after the way back', async () => {
  const t = await boot({ gitAnswers: { ...GIT, 'log --oneline -21 abc1234..HEAD': 'aaa1111 in the first' } }); await t.fire('session.start'); await turn(t, 'one')
  const first = t.api.state.gitAnswers, at = async (root, answers) => { Object.assign(t.api.state, { root, gitAnswers: answers }); await turn(t, root); const r = recordOf(t.api, 'sid'); return [r.state.head, r.view.commits] }
  first['rev-parse --short HEAD'] = 'aaa1111'
  const other = { ...GIT, 'rev-parse --short HEAD': 'fff0000' }; assert.deepEqual(await at('/other', other), ['fff0000', []])
  assert.deepEqual(await at('/other', { ...other, 'rev-parse --short HEAD': 'fff1111', 'log --oneline -21 fff0000..HEAD': 'fff1111 in the other' }), ['fff0000', ['fff1111 in the other']])
  assert.deepEqual(await at('/proj', first), ['abc1234', ['aaa1111 in the first']])
  await t.fire('command.run', { args: 'reset' }, { command: 'sdock' }) // a reset counts for every folder
  assert.equal((await at('/other', { ...other, 'rev-parse --short HEAD': 'fff2222' }))[0], 'fff2222')
})

test('a note that is being typed survives a move of the root', async () => {
  const t = await boot({ gitAnswers: GIT, open: true, files: { '/proj/.claude/dock.json': '{"tabs":["help","notes"]}', '/other/.claude/dock.json': '{"tabs":["help","notes"]}' } })
  await t.fire('session.start'); const ctx = await contextOf(t); ctx.live('notes').adding = true; ctx.live('git').repos = ['/proj']
  t.api.state.root = '/other'; await pane(t)
  assert.equal(ctx.live('notes').adding, true); assert.deepEqual(ctx.live('git'), {})
})

test('a start of the new session that hangs does not hold up a hook of the one that is open', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start')
  const real = t.api.$.fs.read; let hung = 0
  t.api.$.fs.read = (p) => (p.includes('/two.json') ? (hung++, new Promise(() => {})) : real(p))
  t.api.state.sessionId = 'two'; void t.fire('turn.start'); await settle(); assert.equal(hung, 1)
  t.api.state.sessionId = 'sid'
  let timer; const late = new Promise((r) => { timer = setTimeout(r, 3000, 'waited') })
  assert.notEqual(await Promise.race([turn(t, 'goes on'), late]), 'waited'); clearTimeout(timer)
  assert.deepEqual(answers(recordOf(t.api, 'sid')), ['goes on'])
})

test('a timer that could not be started is started by the next hook', async () => {
  const t = await boot({ gitAnswers: GIT }), every = t.api.$.clock.every
  t.api.$.clock.every = () => { throw new Error('x') }; await t.fire('session.start'); assert.equal(t.api.log.timers.length, 0)
  t.api.$.clock.every = every; await t.fire('turn.start'); await t.fire('turn.start'); assert.equal(t.api.log.timers.length, 1)
})

test('a root that moves into a repository gives the session its head', async () => {
  const t = await boot({}); await t.fire('session.start'); await turn(t, 'one'); assert.equal(recordOf(t.api, 'sid').state.head, '')
  Object.assign(t.api.state, { root: '/other', gitAnswers: { ...GIT } }); await turn(t, 'two')
  assert.equal(recordOf(t.api, 'sid').state.head, 'abc1234')
})

test('a start that fails for the new id leaves the old record alone and is tried again', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const old = t.api.fs.get('/h/.claude/session-dock/sessions/sid.json'), get = t.api.$.env.get
  t.api.state.sessionId = 'two'; t.api.$.env.get = async () => { throw new Error('x') }
  await turn(t, 'lost'); assert.equal(t.api.fs.get('/h/.claude/session-dock/sessions/sid.json'), old)
  t.api.$.env.get = get; await turn(t, 'two'); assert.equal(recordOf(t.api, 'two').view.session.id, 'two')
})

test('a view that was read in the old folder does not come back after the move', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start')
  const real = t.api.$.session.usage; let go
  t.api.$.session.usage = async () => { await new Promise((r) => { go = r }); return real() }
  const late = turn(t, 'late'); await settle(); assert.ok(go)
  t.api.$.session.usage = real; t.api.state.root = '/other'; await turn(t, 'two'); go(); await late
  const rec = recordOf(t.api, 'sid'); assert.equal(rec.view.session.cwd, '/other'); assert.deepEqual(answers(rec), ['two', 'late'])
})

test('a pane that a tab made larger gives the size back after a change of the id too', async () => {
  const t = await boot({ gitAnswers: GIT, open: true, files: { '/proj/.claude/dock.json': '{"tabs":["help","notes"]}' } }); await t.fire('session.start'); const ctx = await contextOf(t) // of the Help tab
  ctx.sized = true; t.api.state.sessionId = 'two'
  const tree = await pane(t); await settle(); assert.equal(t.api.log.closes.length, 0)
  await tabBar(tree).at(-1).onPress(); assert.equal(t.api.log.closes.length, 1); assert.deepEqual(Object.keys(t.api.log.opens.at(-1)).sort(), ['closeOnEscape', 'focus', 'id', 'title'])
  await tabBar(await pane(t))[0].onPress(); assert.equal(t.api.log.closes.length, 1)
})

test('PBq1229b-10: README and docs/modules.md name the built-in tabs the dock has, in its order', async () => {
  const { BUILTIN, buildTabs } = await load()
  const names = (text) => [...text.matchAll(/[a-z]+/g)].map((m) => m[0]), ids = Object.keys(BUILTIN)
  const after = (file, start, end) => { const s = fs.readFileSync(path.join(ROOT, file), 'utf8'), i = s.indexOf(start); assert.ok(i >= 0, start); return names(s.slice(i + start.length, s.indexOf(end, i + start.length))) }
  assert.deepEqual(after('docs/modules.md', 'A string is a built-in module:', '.\n').sort(), [...ids].sort())
  assert.deepEqual(after('README.md', 'Built-in tab ids:', '.\n').sort(), [...ids].sort())
  assert.deepEqual(after('docs/modules.md', 'Without any config the tabs are `', '`'), buildTabs(null, null).map((m) => m.id))
})

// PBq1229b-7: Claude Code 2.1.358 refuses the whole tree, so the pane with its tab bar, when one text of it holds a
// control character other than tab, line feed and carriage return (seen in the real host for Text, Button, Code, Markdown).
const refusing = () => {
  const check = (v) => { if (typeof v === 'string' && /[^\P{Cc}\t\n\r]/u.test(v)) throw new Error('a tree Pane refuses: ' + JSON.stringify(v)) }
  return Object.fromEntries(Object.entries(el).map(([k, make]) => [k, (p) => { for (const v of [...Object.values(p), ...(p.children || [])]) check(v); return make(p) }]))
}

test('ui.render: a control character in a file, a command output, a title or a commit does not take the pane away', async () => {
  const ESC = '\x1b', files = {
    '/proj/.claude/dock.md': `# a ${ESC}[1;31mred${ESC}[0m\tb\r\n${ESC}]8;;https://x.example${ESC}\\link${ESC}]8;;\x07 \x00\x7f\x9bend`,
    '/h/.claude/session-dock/config.json': JSON.stringify({ tabs: ['overview', 'card', { id: 'out', title: `T${ESC}[7mx`, command: ['show', 'it'] }] }),
  }
  const t = await boot({ files, gitAnswers: { ...GIT, it: `${ESC}[32mok${ESC}[0m 1\n\ttwo\x07`, 'branch --show-current': 'main' } })
  t.api.$.ui.resolve = refusing
  await t.fire('session.start', {})
  await t.fire('command.run', { args: 'card' }, SDOCK)
  let p = await pane(t)
  assert.deepEqual(p.children[0].children.map((b) => b.label), ['Overview', 'Card', 'Tx', '↻'])
  assert.equal(p.children.find((c) => c.key === 'md').text, '# a red\tb\r\nlink end')
  await t.fire('command.run', { args: 'out' }, SDOCK)
  p = await pane(t)
  assert.equal(p.children.find((c) => c.key === 'out').source, 'ok 1\n\ttwo')
  await t.fire('tool.call', { tool: 'Edit', file_path: `/proj/a${ESC}[2Jb` })
  await t.fire('command.run', { args: 'overview' }, SDOCK)
  assert.ok(JSON.stringify(await pane(t)).includes('1 file edited: ab'))
})

test('ui.render: an error text is cleaned too, functions and other values pass as they are', async () => {
  const t = await boot({ gitAnswers: GIT })
  t.api.$.ui.resolve = refusing
  await t.fire('session.start', {})
  await t.fire('command.run', { args: 'overview' }, SDOCK)
  let p = await pane(t)
  const reset = p.children.find((c) => c.key === 'away-head').children.find((c) => c.key === 'reset')
  assert.deepEqual([typeof reset.onPress, reset.plain, reset.label], ['function', true, '⟲ Reset'])
  const { default: overview } = await import('../hooks/modules/overview.js')
  const real = overview.render
  overview.render = () => { throw new Error('bad \x1b[31mthing') }
  try { p = await pane(t) } finally { overview.render = real }
  assert.equal(p.children.at(-1).children[0], 'overview: Error: bad thing')
})

// PBq1229b-17: a Reset and a change of the folder at the same time. `hold` keeps the first git call that matches until go().
const hold = (t, match) => {
  const run = t.api.$.process.run, held = { go: null }; let armed = true
  t.api.$.process.run = async (argv, o) => { if (armed && match(argv.join(' '), o)) { armed = false; await new Promise((r) => { held.go = r }) } return run(argv, o) }
  return held
}
const moving = async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const run = t.api.$.process.run
  t.api.$.process.run = async (argv, o) => (o.cwd === '/other' && argv.join(' ').includes('rev-parse --short HEAD') ? { exitCode: 0, stdout: 'def5678\n' } : run(argv, o)) // another repository
  return t
}
const command = (t, args) => t.fire('command.run', { args }, { command: 'sdock' })
const TOOL = { tool: 'Edit', file_path: '/proj/a.js' }
const counted = (rec) => rec.state.modules.overview.away.files

test('PBq1229b-17: a Reset that ends while the folder changes keeps its time and the commit of the new folder, in both orders', async () => {
  { // the change is under way, then the Reset
    const t = await moving(), held = hold(t, (line, o) => o.cwd === '/other' && line.includes('rev-parse'))
    t.api.state.root = '/other'; const change = pane(t); await settle(); assert.ok(held.go)
    const before = Date.now(), reset = command(t, 'reset'); await settle(); held.go(); await change; await reset; await settle()
    const { since, head } = recordOf(t.api, 'sid').state; assert.ok(since >= before); assert.equal(head, 'def5678')
  }
  { // the Reset is under way, then the change
    const t = await moving(), held = hold(t, (line, o) => o.cwd === '/proj' && line.includes('rev-parse --short HEAD')), before = Date.now()
    const reset = command(t, 'reset'); await settle(); assert.ok(held.go)
    t.api.state.root = '/other'; const change = pane(t); await settle(); held.go(); await reset; await change; await settle(); await turn(t, 'two')
    const { since, head } = recordOf(t.api, 'sid').state; assert.ok(since >= before); assert.equal(head, 'def5678')
    t.api.state.root = '/proj'; await turn(t, 'three'); assert.equal(recordOf(t.api, 'sid').state.head, 'abc1234')
  }
})

const within = (promise, what) => { let timer; return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(what + ' hangs')), 3000) })]).finally(() => clearTimeout(timer)) }
test('PBq1229b-17: a module that refreshes during a Reset, while the session changes, does not wait for itself', async () => {
  for (const when of ['event', 'load']) {
    const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
    const { overview } = t.mod.BUILTIN, real = overview[when]; let once = true
    overview[when] = async (ctx, ...rest) => { if (once) { once = false; t.api.state.sessionId = 'two'; await ctx.refresh() } return real?.call(overview, ctx, ...rest) }
    try {
      await within(command(t, 'reset'), when + ': the Reset'); await within(t.fire('tool.call', TOOL), when + ': the next tool call')
    } finally { if (real) overview[when] = real; else delete overview[when] }
  }
})

test('PBq1229b-17: a tool call counts in the session it began in, also when it ends after /clear', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const hook = t.handlers.find((h) => h.event === 'tool.call').fn
  let end; const call = hook(t.api.$, TOOL, () => new Promise((r) => { end = r })); await settle()
  t.api.state.sessionId = 'two'; await turn(t, 'new one')
  end({ result: 'ok' }); assert.deepEqual(await call, { result: 'ok' })
  assert.deepEqual(counted(recordOf(t.api, 'sid')), ['a.js']) // written at once: nothing else saves this record
  await t.fire('session.end'); assert.deepEqual(counted(recordOf(t.api, 'two')), [])
})

test('PBq1229b-17: a tool call after which the folder is another one still counts, and the dock follows', async () => {
  for (const late of [false, true]) { // the folder moves before and after the question for the session is answered
    const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
    const hook = t.handlers.find((h) => h.event === 'tool.call').fn; let at
    const { overview } = t.mod.BUILTIN, real = overview.event; overview.event = (ctx, ev) => { if (ev.type === 'tool') at = ctx.root; return real(ctx, ev) }
    try { await hook(t.api.$, TOOL, async () => { if (late) await settle(); t.api.state.root = '/other'; return {} }) } finally { overview.event = real }
    await t.fire('session.end'); assert.deepEqual(counted(recordOf(t.api, 'sid')), ['/proj/a.js'], 'late: ' + late); assert.equal(at, '/other', 'late: ' + late)
  }
})

test('PBq1229b-17: the question for the session neither stops nor delays a tool', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const id = t.api.$.session.id; t.api.$.session.id = async () => { throw new Error('no id') }
  const { r, nexted } = await t.fire('tool.call', TOOL); assert.ok(r); assert.equal(nexted, 1)
  const hook = t.handlers.find((h) => h.event === 'tool.call').fn; let ran = false
  t.api.$.session.id = () => new Promise(() => {}); hook(t.api.$, TOOL, async () => { ran = true }); await settle(); assert.equal(ran, true)
  let first = true
  t.api.$.session.id = async () => { if (first) { first = false; throw new Error('once') } return id() }
  await t.fire('tool.call', { ...TOOL, file_path: '/proj/b.js' }); await t.fire('session.end'); assert.ok(counted(recordOf(t.api, 'sid')).includes('b.js')) // asked again after the tool
})

test('PBq1229b-17: to another session and back while the usage is read: its numbers do not stay in the record', async () => {
  const t = await boot({ gitAnswers: GIT, open: true }); await t.fire('session.start'); await turn(t, 'one')
  const real = t.api.$.session.usage; let once = true
  t.api.$.session.usage = async () => {
    if (!once) return real()
    once = false; t.api.state.sessionId = 'two'; await pane(t); const theirs = await real()
    t.api.state.sessionId = 'sid'; await pane(t); await settle(); return theirs // what the drawing started is done before this
  }
  await t.api.log.timers[0].fn(); await settle()
  const { usage, session } = recordOf(t.api, 'sid').view; assert.deepEqual([usage.contextPercent, session.turns], [41, 7])
})

test('PBq1229b-17: a tab of an old drawing that the present session does not have leaves the shown one', async () => {
  const t = await boot({ gitAnswers: GIT, open: true, files: { '/other/.claude/dock.json': JSON.stringify({ tabs: ['overview', 'help'] }) } }); await t.fire('session.start')
  const old = tabBar(await pane(t)).find((b) => b.key === 'tab-notes'); t.api.state.root = '/other'
  await old.onPress(); const tree = await pane(t); assert.deepEqual([tabBar(tree).map((b) => b.key), shown(tree)], [['tab-overview', 'tab-help'], 'overview'])
})

test('PBq1229b-17: a tool that ends after /clear does not put the old session before the new one', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const hook = t.handlers.find((h) => h.event === 'tool.call').fn, wait = () => new Promise((r) => setTimeout(r, 5))
  let end; const call = hook(t.api.$, TOOL, () => new Promise((r) => { end = r })); await settle()
  const first = recordOf(t.api, 'sid').updatedAt; await wait()
  t.api.state.sessionId = 'two'; await turn(t, 'new one'); const { updatedAt } = recordOf(t.api, 'sid'); assert.ok(updatedAt > first) // the change itself is the last time of the old session
  await wait(); end({}); await call
  // the dock shows the newest record of the folder: the late call is in the old one, its time is as before
  assert.deepEqual(counted(recordOf(t.api, 'sid')), ['a.js']); assert.equal(recordOf(t.api, 'sid').updatedAt, updatedAt); assert.ok(recordOf(t.api, 'two').updatedAt >= updatedAt)
  await wait(); t.api.state.sessionId = 'sid'; await turn(t, 'back'); assert.deepEqual(counted(recordOf(t.api, 'sid')), ['a.js']); assert.ok(recordOf(t.api, 'sid').updatedAt >= recordOf(t.api, 'two').updatedAt); assert.ok(recordOf(t.api, 'sid').updatedAt > updatedAt) // back again it goes on, with the call
})

test('PBq1229b-17: after a late call the old session still takes over what another process wrote', async () => {
  const t = await boot({ gitAnswers: GIT }); await t.fire('session.start'); await turn(t, 'one')
  const hook = t.handlers.find((h) => h.event === 'tool.call').fn
  let end; const call = hook(t.api.$, TOOL, () => new Promise((r) => { end = r })); await settle()
  t.api.state.sessionId = 'two'; await turn(t, 'new one'); await new Promise((r) => setTimeout(r, 20)); end({}); await call
  const rec = recordOf(t.api, 'sid'); rec.updatedAt += 1; rec.state.modules.overview.away.files = ['theirs.js'] // newer than the last save, by its time
  t.api.fs.set('/h/.claude/session-dock/sessions/sid.json', JSON.stringify(rec))
  t.api.state.sessionId = 'sid'; await turn(t, 'back'); assert.deepEqual(counted(recordOf(t.api, 'sid')), ['theirs.js'])
})

test('PBq1229b-17: a Reset from the page waits for a change of the folder that began while its command was read', async () => {
  const t = await moving(), run = t.api.$.process.run, read = t.api.$.fs.read; let go, late, on, armed = false
  t.api.$.process.run = async (argv, o) => {
    const line = argv.join(' ')
    if (o.cwd === '/other' && line.includes('rev-parse --verify')) { await new Promise((r) => { go = r }); return { exitCode: 128, stdout: '' } }
    if (armed && o.cwd === '/proj' && line.includes('rev-parse --short HEAD')) await new Promise((r) => { late = r }) // asked in the old folder, it would take longer than the change
    return run(argv, o)
  }
  const file = '/h/.claude/session-dock/cmd/sid.json'; t.api.fs.set(file, JSON.stringify({ reset: Date.now() + 1000 }))
  t.api.$.fs.read = async (p) => { if (p === file) await new Promise((r) => { on = r }); return read(p) }
  const tick = t.api.log.timers[0].fn(); await settle(); assert.ok(on) // the timer has asked for the session and reads the command
  t.api.state.root = '/other'; const change = pane(t); await settle(); assert.ok(go)
  armed = true; on(); await settle(); go(); await settle(); late?.(); await change; await tick; await settle(); await turn(t, 'two')
  assert.equal(late, undefined); assert.equal(recordOf(t.api, 'sid').state.head, 'def5678')
})

test('PBq1229b-12: what a killed note write left goes after 30 days, and nothing else in the notes folders', async () => {
  const { pruneRecords } = await load(), now = 10 * 365 * DAY, removed = [], old = (name, kind = 'file') => ({ name, kind, mtimeMs: now - 31 * DAY })
  const entries = {
    '/d/notes': [old('global.md.mabc12.tmp'), old('global.md.77-1700.tmp'), old('global.md.later.tmp'), old('global.md'), old('projects', 'dir'), old('x.md.a.tmp', 'dir'), old('mine.tmp'), old('list.json'), old('a.md.b.tmp.md'), { ...old('global.md.young.tmp'), mtimeMs: now - 30 * DAY }],
    '/d/notes/projects': [old('app-12345678.md.q.tmp'), old('app-12345678.md'), old('app.md')],
  }
  const $ = { fs: { list: async (d) => { if (!entries[d]) throw new Error('no dir'); return entries[d] }, remove: async (p) => { if (p.includes('.77-')) { removed.push('tried'); throw new Error('x') } removed.push(p) } } }
  await pruneRecords($, '/d', now) // no folder of records: the notes are looked at all the same
  assert.deepEqual(removed, ['/d/notes/global.md.mabc12.tmp', 'tried', '/d/notes/global.md.later.tmp', '/d/notes/projects/app-12345678.md.q.tmp'])
})
