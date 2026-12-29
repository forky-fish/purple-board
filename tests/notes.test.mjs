// hooks/modules/notes.js: parsing, paths and the keyboard/mouse actions on a fake context (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { default: notes, slug, notePath, parse, format } = await import(path.join(ROOT, 'hooks', 'modules', 'notes.js'))
const el = Object.fromEntries(['Box', 'Text', 'Button', 'Input'].map((k) => [k, (p) => ({ t: k, ...p })]))

function setup(files = {}, root = '/home/u/proj') {
  const live = {}
  const ctx = {
    dir: '/D', root, files: { ...files }, invalidated: 0,
    live: (id) => (live[id] ??= {}),
    invalidate: () => { ctx.invalidated++ },
    readFile: async (p) => { if (!(p in ctx.files)) throw new Error('ENOENT'); return ctx.files[p] },
    writeFile: async (p, text) => { ctx.files[p] = text },
  }
  const draw = () => notes.render(ctx, el)
  const flat = (n, out = []) => { out.push(n); for (const c of n.children ?? []) if (c && typeof c === 'object') flat(c, out); return out }
  const find = (key) => draw().flatMap((n) => flat(n)).filter((n) => n.key === key)
  const rows = () => draw().filter((n) => n.key?.startsWith('n-'))
  return { ctx, draw, find, rows, d: () => ctx.live('notes') }
}
const P = '/D/notes/projects/home-u-proj-2eccfc35.md', G = '/D/notes/global.md'

test('slug: non-alphanumerics collapse to one dash, ends trimmed, last 80 characters, never empty', () => {
  assert.equal(slug('/home/u/proj'), 'home-u-proj')
  assert.equal(slug('a  //  b'), 'a-b')
  assert.equal(slug('--x--'), 'x')
  assert.equal(slug('/'), 'root')
  assert.equal(slug(''), 'root')
  assert.equal(slug('a'.repeat(100)), 'a'.repeat(80))
  assert.equal(slug('b' + 'a'.repeat(80)), 'a'.repeat(80))
  assert.equal(slug(42), '42')
})

test('notePath: global file or per-project file', () => {
  const ctx = { dir: '/D', root: '/home/u/proj' }
  assert.equal(notePath(ctx, 'global'), '/D/notes/global.md')
  assert.equal(notePath(ctx, 'project'), '/D/notes/projects/home-u-proj-2eccfc35.md')
})

test('parse and format: task lines carry text, other lines stay untouched, final newline handled', () => {
  const lines = parse('# Title\n- [ ] open\n- [x] done\n- [X] done2\n-[ ] bad\n- [ ]no space\n\ntext\n')
  assert.deepEqual(lines, [
    { raw: '# Title' }, { raw: '- [ ] open', done: false, text: 'open' }, { raw: '- [x] done', done: true, text: 'done' },
    { raw: '- [X] done2', done: true, text: 'done2' }, { raw: '-[ ] bad' }, { raw: '- [ ]no space' }, { raw: '' }, { raw: 'text' },
  ])
  assert.deepEqual(parse(''), [])
  assert.deepEqual(parse('a\n\n\n').map((l) => l.raw), ['a', '', ''])
  assert.equal(format(parse('# T\n- [ ] a\n')), '# T\n- [ ] a\n')
  assert.equal(format([]), '\n')
})

test('load: reads both scopes, a missing file is an empty list', async () => {
  const s = setup({ [P]: '- [ ] p1\n', [G]: '- [x] g1\n' })
  await notes.load(s.ctx)
  assert.deepEqual(s.d().project.map((l) => l.text), ['p1'])
  assert.deepEqual(s.d().global.map((l) => l.text), ['g1'])
  const t = setup({ [P]: '- [ ] p1\n' })
  await notes.load(t.ctx)
  assert.deepEqual(t.d().global, [])
})

