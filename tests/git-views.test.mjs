// hooks/modules/git.js: parsing and rendering of the three views, discovery and the picker, on a scripted `run` (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { default: git, parseGraphLine } = await import(path.join(ROOT, 'hooks', 'modules', 'git.js'))
const el = Object.fromEntries(['Box', 'Text', 'Button'].map((k) => [k, (p) => ({ t: k, ...p })]))
const SAFE = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false']

// `answer(gitArgs, cwd, argv)` returns stdout, null for a failing command, or throws.
function make({ answer = () => null, files = {}, find = '', root = '/r', run } = {}) {
  const calls = [], live = {}, store = {}
  const ctx = {
    root, calls, gitConfigCount: async () => undefined, invalidated: 0, refreshed: 0, resized: [], sized: false,
    data: (id, fresh) => (store[id] ??= fresh()), live: (id) => (live[id] ??= {}),
    invalidate: () => { ctx.invalidated++ }, refresh: async () => { ctx.refreshed++; await git.load(ctx) }, resize: async (s) => { ctx.resized.push(s) },
    readFile: async (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
    run: run ?? (async (argv, timeout, cwd = root) => {
      calls.push({ argv, timeout, cwd })
      if (argv[0] === 'find') return { exitCode: 0, stdout: find }
      assert.deepEqual(argv.slice(0, 7), SAFE)
      if (argv.includes('--show-scope')) return { exitCode: 0, stdout: 'command\0log.showsignature\0' } // no filter in any config
      const out = answer(argv.slice(7), cwd, argv)
      return out === null ? { exitCode: 128, stdout: 'x', stderr: '' } : { exitCode: 0, stdout: out + '\n\n' }
    }),
  }
  return ctx
}
const flat = (n, out = []) => { out.push(n); for (const c of n.children ?? []) if (c && typeof c === 'object') flat(c, out); return out }
const all = (ctx) => git.render(ctx, el).flatMap((n) => flat(n))
const find = (ctx, key) => all(ctx).find((n) => n.key === key)
const text = (n) => n.children[0]

test('parseGraphLine: graph columns coloured by column, hash, refs, subject', () => {
  const a = parseGraphLine('* abc1234 (HEAD -> main, origin/main, tag: v1) Subject here')
  assert.deepEqual(a.graph, [{ text: '*', color: 'red' }, { text: ' ', color: undefined }])
  assert.deepEqual([a.hash, a.refs, a.subject], ['abc1234', ['HEAD -> main', 'origin/main', 'tag: v1'], 'Subject here'])
  const b = parseGraphLine('| * | abcdef0123456789abcdef0123456789abcdef01 merge things')
  assert.deepEqual(b.graph, [{ text: '|', color: 'red' }, { text: ' ', color: undefined }, { text: '*', color: 'green' }, { text: ' ', color: undefined }, { text: '|', color: 'yellow' }, { text: ' ', color: undefined }])
  assert.equal(b.hash.length, 40); assert.deepEqual(b.refs, []); assert.equal(b.subject, 'merge things')
  // neighbouring characters of one colour are joined; blanks and dots have no colour
  assert.deepEqual(parseGraphLine('|\\ 1234567 x').graph, [{ text: '|\\', color: 'red' }, { text: ' ', color: undefined }])
  assert.deepEqual(parseGraphLine('|/_. 1234567 x').graph, [{ text: '|/', color: 'red' }, { text: '_', color: 'green' }, { text: '. ', color: undefined }])
  const cycle = parseGraphLine('* * * * * * * * 1234567 deep').graph.filter((p) => p.color).map((p) => p.color)
  assert.deepEqual(cycle, ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'red', 'green'])
  const none = parseGraphLine('* not a hash line')
  assert.deepEqual([none.hash, none.refs, none.subject], ['', [], 'not a hash line'])
  assert.equal(parseGraphLine('* abcdef nothex-short').hash, '') // fewer than 7 hex digits
  assert.equal(parseGraphLine('* abcdef0').hash, 'abcdef0')
  assert.equal(parseGraphLine('* abcdef0 (a) x').subject, 'x')
  assert.deepEqual(parseGraphLine('* abcdef0 (a) ').refs, ['a'])
  assert.equal(parseGraphLine('* abcdef0 plain subject').subject, 'plain subject')
  assert.equal(parseGraphLine('* ABCDEF0 upper').hash, '') // git prints lower case
})

