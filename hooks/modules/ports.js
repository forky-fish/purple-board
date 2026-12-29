// Ports: TCP ports your own processes listen on (from `ss`), with the ones started inside
// this project marked. Loads only while the tab is shown.
const MAX_ROWS = 40 // shown
const MAX_LOOKUPS = 200 // processes asked for their folder; a bound for a machine with very many listeners

// "LISTEN 0 4096 127.0.0.1:7777 0.0.0.0:* users:(("node",pid=1234,fd=20))" -> rows
export function parseSs(text) {
  const seen = new Map() // a process can hold a port on several addresses: one row, local only when all of them are
  const rows = []
  for (const line of String(text).split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length < 5) continue
    const port = Number(f[3].slice(f[3].lastIndexOf(':') + 1))
    const m = line.match(/\("([^"]*)",pid=(\d+)/) // only processes of this user carry details
    if (!port || !m) continue
    const key = port + ':' + m[2]
    const local = /^(127\.|\[::1\]|\[::ffff:127\.|localhost)/.test(f[3])
    const known = seen.get(key)
    if (known) { known.local &&= local; continue }
    const row = { port, name: m[1], pid: Number(m[2]), local }
    seen.set(key, row)
    rows.push(row)
  }
  return rows
}

export default {
  id: 'ports',
  title: 'Ports',
  help: {
    about: 'TCP ports your own processes listen on; ● marks servers started inside this project.',
    keys: [],
  },

  async load(ctx) {
    const d = ctx.live('ports')
    d.error = ''
    let r
    try { r = await ctx.run(['ss', '-ltnpH'], 5000) } catch { r = null }
    if (!r || r.exitCode > 0 || (!r.stdout && r.stderr)) { d.error = 'ss is not available (package iproute2).'; d.rows = []; return }
    // Mark first, cut last: ss lists in no useful order, and the project's own server must not fall off the end.
    const rows = parseSs(r.stdout)
    const mine = new Map() // by pid: a process can listen on several ports
    for (const { pid } of rows) {
      if (mine.has(pid) || mine.size >= MAX_LOOKUPS) continue
      mine.set(pid, false)
      try {
        const cwd = (await ctx.run(['readlink', '/proc/' + pid + '/cwd'], 2000)).stdout.trim()
        mine.set(pid, !!cwd && (cwd === ctx.root || cwd.startsWith(ctx.root + '/')))
      } catch { /* process gone */ }
    }
    for (const row of rows) row.mine = !!mine.get(row.pid)
    d.rows = rows.sort((a, b) => Number(b.mine) - Number(a.mine) || a.port - b.port).slice(0, MAX_ROWS)
  },

  render(ctx, el) {
    const d = ctx.live('ports')
    if (d.error) return [el.Text({ key: 'err', dimColor: true, children: [d.error] })]
    if (!d.rows) return [el.Text({ key: 'wait', dimColor: true, children: ['loading…'] })]
    if (!d.rows.length) return [el.Text({ key: 'none', dimColor: true, children: ['No listening port of yours.'] })]
    return d.rows.map((r) => el.Box({
      key: 'p-' + r.port + '-' + r.pid, flexDirection: 'row', columnGap: 2,
      children: [
        el.Text({ key: 'mark', color: 'green', children: [r.mine ? '●' : ' '] }),
        el.Text({ key: 'port', bold: !!r.mine, children: [String(r.port).padStart(5)] }),
        el.Text({ key: 'name', children: [r.name] }),
        el.Text({ key: 'pid', dimColor: true, children: ['pid ' + r.pid] }),
        el.Text({ key: 'scope', dimColor: true, children: [r.local ? 'local' : 'open'] }),
      ],
    }))
  },
}
