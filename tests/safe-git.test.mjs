// PBq1224b-2 (PB-4): every git call of the dock switches off the helpers a repository's own config can name.
// One scratch repository names three marker scripts (core.fsmonitor, a hook under core.hooksPath, gpg.program with
// log.showSignature); each caller runs its git commands there and no marker may appear.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { BIN, ROOT, tmp } from './helpers.mjs'

const FLAGS = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false']
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
delete env.SESSION_DOCK_SESSION; delete env.SESSION_DOCK_FILE

function fixture() {
  const base = tmp('sdock-safe-')
  const repo = path.join(base, 'repo'), hooks = path.join(base, 'hooks')
  fs.mkdirSync(repo); fs.mkdirSync(hooks)
  const g = (args, input) => {
    const r = spawnSync('git', ['-C', repo, ...args], { env, encoding: 'utf8', input })
    assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
    return r.stdout.trim()
  }
  g(['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n')
  g(['add', '-A']); g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'one'])
  // A second commit with a gpgsig header, written by hand: showing its signature asks gpg.program.
  const signed = g(['hash-object', '-t', 'commit', '-w', '--stdin'], [
    'tree ' + g(['rev-parse', 'HEAD^{tree}']), 'parent ' + g(['rev-parse', 'HEAD']),
    'author t <t@t> 1700000000 +0000', 'committer t <t@t> 1700000000 +0000',
    'gpgsig -----BEGIN PGP SIGNATURE-----', ' ', ' iQEzBAABCAAdFiEE', ' -----END PGP SIGNATURE-----', '', 'signed', '',
  ].join('\n'))
  g(['update-ref', 'refs/heads/main', signed])
  fs.writeFileSync(path.join(repo, 'b.txt'), 'untracked\n')
  const helper = (name, file) => { fs.writeFileSync(file, `#!/bin/sh\necho ran >> '${path.join(base, 'RAN-' + name)}'\nexit 1\n`, { mode: 0o755 }); return file }
  g(['config', 'core.fsmonitor', helper('fsmonitor', path.join(base, 'fsmonitor.sh'))])
  g(['config', 'gpg.program', helper('gpg', path.join(base, 'gpg.sh'))]); g(['config', 'log.showSignature', 'true'])
  helper('hook', path.join(hooks, 'post-index-change')); g(['config', 'core.hooksPath', hooks])
  let year = 2001
  return {
    base, repo,
    // An old file time: the next status has to refresh the index and write it, which is when post-index-change runs.
    stale: () => { const t = new Date(String(year++) + '-01-01'); fs.utimesSync(path.join(repo, 'a.txt'), t, t) },
    ran: () => fs.readdirSync(base).filter((n) => n.startsWith('RAN-')).map((n) => n.slice(4)).sort(),
    forget: () => { for (const n of fs.readdirSync(base)) if (n.startsWith('RAN-')) fs.rmSync(path.join(base, n)) },
    git: (flags, args) => spawnSync('git', ['-C', repo, ...flags, ...args], { env, encoding: 'utf8' }),
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  }
}

test('the fixture is live: each option alone, left out, lets exactly its helper run', () => {
  const f = fixture()
  const probe = (flags) => { f.forget(); f.stale(); f.git(flags, ['status', '--short']); f.git(flags, ['log', '--oneline', '-8']); return f.ran() }
  assert.deepEqual(probe([]), ['fsmonitor', 'gpg', 'hook'])
  assert.deepEqual(probe(FLAGS), [])
  const without = (i) => FLAGS.filter((_, k) => k !== i && k !== i + 1)
  assert.deepEqual([probe(without(0)), probe(without(2)), probe(without(4))], [['fsmonitor'], ['hook'], ['gpg']])
  f.cleanup()
})

test('one list: hooks/lib/util.js exports it and bin/session-dock holds the same one', async () => {
  const util = await import(path.join(ROOT, 'hooks', 'lib', 'util.js'))
  assert.deepEqual(util.SAFE_GIT, FLAGS)
  const m = fs.readFileSync(BIN, 'utf8').match(/^const SAFE_GIT = (\[[^\]\n]*\]);$/m)
  assert.ok(m, 'bin/session-dock has no SAFE_GIT list')
  assert.deepEqual(JSON.parse(m[1].replaceAll("'", '"')), FLAGS)
  // neither caller in hooks/ keeps a list of its own
  for (const file of ['hooks/register.js', 'hooks/modules/git.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    assert.match(source, /import \{[^}]*\bSAFE_GIT\b[^}]*\} from '\.{1,2}\/lib\/util\.js'/, file)
    assert.doesNotMatch(source, /core\.fsmonitor=|core\.hooksPath=|log\.showSignature=/, file)
  }
})

