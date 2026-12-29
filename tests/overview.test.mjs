// hooks/modules/overview.js: the away digest recorded from events, and the rendered overview (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { default: ov } = await import(path.join(ROOT, 'hooks', 'modules', 'overview.js'))
const el = Object.fromEntries(['Box', 'Text', 'Button'].map((k) => [k, (p) => ({ t: k, ...p })]))

function make({ view = {}, state = {}, root = '/r' } = {}) {
  const store = {}
  const ctx = {
    root, state, resets: 0,
    view: { session: { name: 'S', model: 'M', busy: false }, usage: {}, git: { branch: 'main' }, commits: [], ...view },
    data: (id, fresh) => (store[id] ??= fresh()),
    reset: () => { ctx.resets++ },
  }
  const ev = (type, e = {}, extra = {}) => ov.event(ctx, { type, e, ...extra })
  const away = () => ctx.data('overview', () => ({})).away
  const draw = () => ov.render(ctx, el)
  const by = (key) => draw().find((n) => n.key === key)
  const text = (key) => by(key)?.children?.[0]
  return { ctx, ev, away, draw, by, text, d: () => ctx.data('overview', () => ({})) }
}

test('event turn: counts turns and work time, records the first answer line, trend of context percent', () => {
  const s = make({ view: { usage: { contextPercent: 41.6 } } })
  s.ev('turn', { answer: '# Done\nmore', durationMs: 90000 })
  s.ev('turn', { answer: '', durationMs: 30000 })
  s.ev('turn', {})
  assert.equal(s.away().turns, 3)
  assert.equal(s.away().workMs, 120000)
  assert.deepEqual(s.d().timeline.map((t) => t.text), ['Done'])
  assert.ok(Math.abs(s.d().timeline[0].at - Date.now()) < 5000)
  assert.deepEqual(s.d().history, [42, 42, 42])
  s.ctx.view.usage.contextPercent = 'n/a'
  s.ev('turn', {})
  assert.equal(s.d().history.length, 3)
  s.ctx.view.usage.contextPercent = 10
  for (let i = 0; i < 50; i++) s.ev('turn', { answer: 'a' + i })
  assert.equal(s.d().history.length, 40)
  assert.equal(s.d().timeline.length, 30)
  assert.equal(s.d().timeline.at(-1).text, 'a49')
})

test('event tool: edited files (relative, unique, capped), commands, tests, pushes, subagents', () => {
  const s = make({ root: '/r' })
  const tool = (tool, e = {}) => s.ev('tool', { tool, ...e })
  tool('Edit', { file_path: '/r/a.js' }); tool('Write', { file_path: '/r/a.js' }); tool('MultiEdit', { file_path: '/other/b.js' })
  tool('NotebookEdit', { notebook_path: '/r/n.ipynb' }); tool('Edit', {}); tool('Read', { file_path: '/r/z' })
  assert.deepEqual(s.away().files, ['a.js', '/other/b.js', 'n.ipynb'])
  for (let i = 0; i < 250; i++) tool('Edit', { file_path: '/r/f' + i })
  assert.equal(s.away().files.length, 200)
  for (const [command, tests, pushes] of [
    ['npm test', 1, 0], ['pnpm run test', 1, 0], ['yarn test', 1, 0], ['pytest -q', 1, 0], ['cargo test', 1, 0], ['go test ./...', 1, 0],
    ['npx vitest', 1, 0], ['jest', 1, 0], ['node --test tests/*.mjs', 1, 0], ['npm install', 0, 0], ['git push origin x', 0, 1], ['echo git pushing', 0, 0], ['ls', 0, 0],
  ]) {
    const t = make()
    t.ev('tool', { tool: 'Bash', command })
    assert.deepEqual([t.away().commands, t.away().tests, t.away().pushes], [1, tests, pushes], command)
  }
  const t = make()
  t.ev('tool', { tool: 'Bash' })
  assert.equal(t.away().commands, 1)
  for (const [name, n] of [['Agent', 1], ['Task', 1], ['Read', 0], ['Other', 0]]) {
    const u = make()
    u.ev('tool', { tool: name })
    assert.equal(u.away().agents, n, name)
  }
})

