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
  const send = (tool, e = {}, result) => plan.event(ctx, { type: 'tool', e: { tool, ...e }, result })
  return { ctx, send, d: () => ctx.data('plan', () => ({})) }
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
