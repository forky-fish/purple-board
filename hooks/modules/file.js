// File tab: renders a Markdown file. Built in as "card" (.claude/dock.md); config can add more.
import { clip, fsReason, isMissing } from '../lib/util.js'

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
  // A confined tab reads the path that refusal() checks: for the system `link/..` is next to the target of the link.
  const path = (ctx) => (confine ? resolveIn(ctx.root, file) : file.startsWith('/') ? file : ctx.root + '/' + file)
  // Why the file is not to be read; '' when it may be.
  const OUTSIDE = 'is not a path inside the session folder.', UNCHECKED = 'could not be checked (realpath -e gives no answer).'
  // The same with the host's own answer. For a file that is not there the nearest folder that is decides.
  async function askHost(ctx, root, target) {
    const r = await ctx.realPath(root)
    for (let p = target; ; p = p.slice(0, p.lastIndexOf('/'))) {
      try {
        const t = await ctx.realPath(p)
        return !r || !t ? UNCHECKED : inside(r, t) ? '' : OUTSIDE // no answer: a link to nowhere, or an older host
      } catch (error) { if (!isMissing(error) || p === root) return UNCHECKED }
    }
  }
  async function refusal(ctx) {
    if (!confine) return ''
    const root = resolveIn(ctx.root, '.')
    const target = path(ctx)
    if (!inside(root, target)) return OUTSIDE
    try { // follow symlinks: a link in the repository may point anywhere
      // Both lookups must succeed: $.process.run resolves for any exit code (and a BSD realpath
      // has no -e), so check the exit code and a non-empty answer, else refuse.
      const real = async (p, mode = '-e') => {
        try {
          const r = await ctx.run(['realpath', mode, '--', p], 5000)
          const out = String(r.stdout || '').trim()
          return r.exitCode === 0 && out ? out : null
        } catch { return null }
      }
      const r = await real(root)
      if (r === null) return await askHost(ctx, root, target) // the folder is there: this realpath has no -e (macOS)
      const t = await real(target)
      if (t !== null) return inside(r, t) ? '' : OUTSIDE
      // No such file? -m follows the links of the part that is there: only a path that stays inside may say so.
      const missing = await real(target, '-m')
      return missing === null ? UNCHECKED : inside(r, missing) ? '' : OUTSIDE
    } catch { return UNCHECKED }
  }
  return {
    id,
    title,
    help: { about: 'Renders ' + file + ' from the project as Markdown' + (id === 'card' ? ' (the session card the dock-card skill keeps current).' : '.'), keys: [] },
    async load(ctx) {
      const d = ctx.live(id)
      const refused = await refusal(ctx)
      let text = '', why = refused ? 'Refused: ' + file + ' ' + refused : ''
      if (!refused) {
        try { text = await ctx.readFile(path(ctx)); if (!text) why = file + ' is empty.' } catch (error) {
          why = isMissing(error) ? 'No file at ' + file + '.' : 'Not read: ' + file + ' (' + (error?.code || fsReason(error)) + ').'
        }
      }
      Object.assign(d, { text, why, refused: !!refused })
    },
    render(ctx, el) {
      const { text, why, refused } = ctx.live(id)
      if (!text) return [el.Text({ key: refused ? 'refused' : 'none', dimColor: true, children: [why || 'loading…'] })]
      return [el.Text({ key: 'path', dimColor: true, children: [file] }), el.Markdown({ key: 'md', text: clip(text) })]
    },
  }
}
