// hooks/lib/util.js: pure helpers behind every module (mutation round H1).
import { test } from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const u = await import(path.join(ROOT, 'hooks', 'lib', 'util.js'))

test('clip: cuts only above the limit and says so', () => {
  const exact = 'x'.repeat(u.MAX_CHARS)
  assert.equal(u.clip(exact), exact)
  const over = u.clip('x'.repeat(u.MAX_CHARS + 1))
  assert.equal(over, 'x'.repeat(u.MAX_CHARS) + '\n\n… (cut off)')
  assert.equal(u.MAX_CHARS, 9500)
})

test('level: thresholds 65 and 85 are inclusive', () => {
  assert.deepEqual([0, 64, 65, 84, 85, 100].map(u.level), ['green', 'green', 'yellow', 'yellow', 'red', 'red'])
  assert.deepEqual([u.WARN, u.ALARM], [65, 85])
})

test('sparkline: needs two values, maps 0..100 to eight steps, clamps', () => {
  assert.equal(u.sparkline([]), '')
  assert.equal(u.sparkline([50]), '')
  assert.equal(u.sparkline([0, 12, 13, 50, 99, 100]), '▁▁▂▅██')
  assert.equal(u.sparkline([-20, 250]), '▁█')
  assert.equal(u.sparkline([0, 100]).length, 2)
})

test('limitLabel: known kinds, others cut to 7 characters', () => {
  assert.equal(u.limitLabel('five_hour'), '5h')
  assert.equal(u.limitLabel('seven_day'), '7d')
  assert.equal(u.limitLabel('seven_day_opus'), 'seven_d')
  assert.equal(u.limitLabel('abcdefg'), 'abcdefg')
  assert.equal(u.limitLabel(12345678), '1234567')
})

test('ago: minutes, hours with one decimal, days from 48 h', () => {
  const min = 60000
  assert.equal(u.ago(0), 'just now')
  assert.equal(u.ago(29 * 1000), 'just now')
  assert.equal(u.ago(31 * 1000), '1 min ago')
  assert.equal(u.ago(59 * min), '59 min ago')
  assert.equal(u.ago(60 * min), '1 h ago')
  assert.equal(u.ago(90 * min), '1.5 h ago')
  assert.equal(u.ago(47 * 60 * min), '47 h ago')
  assert.equal(u.ago(48 * 60 * min), '2 d ago')
  assert.equal(u.ago(72 * 60 * min), '3 d ago')
})

test('plural: only exactly one is singular', () => {
  assert.equal(u.plural(0, 'file'), '0 files')
  assert.equal(u.plural(1, 'file'), '1 file')
  assert.equal(u.plural(2, 'file'), '2 files')
})

// A fake element factory that keeps what it was given.
const el = { Box: (p) => ({ t: 'Box', ...p }), Text: (p) => ({ t: 'Text', ...p }) }

test('meter: label, coloured bar, percent; clamps and rounds', () => {
  const m = u.meter(el, 'k', 'cpu', 50, 10)
  assert.equal(m.key, 'k')
  assert.equal(m.flexDirection, 'row')
  assert.equal(m.columnGap, 1)
  const [label, bar, rest, pct] = m.children
  assert.equal(label.children[0], 'cpu     ')
  assert.equal(label.dimColor, true)
  assert.equal(bar.children[0], '█'.repeat(5))
  assert.equal(bar.color, 'green')
  assert.equal(rest.children[0], '░'.repeat(5))
  assert.equal(rest.dimColor, true)
  assert.equal(pct.children[0], ' 50%')
  const full = u.meter(el, 'k', 'x', 250).children
  assert.equal(full[1].children[0], '█'.repeat(20))
  assert.equal(full[1].color, 'red')
  assert.equal(full[2].children[0], '')
  assert.equal(full[3].children[0], '100%')
  const neg = u.meter(el, 'k', 'x', -5).children
  assert.equal(neg[1].children[0], '')
  assert.equal(neg[3].children[0], '  0%')
  assert.equal(u.meter(el, 'k', 'x', 0).children[3].children[0], '  0%')
  for (const none of [undefined, null, NaN]) { // PBq1229b-6: not read is not 0 %
    const m0 = u.meter(el, 'k', 'x', none, 10).children
    assert.deepEqual([m0[1].children[0], m0[2].children[0], m0[3].children[0]], ['', '░'.repeat(10), '   –'])
  }
  assert.equal(u.meter(el, 'k', 'x', 66.6).children[3].children[0], ' 67%')
  assert.equal(u.meter(el, 'k', 'x', 70).children[1].color, 'yellow')
  assert.equal(u.meter(el, 'k', 'x', 70).children[1].children[0].length, 14) // default width 20
})

