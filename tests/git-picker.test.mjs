// hooks/modules/git.js: repository discovery, the picker and the view buttons, on a scripted `run` (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { default: git } = await import(path.join(ROOT, 'hooks', 'modules', 'git.js'))
const el = Object.fromEntries(['Box', 'Text', 'Button'].map((k) => [k, (p) => ({ t: k, ...p })]))

function make({ top = null, find = '', files = {}, root = '/r', status = '## main' } = {}) {
  const calls = [], live = {}, store = {}
  const ctx = {
    root, calls, gitConfigCount: async () => undefined, invalidated: 0, refreshed: 0, resized: [], sized: false,
    data: (id, fresh) => (store[id] ??= fresh()), live: (id) => (live[id] ??= {}),
    invalidate: () => { ctx.invalidated++ }, refresh: async () => { ctx.refreshed++; await git.load(ctx) }, resize: async (s) => { ctx.resized.push(s) },
    readFile: async (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
    run: async (argv, _t, cwd = root) => {
      calls.push({ argv, cwd })
      if (argv[0] === 'find') return { exitCode: 0, stdout: find }
      const a = argv.slice(7)
      if (a[0] === 'config') return { exitCode: 0, stdout: 'command\0log.showsignature\0' } // no filter in any config
      if (a[0] === 'rev-parse') return top ? { exitCode: 0, stdout: top + '\n' + (root.startsWith(top + '/') ? root.slice(top.length + 1) + '/' : '') + '\n' } : { exitCode: 128, stdout: '' }
      if (a[0] === 'status') return { exitCode: 0, stdout: status }
      if (a[0] === 'log') return ctx.logFail ? { exitCode: 128, stdout: '' } : { exitCode: 0, stdout: ctx.logOut ?? '* abc1234 one\n* bcd2345 two' }
      return { exitCode: 0, stdout: '' }
    },
  }
  return ctx
}
const flat = (n, out = []) => { out.push(n); for (const c of n.children ?? []) if (c && typeof c === 'object') flat(c, out); return out }
const all = (ctx) => git.render(ctx, el).flatMap((n) => flat(n))
const find = (ctx, key) => all(ctx).find((n) => n.key === key)
const repos = (ctx) => ctx.live('git').repos.map((r) => [r.rel, r.branch, r.worktree])

test('discover: top repository first, others sorted, branches read from HEAD files, worktrees followed, strays dropped', async () => {
  const ctx = make({
    top: '/r',
    find: ['d 1700000000.5 /r/.git', 'd 5.5 /r/zeta/.git', 'd 6.5 /r/alpha/.git', 'f 7.0 /r/wt/.git', 'f 8.0 /r/wt2/.git', 'd 9.0 /r/stray/.git', 'd 9.0 /r/det/.git', 'f 8.5 /r/bad/.git', 'garbage line', 'x 1.0 /r/odd/.git', ''].join('\n'),
    files: {
      '/r/.git/HEAD': 'ref: refs/heads/main\n', '/r/zeta/.git/HEAD': 'ref: refs/heads/feat/x\n', '/r/alpha/.git/HEAD': 'ref: refs/heads/a\n',
      '/r/wt/.git': 'junk\ngitdir: /elsewhere/wt \n', '/elsewhere/wt/HEAD': 'ref: refs/heads/wt-branch\n',
      '/r/wt2/.git': 'gitdir:  ../gitdirs/wt2 \n', '/r/wt2/../gitdirs/wt2/HEAD': 'ref: refs/heads/rel\n',
      '/r/det/.git/HEAD': 'abcdef0123456789\n', '/r/bad/.git': 'no gitdir here',
    },
  })
  await git.load(ctx)
  assert.deepEqual(repos(ctx), [['.', 'main', false], ['alpha', 'a', false], ['det', 'detached abcdef0', false], ['wt', 'wt-branch', true], ['wt2', 'rel', true], ['zeta', 'feat/x', false]])
  assert.equal(ctx.live('git').fallback, '/r')
  assert.equal(ctx.live('git').repos[0].path, '/r')
  assert.ok(Math.abs(ctx.live('git').discoveredAt - Date.now()) < 5000)
})

test('discover: no top-level repository means no automatic choice; outside-root repositories are labelled', async () => {
  const none = make({ find: 'd 1.0 /r/sub/.git', files: { '/r/sub/.git/HEAD': 'ref: refs/heads/dev\n' } })
  await git.load(none)
  assert.deepEqual(repos(none), [['sub', 'dev', false]])
  assert.deepEqual([none.live('git').fallback, none.live('git').cwd], ['', ''])
  assert.ok(none.calls.every((c) => c.argv[0] === 'find' || c.argv[7] === 'rev-parse'), 'no git beyond rev-parse before a choice')
  assert.equal(find(none, 'choose').children[0], 'Repositories found below the session folder: press o to choose one. Git runs there only after you choose.')
  assert.equal(find(none, 'choose').dimColor, true)
  assert.equal(find(none, 'pick').label, '⎇ choose repository ▾')
  const outside = make({ top: '/r', root: '/r/sub', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' }, find: 'd 1.0 /r/sub/.git\nd 2.0 /r/sub/in/.git' })
  await git.load(outside)
  assert.deepEqual(outside.live('git').repos.map((r) => r.rel), ['r (outside root)'])
  const same = make({ top: '/r/sub', root: '/r/sub', files: { '/r/sub/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(same)
  assert.equal(same.live('git').repos[0].rel, '.')
  const thrown = make({ top: '/r', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  const original = thrown.run
  thrown.run = async (argv, t, c) => { if (argv[0] === 'find') throw new Error('find failed'); return original(argv, t, c) }
  await git.load(thrown)
  assert.deepEqual(repos(thrown), [['.', 'main', false]])
})

test('discover: at most 150 repositories; top one kept; first found wins a duplicate path', async () => {
  const lines = Array.from({ length: 160 }, (_, i) => `d ${i}.0 /r/r${String(i).padStart(3, '0')}/.git`)
  const files = Object.fromEntries(lines.map((l, i) => [`/r/r${String(i).padStart(3, '0')}/.git/HEAD`, 'ref: refs/heads/b\n']))
  const ctx = make({ top: '/r', find: lines.join('\n') + '\nf 1.0 /r/.git', files: { ...files, '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(ctx)
  assert.equal(ctx.live('git').repos.length, 150)
  assert.deepEqual(ctx.live('git').repos[0], { path: '/r', worktree: false, mtime: Infinity, branch: 'main', rel: '.' })
  assert.equal(ctx.live('git').repos[149].path, '/r/r148')
})

test('discovery is cached for 3 minutes, a rescan or a missing list forces it', async () => {
  const ctx = make({ top: '/r', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  const finds = () => ctx.calls.filter((c) => c.argv[0] === 'find').length
  const real = Date.now; let now = real()
  Date.now = () => now
  try {
    await git.load(ctx); assert.equal(finds(), 1)
    now += 3 * 60 * 1000; await git.load(ctx); assert.equal(finds(), 1) // exactly 3 minutes: still cached
    now += 1; await git.load(ctx); assert.equal(finds(), 2)
    now += 60 * 1000; await git.load(ctx); assert.equal(finds(), 2)
    ctx.live('git').rescan = true
    await git.load(ctx); assert.equal(finds(), 3); assert.equal(ctx.live('git').rescan, false)
    await git.load(ctx); assert.equal(finds(), 3)
    ctx.live('git').repos = undefined
    await git.load(ctx); assert.equal(finds(), 4)
    assert.equal(ctx.live('git').discoveredAt, now)
  } finally { Date.now = real }
})

test('picker: toggle, label with branch and worktree mark, current marker, dimming, choosing', async () => {
  const ctx = make({ top: '/r', find: 'd 1.0 /r/a/.git\nf 2.0 /r/w/.git', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n', '/r/a/.git/HEAD': 'ref: refs/heads/dev\n', '/r/w/.git': 'gitdir: /g/w', '/g/w/HEAD': 'ref: refs/heads/wb\n' } })
  await git.load(ctx)
  const pick = () => find(ctx, 'pick')
  assert.deepEqual([pick().label, pick().hotkey, pick().plain], ['⎇ . · main ▾', 'o', true])
  assert.equal(all(ctx).filter((n) => n.key?.startsWith('repo-')).length, 0)
  pick().onPress()
  assert.deepEqual([ctx.live('git').picking, ctx.live('git').page, ctx.invalidated, pick().label], [true, 0, 1, '⎇ . · main ▴'])
  const items = all(ctx).filter((n) => n.key?.startsWith('repo-'))
  assert.deepEqual(items.map((n) => [n.key, n.label, n.dimColor, n.plain]), [['repo-/r', '▸ . · main', false, true], ['repo-/r/a', '  a · dev', true, true], ['repo-/r/w', '  w · wb · worktree', true, true]])
  assert.equal(find(ctx, 'repo-next'), undefined)
  await find(ctx, 'repo-/r/a').onPress()
  assert.deepEqual([ctx.data('git', () => ({})).repo, ctx.live('git').picking, ctx.refreshed, ctx.live('git').cwd], ['/r/a', false, 1, '/r/a'])
  assert.equal(pick().label, '⎇ a · dev ▾')
  pick().onPress(); pick().onPress()
  assert.equal(ctx.live('git').picking, false)
  assert.equal(all(ctx).filter((n) => n.key?.startsWith('repo-')).length, 0)
})

test('picker: pages of 15 with a next button that wraps around', async () => {
  const lines = Array.from({ length: 31 }, (_, i) => `d ${i}.0 /r/r${String(i).padStart(2, '0')}/.git`)
  const files = Object.fromEntries(lines.map((l, i) => [`/r/r${String(i).padStart(2, '0')}/.git/HEAD`, 'ref: refs/heads/b\n']))
  const ctx = make({ top: '/r', find: lines.join('\n'), files: { ...files, '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(ctx)
  find(ctx, 'pick').onPress()
  const keys = () => all(ctx).filter((n) => n.key?.startsWith('repo-') && n.key !== 'repo-next').map((n) => n.key.slice(5))
  assert.equal(keys().length, 15); assert.equal(keys()[0], '/r')
  const next = () => find(ctx, 'repo-next')
  assert.deepEqual([next().label, next().hotkey, next().plain, next().dimColor], ['  more… (1/3)', 'n', true, true])
  next().onPress(); assert.equal(ctx.live('git').page, 1)
  assert.equal(next().label, '  more… (2/3)'); assert.equal(keys()[0], '/r/r14'); assert.equal(keys().length, 15)
  next().onPress(); assert.equal(keys().length, 2); assert.equal(keys()[1], '/r/r30')
  assert.equal(next().label, '  more… (3/3)')
  next().onPress(); assert.equal(ctx.live('git').page, 0)
  find(ctx, 'pick').onPress(); find(ctx, 'pick').onPress()
  assert.equal(ctx.live('git').page, 0)
  const exact = make({ top: '/r', find: Array.from({ length: 14 }, (_, i) => `d ${i}.0 /r/e${i}/.git`).join('\n'), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n', ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`/r/e${i}/.git/HEAD`, 'ref: refs/heads/b\n'])) } })
  await git.load(exact)
  assert.equal(exact.live('git').repos.length, 15)
  find(exact, 'pick').onPress()
  assert.equal(find(exact, 'repo-next'), undefined)
})

test('view buttons: labels, hotkeys, dimming, switching; graph asks for room and gives it back', async () => {
  const ctx = make({ top: '/r', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(ctx)
  const buttons = () => ['status', 'graph', 'branches'].map((v) => find(ctx, 'view-' + v))
  assert.deepEqual(buttons().map((b) => [b.label, b.hotkey, b.plain, b.dimColor]), [['Status', 's', true, false], ['Graph', 'g', true, true], ['Branches', 'b', true, true]])
  assert.equal(find(ctx, 'views').columnGap, 2)
  ctx.logOut = '* abc1234 one\n* bcd2345 a rather longer second line of the graph'
  await find(ctx, 'view-graph').onPress()
  assert.equal(ctx.data('git', () => ({})).view, 'graph'); assert.equal(ctx.refreshed, 1)
  assert.deepEqual(buttons().map((b) => b.dimColor), [true, false, true])
  assert.deepEqual(ctx.resized, [{ columns: 54, rows: 10 }])
  assert.equal(ctx.sized, true)
  await find(ctx, 'view-status').onPress()
  assert.deepEqual(ctx.resized.at(-1), {}); assert.equal(ctx.sized, false)
  const count = ctx.resized.length
  await find(ctx, 'view-branches').onPress()
  assert.equal(ctx.resized.length, count) // nothing to give back
  assert.equal(ctx.data('git', () => ({})).view, 'branches')
  ctx.logOut = Array.from({ length: 100 }, () => '* abc1234 ' + 'x'.repeat(300)).join('\n')
  await find(ctx, 'view-graph').onPress()
  assert.deepEqual(ctx.resized.at(-1), { columns: 200, rows: 70 }) // both capped
})

test('graph without lines asks for nothing; rescan button; loading and view/data mismatch', async () => {
  const ctx = make({ top: '/r', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(ctx)
  ctx.logFail = true // not a repository: nothing to size
  await find(ctx, 'view-graph').onPress()
  assert.deepEqual(ctx.resized, []); assert.equal(ctx.sized, false)
  const rescan = find(ctx, 'rescan')
  assert.deepEqual([rescan.label, rescan.hotkey, rescan.plain, rescan.dimColor], ['rescan', 'f', true, true])
  const finds = () => ctx.calls.filter((c) => c.argv[0] === 'find').length
  const before = finds()
  rescan.onPress() // does not return its promise
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(finds(), before + 1) // the list is scanned again at once
  assert.equal(ctx.live('git').rescan, false) // consumed by the reload
  const fresh = make({ top: '/r' })
  assert.deepEqual([find(fresh, 'loading').children[0], find(fresh, 'loading').dimColor], ['loading…', true])
  const mismatch = make({ top: '/r', files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(mismatch)
  mismatch.data('git', () => ({})).view = 'graph'
  assert.ok(find(mismatch, 'loading'))
  mismatch.data('git', () => ({})).view = 'status'
  mismatch.live('git').data = null
  assert.ok(find(mismatch, 'loading'))
  assert.equal(find(fresh, 'pick'), undefined) // no repositories known yet: no picker
})