test('render: empty lists say so; headings; rows with cursor, marks and strike', async () => {
  const s = setup()
  await notes.load(s.ctx)
  const empty = s.draw()
  assert.deepEqual(empty.filter((n) => n.key?.startsWith('none-')).map((n) => [n.key, n.children[0], n.dimColor]), [['none-project', 'no notes', true], ['none-global', 'no notes', true]])
  assert.deepEqual(empty.filter((n) => n.key?.startsWith('h-')).map((n) => n.children[0]), ['This project', 'Global'])
  const t = setup({ [P]: '- [ ] one\n- [x] two\n', [G]: '- [ ] three\n' })
  await notes.load(t.ctx)
  const rows = t.rows()
  assert.deepEqual(rows.map((r) => r.key), ['n-project-0', 'n-project-1', 'n-global-0'])
  const part = (r, key) => r.children.find((c) => c.key === key)
  assert.equal(part(rows[0], 'cur').children[0], '▸')
  assert.equal(part(rows[1], 'cur').children[0], ' ')
  assert.equal(part(rows[0], 'text').inverse, true)
  assert.equal(part(rows[1], 'text').inverse, false)
  assert.equal(part(rows[0], 'done').label, '☐')
  assert.equal(part(rows[1], 'done').label, '☑')
  assert.equal(part(rows[1], 'text').strikethrough, true)
  assert.equal(part(rows[1], 'text').dimColor, true)
  assert.equal(part(rows[0], 'text').dimColor, false)
  assert.equal(part(rows[0], 'del').label, '[✕]')
  assert.deepEqual(part(rows[0], 'del').hover, { color: 'red' })
})

test('render: at most 30 notes per list, the rest is counted', async () => {
  const many = Array.from({ length: 33 }, (_, i) => `- [ ] n${i}`).join('\n') + '\n'
  const s = setup({ [P]: many })
  await notes.load(s.ctx)
  assert.equal(s.rows().length, 30)
  assert.equal(s.draw().find((n) => n.key === 'more-project').children[0], '… 3 more')
  assert.equal(s.draw().find((n) => n.key === 'more-global'), undefined)
  const exact = setup({ [P]: many.split('\n').slice(0, 30).join('\n') + '\n' })
  await notes.load(exact.ctx)
  assert.equal(exact.draw().find((n) => n.key === 'more-project'), undefined)
})

test('keys: cursor moves within the list, clamps, and clears the delete confirmation', async () => {
  const s = setup({ [P]: '- [ ] a\n- [ ] b\n', [G]: '- [ ] c\n' })
  await notes.load(s.ctx)
  const press = (k) => s.find('k-' + k)[0].onPress()
  press('j'); assert.equal(s.d().cursor, 1)
  press('j'); press('j'); press('j'); assert.equal(s.d().cursor, 2)
  press('k'); assert.equal(s.d().cursor, 1)
  press('k'); press('k'); press('k'); assert.equal(s.d().cursor, 0)
  press('d'); assert.equal(s.d().confirm, true)
  press('j'); assert.equal(s.d().confirm, false)
  press('d'); press('k'); assert.equal(s.d().confirm, false)
  press('d'); press('a'); assert.equal(s.d().confirm, false)
  assert.equal(s.d().adding, true)
  const before = s.ctx.invalidated
  press('j'); assert.ok(s.ctx.invalidated > before)
})

test('keys: labels, scope switch, delete needs two presses', async () => {
  const s = setup({ [P]: '- [ ] a\n- [ ] b\n' })
  await notes.load(s.ctx)
  assert.deepEqual(s.find('k-a').map((b) => [b.label, b.hotkey, b.dimColor, b.plain]), [['+ add (a)', 'a', false, true]])
  assert.equal(s.find('k-p')[0].label, 'to: project (p)')
  assert.equal(s.find('k-p')[0].dimColor, true)
  s.find('k-p')[0].onPress()
  assert.equal(s.find('k-p')[0].label, 'to: global (p)')
  s.find('k-p')[0].onPress()
  assert.equal(s.d().scope, 'project')
  assert.equal(s.find('k-d')[0].label, 'd del')
  assert.equal(s.find('k-d')[0].dimColor, true)
  s.find('k-d')[0].onPress()
  assert.equal(s.find('k-d')[0].label, 'd again to delete')
  assert.equal(s.find('k-d')[0].dimColor, false)
  assert.equal(s.ctx.files[P], '- [ ] a\n- [ ] b\n')
  await s.find('k-d')[0].onPress()
  assert.equal(s.ctx.files[P], '- [ ] b\n')
  assert.equal(s.d().confirm, false)
  assert.equal(s.find('k-d')[0].label, 'd del')
})

test('toggle (key and mouse), delete (mouse) and move', async () => {
  const s = setup({ [P]: '# keep\n- [ ] a\n- [x] b\n', [G]: '- [ ] g\n' })
  await notes.load(s.ctx)
  await s.find('k-t')[0].onPress()
  assert.equal(s.ctx.files[P], '# keep\n- [x] a\n- [x] b\n')
  await s.find('done')[1].onPress()
  assert.equal(s.ctx.files[P], '# keep\n- [x] a\n- [ ] b\n')
  await s.find('del')[0].onPress()
  assert.equal(s.ctx.files[P], '# keep\n- [ ] b\n')
  await s.find('k-m')[0].onPress() // cursor on "b": moves to global, keeps its state
  assert.equal(s.ctx.files[P], '# keep\n')
  assert.equal(s.ctx.files[G], '- [ ] g\n- [ ] b\n')
  s.d().cursor = 0
  await notes.load(s.ctx)
  await s.find('k-m')[0].onPress() // "g" is global: moves to the project list
  assert.match(s.ctx.files[P], /- \[ \] g\n$/)
  const done = setup({ [P]: '- [x] d\n' })
  await notes.load(done.ctx)
  await done.find('k-m')[0].onPress()
  assert.equal(done.ctx.files[G], '- [x] d\n')
})

