// PB-4: the Git tab never picks a nested repository by itself, and git runs there without helpers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT, tmp } from './helpers.mjs'

const { default: gitModule } = await import(path.join(ROOT, 'hooks', 'modules', 'git.js'))
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function fixture() {
  const root = tmp('sdock-root-')            // not a repository
  const nested = path.join(root, 'vendor', 'pkg')
  fs.mkdirSync(nested, { recursive: true })
  const g = (...a) => spawnSync('git', ['-C', nested, ...a], { env })
  g('init', '-q'); g('commit', '-q', '--allow-empty', '-m', 'x', '--author=t <t@t>', '-c', 'user.name=t')
  const marker = path.join(root, 'HELPER-RAN')
  const helper = path.join(root, 'helper.sh')
  fs.writeFileSync(helper, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 })
  g('config', 'core.fsmonitor', helper)
  fs.rmSync(marker, { force: true })
  const calls = []
  const store = {}, live = {}
  const ctx = {
    root, state: {},
    data: (id, make) => (store[id] ||= make()),
    live: (id) => (live[id] ||= {}),
    readFile: async (f) => fs.readFileSync(f, 'utf8'),
    gitConfigCount: async () => undefined,
    run: async (argv, _t, cwd = root, extra) => {
      calls.push({ argv, cwd })
      const r = spawnSync(argv[0], argv.slice(1), { cwd, env: { ...env, ...extra }, encoding: 'utf8' })
      return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
    },
  }
  return { root, nested, marker, calls, ctx, store }
}

test('non-repo root with a nested .git: no git call in it until chosen', async () => {
  const f = fixture()
  await gitModule.load(f.ctx)
  assert.ok(!f.calls.some((c) => c.argv[0] === 'git' && c.cwd === f.nested), 'no git in the nested repository')
  assert.equal(fs.existsSync(f.marker), false)
  assert.equal(f.ctx.live('git').cwd, '')
  fs.rmSync(f.root, { recursive: true, force: true })
})

test('after choosing, git runs there with the helper options and the helper does not run', async () => {
  const f = fixture()
  await gitModule.load(f.ctx)
  f.store.git.repo = f.nested
  await gitModule.load(f.ctx)
  const gits = f.calls.filter((c) => c.argv[0] === 'git' && c.cwd === f.nested)
  assert.ok(gits.length > 0, 'git ran in the chosen repository')
  for (const c of gits) assert.deepEqual(c.argv.slice(1, 7), ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false'])
  assert.equal(fs.existsSync(f.marker), false, 'fsmonitor helper did not run')
  assert.ok(f.ctx.live('git').data.status, 'status loaded')
  fs.rmSync(f.root, { recursive: true, force: true })
})
