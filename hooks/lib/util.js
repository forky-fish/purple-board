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
export const CONFIG_LIST = ['config', '--list', '--show-scope', '--includes', '-z']

// Names of the filters in the repository's own config; null when the status must not run:
// - the list is not whole. It ends with an entry of SAFE_GIT, so an answer without that is no answer;
// - a name is no valid text (it arrives with U+FFFD), so it cannot be handed back to git;
// - the repository adds a program to the person's own git-lfs (lfs.extension.<name>), which no filter entry stops.
//   git-lfs reads the config line by line, so a line inside a value counts too: any mention of it is enough.
// The last part of a key is compared without regard to case: git cuts a section name at a NUL byte, and
// `[filter "x.CLEAN<NUL>"]` then adds its value to an existing filter.x.clean.
// Any other global filter that takes a program from the repository's config is not covered.
export function ownFilters(list) {
  const parts = list.split('\0')
  const names = new Set()
  let whole = false
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i], entry = parts[i + 1], key = entry.split('\n', 1)[0] // <key>\n<value>
    if (scope === 'command' && key === 'log.showsignature') whole = true
    if (scope !== 'local' && scope !== 'worktree') continue
    if (/lfs\.extension\./i.test(entry)) return null
    const m = key.match(/^filter\.([^]*)\.(?:clean|process)$/i)
    if (!m) continue
    if (m[1].includes('\ufffd')) return null
    names.add(m[1])
  }
  return whole ? [...names] : null
}

// Environment of a status call without these filters. `count`: GIT_CONFIG_COUNT so far, whose entries stay.
// The status must not write the index (GIT_OPTIONAL_LOCKS): with a filter off it would record files as unchanged
// that are changed for the person's own git.
export function filtersOff(names, count) {
  const env = { GIT_OPTIONAL_LOCKS: '0' }
  let n = Number(count) || 0
  for (const name of names) {
    for (const [key, value] of [['clean', ''], ['process', ''], ['required', 'false']]) {
      env['GIT_CONFIG_KEY_' + n] = `filter.${name}.${key}`
      env['GIT_CONFIG_VALUE_' + n++] = value
    }
  }
  if (names.length) env.GIT_CONFIG_COUNT = String(n)
  return env
}

// `list` was read with that environment: did git take every entry? One that does not know GIT_CONFIG_COUNT ignores it.
export function areOff(list, names) {
  const parts = list.split('\0')
  const given = new Set(parts.filter((_, i) => i % 2 && parts[i - 1] === 'command'))
  return names.every((name) => ['clean\n', 'process\n', 'required\nfalse'].every((entry) => given.has(`filter.${name}.${entry}`)))
}

// What a view says about them. The names are the repository's text: no control, direction or invisible characters.
export function filterNote(names) {
  if (!names.length) return ''
  const shown = names.slice(0, 3).map((n) => '"' + n.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').slice(0, 40) + '"')
  return 'repository filters off: ' + shown.join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '')
}

// The only way the plugin asks for `git status`. `run(args, env)` starts git; `count` as in filtersOff.
// -> { out: stdout or null, off: names of the filters switched off, unread: true when there is a repository but no status }
// A submodule brings a config of its own: its files are not compared.
export async function gitStatus(run, count, args) {
  const ask = async (what, env) => {
    try {
      const r = await run(what, env)
      return r.exitCode === 0 && !r.isStdoutTruncated ? r.stdout : null
    } catch { return null } // git did not start or took too long
  }
  const names = ownFilters(await ask(CONFIG_LIST) ?? '')
  if (!names) return { out: null, off: [], unread: true }
  const env = filtersOff(names, count)
  if (names.length && !areOff(await ask(CONFIG_LIST, env) ?? '', names)) return { out: null, off: [], unread: true }
  const out = await ask(['status', ...args, '--ignore-submodules=dirty'], env)
  return { out, off: names, unread: out === null && (names.length > 0 || await ask(['rev-parse', '--git-dir']) !== null) }
}

