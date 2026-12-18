// File tab: renders a Markdown file. Built in as "card" (.claude/dock.md); config can add more.
import { clip } from '../lib/util.js'

// Lexical resolution of `file` against `root` ('..' and '.' collapsed, no I/O).
function resolveIn(root, file) {
  const out = []
  for (const part of (file.startsWith('/') ? file : root + '/' + file).split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return '/' + out.join('/')
}

const inside = (root, p) => p === root || p.startsWith(root.replace(/\/+$/, '') + '/')

// `confine`: the tab comes from a project's own config (PB-5), so the file must stay inside the
// session folder, also through symlinks. Tabs from the global config are not confined.
export function fileModule({ id, title, file, confine = false }) {
  const path = (ctx) => (file.startsWith('/') ? file : ctx.root + '/' + file)
  async function allowed(ctx) {
    if (!confine) return true
    const root = resolveIn(ctx.root, '.')
    const target = resolveIn(ctx.root, file)
    if (!inside(root, target)) return false
    try { // follow symlinks: a link in the repository may point anywhere
      // Both lookups must succeed: $.process.run resolves for any exit code (and a BSD realpath
      // has no -e), so check the exit code and a non-empty answer, else refuse.
      const real = async (p) => {
        const r = await ctx.run(['realpath', '-e', '--', p], 5000)
        const out = String(r.stdout || '').trim()
        return r.exitCode === 0 && out ? out : null
      }
      const [r, t] = [await real(root), await real(target)]
      return r !== null && t !== null && inside(r, t)
    } catch { return false }
  }
  return {
    id,
    title,
    help: { about: 'Renders ' + file + ' from the project as Markdown' + (id === 'card' ? ' (the session card the dock-card skill keeps current).' : '.'), keys: [] },
    async load(ctx) {
      const d = ctx.live(id)
      d.refused = false
      if (!(await allowed(ctx))) { d.text = ''; d.refused = true; return }
      try { d.text = await ctx.readFile(path(ctx)) } catch { d.text = '' }
    },
    render(ctx, el) {
      const { text, refused } = ctx.live(id)
      if (refused) return [el.Text({ key: 'refused', dimColor: true, children: ['Refused: ' + file + ' is not a path inside the session folder.'] })]
      if (!text) return [el.Text({ key: 'none', dimColor: true, children: ['No file at ' + file + '.'] })]
      return [el.Text({ key: 'path', dimColor: true, children: [file] }), el.Markdown({ key: 'md', text: clip(text) })]
    },
  }
}