test('event reset clears the away window and the timeline but keeps the trend', () => {
  const s = make({ view: { usage: { contextPercent: 5 } } })
  s.ev('turn', { answer: 'x' }); s.ev('tool', { tool: 'Bash', command: 'ls' })
  s.ev('reset')
  assert.deepEqual(s.away(), { turns: 0, workMs: 0, files: [], commands: 0, tests: 0, agents: 0, pushes: 0 })
  assert.deepEqual(s.d().timeline, [])
  assert.deepEqual(s.d().history, [5])
  s.ev('whatever')
  assert.equal(s.away().turns, 0)
})

test('render head: busy/idle dot, name, model, fallbacks', () => {
  const s = make()
  let [dot, name, model] = s.by('head').children
  assert.deepEqual([dot.color, dot.children[0], name.children[0], name.bold, model.children[0], model.dimColor], ['green', '● idle', 'S', true, 'M', true])
  const b = make({ view: { session: { busy: true } } });
  [dot, name, model] = b.by('head').children
  assert.deepEqual([dot.color, dot.children[0], name.children[0], model.children[0]], ['yellow', '● working', 'session', ''])
  assert.equal(s.by('head').columnGap, 2)
})

test('render branch line: sync arrows, detached, dirty count, no repository', () => {
  const line = (git) => make({ view: { git } }).by('branch')
  assert.equal(line({ branch: 'main' }).children[0], '⎇ main · clean')
  assert.equal(line({ branch: 'main', dirty: 3 }).children[0], '⎇ main · 3 uncommitted')
  assert.equal(line({ branch: 'main', ahead: 2 }).children[0], '⎇ main ↑2 ↓0 · clean')
  assert.equal(line({ branch: 'main', behind: 4 }).children[0], '⎇ main ↑0 ↓4 · clean')
  assert.equal(line({ branch: '' }).children[0], '⎇ detached · clean')
  assert.equal(line({}).children[0], 'no git repository')
  assert.equal(line({}).dimColor, true)
  assert.equal(line({ branch: null }).children[0], 'no git repository')
  assert.equal(line({ branch: 'main' }).dimColor, undefined)
})

test('render plan line comes from the plan module state', () => {
  const s = make({ state: { modules: { plan: { items: [{ status: 'completed' }, { status: 'in_progress', activeForm: 'Working' }] } } } })
  assert.equal(s.text('plan'), '☰ plan 1/2, now: Working')
  assert.equal(s.by('plan').color, 'cyan')
  assert.equal(make().by('plan'), undefined)
})

test('render alarm: context and limits at 85 % and above, hint only for context first', () => {
  assert.equal(make({ view: { usage: { contextPercent: 84.9, rateLimits: [{ kind: 'five_hour', percentUsed: 50 }] } } }).by('alarm'), undefined)
  const a = make({ view: { usage: { contextPercent: 85.4, rateLimits: [{ kind: 'five_hour', percentUsed: 90 }, { kind: 'seven_day', percentUsed: 10 }] } } }).by('alarm')
  assert.equal(a.children[0], ' ⚠ context 85% · 5h 90% — consider /compact ')
  assert.deepEqual([a.color, a.bold, a.inverse], ['red', true, true])
  const b = make({ view: { usage: { contextPercent: 10, rateLimits: [{ kind: 'seven_day', percentUsed: 99.5 }] } } }).by('alarm')
  assert.equal(b.children[0], ' ⚠ 7d 100% ')
  assert.equal(make({ view: { usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 85 }] } } }).by('alarm').children[0], ' ⚠ 5h 85% ')
})

