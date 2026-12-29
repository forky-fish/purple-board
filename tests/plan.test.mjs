// hooks/modules/plan.js: the task list recorded from tool events (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { default: plan, planSummary } = await import(path.join(ROOT, 'hooks', 'modules', 'plan.js'))
const el = { Box: (p) => ({ t: 'Box', ...p }), Text: (p) => ({ t: 'Text', ...p }) }

function session() {
  const store = {}
  const ctx = { data: (id, fresh) => (store[id] ??= fresh()) }
  // the host hands a tool's record on in an envelope: { ref, result, text, isError? }, or { deny }
  const raw = (tool, e, result) => plan.event(ctx, { type: 'tool', e: { tool, ...e }, result })
  const send = (tool, e = {}, result) => raw(tool, e, { ref: 'r', text: '', result })
  return { ctx, send, raw, d: () => ctx.data('plan', () => ({})) }
}
const brief = (items) => items.map((i) => `${i.id}:${i.status}:${i.content}`)

test('ignores other events and other tools', () => {
  const s = session()
  plan.event(s.ctx, { type: 'prompt', e: { tool: 'TodoWrite', todos: [{ content: 'a' }] } })
  s.send('Bash', { todos: [{ content: 'a' }] })
  assert.deepEqual(s.d(), {})
})

test('TodoWrite: replaces the list, numbers it, fixes unknown status, limits sizes', () => {
  const s = session()
  s.send('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', activeForm: 'Doing b', status: 'in_progress' }, { content: 'c', status: 'weird' }, { nope: 1 }, null] })
  assert.deepEqual(s.d().items, [
    { id: '1', content: 'a', activeForm: 'a', status: 'completed' },
    { id: '2', content: 'b', activeForm: 'Doing b', status: 'in_progress' },
    { id: '3', content: 'c', activeForm: 'c', status: 'pending' },
  ])
  assert.ok(s.d().updatedAt > 0)
  s.send('TodoWrite', { todos: [] }, { newTodos: [{ content: 'from result' }] })
  assert.deepEqual(brief(s.d().items), ['1:pending:from result'])
  s.send('TodoWrite', {}, JSON.stringify({ newTodos: [{ content: 'from json' }] }))
  assert.deepEqual(brief(s.d().items), ['1:pending:from json'])
  s.send('TodoWrite', { todos: [{ content: 'x'.repeat(300), activeForm: 'y'.repeat(300) }] })
  assert.equal(s.d().items[0].content.length, 200)
  assert.equal(s.d().items[0].activeForm.length, 200)
  s.send('TodoWrite', { todos: Array.from({ length: 80 }, (_, i) => ({ content: 't' + i })) })
  assert.equal(s.d().items.length, 60)
  s.send('TodoWrite', { todos: 'not a list' }, 'not json')
  assert.deepEqual(s.d().items, [])
})

test('TaskCreate: ids from the result or a counter, subject fallbacks, replaces the same id', () => {
  const s = session()
  s.send('TaskCreate', { subject: 'zero' }, { task: { id: 0 } })
  s.send('TaskCreate', { subject: 'first' }, { task: { id: 7 } })
  s.send('TaskCreate', { subject: 'second', activeForm: 'Doing second' })
  s.send('TaskCreate', {}, { task: { subject: 'from result' } })
  s.send('TaskCreate', {})
  assert.deepEqual(s.d().items.map((i) => [i.id, i.content, i.activeForm, i.status]), [
    ['0', 'zero', 'zero', 'pending'],
    ['7', 'first', 'first', 'pending'],
    ['3', 'second', 'Doing second', 'pending'],
    ['4', 'from result', 'from result', 'pending'],
    ['5', 'task', 'task', 'pending'],
  ])
  assert.equal(s.d().creates, 5)
  s.send('TaskCreate', { subject: 'again' }, { task: { id: '7' } })
  assert.deepEqual(brief(s.d().items), ['0:pending:zero', '3:pending:second', '4:pending:from result', '5:pending:task', '7:pending:again'])
  s.send('TaskCreate', { subject: 's'.repeat(300), activeForm: 'a'.repeat(300) }, { task: { id: 'long' } })
  const long = s.d().items.at(-1)
  assert.equal(long.content.length, 200)
  assert.equal(long.activeForm.length, 200)
  for (let i = 0; i < 70; i++) s.send('TaskCreate', { subject: 'n' + i }, { task: { id: 'n' + i } })
  assert.equal(s.d().items.length, 60)
})