test('heading and spacer', () => {
  assert.deepEqual(u.heading(el, 'h', 'Title'), { t: 'Text', key: 'h', bold: true, color: 'magenta', children: ['Title'] })
  assert.deepEqual(u.spacer(el, 's'), { t: 'Text', key: 's', children: [' '] })
})

test('shortModel: family, major, minor; dates are not minors', () => {
  assert.equal(u.shortModel('claude-sonnet-4-5-20250929'), 'sonnet 4.5')
  assert.equal(u.shortModel('claude-opus-4-1'), 'opus 4.1')
  assert.equal(u.shortModel('claude-opus-4'), 'opus 4')
  assert.equal(u.shortModel('claude-haiku-5-5'), 'haiku 5.5')
  assert.equal(u.shortModel('Fable 5.2'), 'fable 5.2')
  assert.equal(u.shortModel('SONNET'), 'sonnet')
  assert.equal(u.shortModel('some-other-model-name'), 'some-other-m')
  assert.equal(u.shortModel(undefined), '')
  assert.equal(u.shortModel(null), '')
})

test('basename: last segment, trailing slashes ignored', () => {
  assert.equal(u.basename('/a/b/c'), 'c')
  assert.equal(u.basename('/a/b/c///'), 'c')
  assert.equal(u.basename('c'), 'c')
  assert.equal(u.basename('/'), '')
  assert.equal(u.basename(undefined), '')
})

test('firstLine: skips fences, rules and empty lines; strips Markdown markers', () => {
  assert.equal(u.firstLine(''), '')
  assert.equal(u.firstLine(undefined), '')
  assert.equal(u.firstLine('# Title'), 'Title')
  assert.equal(u.firstLine('  plain \t'), 'plain')
  assert.equal(u.firstLine('###### Six'), 'Six')
  assert.equal(u.firstLine('> quoted'), 'quoted')
  assert.equal(u.firstLine('- [ ] todo item'), 'todo item')
  assert.equal(u.firstLine('* [x] done item'), 'done item')
  assert.equal(u.firstLine('+ plus'), 'plus')
  assert.equal(u.firstLine('12. numbered'), 'numbered')
  assert.equal(u.firstLine('3) paren'), 'paren')
  assert.equal(u.firstLine('see [the docs](http://x/y) and ![img](a.png)'), 'see the docs and img')
  assert.equal(u.firstLine('**bold** _it_ `code` ~~gone~~'), 'bold it code gone')
  assert.equal(u.firstLine('a   b\t c'), 'a b c')
  assert.equal(u.firstLine('```\nhidden\n```\nshown'), 'shown')
  assert.equal(u.firstLine('~~~\nhidden\n~~~\nshown'), 'shown')
  assert.equal(u.firstLine('   ```js\nhidden\n   ```\nshown'), 'shown')
  assert.equal(u.firstLine('---\n===\n___\n|:-|\n- - -\nreal'), 'real')
  assert.equal(u.firstLine('\n\n   \nreal'), 'real')
  assert.equal(u.firstLine('```\nnever closed'), '')
  assert.equal(u.firstLine('x'.repeat(95)), 'x'.repeat(89) + '…')
  assert.equal(u.firstLine('x'.repeat(90)), 'x'.repeat(90))
  assert.equal(u.firstLine('x'.repeat(20), 10), 'x'.repeat(9) + '…')
})

