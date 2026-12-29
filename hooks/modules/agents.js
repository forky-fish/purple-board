// Agents: the subagents (and teammates) of this session, running and finished.
import { fsReason } from '../lib/util.js'

const COLOR = { running: 'yellow', pending: 'yellow', waiting: 'red', idle: 'green', completed: 'green', failed: 'red', killed: 'red' }
const MAX_ROWS = 40
const active = (a) => a.status === 'running' || a.status === 'waiting' || a.status === 'pending'

export default {
  id: 'agents',
  title: 'Agents',
  help: {
    about: 'Subagents of this session, running ones first.',
    keys: [],
  },
  short: 'Agent',

  async load(ctx) {
    const d = ctx.live('agents')
    d.error = ''
    try {
      const all = await ctx.agents()
      const first = all.filter(active).slice(0, MAX_ROWS)
      const rest = all.filter((a) => !active(a)) // the latest of the others, as many as there is room for
      d.list = [...first, ...rest.slice(Math.max(0, rest.length - (MAX_ROWS - first.length)))]
    } catch (error) { d.list = []; d.error = fsReason(error) }
  },

  render(ctx, el) {
    const { list, error } = ctx.live('agents')
    if (error) return [el.Text({ key: 'error', dimColor: true, children: ['Agents not read: ' + error] })]
    if (!list) return [el.Text({ key: 'wait', dimColor: true, children: ['loading…'] })]
    if (!list.length) return [el.Text({ key: 'none', dimColor: true, children: ['No subagent in this session.'] })]
    return list.map((a) => {
      const finished = ['completed', 'failed', 'killed'].includes(a.status)
      return el.Box({
        key: 'a-' + a.id, flexDirection: 'row', columnGap: 2,
        children: [
          el.Text({ key: 'dot', color: COLOR[a.status], dimColor: finished && a.status === 'completed', children: ['●'] }),
          el.Text({ key: 'name', dimColor: finished, children: [(a.name || a.description || a.id.slice(0, 8)).slice(0, 50)] }),
          el.Text({ key: 'type', color: 'cyan', dimColor: true, children: [a.type || ''] }),
          el.Text({ key: 'status', dimColor: true, children: [a.status] }),
        ],
      })
    })
  },
}