test('TaskUpdate: status, texts, delete; unknown ids and failures change nothing', () => {
  const s = session()
  s.send('TaskCreate', { subject: 'one' }, { task: { id: '1' } })
  s.send('TaskCreate', { subject: 'two' }, { task: { id: '2' } })
  s.send('TaskUpdate', { taskId: 1, status: 'in_progress', subject: 'uno', activeForm: 'Doing uno' }, { success: true })
  assert.deepEqual(s.d().items[0], { id: '1', content: 'uno', activeForm: 'Doing uno', status: 'in_progress' })
  s.send('TaskUpdate', { taskId: 1, status: 'bogus' })
  assert.equal(s.d().items[0].status, 'in_progress')
  s.send('TaskUpdate', { taskId: 1, subject: 'u'.repeat(300), activeForm: 'f'.repeat(300) })
  assert.equal(s.d().items[0].content.length, 200)
  assert.equal(s.d().items[0].activeForm.length, 200)
  s.send('TaskUpdate', { taskId: 2, status: 'completed' }, { success: false })
  assert.equal(s.d().items[1].status, 'pending')
  s.send('TaskUpdate', { taskId: 99, status: 'completed' })
  assert.equal(s.d().items.length, 2)
  s.send('TaskUpdate', { taskId: 2, status: 'deleted' })
  assert.deepEqual(s.d().items.map((i) => i.id), ['1'])
})

test('TaskList: takes the list, keeps known activeForm, fixes status, limits', () => {
  const s = session()
  s.send('TaskCreate', { subject: 'one', activeForm: 'Doing one' }, { task: { id: '1' } })
  s.send('TaskList', {}, { tasks: [{ id: 1, subject: 'one', status: 'in_progress' }, { id: 2, subject: 'two', status: 'weird' }, { id: 3 }] })
  assert.deepEqual(s.d().items, [
    { id: '1', content: 'one', activeForm: 'Doing one', status: 'in_progress' },
    { id: '2', content: 'two', activeForm: 'two', status: 'pending' },
    { id: '3', content: '', activeForm: '', status: 'pending' },
  ])
  s.send('TaskList', {}, { tasks: Array.from({ length: 80 }, (_, i) => ({ id: i, subject: 's'.repeat(300) })) })
  assert.equal(s.d().items.length, 60)
  assert.equal(s.d().items[0].content.length, 200)
  assert.equal(s.d().items[0].activeForm.length, 200)
  const before = brief(s.d().items)
  s.send('TaskList', {}, { tasks: 'no' })
  assert.deepEqual(brief(s.d().items), before)
})

test('render: empty hint, progress meter, marks per status', () => {
  const s = session()
  const none = plan.render(s.ctx, el)
  assert.equal(none.length, 1)
  assert.equal(none[0].children[0], 'No task list in this session yet.')
  assert.equal(none[0].dimColor, true)
  s.send('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', activeForm: 'Doing b', status: 'in_progress' }, { content: 'c' }, { content: 'd' }] })
  const out = plan.render(s.ctx, el)
  assert.equal(out.length, 6)
  assert.equal(out[0].children[0].children[0], 'done 1/4'.padEnd(8))
  assert.equal(out[0].children[3].children[0], ' 25%')
  const [a, b, c] = out.slice(2)
  assert.equal(a.children[0], '☑ a'); assert.equal(a.dimColor, true); assert.equal(a.color, undefined)
  assert.equal(b.children[0], '▶ Doing b'); assert.equal(b.color, 'yellow'); assert.equal(b.dimColor, false)
  assert.equal(c.children[0], '☐ c'); assert.equal(c.color, undefined); assert.equal(c.dimColor, false)
  assert.equal(a.key, 'i-1')
})

