// Small helpers shared by the core and the modules. No I/O: the plugin API ($) may only be
// used in hooks/register.js, so modules reach files and commands through ctx (see there).
export const MAX_CHARS = 9500 // Markdown and Code elements take at most 10,000 characters
export const WARN = 65
export const ALARM = 85
const SPARK = '▁▂▃▄▅▆▇█'

// PB-4: a repository's own config can name helpers that git would run as the user: core.fsmonitor on every
// status, hooks (post-index-change after a status that refreshes the index) and gpg.program when
// log.showSignature shows a signed commit. Every git call of the dock starts with these options; the session
// root is whatever folder the person started in, often a fresh clone. bin/session-dock (CommonJS, stands
// alone) holds the same list; tests/safe-git.test.mjs compares the two and runs each caller in such a repository.
export const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false']

// PBq1228-2: a config can call the repository a partial clone. When an object is missing, git fetches it by itself and
// starts the program in core.sshCommand or remote.<name>.uploadpack for that. Every git call gets this variable, which
// stops the fetch. A git too old to know it ignores it and is not protected; the option --no-lazy-fetch would be an
// error there.
export const SAFE_ENV = { GIT_NO_LAZY_FETCH: '1' }

// PBq1228-1: `git status` runs the clean filter an attribute names for a changed file, and a repository's own config
// can put any program behind that name. A fixed list cannot name it, so the names are read first (this runs no
// program) and those of the scopes local and worktree are switched off for the status call. They go through the
// environment because `-c` splits a name at its first `=`. Filters of the global or system config (git-lfs) stay on.
// bin/session-dock holds copies of these; tests/safe-git.test.mjs compares them.
export const FILTER_QUERY = ['config', '--show-scope', '--includes', '-z', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|process)$']

// `listed`: output of FILTER_QUERY; `count`: GIT_CONFIG_COUNT of the environment, whose entries stay.
export function filtersOff(listed, count) {
  const parts = listed.split('\0')
  const names = new Set()
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i] === 'local' || parts[i] === 'worktree') names.add(parts[i + 1].slice('filter.'.length, parts[i + 1].lastIndexOf('.')))
  }
  const env = {}
  let n = Number(count) || 0
  for (const name of names) {
    for (const [key, value] of [['clean', ''], ['process', ''], ['required', 'false']]) {
      env['GIT_CONFIG_KEY_' + n] = `filter.${name}.${key}`
      env['GIT_CONFIG_VALUE_' + n++] = value
    }
  }
  if (names.size) env.GIT_CONFIG_COUNT = String(n)
  return { names: [...names], env }
}

// What a view says about the filters that are off; the names are the repository's text.
export function filterNote(names) {
  if (!names || !names.length) return ''
  const shown = names.slice(0, 3).map((n) => String(n).replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 40))
  return 'repository filters off: ' + shown.join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '')
}

// The only way the plugin asks for `git status`. `run(args, env)` starts git; `count` as in filtersOff.
// -> { out: stdout or null, off: names of the filters switched off, unread: true when the names could not be read }
// In that last case no status runs. A submodule brings a config of its own: its files are not compared.
export async function gitStatus(run, count, args) {
  let listed
  try { listed = await run(FILTER_QUERY) } catch { /* git did not start or took too long */ }
  if (!listed || listed.isStdoutTruncated || (listed.exitCode !== 0 && listed.exitCode !== 1)) return { out: null, off: [], unread: true } // 1: no such name
  const { names, env } = filtersOff(listed.exitCode === 0 ? listed.stdout : '', count)
  try {
    const r = await run(['status', ...args, '--ignore-submodules=dirty'], env)
    return { out: r.exitCode === 0 ? r.stdout : null, off: names, unread: false }
  } catch {
    return { out: null, off: names, unread: false }
  }
}

export function clip(text) {
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '\n\n… (cut off)' : text
}

export function level(percent) {
  return percent >= ALARM ? 'red' : percent >= WARN ? 'yellow' : 'green'
}

export function sparkline(values) {
  if (values.length < 2) return ''
  return values.map((v) => SPARK[Math.min(7, Math.max(0, Math.floor((v / 100) * 8)))]).join('')
}

export function limitLabel(kind) {
  return { five_hour: '5h', seven_day: '7d' }[kind] || String(kind).slice(0, 7)
}

export function ago(ms) {
  const m = Math.round(ms / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return m + ' min ago'
  const h = Math.round(m / 6) / 10
  return h < 48 ? h + ' h ago' : Math.round(h / 24) + ' d ago'
}

export function plural(n, word) {
  return n + ' ' + word + (n === 1 ? '' : 's')
}

// A meter row: label, coloured bar, percent.
export function meter(el, key, label, percent, width = 20) {
  const p = Math.max(0, Math.min(100, Math.round(percent ?? 0)))
  const filled = Math.round((p / 100) * width)
  return el.Box({
    key, flexDirection: 'row', columnGap: 1,
    children: [
      el.Text({ dimColor: true, children: [label.padEnd(8)] }),
      el.Text({ color: level(p), children: ['█'.repeat(filled)] }),
      el.Text({ dimColor: true, children: ['░'.repeat(width - filled)] }),
      el.Text({ children: [String(p).padStart(3) + '%'] }),
    ],
  })
}

export function heading(el, key, text) {
  return el.Text({ key, bold: true, color: 'magenta', children: [text] })
}

export function spacer(el, key) {
  return el.Text({ key, children: [' '] })
}

// "claude-sonnet-4-5-20250929" -> "sonnet 4.5"
export function shortModel(name) {
  const m = String(name || '').match(/(opus|sonnet|haiku|fable)[-\s]?(\d+)?(?:[-.](\d{1,2})(?!\d))?/i)
  if (!m) return String(name || '').slice(0, 12)
  return m[1].toLowerCase() + (m[2] ? ' ' + m[2] + (m[3] ? '.' + m[3] : '') : '')
}

export function basename(path) {
  return String(path || '').replace(/\/+$/, '').split('/').pop() || ''
}

// First meaningful line of a text with Markdown markers removed, at most `max` characters.
export function firstLine(text, max = 90) {
  let inFence = false
  for (const raw of String(text || '').split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { inFence = !inFence; continue }
    if (inFence) continue
    const line = raw
      .replace(/^\s*(#{1,6}\s+|>+\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (line && !/^[-=_|:\s]+$/.test(line)) return line.length > max ? line.slice(0, max - 1) + '…' : line
  }
  return ''
}

export function clock(ms) {
  const d = new Date(ms)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}