test('render meters, trend and cost', () => {
  const s = make({ view: { usage: { contextPercent: 50, rateLimits: [{ kind: 'five_hour', percentUsed: 20 }, { kind: 'x_kind', percentUsed: 30 }], costUsd: 1.005 } } })
  assert.equal(s.by('m-context').children[0].children[0], 'context '); assert.equal(s.by('m-context').children[3].children[0], ' 50%')
  assert.equal(s.by('m-five_hour').children[0].children[0], '5h      '); assert.equal(s.by('m-five_hour').children[3].children[0], ' 20%')
  assert.equal(s.by('m-x_kind').children[0].children[0], 'x_kind  ')
  assert.equal(s.by('spark'), undefined)
  assert.equal(s.text('cost'), 'cost     $1.00'.replace('1.00', (1.005).toFixed(2)))
  assert.equal(s.by('cost').dimColor, true)
  assert.equal(make().by('cost'), undefined)
  assert.equal(make().by('m-context').children[3].children[0], '   –')
  s.ev('turn', {}); s.ev('turn', {})
  const spark = s.by('spark')
  assert.equal(spark.children[0].children[0], 'trend   ')
  assert.equal(spark.children[1].children[0], '▅▅')
  assert.equal(spark.children[1].color, 'cyan')
  assert.equal(spark.children[0].dimColor, true)
  assert.equal(make({ view: { usage: { costUsd: 0 } } }).text('cost'), 'cost     $0.00')
})

test('render away header: title, time since reset, reset button', () => {
  const s = make({ state: { since: Date.now() - 90 * 60000 } })
  const [title, since, button] = s.by('away-head').children
  assert.equal(title.children[0], 'Since you were away')
  assert.equal(since.children[0], '1.5 h ago'); assert.equal(since.dimColor, true)
  assert.deepEqual([button.label, button.hotkey, button.plain], ['⟲ Reset', 'x', true])
  assert.equal(s.ctx.resets, 0); button.onPress(); assert.equal(s.ctx.resets, 1)
  assert.equal(make().by('away-head').children[1].children[0], '')
})

const bullets = (s) => s.draw().filter((n) => /^b\d+$/.test(n.key)).map((n) => n.children[0])

test('render digest: nothing yet only when there is no activity at all', () => {
  assert.deepEqual(bullets(make()), ['• nothing yet'])
  const turn = make(); turn.ev('turn', {})
  assert.deepEqual(bullets(turn), ['• 1 turn, 0 min of work'])
  const cmd = make(); cmd.ev('tool', { tool: 'Bash', command: 'ls' })
  assert.deepEqual(bullets(cmd), ['• 0 turns, 0 min of work'])
  const file = make(); file.ev('tool', { tool: 'Edit', file_path: '/r/a' })
  assert.deepEqual(bullets(file), ['• 0 turns, 0 min of work', '• 1 file edited: a'])
  assert.deepEqual(bullets(make({ view: { commits: ['abc one'] } })), ['• 0 turns, 0 min of work', '• 1 commit', '   abc one'])
})