test('status view: parse of the porcelain header, counts, file colours, clean tree, more line', async () => {
  const porcelain = [
    '## main...origin/main [ahead 2, behind 3]', ' M a.js', 'M  b.js', '?? c.js', 'UU d.js', ' D e.js', 'MM f.js',
  ].join('\n')
  const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'status' ? porcelain : a[0] === 'stash' ? 's1\ns2' : null), files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  await git.load(ctx)
  assert.equal(ctx.live('git').cwd, '/r')
  const s = ctx.live('git').data.status
  assert.deepEqual([s.branch, s.upstream, s.ahead, s.behind, s.gone, s.files.length, s.stash], ['main', 'origin/main', 2, 3, false, 6, 2])
  const rows = git.render(ctx, el)
  const head = rows.find((n) => n.key === 'head').children
  assert.deepEqual([head[0].children[0], head[0].bold, head[0].color, head[1].children[0], head[1].dimColor, head[2].children[0], head[2].color], ['main', true, 'cyan', '→ origin/main', true, '↑2 ↓3', 'yellow'])
  assert.equal(find(ctx, 'counts').children[0], '6 changed files · 2 stash entries'); assert.equal(find(ctx, 'counts').dimColor, true)
  const colours = rows.filter((n) => n.key?.startsWith('f-')).map((n) => [n.children[0].children[0], n.children[0].color, n.children[1].children[0]])
  assert.deepEqual(colours, [[' M', 'yellow', 'a.js'], ['M ', 'green', 'b.js'], ['??', 'gray', 'c.js'], ['UU', 'red', 'd.js'], [' D', 'red', 'e.js'], ['MM', 'green', 'f.js']])
  assert.equal(find(ctx, 'clean'), undefined); assert.equal(find(ctx, 'more'), undefined)
})

