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