// PBq1229b-7: the host refuses the whole tree, and with it the pane, when one text of it holds a control character other
// than tab, line feed and carriage return. Texts come from files, commands, commits and titles, so the constructors that
// the modules get clean every text on its way out. A terminal sequence goes as a whole, not only its ESC.
// The text of a string (title, link) goes to its end. UTF-8 that was read as Latin-1 can hold what looks like an end or an
// opener of one character, as the second to fourth byte of a character: while a real end follows, those bytes are text.
const CHAR = /[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}/.source
const PLAIN = /[^\x07\x1b\x80-\x9f\r\n]/.source
const TEXT = `(?:${CHAR}|(?!${CHAR})${PLAIN})*` // one way to read each text, so a long one without an end costs no time
const END = /(?:\x07|\x1b\\|\x9c)/.source
const ALONE = /(?<![\xc2-\xdf]|[\xe0-\xef][\x80-\xbf]?|[\xf0-\xf4][\x80-\xbf]{0,2})/.source // not a later byte of such a character
const SEQUENCE = new RegExp([
  /\x1b\[[0-?]*[ -/]*[@-~]/, // CSI: colour, cursor
  `\\x1b[\\]PX^_k](?:${TEXT}${END}|${PLAIN}*)`, // title (k: that of screen), link and other strings; one without an end takes its line at most
  /\x1b[ -/]+[0-~]/, // character set
  /\x1b[0-?DEHMNOZ\\cno|}~]/, // one character: save the cursor, reset, the end of a string that was cut short
  // The same in one character; here only a whole sequence goes.
  ALONE + /\x9b[0-?]+[ -/]*[@-~]/.source,
  `${ALONE}[\\x9d\\x90\\x98\\x9e\\x9f](?:${TEXT}|${PLAIN}*)${END}`,
].map((r) => r.source ?? r).join('|'), 'g')
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g
export const printable = (v) => (typeof v === 'string' ? v.replace(SEQUENCE, '').replace(CONTROL, '') : v)

export function cleaning(el) {
  const clean = (make) => (props) => {
    const p = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, printable(v)]))
    if (Array.isArray(p.children)) p.children = p.children.map(printable)
    return make(p)
  }
  return Object.fromEntries(['Box', 'Text', 'Button', 'Input', 'Select', 'Link', 'Code', 'Markdown'].filter((k) => el[k]).map((k) => [k, clean(el[k])]))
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

// The commits since the last reset are read up to one more than this, so that a longer list can say so.
export const MAX_COMMITS = 20
export const commitCount = (n) => (n > MAX_COMMITS ? MAX_COMMITS + '+ commits' : plural(n, 'commit'))

// How full a rate-limit window is. The host reports what the last answer said: once the window has ended (resetsAt),
// nobody knows until the next answer.
export function limitPercent(limit, now = Date.now()) {
  return limit.resetsAt && Date.parse(limit.resetsAt) <= now ? undefined : limit.percentUsed
}

// A meter row; a percentage that was not read is a dash, not 0 %: label, coloured bar, percent.
export function meter(el, key, label, percent, width = 20) {
  const known = Number.isFinite(percent)
  const p = known ? Math.max(0, Math.min(100, Math.round(percent))) : 0
  const filled = Math.round((p / 100) * width)
  return el.Box({
    key, flexDirection: 'row', columnGap: 1,
    children: [
      el.Text({ dimColor: true, children: [label.padEnd(8)] }),
      el.Text({ color: level(p), children: ['█'.repeat(filled)] }),
      el.Text({ dimColor: true, children: ['░'.repeat(width - filled)] }),
      el.Text({ children: [known ? String(p).padStart(3) + '%' : '   –'] }),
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

// Why a call of `$.fs` failed, in a word when the host gives one: "… failed: EACCES" -> "EACCES".
export function fsReason(error) {
  const text = String(error?.message ?? error)
  return text.match(/ failed: (\w+)$/)?.[1] ?? text.slice(0, 120)
}

// Only this error says that there is no file; after any other one its content is unknown.
export function isMissing(error) {
  return error?.code === 'ENOENT' || /\bENOENT$/.test(String(error?.message ?? error))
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