test('status view: header variants and sync texts', async () => {
  const load = async (header, stash = '', extra = []) => {
    const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'status' ? [header, ...extra].join('\n') : a[0] === 'stash' ? stash : null), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n' } })
    await git.load(ctx)
    return ctx
  }
  const sync = (ctx) => find(ctx, 'head').children[2]
  let c = await load('## main')
  assert.deepEqual([c.live('git').data.status.upstream, sync(c).children[0], sync(c).color, find(c, 'counts').children[0], find(c, 'clean').children[0], find(c, 'clean').color], ['', 'no upstream', 'green', '0 changed files · 0 stash entries', 'working tree clean', 'green'])
  assert.equal(find(c, 'head').children[1].children[0], '')
  c = await load('## main...origin/main', 's1')
  assert.deepEqual([sync(c).children[0], sync(c).color, find(c, 'counts').children[0]], ['in sync', 'green', '0 changed files · 1 stash entry'])
  c = await load('## main...origin/main [gone]')
  assert.deepEqual([c.live('git').data.status.gone, sync(c).children[0]], [true, 'upstream gone'])
  c = await load('## main...origin/main [behind 4]')
  assert.deepEqual([sync(c).children[0], sync(c).color, c.live('git').data.status.ahead], ['↑0 ↓4', 'yellow', 0])
  c = await load('## main...origin/main [ahead 1]')
  assert.equal(sync(c).children[0], '↑1 ↓0')
  c = await load('## No commits yet on trunk')
  assert.equal(c.live('git').data.status.branch, 'trunk')
  c = await load('## HEAD (no branch)')
  assert.equal(c.live('git').data.status.branch, 'HEAD (no branch)')
  c = await load('## main', '', ['A  one.js'])
  assert.equal(find(c, 'counts').children[0], '1 changed file · 0 stash entries')
  const many = Array.from({ length: 45 }, (_, i) => ` M f${i}.js`)
  c = await load('## main', '', many)
  assert.equal(git.render(c, el).filter((n) => n.key?.startsWith('f-')).length, 40)
  assert.deepEqual([find(c, 'more').children[0], find(c, 'more').dimColor], ['… 5 more', true])
  const exact = await load('## main', '', many.slice(0, 40))
  assert.equal(find(exact, 'more'), undefined)
  // no status: in a repository it was not read; without one git finds no folder of its own either
  for (const [inside, key, words, dim] of [['.git', 'unread', /^status not read: /, undefined], [null, 'none', /^Not a git repository\.$/, true]]) {
    const fail = make({ answer: (a) => (a[0] !== 'rev-parse' ? null : a[1] === '--git-dir' ? inside : '/r'), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n' } })
    await git.load(fail)
    assert.match(find(fail, key).children[0], words); assert.equal(find(fail, key).dimColor, dim)
    assert.equal(find(fail, key === 'none' ? 'unread' : 'none'), undefined)
  }
})

test('status view: git runs with the safe options in the repository, with its timeouts', async () => {
  const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'status' ? '## main' : null), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n' } })
  await git.load(ctx)
  const status = ctx.calls.find((c) => c.argv[7] === 'status')
  assert.deepEqual(status.argv.slice(7), ['status', '--porcelain=v1', '-b', '--ignore-submodules=dirty'])
  assert.deepEqual([status.timeout, status.cwd], [8000, '/r'])
  assert.deepEqual(ctx.calls.find((c) => c.argv[7] === 'stash').argv.slice(7), ['stash', 'list'])
  const find_ = ctx.calls.find((c) => c.argv[0] === 'find')
  assert.deepEqual(find_.argv, ['find', '/r', '-maxdepth', '3', '-name', 'node_modules', '-prune', '-o', '-name', '.git', '-printf', '%y %T@ %p\n'])
  assert.equal(find_.timeout, 10000)
  const thrown = make({ run: async () => { throw new Error('boom') } })
  await git.load(thrown)
  assert.deepEqual(thrown.live('git').repos, [])
})

test('graph view: log arguments, colours of refs, arrows, commas, subjects', async () => {
  const lines = ['* abc1234 (HEAD -> main, origin/main, tag: v1, feature, origin/HEAD) Subject', '|\\  ', '| * def5678 other', '* 1234567']
  const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'log' ? lines.join('\n') : null), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n' } })
  ctx.data('git', () => ({ repo: '', view: 'status' })).view = 'graph'
  await git.load(ctx)
  assert.deepEqual(ctx.calls.find((c) => c.argv[7] === 'log').argv.slice(7), ['log', '--graph', '--all', '--decorate', '--oneline', '--color=never', '-n', '60'])
  assert.deepEqual(ctx.live('git').data.graph, lines)
  const rows = git.render(ctx, el).filter((n) => n.key?.startsWith('row-'))
  assert.equal(rows.length, 4)
  const kids = rows[0].children
  const by = (key) => kids.find((c) => c.key === key)
  assert.deepEqual([by('g0').color, by('g0').bold, by('g1').bold], ['red', true, false])
  assert.deepEqual([by('h').children[0], by('h').dimColor, by('ro').children[0], by('rx').children[0]], [' abc1234 ', true, '(', ') '])
  assert.deepEqual([by('r0').children[0], by('r0').color, by('r0').bold, by('rb0').children[0], by('rb0').color], ['HEAD → ', 'cyan', true, 'main', 'green'])
  assert.deepEqual([by('r1').children[0], by('r1').color, by('r1').bold], ['origin/main', 'red', true])
  assert.deepEqual([by('r2').children[0], by('r2').color, by('r2').bold], ['tag: v1', 'yellow', true])
  assert.deepEqual([by('r3').children[0], by('r3').color, by('r3').bold], ['feature', 'green', true])
  assert.deepEqual([by('r4').children[0], by('r4').color], ['origin/HEAD', 'red']) // only a leading HEAD is the current one
  assert.deepEqual([by('ro').dimColor, by('rx').dimColor], [true, true])
  assert.deepEqual(kids.filter((c) => c.key?.startsWith('rc')).map((c) => [c.key, c.children[0], c.dimColor]), [['rc0', ', ', true], ['rc1', ', ', true], ['rc2', ', ', true], ['rc3', ', ', true]])
  assert.equal(by('s').children[0], 'Subject')
  assert.equal(rows[0].flexDirection, 'row'); assert.equal(rows[0].key, 'row-0')
  assert.equal(rows[1].children.find((c) => c.key === 'h'), undefined)
  assert.equal(rows[1].children.find((c) => c.key === 's'), undefined)
  assert.equal(rows[3].children.find((c) => c.key === 's'), undefined)
  assert.equal(rows[3].children.find((c) => c.key === 'ro'), undefined)
  const detached = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'log' ? '* abc1234 (HEAD) x' : null), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n' } })
  detached.data('git', () => ({})).view = 'graph'
  await git.load(detached)
  const r0 = flat(git.render(detached, el).find((n) => n.key === 'row-0')).find((n) => n.key === 'r0')
  assert.deepEqual([r0.children[0], r0.color, r0.bold], ['HEAD', 'cyan', true])
  const fail = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : null), files: { '/r/.git/HEAD': 'ref: refs/heads/m\n' } })
  fail.data('git', () => ({})).view = 'graph'
  await git.load(fail)
  assert.deepEqual([find(fail, 'none').children[0], find(fail, 'none').dimColor], ['Not a git repository.', true])
})