test('actions change a line only while it still holds what was shown', async () => {
  const s = setup({ [P]: '- [ ] a\n' })
  await notes.load(s.ctx)
  const toggle = s.find('done')[0].onPress, del = s.find('del')[0].onPress
  s.ctx.files[P] = '- [ ] changed\n'
  await toggle()
  assert.equal(s.ctx.files[P], '- [ ] changed\n')
  await del()
  assert.equal(s.ctx.files[P], '- [ ] changed\n')
  s.ctx.files[P] = ''
  await toggle()
  assert.equal(s.ctx.files[P], '\n')
})

test('keys on an empty list do nothing', async () => {
  const s = setup()
  await notes.load(s.ctx)
  for (const k of ['t', 'd', 'm']) await s.find('k-' + k)[0].onPress()
  assert.deepEqual(s.ctx.files, {})
  assert.equal(s.d().confirm ?? false, false)
})

test('add: the input saves a cleaned note to the chosen scope; empty cancels', async () => {
  const s = setup({ [G]: '- [ ] old\n' })
  await notes.load(s.ctx)
  assert.equal(s.find('input-0').length, 0)
  s.find('k-a')[0].onPress()
  const input = () => s.draw().find((n) => n.t === 'Input')
  assert.equal(input().key, 'input-0')
  assert.equal(input().label, 'project: ')
  assert.equal(input().autoFocus, true)
  assert.equal(input().submitLabel, 'add')
  await input().onSubmit('  hello \n  world  ')
  assert.equal(s.ctx.files[P], '- [ ] hello world\n')
  assert.equal(s.d().adding, false)
  assert.equal(s.d().draft, 1)
  s.find('k-p')[0].onPress()
  s.find('k-a')[0].onPress()
  assert.equal(input().key, 'input-1')
  assert.equal(input().label, 'global: ')
  await input().onSubmit('second')
  assert.equal(s.ctx.files[G], '- [ ] old\n- [ ] second\n')
  s.find('k-a')[0].onPress()
  const before = s.ctx.invalidated
  assert.equal(await input().onSubmit('   '), undefined)
  assert.equal(s.d().adding, false)
  assert.equal(s.d().draft, 3)
  assert.ok(s.ctx.invalidated > before)
  assert.equal(s.ctx.files[G], '- [ ] old\n- [ ] second\n')
})

test('render: a cursor past the end is pulled back onto the last note', async () => {
  for (const [cursor, expected] of [[2, 1], [9, 1], [1, 1]]) {
    const s = setup({ [P]: '- [ ] a\n- [ ] b\n' })
    await notes.load(s.ctx)
    s.d().cursor = cursor
    s.draw()
    assert.equal(s.d().cursor, expected)
  }
})

test('render: mouse buttons are plain; dimming needs done and not under the cursor; "more" line is dim and keeps numbering', async () => {
  const s = setup({ [P]: '- [ ] one\n- [x] two\n', [G]: '- [ ] three\n- [x] four\n' })
  await notes.load(s.ctx)
  for (const key of ['done', 'del']) assert.ok(s.find(key).every((b) => b.plain === true))
  const dims = () => s.rows().map((r) => r.children.find((c) => c.key === 'text').dimColor)
  assert.deepEqual(dims(), [false, true, false, true])
  s.d().cursor = 1 // done and under the cursor
  assert.deepEqual(dims(), [false, false, false, true])

  const many = Array.from({ length: 31 }, (_, i) => `- [ ] n${i}`).join('\n') + '\n'
  const t = setup({ [P]: many, [G]: '- [ ] g\n' })
  await notes.load(t.ctx)
  assert.equal(t.draw().find((n) => n.key === 'more-project').dimColor, true)
  t.d().cursor = 31 // 30 shown, one hidden: the global note is number 31
  const global = t.rows().find((r) => r.key === 'n-global-0')
  assert.equal(global.children.find((c) => c.key === 'cur').children[0], '▸')
  assert.equal(t.rows().filter((r) => r.children.find((c) => c.key === 'cur').children[0] === '▸').length, 1)
})