test('planSummary: count, current item, all done, empty', () => {
  const ctx = (items) => ({ state: { modules: { plan: { items } } } })
  assert.equal(planSummary({}), '')
  assert.equal(planSummary(ctx('x')), '')
  assert.equal(planSummary(ctx([])), '')
  const items = [{ status: 'completed' }, { status: 'in_progress', activeForm: 'Running tests' }, { status: 'pending' }]
  assert.equal(planSummary(ctx(items)), 'plan 1/3, now: Running tests')
  assert.equal(planSummary(ctx([{ status: 'completed' }, { status: 'completed' }])), 'plan 2/2, all done')
  assert.equal(planSummary(ctx([{ status: 'completed' }, { status: 'pending' }])), 'plan 1/2')
})

// PBq1229b-2: the records are those of Claude Code 2.1.358, taken from real calls.
test('the record of a task tool is read from the envelope; a call that failed or was denied changes nothing', () => {
  const s = session()
  s.raw('TaskCreate', { subject: 'probe' }, { result: { task: { id: '7', subject: 'probe', description: 'd' } }, text: 'Task #7 created successfully: probe' })
  s.raw('TaskUpdate', { taskId: '7', status: 'completed' }, { result: { success: false, taskId: '7', updatedFields: [], error: 'Task not found' }, text: 'Task not found' })
  assert.deepEqual(brief(s.d().items), ['7:pending:probe'])
  s.raw('TaskUpdate', { taskId: '7', status: 'completed' }, { result: { success: true, taskId: '7', updatedFields: ['status'], statusChange: { from: 'pending', to: 'completed' } }, text: '' })
  assert.deepEqual(brief(s.d().items), ['7:completed:probe'])
  s.raw('TaskList', {}, { result: { tasks: [{ id: '8', subject: 'other', status: 'in_progress', blockedBy: [] }] }, text: '' })
  assert.deepEqual(brief(s.d().items), ['8:in_progress:other'])
  for (const no of [{ deny: 'no' }, { deny: '' }, { result: 'Error: x', text: 'x', isError: true }]) {
    s.raw('TaskCreate', { subject: 'never' }, no)
    s.raw('TaskUpdate', { taskId: '8', status: 'completed' }, no)
    s.raw('TodoWrite', { todos: [{ content: 'never' }] }, no)
    assert.deepEqual(brief(s.d().items), ['8:in_progress:other'], JSON.stringify(no))
  }
})

test('past 60 tasks the oldest finished ones leave the list and stay in the count', () => {
  const s = session()
  const sum = () => planSummary({ state: { modules: { plan: s.d() } } })
  const add = (from, to) => { for (let i = from; i <= to; i++) s.send('TaskCreate', { subject: 't' + i }, { task: { id: String(i) } }) }
  add(1, 60)
  for (let i = 1; i <= 60; i++) if (i !== 2) s.send('TaskUpdate', { taskId: String(i), status: 'completed' }, { success: true })
  add(61, 65)
  assert.equal(s.d().items.length, 60)
  assert.deepEqual(s.d().items.slice(0, 2).map((i) => i.id), ['2', '7']) // 1 and 3 to 6 left, the open 2 stays
  assert.equal(sum(), 'plan 59/65')
  const out = plan.render(s.ctx, el)
  assert.equal(out[0].children[0].children[0], 'done 59/65')
  assert.deepEqual([out.at(-1).key, out.at(-1).children[0], out.at(-1).dimColor], ['more', '… and 5 more, 5 of them done', true])
  assert.equal(out.length, 63)
  s.send('TaskList', {}, { tasks: [{ id: '1', subject: 'a', status: 'completed' }] }) // a whole list starts over
  assert.equal(sum(), 'plan 1/1, all done')
  s.send('TodoWrite', { todos: Array.from({ length: 61 }, (_, i) => ({ content: 'x' + i })) }) // nothing finished: the end is cut
  assert.deepEqual([s.d().items.length, s.d().items.at(-1).content, sum()], [60, 'x59', 'plan 0/61'])
  s.d().items.forEach((i) => { i.status = 'completed' })
  assert.equal(sum(), 'plan 60/61') // the one that is not shown is still open
})