test('branches view: rows, base detection, merged state, widths, texts', async () => {
  const now = Math.floor(Date.now() / 1000)
  const refs = [`*\x1fmain\x1f${now - 7200}\x1forigin/main\x1f`, ` \x1ffeature-with-a-very-long-name-that-exceeds-everything\x1f${now - 86400 * 3}\x1forigin/feature\x1f[ahead 2]`, ` \x1fold\x1f${now - 100000}\x1f\x1f`, ` \x1fsynced\x1f${now}\x1forigin/synced\x1f`].join('\n')
  const ctx = make({
    answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'for-each-ref' ? refs : a[0] === 'symbolic-ref' ? 'origin/main' : a[0] === 'branch' ? 'main\nold' : null),
    files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' },
  })
  ctx.data('git', () => ({})).view = 'branches'
  await git.load(ctx)
  const calls = ctx.calls.map((c) => c.argv.slice(7))
  assert.deepEqual(calls.find((a) => a[0] === 'for-each-ref'), ['for-each-ref', '--sort=-committerdate', '--format=%(HEAD)\x1f%(refname:short)\x1f%(committerdate:unix)\x1f%(upstream:short)\x1f%(upstream:track)', 'refs/heads'])
  assert.deepEqual(calls.find((a) => a[0] === 'symbolic-ref'), ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  assert.deepEqual(calls.find((a) => a[0] === 'branch'), ['branch', '--merged', 'main', '--format=%(refname:short)'])
  const b = ctx.live('git').data.branches
  assert.equal(b.base, 'main'); assert.deepEqual([...b.merged], ['main', 'old']); assert.equal(b.rows[1].track, 'ahead 2')
  assert.equal(b.rows[0].at, (now - 7200) * 1000); assert.deepEqual([b.rows[0].current, b.rows[1].current], [true, false])
  const out = git.render(ctx, el)
  assert.equal(find(ctx, 'base').children[0], 'merged into main · 4 local branches'); assert.equal(find(ctx, 'base').dimColor, true)
  const rows = out.filter((n) => n.key?.startsWith('b-'))
  assert.equal(rows.length, 4)
  const cell = (r, i) => rows[r].children[i]
  assert.deepEqual([cell(0, 0).children[0], cell(0, 0).color, cell(1, 0).children[0]], ['*', 'cyan', ' '])
  assert.deepEqual([cell(0, 1).children[0], cell(0, 1).bold, cell(1, 1).bold], ['main'.padEnd(32), true, false])
  assert.equal(cell(1, 1).children[0], 'feature-with-a-very-long-name-that-exceeds-everything'.slice(0, 32))
  assert.deepEqual([cell(0, 2).children[0], cell(0, 2).dimColor, cell(1, 2).children[0], cell(3, 2).children[0]], ['2 h ago'.padEnd(10), true, '3 d ago'.padEnd(10), 'just now'.padEnd(10)])
  assert.deepEqual([cell(0, 3).children[0], cell(0, 3).color, cell(0, 3).dimColor], ['in sync'.padEnd(18), undefined, true])
  assert.deepEqual([cell(1, 3).children[0], cell(1, 3).color, cell(1, 3).dimColor, cell(2, 3).children[0]], ['ahead 2'.padEnd(18), 'yellow', false, 'local only'.padEnd(18)])
  assert.deepEqual(rows.map((r) => [r.children[4].children[0], r.children[4].color]), [['default', 'cyan'], ['unmerged', 'yellow'], ['merged', 'green'], ['unmerged', 'yellow']])
  assert.equal(rows[0].columnGap, 1)
})

