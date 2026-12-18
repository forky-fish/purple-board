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

test('global config (not confined): absolute and .. paths still work', async () => {
  const { base, ctx } = setup()
  const mk = (file) => fileModule({ id: 'g', title: 'G', file })
  assert.equal(await text(mk(path.join(base, 'secret.md')), ctx), 'OUTSIDE')
  assert.equal(await text(mk('../secret.md'), ctx), 'OUTSIDE')
  fs.rmSync(base, { recursive: true, force: true })
})
