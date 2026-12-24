// hooks/modules/file.js: the failure paths of the confinement and the rendered texts (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { fileModule } = await import(path.join(ROOT, 'hooks', 'modules', 'file.js'))
const el = Object.fromEntries(['Text', 'Markdown'].map((k) => [k, (p) => ({ t: k, ...p })]))
const fake = ({ files = {}, run } = {}) => {
  const live = {}
  return { root: '/r', live: (id) => (live[id] ??= {}), readFile: async (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] }, run: run ?? (async (argv) => ({ exitCode: 0, stdout: argv.at(-1) + '\n' })) }
}

test('confined: a throwing realpath refuses; a later successful load clears the refusal', async () => {
  const mod = fileModule({ id: 'f', title: 'F', file: 'a.md', confine: true })
  const bad = fake({ files: { '/r/a.md': 'text' }, run: async () => { throw new Error('no realpath') } })
  await mod.load(bad)
  assert.deepEqual([bad.live('f').text, bad.live('f').refused], ['', true])
  const ctx = fake({ files: { '/r/a.md': 'text' } })
  ctx.live('f').refused = true
  await mod.load(ctx)
  assert.deepEqual([ctx.live('f').text, ctx.live('f').refused], ['text', false])
})

test('confined: the realpath of the file must be inside the real folder (same prefix is not inside)', async () => {
  const mod = fileModule({ id: 'f', title: 'F', file: 'a.md', confine: true })
  const files = { '/r/a.md': 'text' }
  const answer = (root, target) => fake({ files, run: async (argv) => ({ exitCode: 0, stdout: (argv.at(-1) === '/r' ? root : target) + '\n' }) })
  for (const [root, target, ok] of [['/real/r', '/real/r/a.md', true], ['/real/r', '/real/r', true], ['/real/r', '/real/rx/a.md', false], ['/real/r/', '/real/r/a.md', true], ['/real/r', '/elsewhere/a.md', false]]) {
    const ctx = answer(root, target)
    await mod.load(ctx)
    assert.equal(ctx.live('f').refused, !ok, root + ' ' + target)
  }
  for (const stdout of ['', '  \n']) {
    const ctx = fake({ files, run: async () => ({ exitCode: 0, stdout }) })
    await mod.load(ctx)
    assert.equal(ctx.live('f').refused, true)
  }
  const calls = []
  const ctx = fake({ files, run: async (argv, t) => { calls.push([argv, t]); return { exitCode: 0, stdout: '/r\n' } } })
  await mod.load(ctx)
  assert.deepEqual(calls.map((c) => c[0]), [['realpath', '-e', '--', '/r'], ['realpath', '-e', '--', '/r/a.md']])
  assert.ok(calls.every((c) => c[1] === 5000))
})

test('confined: lexical escapes are refused before any process runs; a sibling folder with the same prefix too', async () => {
  for (const file of ['../r2/a.md', '../a.md', '/r2/a.md', 'x/../../a.md']) {
    let ran = false
    const ctx = fake({ files: { '/r2/a.md': 'T', '/a.md': 'T' }, run: async () => { ran = true; return { exitCode: 0, stdout: '/r\n' } } })
    const mod = fileModule({ id: 'f', title: 'F', file, confine: true })
    await mod.load(ctx)
    assert.equal(ctx.live('f').refused, true, file)
    assert.equal(ran, false, file)
  }
  const ctx = fake({ files: { '/r/./sub/../a.md': 'T' } })
  const ok = fileModule({ id: 'f', title: 'F', file: './sub/../a.md', confine: true })
  await ok.load(ctx)
  assert.equal(ctx.live('f').refused, false)
})

test('help text and rendered texts', async () => {
  assert.equal(fileModule({ id: 'card', title: 'Card', file: '.claude/dock.md' }).help.about, 'Renders .claude/dock.md from the project as Markdown (the session card the dock-card skill keeps current).')
  assert.equal(fileModule({ id: 'x', title: 'X', file: 'docs/x.md' }).help.about, 'Renders docs/x.md from the project as Markdown.')
  assert.deepEqual(fileModule({ id: 'x', title: 'X', file: 'a' }).help.keys, [])
  const mod = fileModule({ id: 'x', title: 'X', file: 'docs/x.md' })
  const ctx = fake({ files: { '/r/docs/x.md': '# T' } })
  await mod.load(ctx)
  const [p, md] = mod.render(ctx, el)
  assert.deepEqual([p.key, p.dimColor, p.children[0], md.key, md.text], ['path', true, 'docs/x.md', 'md', '# T'])
  const none = fake(); await mod.load(none)
  const [n] = mod.render(none, el)
  assert.deepEqual([n.key, n.dimColor, n.children[0]], ['none', true, 'No file at docs/x.md.'])
  const conf = fileModule({ id: 'c', title: 'C', file: '../x.md', confine: true }); const c = fake(); await conf.load(c)
  const [r] = conf.render(c, el)
  assert.deepEqual([r.key, r.dimColor, r.children[0]], ['refused', true, 'Refused: ../x.md is not a path inside the session folder.'])
})