test('branches view: base fallbacks, singular text, width limits, failure', async () => {
  const load = async (refs, symbolic = null, merged = null) => {
    const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : a[0] === 'for-each-ref' ? refs : a[0] === 'symbolic-ref' ? symbolic : a[0] === 'branch' ? merged : null), files: { '/r/.git/HEAD': 'ref: refs/heads/x\n' } })
    ctx.data('git', () => ({})).view = 'branches'
    await git.load(ctx)
    return ctx
  }
  let c = await load('*\x1fsolo\x1f1700000000\x1f\x1f\x1f', 'origin/gone', '')
  assert.equal(c.live('git').data.branches.base, 'solo')
  assert.equal(find(c, 'base').children[0], 'merged into solo · 1 local branch')
  assert.equal(git.render(c, el).find((n) => n.key === 'b-0').children[1].children[0], 'solo'.padEnd(8))
  c = await load(' \x1fmaster\x1f1\x1f\x1f\x1f\n \x1fdevelop\x1f2\x1f\x1f\x1f', null, '')
  assert.equal(c.live('git').data.branches.base, 'master')
  c = await load(' \x1ftrunk\x1f1\x1f\x1f\x1f\n \x1fdevelop\x1f2\x1f\x1f\x1f', null, '')
  assert.equal(c.live('git').data.branches.base, 'trunk')
  c = await load(' \x1fdevelop\x1f1\x1f\x1f\x1f\n*\x1fwork\x1f2\x1f\x1f\x1f', null, '')
  assert.equal(c.live('git').data.branches.base, 'develop')
  c = await load(' \x1fa\x1f1\x1f\x1f\x1f\n*\x1fwork\x1f2\x1f\x1f\x1f', null, '')
  assert.equal(c.live('git').data.branches.base, 'work')
  c = await load(' \x1fa\x1f1\x1f\x1f\x1f\n \x1fb\x1f2\x1f\x1f\x1f', null, '')
  assert.equal(c.live('git').data.branches.base, undefined)
  assert.equal(find(c, 'base').children[0], 'no default branch found · 2 local branches')
  assert.ok(!c.calls.some((x) => x.argv[7] === 'branch'))
  c = await load('*\x1fmain\x1f1\x1f\x1f\x1f', 'origin/main', 'main')
  assert.equal(c.live('git').data.branches.rows[0].track, '')
  assert.deepEqual(c.calls.find((x) => x.argv[7] === 'symbolic-ref') !== undefined, true)
  c = await load('*\x1f' + 'n'.repeat(12) + '\x1f1\x1f\x1f\x1f', 'origin/' + 'n'.repeat(12), '')
  assert.equal(git.render(c, el).find((n) => n.key === 'b-0').children[1].children[0], 'n'.repeat(12))
  const many = Array.from({ length: 45 }, (_, i) => ` \x1fb${i}\x1f${i}\x1f\x1f\x1f`).join('\n')
  c = await load(many, null, '')
  assert.equal(git.render(c, el).filter((n) => n.key?.startsWith('b-')).length, 40)
  assert.equal(find(c, 'base').children[0], 'no default branch found · 45 local branches')
  const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : null), files: { '/r/.git/HEAD': 'ref: refs/heads/x\n' } })
  ctx.data('git', () => ({})).view = 'branches'
  await git.load(ctx)
  assert.deepEqual([find(ctx, 'none').children[0], find(ctx, 'none').dimColor], ['Not a git repository.', true])
})

