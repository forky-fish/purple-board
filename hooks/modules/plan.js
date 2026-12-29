// Plan: the session's task list, as the model keeps it with TodoWrite or the Task* tools.
// Recorded from tool events only; the dock never writes a plan or sends anything to the model.
import { meter } from '../lib/util.js'

const MAX_ITEMS = 60
const MAX_LEFT = 500
const STATUS = new Set(['pending', 'in_progress', 'completed'])

// `gone`: how many tasks of the list are not in `items` any more, or never were; the count includes them, here and in the
// other views. `left`: [id, done] of the first MAX_LEFT of these, so that a later update still counts.
const fresh = () => ({ items: [], gone: { done: 0, open: 0 }, left: [], updatedAt: 0, creates: 0 })
const kind = (done) => (done ? 'done' : 'open')

// A task that left gets another state: true or false for done, null when it is not to be counted there any more.
function setLeft(d, id, done) {
  const at = (d.left || []).findIndex((t) => t[0] === id)
  if (at < 0) return
  d.gone[kind(d.left[at][1])]--
  if (done === null) { d.left.splice(at, 1); return }
  d.gone[kind(done)]++
  d.left[at][1] = done
}

// At most MAX_ITEMS stay: the oldest finished ones leave first, then the end of the list is cut.
function keep(d, items) {
  d.gone = { done: d.gone?.done || 0, open: d.gone?.open || 0 }
  d.left ||= []
  const leave = (i) => {
    const done = i.status === 'completed'
    d.gone[kind(done)]++
    if (d.left.length < MAX_LEFT) d.left.push([i.id, done])
  }
  let over = items.length - MAX_ITEMS
  const kept = items.filter((i) => {
    if (over <= 0 || i.status !== 'completed') return true
    over--
    leave(i)
    return false
  })
  kept.slice(MAX_ITEMS).forEach(leave)
  d.items = kept.slice(0, MAX_ITEMS)
}

const startOver = (d) => { d.gone = null; d.left = [] }

function totals(plan) {
  const { done = 0, open = 0 } = plan.gone || {}
  return { done: done + plan.items.filter((i) => i.status === 'completed').length, all: done + open + plan.items.length }
}

function asObject(result) {
  if (result && typeof result === 'object') return result
  try { return JSON.parse(String(result)) } catch { return {} }
}

function cleanTodos(list) {
  return (Array.isArray(list) ? list : [])
    .filter((t) => t && typeof t.content === 'string')
    .map((t) => ({ content: t.content.slice(0, 200), activeForm: String(t.activeForm || t.content).slice(0, 200), status: STATUS.has(t.status) ? t.status : 'pending' }))
}

export default {
  id: 'plan',
  title: 'Plan',
  help: {
    about: "The session's task list (TodoWrite and the task tools) with progress.",
    keys: ['☑ done · ▶ in progress · ☐ open'],
  },

  event(ctx, ev) {
    if (ev.type !== 'tool') return
    const e = ev.e
    if (!['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList'].includes(e.tool)) return
    const d = ctx.data('plan', fresh)
    // The host's answer is an envelope: { result, isError? }, or { deny }. Nothing happened in the last two cases.
    if (ev.result?.deny !== undefined || ev.result?.isError) return
    const r = asObject(ev.result?.result)
    if (e.tool === 'TodoWrite') {
      const todos = cleanTodos(e.todos?.length ? e.todos : r.newTodos)
      startOver(d)
      keep(d, todos.map((t, i) => ({ id: String(i + 1), ...t })))
    } else if (e.tool === 'TaskCreate') {
      d.creates = (d.creates || 0) + 1
      const id = String(r.task?.id ?? d.creates)
      const subject = String(e.subject || r.task?.subject || 'task').slice(0, 200)
      setLeft(d, id, null)
      keep(d, [...d.items.filter((i) => i.id !== id), { id, content: subject, activeForm: String(e.activeForm || subject).slice(0, 200), status: 'pending' }])
    } else if (e.tool === 'TaskUpdate') {
      if (r.success === false) return
      const id = String(e.taskId)
      if (e.status === 'deleted') {
        d.items = d.items.filter((i) => i.id !== id)
        setLeft(d, id, null)
      } else {
        const item = d.items.find((i) => i.id === id)
        if (!item) {
          if (STATUS.has(e.status)) setLeft(d, id, e.status === 'completed')
          return
        }
        if (STATUS.has(e.status)) item.status = e.status
        if (e.subject) item.content = String(e.subject).slice(0, 200)
        if (e.activeForm) item.activeForm = String(e.activeForm).slice(0, 200)
      }
    } else if (e.tool === 'TaskList' && Array.isArray(r.tasks)) {
      const list = r.tasks.map((t) => {
        const old = d.items.find((i) => i.id === String(t.id))
        return { id: String(t.id), content: String(t.subject || '').slice(0, 200), activeForm: old?.activeForm || String(t.subject || '').slice(0, 200), status: STATUS.has(t.status) ? t.status : 'pending' }
      })
      startOver(d)
      keep(d, list)
    }
    d.updatedAt = Date.now()
  },

  render(ctx, el) {
    const plan = ctx.data('plan', fresh)
    const { items } = plan
    if (!items.length) return [el.Text({ key: 'none', dimColor: true, children: ['No task list in this session yet.'] })]
    const { done, all } = totals(plan)
    return [
      meter(el, 'progress', 'done ' + done + '/' + all, (done / all) * 100),
      el.Text({ key: 'gap', children: [' '] }),
      ...items.map((i) => el.Text({
        key: 'i-' + i.id,
        color: i.status === 'in_progress' ? 'yellow' : undefined,
        dimColor: i.status === 'completed',
        children: [(i.status === 'completed' ? '☑ ' : i.status === 'in_progress' ? '▶ ' : '☐ ') + (i.status === 'in_progress' ? i.activeForm : i.content)],
      })),
      ...(all > items.length ? [el.Text({ key: 'more', dimColor: true, children: ['… and ' + (all - items.length) + ' more, ' + plan.gone.done + ' of them done'] })] : []),
    ]
  },
}

// One line for the Overview: "plan 3/7, now: Running tests"; '' without a plan.
export function planSummary(ctx) {
  const plan = ctx.state?.modules?.plan
  const items = plan?.items
  if (!Array.isArray(items) || !items.length) return ''
  const { done, all } = totals(plan)
  const now = items.find((i) => i.status === 'in_progress')
  return 'plan ' + done + '/' + all + (now ? ', now: ' + now.activeForm : done === all ? ', all done' : '')
}