test('render digest: full day with commits, files, tests, agents and timeline', () => {
  const commits = Array.from({ length: 7 }, (_, i) => `c${i} ` + 'x'.repeat(80))
  const s = make({ view: { commits } })
  s.ev('turn', { answer: 'first answer', durationMs: 150000 }); s.ev('turn', { answer: 'second', durationMs: 150000 })
  for (let i = 0; i < 7; i++) s.ev('tool', { tool: 'Edit', file_path: '/r/f' + i })
  s.ev('tool', { tool: 'Bash', command: 'npm test' }); s.ev('tool', { tool: 'Bash', command: 'npm test' }); s.ev('tool', { tool: 'Bash', command: 'git push' })
  s.ev('tool', { tool: 'Agent' })
  const list = s.draw().filter((n) => /^b\d+$/.test(n.key))
  assert.deepEqual(list.map((n) => n.children[0]), [
    '• 2 turns, 5 min of work', '• 7 commits, pushed', ...commits.slice(0, 5).map((c) => '   ' + c.slice(0, 72)),
    '• 7 files edited: f2, f3, f4, f5, f6', '• tests run 2×', '• 1 subagent started',
  ])
  assert.deepEqual(list.map((n) => n.dimColor), [false, false, true, true, true, true, true, false, false, false])
  assert.equal(list[2].children[0].length, 75)
  const tl = s.draw().filter((n) => /^tl\d/.test(n.key))
  assert.equal(tl.length, 2)
  assert.match(tl[0].children[0], /^\d\d:\d\d {2}first answer$/)
  assert.equal(s.by('tl-title').children[0], 'Timeline')
  assert.ok(s.by('s3'))
  assert.equal(make().by('tl-title'), undefined)
  assert.equal(make().by('s3'), undefined)
  const noPush = make({ view: { commits: ['a'] } }); noPush.ev('tool', { tool: 'Bash', command: 'ls' })
  assert.equal(bullets(noPush)[1], '• 1 commit')
  const many = make()
  for (let i = 0; i < 9; i++) many.ev('turn', { answer: 'ans' + i })
  const shown = many.draw().filter((n) => /^tl\d/.test(n.key)).map((n) => n.children[0].slice(7))
  assert.deepEqual(shown, ['ans4', 'ans5', 'ans6', 'ans7', 'ans8'])
})

// PBq1229b-2: the envelopes are those of Claude Code 2.1.358, taken from real calls.
test('event tool: what was denied or failed is not counted; a test run that failed did run', () => {
  const failed = (code) => ({ result: `Error: Exit code ${code}\nout`, text: `Exit code ${code}\nout`, isError: true })
  const counts = (e, result) => { const s = make(); s.ev('tool', e, { result }); const a = s.away(); return [a.files.length, a.commands, a.tests, a.pushes, a.agents] }
  const push = { tool: 'Bash', command: 'npm test && git push' }
  assert.deepEqual(counts(push, { result: { stdout: '' }, text: '' }), [0, 1, 1, 1, 0])
  assert.deepEqual(counts(push, failed(1)), [0, 1, 1, 0, 0]) // it ran, but nobody knows how far
  assert.deepEqual(counts(push, { deny: 'no' }), [0, 0, 0, 0, 0])
  assert.deepEqual(counts(push, { deny: '' }), [0, 0, 0, 0, 0])
  assert.deepEqual(counts(push, { result: 'Error: the person said no', text: '', isError: true }), [0, 0, 0, 0, 0])
  assert.deepEqual(counts(push, { result: 'Error: not run, the last one ended with Exit code 1', text: '', isError: true }), [0, 0, 0, 0, 0])
  for (const e of [{ tool: 'Edit', file_path: '/r/a' }, { tool: 'Agent' }]) {
    assert.deepEqual(counts(e, { deny: 'no' }), [0, 0, 0, 0, 0], e.tool)
    assert.deepEqual(counts(e, { result: 'Error: File does not exist.', text: '', isError: true }), [0, 0, 0, 0, 0], e.tool)
    assert.deepEqual(counts(e, failed(1)), [0, 0, 0, 0, 0], e.tool) // only a command has an exit code
  }
})

test('render digest: more commits than were read say so', () => {
  const line = (n) => make({ view: { commits: Array(n).fill('c') } }).draw().find((x) => x.key === 'b1').children[0]
  assert.equal(line(20), '• 20 commits')
  assert.equal(line(21), '• 20+ commits')
})

test('render meters: a value that was not read or has run out shows a dash and gives no alarm', () => {
  const s = make({ view: { usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 92, resetsAt: '2000-01-01T00:00:00Z' }, { kind: 'seven_day', percentUsed: 20, resetsAt: '2999-01-01T00:00:00Z' }] } } })
  assert.deepEqual(['m-context', 'm-five_hour', 'm-seven_day'].map((k) => s.by(k).children[3].children[0]), ['   –', '   –', ' 20%'])
  assert.equal(s.by('alarm'), undefined)
})