test('branches view: a branch name may contain the characters a separator could be made of', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sdock-branch-'))
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  const g = (...args) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env, encoding: 'utf8' })
  g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'one')
  const names = ['a|b', '|', 'x,y;z', 'main']
  for (const name of names.slice(0, 3)) assert.equal(g('branch', name).status, 0, name)
  const ctx = make({ root: repo, files: { [repo + '/.git/HEAD']: 'ref: refs/heads/main\n' }, run: async (argv, _t, cwd = repo) => {
    const r = spawnSync(argv[0], argv.slice(1), { cwd, env, encoding: 'utf8' })
    return { exitCode: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
  } })
  ctx.data('git', () => ({})).view = 'branches'
  await git.load(ctx)
  const { rows } = ctx.live('git').data.branches
  assert.deepEqual(rows.map((r) => r.name).sort(), [...names].sort())
  assert.ok(rows.every((r) => Math.abs(Date.now() - r.at) < 600000 && r.upstream === '' && r.track === ''), JSON.stringify(rows))
  assert.equal(find(ctx, 'b-' + rows.findIndex((r) => r.name === 'a|b')).children[2].children[0].trim(), 'just now')
  fs.rmSync(repo, { recursive: true, force: true })
})

// PBq1228-3: a value git did not give is not shown as a real one.
const shownIn = (ctx) => all(ctx).flatMap((n) => n.children ?? []).filter((c) => typeof c === 'string').join('\n')
const views = (view, answers) => {
  const ctx = make({ answer: (a) => (a[0] === 'rev-parse' ? '/r' : answers[a[0]] ?? null), files: { '/r/.git/HEAD': 'ref: refs/heads/main\n' } })
  ctx.data('git', () => ({ repo: '' })).view = view
  return git.load(ctx).then(() => ctx)
}

test('status view: a stash list that was not read shows no count', async () => {
  const failed = await views('status', { status: '## main\n M a.js' })
  assert.equal(find(failed, 'counts').children[0], '1 changed file · stashes not read')
  assert.doesNotMatch(shownIn(failed), /stash entr/)
  assert.equal(find(await views('status', { status: '## main\n M a.js', stash: '' }), 'counts').children[0], '1 changed file · 0 stash entries')
})

test('branches view: without an answer to "merged?" no branch is called merged or unmerged', async () => {
  const refs = (...names) => names.map((n) => ` \x1f${n}\x1f1\x1f\x1f\x1f`).join('\n')
  const last = (ctx) => git.render(ctx, el).filter((n) => n.key?.startsWith('b-')).map((r) => r.children[4].children[0])
  const failed = await views('branches', { 'for-each-ref': refs('main', 'work') })
  assert.ok(failed.calls.some((c) => c.argv[7] === 'branch'))
  assert.deepEqual([find(failed, 'base').children[0], last(failed)], ['merged into main: not read · 2 local branches', ['default', '']])
  const baseless = await views('branches', { 'for-each-ref': refs('a', 'b'), branch: 'a' }) // no default branch: not asked at all
  assert.ok(!baseless.calls.some((c) => c.argv[7] === 'branch'))
  assert.deepEqual([find(baseless, 'base').children[0], last(baseless)], ['no default branch found · 2 local branches', ['', '']])
  const read = await views('branches', { 'for-each-ref': refs('main', 'work'), branch: '' }) // an empty answer is one: nothing is merged
  assert.deepEqual([find(read, 'base').children[0], last(read)], ['merged into main · 2 local branches', ['default', 'unmerged']])
})
