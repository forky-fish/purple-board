// PB-5: file tabs from a project's config stay inside the session folder; the global config is unchanged.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT, tmp } from './helpers.mjs'

const { fileModule } = await import(path.join(ROOT, 'hooks', 'modules', 'file.js'))

function setup() {
  const base = tmp('sdock-file-')
  const root = path.join(base, 'proj'); fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'docs', 'ok.md'), 'inside')
  fs.writeFileSync(path.join(base, 'secret.md'), 'OUTSIDE')
  fs.symlinkSync(path.join(base, 'secret.md'), path.join(root, 'link.md'))
  const live = {}
  const ctx = {
    root,
    live: (id) => (live[id] ||= {}),
    readFile: async (f) => fs.readFileSync(f, 'utf8'),
    run: async (argv) => { const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' }); return { exitCode: r.status, stdout: r.stdout || '' } },
  }
  return { base, root, ctx }
}
const text = async (mod, ctx) => { await mod.load(ctx); return ctx.live(mod.id).text }

test('project config: relative inside works; absolute, .. and symlink escapes are refused', async () => {
  const { base, root, ctx } = setup()
  const mk = (file) => fileModule({ id: 't', title: 'T', file, confine: true })
  assert.equal(await text(mk('docs/ok.md'), ctx), 'inside')
  assert.equal(await text(mk('docs/../docs/ok.md'), ctx), 'inside')
  for (const f of [path.join(base, 'secret.md'), '../secret.md', 'docs/../../secret.md', 'link.md']) {
    assert.equal(await text(mk(f), ctx), '', f)
    assert.equal(ctx.live('t').refused, true, f)
  }
  fs.rmSync(base, { recursive: true, force: true })
})

test('project config: the path that was checked is the one that is read, also with .. behind a link', async () => {
  const { base, root, ctx } = setup()
  fs.mkdirSync(path.join(base, 'deep')); fs.symlinkSync(path.join(base, 'deep'), path.join(root, 'l')) // for the system l/.. is outside
  const mk = (confine) => fileModule({ id: 'l', title: 'L', file: 'l/../secret.md', confine })
  assert.equal(await text(mk(true), ctx), ''); assert.equal(ctx.live('l').why, 'No file at l/../secret.md.')
  fs.writeFileSync(path.join(root, 'secret.md'), 'of the project')
  assert.equal(await text(mk(true), ctx), 'of the project')
  assert.equal(await text(mk(false), ctx), 'OUTSIDE') // a path of the person's own config is read as written
})

test('global config (not confined): absolute and .. paths still work', async () => {
  const { base, ctx } = setup()
  const mk = (file) => fileModule({ id: 'g', title: 'G', file })
  assert.equal(await text(mk(path.join(base, 'secret.md')), ctx), 'OUTSIDE')
  assert.equal(await text(mk('../secret.md'), ctx), 'OUTSIDE')
  fs.rmSync(base, { recursive: true, force: true })
})

test('a failing or unknown realpath refuses (macOS: run resolves on any exit code)', async () => {
  const { base, ctx } = setup()
  const mod = fileModule({ id: 'r', title: 'R', file: 'docs/ok.md', confine: true })
  for (const res of [{ exitCode: 1, stdout: '' }, { exitCode: 1, stdout: 'usage: realpath' }, { exitCode: 0, stdout: '' }]) {
    ctx.run = async () => res
    assert.equal(await text(mod, ctx), '', JSON.stringify(res))
    assert.equal(ctx.live('r').refused, true)
  }
  // one of the two lookups failing is enough to refuse
  let n = 0
  ctx.run = async (argv) => (n++ === 0 ? { exitCode: 0, stdout: ctx.root } : { exitCode: 1, stdout: '' })
  assert.equal(await text(mod, ctx), '')
  fs.rmSync(base, { recursive: true, force: true })
})

test('buildTabs: tabs from the project config are confined, tabs from the global config are not', async () => {
  const { buildTabs } = await import(path.join(ROOT, 'hooks', 'register.js'))
  const { base, ctx } = setup()
  const tabs = { tabs: [{ id: 'sec', title: 'Sec', file: '../secret.md' }] }
  const [fromProject] = buildTabs(null, tabs)
  assert.equal(await text(fromProject, ctx), '')
  assert.equal(ctx.live('sec').refused, true)
  const [fromGlobal] = buildTabs(tabs, null)
  assert.equal(await text(fromGlobal, ctx), 'OUTSIDE')
  fs.rmSync(base, { recursive: true, force: true })
})

test('PBq1229b-6: no file, not read, empty and refused are told apart', async () => {
  const { base, root, ctx } = setup()
  const el = Object.fromEntries(['Text', 'Markdown'].map((k) => [k, (p) => ({ t: k, ...p })]))
  const say = async (file, confine) => { const m = fileModule({ id: 's', title: 'S', file, confine }); await m.load(ctx); return m.render(ctx, el)[0].children[0] }
  fs.writeFileSync(path.join(root, 'empty.md'), '')
  fs.symlinkSync(base, path.join(root, 'out')); fs.symlinkSync(path.join(root, 'docs'), path.join(root, 'in'))
  const outside = (f) => `Refused: ${f} is not a path inside the session folder.`
  for (const confine of [false, true]) {
    assert.equal(await say('TODO.md', confine), 'No file at TODO.md.')
    assert.equal(await say('no/such/folder.md', confine), 'No file at no/such/folder.md.')
    assert.equal(await say('in/none.md', confine), 'No file at in/none.md.')
    assert.equal(await say('empty.md', confine), 'empty.md is empty.')
    assert.equal(await say('docs', confine), 'Not read: docs (EISDIR).')
  }
  assert.equal(await say('out/none.md', true), outside('out/none.md')) // missing, but through a link out of the folder
  assert.equal(await say('link.md', true), outside('link.md'))
  assert.equal(await say('../none.md', true), outside('../none.md'))
  const read = ctx.readFile
  ctx.readFile = async () => { throw new Error('$.fs.read failed: EACCES') }
  assert.equal(await say('docs/ok.md', true), 'Not read: docs/ok.md (EACCES).')
  ctx.readFile = read; assert.equal(await say('docs/ok.md', true), 'docs/ok.md') // read again
  ctx.run = async () => ({ exitCode: 1, stdout: '' })
  assert.equal(await say('docs/ok.md', true), 'Refused: docs/ok.md could not be checked (realpath -e gives no answer).')
  fs.rmSync(base, { recursive: true, force: true })
})