test('clock: local HH:MM with zero padding', () => {
  assert.equal(u.clock(new Date(2026, 0, 2, 3, 4).getTime()), '03:04')
  assert.equal(u.clock(new Date(2026, 0, 2, 23, 59).getTime()), '23:59')
  assert.equal(u.clock(new Date(2026, 0, 2, 10, 10).getTime()), '10:10')
})

test('limitPercent: a window that has ended is not known until the next answer', () => {
  const now = Date.parse('2026-12-29T12:00:00Z'), at = (resetsAt) => u.limitPercent({ percentUsed: 92, resetsAt }, now)
  assert.equal(at('2026-12-29T12:00:01Z'), 92)
  assert.equal(at('2026-12-29T12:00:00Z'), undefined)
  assert.equal(at('2026-12-28T12:00:00+01:00'), undefined)
  assert.equal(at(undefined), 92); assert.equal(at('no time'), 92)
  assert.equal(u.limitPercent({ percentUsed: 92, resetsAt: '2000-01-01T00:00:00Z' }), undefined)
})

test('printable: sequences go as a whole, what is left of control characters goes too, other values stay', () => {
  const E = '\x1b'
  for (const [text, want] of [
    [`a${E}b`, 'ab'], [`end${E}`, 'end'], [`${E}[3`, '[3'], // no whole sequence: only the ESC itself goes
    [`${E}[1;38;5;141mx${E}[m`, 'x'], [`${E}[?25lx${E}[2 q`, 'x'], [`x${E}(B${E}[m`, 'x'], // tput sgr0
    [`${E}]0;title\x07x`, 'x'], [`${E}]8;;u${E}\\x`, 'x'], ['a\tb\r\nc', 'a\tb\r\nc'], ['\x00\x08\x0b\x0c\x0e\x1f\x7f\x80\x9f', ''], ['ä – \u00a0☑', 'ä – \u00a0☑'],
  ]) assert.equal(u.printable(text), want, JSON.stringify(text))
  const f = () => {}
  assert.deepEqual([u.printable(f), u.printable(3), u.printable(undefined), u.printable(null)], [f, 3, undefined, null])
})

test('printable: rarer sequences leave nothing to read, a string without an end takes its line at most', () => {
  const E = '\x1b', ST = E + '\\'
  for (const [text, want] of [
    [`${E}7x${E}8`, 'x'], [`${E}=x${E}>`, 'x'], [`${E}cx${E}M`, 'x'], [`x${E}(By`, 'xy'],
    ...['P', '_', '^', 'X', ']'].flatMap((c) => [[`a${E}${c}1;2 body${ST}b`, 'ab'], [`a${E}${c}1;2 body\x07b`, 'ab']]), // DCS, APC, PM, SOS, OSC
    ...['\x90', '\x9f', '\x9e', '\x98', '\x9d'].map((c) => [`a${c}1;2 body\x9cb`, 'ab']), // the same in one character
    ['\x9b31mred\x9b0m', 'red'], ['\x9b?25lx', 'x'], ['a\x9b1;3\nb', 'a1;3\nb'],
    [`a${E}]0;title\nnext line\x07 end`, 'a\nnext line end'], [`a${E}]0;title\r\nnext`, 'a\r\nnext'], [`a${E}Pbody`, 'a'],
    ['a \x9bend', 'a end'], ['a\x9f text\nb', 'a text\nb'], ['\x98a\x9d b\x90c\x9e', 'a bc'], // no whole sequence in one character: the text stays
    [`a${E}]0;title${E}[31mb`, 'ab'], [`a${E}]0;title\x9b31mb`, 'ab'], // the next sequence ends it
    ['7 and 31m, P1 ]0; [31m', '7 and 31m, P1 ]0; [31m'],
  ]) assert.equal(u.printable(text), want, JSON.stringify(text))
})