test('Git tab (hooks/modules/git.js): status, graph and branches run no helper', async () => {
  const { default: gitModule } = await import(path.join(ROOT, 'hooks', 'modules', 'git.js'))
  const f = fixture()
  const calls = [], store = {}, live = {}
  const ctx = {
    root: f.repo, state: {},
    data: (id, make) => (store[id] ||= make()), live: (id) => (live[id] ||= {}),
    readFile: async (p) => fs.readFileSync(p, 'utf8'),
    run: async (argv, _t, cwd = f.repo) => {
      calls.push(argv)
      const r = spawnSync(argv[0], argv.slice(1), { cwd, env, encoding: 'utf8' })
      return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
    },
  }
  const shown = {}
  for (const view of ['status', 'graph', 'branches']) {
    f.stale()
    store.git = { repo: '', view }
    await gitModule.load(ctx)
    shown[view] = live.git.data[view]
  }
  assert.deepEqual(f.ran(), [])
  // git did run and answer: the views hold the repository's facts
  assert.deepEqual([shown.status.branch, shown.status.files], ['main', ['?? b.txt']])
  assert.ok(shown.graph.some((line) => / signed$/.test(line)) && shown.graph.length === 2, 'graph: ' + JSON.stringify(shown.graph))
  assert.deepEqual(shown.branches.rows.map((r) => r.name), ['main'])
  const gits = calls.filter((argv) => argv[0] === 'git')
  assert.ok(gits.length >= 5)
  for (const argv of gits) assert.deepEqual(argv.slice(1, 1 + FLAGS.length), FLAGS, argv.join(' '))
  f.cleanup()
})

test('core (hooks/register.js): session start, turn end and reset run no helper', async () => {
  const mod = await import(path.join(ROOT, 'hooks', 'register.js') + '?safe-git')
  const f = fixture()
  const files = new Map(), runs = []
  const $ = {
    env: { get: async (k) => (k === 'HOME' ? '/h' : undefined) },
    session: {
      root: async () => f.repo, id: async () => 'sid', model: async () => 'claude-opus-4-1', turns: async () => 1, messages: async () => [],
      usage: async () => ({ startedAt: 1000, context: { percent: 1, tokens: 1, window: 2 }, rateLimits: [] }),
    },
    process: { run: async (argv, o) => {
      runs.push({ argv, cwd: o.cwd })
      const r = spawnSync(argv[0], argv.slice(1), { cwd: o.cwd, env, encoding: 'utf8' })
      return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
    } },
    fs: {
      read: async (p) => { if (!files.has(p)) throw new Error('ENOENT ' + p); return files.get(p) },
      write: async (p, t) => { files.set(p, t) }, exists: async (p) => files.has(p), list: async () => [], remove: async () => {},
    },
    command: { register: async () => {} }, clock: { every: () => {} },
    ui: { invalidate: () => {}, close: async () => {}, open: async () => {}, panes: async () => [], resolve: () => ({}) },
    agent: { list: async () => [] },
  }
  const handlers = []
  mod.register((event, a, b) => handlers.push(b ? { event, match: a, fn: b } : { event, fn: a }), {})
  const fire = (event, e = {}) => handlers.find((h) => h.event === event).fn($, e, async (x) => x)
  f.stale()
  await fire('session.start')
  await fire('turn.complete')
  f.stale()
  await fire('command.run', { args: 'reset' })
  assert.deepEqual(f.ran(), [])
  // git did run and answer: the saved view holds the repository's facts
  const view = JSON.parse(files.get('/h/.claude/session-dock/sessions/sid.json')).view
  assert.deepEqual([view.git.branch, view.git.dirty, view.git.status], ['main', 1, '?? b.txt'])
  assert.match(view.git.log, /^[0-9a-f]{7,} signed\n[0-9a-f]{7,} one$/)
  const gits = runs.filter((r) => r.argv[0] === 'git')
  assert.ok(gits.length >= 12, 'git calls: ' + gits.length)
  for (const r of gits) assert.deepEqual([r.argv.slice(1, 1 + FLAGS.length), r.cwd], [FLAGS, f.repo], r.argv.join(' '))
  f.cleanup()
})

test('tmux and browser views (bin/session-dock): the live git facts run no helper', () => {
  const f = fixture()
  const home = tmp('sdock-home-')
  f.stale()
  const r = spawnSync(process.execPath, [BIN, 'render', f.repo], { env: { ...env, SESSION_DOCK_HOME: home }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(f.ran(), [])
  // git did run and answer
  const text = r.stdout.replace(/\x1b\[[0-9;]*m/g, '')
  assert.match(text, /branch: main\n/); assert.match(text, /last: [0-9a-f]{7,} signed \(/); assert.match(text, /uncommitted: 1\n/)
  f.cleanup(); fs.rmSync(home, { recursive: true, force: true })
})