// PBq1229b-11: a task that left the list is still known by its id
const tasks = (s) => ({
  add: (n, from = 1) => { for (let i = from; i < from + n; i++) s.send('TaskCreate', { subject: 't' + i }, { task: { id: String(i) } }) },
  set: (id, status) => s.send('TaskUpdate', { taskId: String(id), status }, { success: true }),
  sum: () => planSummary({ state: { modules: { plan: s.d() } } }),
})

test('a task that left the list while open can still be finished', () => {
  const s = session(), t = tasks(s)
  t.add(61); assert.equal(t.sum(), 'plan 0/61'); assert.equal(s.d().items.some((i) => i.id === '61'), false)
  for (let i = 1; i <= 60; i++) t.set(i, 'completed')
  assert.equal(t.sum(), 'plan 60/61')
  s.send('TaskUpdate', { taskId: '61', subject: 'new text' }, { success: true }); assert.equal(t.sum(), 'plan 60/61')
  t.set(61, 'in_progress'); assert.equal(t.sum(), 'plan 60/61')
  t.set(61, 'completed'); t.set(61, 'completed'); assert.equal(t.sum(), 'plan 61/61, all done')
  s.send('TaskUpdate', { taskId: '61', subject: 'newer text' }, { success: true }); assert.equal(t.sum(), 'plan 61/61, all done') // only a new text
  assert.equal(plan.render(s.ctx, el).at(-1).children[0], '… and 1 more, 1 of them done')
})

test('a finished task that left the list can be opened again, deleted, or made anew', () => {
  const s = session(), t = tasks(s)
  t.add(60); for (let i = 1; i <= 60; i++) t.set(i, 'completed')
  t.add(1, 61); t.set(61, 'completed'); assert.equal(t.sum(), 'plan 61/61, all done'); assert.equal(s.d().items.some((i) => i.id === '1'), false)
  t.set(1, 'pending'); assert.equal(t.sum(), 'plan 60/61')
  t.set(1, 'deleted'); t.set(1, 'deleted'); assert.equal(t.sum(), 'plan 60/60, all done')
  t.set(1, 'completed'); assert.equal(t.sum(), 'plan 60/60, all done') // it is not known any more
  t.add(1, 62); assert.equal(s.d().items.some((i) => i.id === '2'), false); assert.equal(t.sum(), 'plan 60/61')
  t.add(1, 2); assert.equal(t.sum(), 'plan 59/61') // the same id again: one task, open
})

test('at most 500 ids of tasks that left are kept; the others stay in the count', () => {
  const s = session(), t = tasks(s)
  t.add(561); assert.equal(t.sum(), 'plan 0/561'); assert.equal(s.d().left.length, 500)
  t.set(560, 'completed'); assert.equal(t.sum(), 'plan 1/561')
  t.set(561, 'completed'); assert.equal(t.sum(), 'plan 1/561') // the 501st
})

test('a record from before, with two numbers only, keeps its count; a new list starts over', () => {
  const s = session(), t = tasks(s)
  s.ctx.data('plan', () => ({ items: [{ id: '9', content: 'x', activeForm: 'x', status: 'pending' }], gone: { done: 3, open: 2 }, updatedAt: 1, creates: 9 }))
  t.set(4, 'completed'); assert.equal(t.sum(), 'plan 3/6')
  t.set(9, 'completed'); assert.equal(t.sum(), 'plan 4/6')
  s.send('TodoWrite', { todos: [{ content: 'a', status: 'completed' }] }); assert.equal(t.sum(), 'plan 1/1, all done')
  t.add(61, 100); s.send('TodoWrite', { todos: [{ content: 'a' }] }); t.set(160, 'completed'); assert.equal(t.sum(), 'plan 0/1')
  t.add(61, 100); s.send('TaskList', {}, { tasks: [{ id: '1', subject: 'a', status: 'pending' }] }); t.set(160, 'completed'); assert.equal(t.sum(), 'plan 0/1')
})

test('the bar of the meter counts the tasks that left too', () => {
  const s = session(); s.ctx.data('plan', () => ({ items: [{ id: '1', content: 'x', activeForm: 'x', status: 'completed' }], gone: { done: 0, open: 1 } }))
  const row = plan.render(s.ctx, el)[0].children
  assert.deepEqual([row[1].children[0].length, row[2].children[0].length, row.at(-1).children[0]], [10, 10, ' 50%'])
})