test('cleaning: wraps every constructor docs/modules.md names, and no other', () => {
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'modules.md'), 'utf8')
  const names = [...docs.match(/`el` holds the pane's\s+constructors: ([^.]+)\./)[1].matchAll(/`(\w+)`/g)].map((m) => m[1])
  assert.ok(names.length >= 8, names.join())
  const el = u.cleaning(new Proxy({}, { get: () => (p) => p }))
  assert.deepEqual(Object.keys(el).sort(), names.sort())
  for (const name of names) assert.deepEqual(el[name]({ label: '\x1b[1mx', children: ['\x07y'] }), { label: 'x', children: ['y'] }, name)
})

test('PBq1229b-20: UTF-8 read as Latin-1 keeps its text: a later byte of a character opens no sequence', () => {
  const wrong = (text) => Buffer.from(text).toString('latin1'), read = (text) => u.printable(wrong(text))
  const only = (text) => wrong(text).replace(/[\x80-\x9f]/g, '') // what CONTROL alone leaves
  for (const text of ['Straße, dann Übung', 'Wort” dann Übung', '‘a’ dann Übung', '😝 dann Übung', '🎐 dann Übung', 'Ûber', 'Û1;31m', 'Đ dann Übung', '😛a']) assert.equal(read(text), only(text), text) // second, third, fourth byte
  assert.equal(u.printable(wrong('Straße, ') + '\x9fsecret\x9c' + wrong('dann Übung')), only('Straße, dann Übung')) // a real one in it goes
  assert.equal(u.printable('a\x9dtitle\x9cb'), 'ab'); assert.equal(u.printable('\xc3\x9f\x9b31mx'), '\xc3x') // a sequence after a whole character
})

test('PBq1229b-24: every kind of character opens nothing with its later bytes', () => {
  const wrong = (text) => Buffer.from(text).toString('latin1')
  for (const c of ['ў', 'ߟ', 'អ', '🤠']) { // two bytes from U+03C0 on, to the last lead byte; the second byte of three and of four
    const text = wrong(c + ' dann Übung'); assert.equal(u.printable(text), text.replace(/[\x80-\x9f]/g, ''), c)
  }
})

test('PBq1229b-24: a title that was decoded wrongly goes whole', () => {
  const wrong = (text) => Buffer.from(text).toString('latin1')
  for (const title of ['Straße 1', 'Übung', 'Wort” 2', 'x 😝 y', 'ў អ 🤠', 'Ü']) for (const open of ['\x1b]', '\x1bP', '\x1bk', '\x9d', '\x90']) for (const end of ['\x1b\\', '\x07', '\x9c']) {
    assert.equal(u.printable(`a${open}0;${wrong(title)}${end}b`), 'ab', JSON.stringify([title, open, end]))
  }
})

test('PBq1229b-24: what ended a string before still ends it', () => {
  for (const open of ['\x1b]', '\x9d']) {
    assert.equal(u.printable(`a${open}0;title\x9c rest\x07`), 'a rest')
    assert.equal(u.printable(`a${open}0;Gruß\x9c rest`), 'a rest', 'decoded well, with an end of one character') // reads like one character of two bytes; no other end follows
  }
  const long = Buffer.from('ä'.repeat(5000)).toString('latin1')
  assert.equal(u.printable(`a\x1b]0;${long}\nb`), 'a\nb'); assert.equal(u.printable(`a\x9d${long}\nb`), `a${long}\nb`) // no end: the line at most, and at once
})

test('PBq1229b-20: an end on its own and a screen title leave nothing', () => {
  const E = '\x1b', ST = E + '\\'
  for (const [text, want] of [
    [`a ${ST} b`, 'a  b'], [`a${E}Ptmux;${E}[31mx${ST}b`, 'axb'], // a string that another sequence cut short
    [`a${E}kvim file${ST}b`, 'ab'], [`a${E}kvim\x07b`, 'ab'], [`a${E}kvim\nnext`, 'a\nnext'], [`a${E}kvim\r\nnext`, 'a\r\nnext'],
    ['C:\\dir k\\ \\', 'C:\\dir k\\ \\'],
  ]) assert.equal(u.printable(text), want, JSON.stringify(text))
})
