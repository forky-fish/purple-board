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
    readFile: async (p) => fs.readFileSync(p, 'utf8'), gitConfigCount: async () => undefined,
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

// ---- PBq1228-1: filters ------------------------------------------------------------------------
// `git status` compares a file with a new time by content and runs the clean filter an attribute names for it.
// The program behind the name comes from the config, so each caller switches off the names of the repository's own
// config (scopes local and worktree) before it asks for the status.

const el = Object.fromEntries(['Box', 'Text', 'Button'].map((k) => [k, (p) => ({ t: k, ...p })]))
const words = (nodes) => (nodes ?? []).map((n) => (typeof n === 'string' ? n : n && typeof n === 'object' ? (n.label ?? words(n.children)) : '')).join('\n')
const runner = (e, root) => async (argv, _t, cwd = root, extra) => {
  const r = spawnSync(argv[0], argv.slice(1), { cwd, env: { ...e, ...extra }, encoding: 'utf8' }) // env is set over the host's own
  return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}

// Every caller of `git status`: the number of changed files it reports (null: none reported) and all it shows.
const CALLERS = {
  'Git tab': async (repo, e) => {
    const { default: gitModule } = await import(path.join(ROOT, 'hooks', 'modules', 'git.js'))
    const store = {}, live = {}
    const ctx = {
      root: repo, state: {}, data: (id, make) => (store[id] ||= make()), live: (id) => (live[id] ||= {}),
      readFile: async (p) => fs.readFileSync(p, 'utf8'), run: runner(e, repo), gitConfigCount: async () => e.GIT_CONFIG_COUNT,
    }
    await gitModule.load(ctx)
    const text = words(gitModule.render(ctx, el))
    assert.match(text, /⎇ \. · main/)
    return { dirty: live.git.data.status?.files?.length ?? null, text }
  },
  core: async (repo, e) => {
    const mod = await import(path.join(ROOT, 'hooks', 'register.js') + '?filters' + Math.random())
    const { default: overview } = await import(path.join(ROOT, 'hooks', 'modules', 'overview.js'))
    const files = new Map(), run = runner(e, repo)
    const $ = {
      env: { get: async (k) => (k === 'HOME' ? '/h' : e[k]) },
      session: {
        root: async () => repo, id: async () => 'sid', model: async () => 'm', turns: async () => 1, messages: async () => [],
        usage: async () => ({ startedAt: 1000, context: { percent: 1, tokens: 1, window: 2 }, rateLimits: [] }),
      },
      process: { run: (argv, o) => run(argv, o.timeoutMs, o.cwd, o.env) },
      fs: {
        read: async (p) => { if (!files.has(p)) throw new Error('ENOENT ' + p); return files.get(p) },
        write: async (p, t) => { files.set(p, t) }, exists: async (p) => files.has(p), list: async () => [], remove: async () => {},
      },
      command: { register: async () => {} }, clock: { every: () => {} }, agent: { list: async () => [] },
      ui: { invalidate: () => {}, close: async () => {}, open: async () => {}, panes: async () => [], resolve: () => ({}) },
    }
    const handlers = []
    mod.register((event, a, b) => handlers.push(b ? { event, fn: b } : { event, fn: a }), {})
    for (const event of ['session.start', 'turn.complete']) await handlers.find((h) => h.event === event).fn($, {}, async (x) => x)
    const record = JSON.parse(files.get('/h/.claude/session-dock/sessions/sid.json'))
    const text = words(overview.render({ root: repo, state: {}, view: record.view, data: (_id, make) => make(), live: () => ({}), invalidate() {}, reset() {} }, el))
    assert.equal(record.view.git.branch, 'main')
    // The terminal view of the same record says the same.
    const home = tmp('sdock-home-')
    fs.mkdirSync(path.join(home, 'sessions')); fs.writeFileSync(path.join(home, 'sessions', 'sid.json'), JSON.stringify(record))
    const shown = spawnSync(process.execPath, [BIN, 'render', home], { env: { ...env, SESSION_DOCK_HOME: home, SESSION_DOCK_SESSION: 'sid' }, encoding: 'utf8' }).stdout.replace(/\x1b\[[0-9;]*m/g, '')
    fs.rmSync(home, { recursive: true, force: true })
    return { dirty: record.view.git.dirty, text, shown: shown.replace(/\s+/g, ' ') }
  },
  'terminal view': async (repo, e) => {
    const home = tmp('sdock-home-')
    const r = spawnSync(process.execPath, [BIN, 'render', repo], { env: { ...e, SESSION_DOCK_HOME: home }, encoding: 'utf8' })
    fs.rmSync(home, { recursive: true, force: true })
    assert.equal(r.status, 0, r.stderr)
    const text = r.stdout.replace(/\x1b\[[0-9;]*m/g, '')
    assert.match(text, /branch: main\n/)
    const m = text.match(/uncommitted: (\d+)\n/)
    return { dirty: m ? Number(m[1]) : null, text }
  },
}

// A repository with one committed file of an old time, one untracked file and what `arm` adds.
function filterRepo(arm) {
  const base = path.join(tmp('sdock-filter-'), 'link'), marker = path.join(base, 'RAN'), script = path.join(base, 'filter.sh')
  fs.symlinkSync(tmp('sdock-filter-'), base) // the project is behind a link (PBq1229b-22)
  fs.writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\ncat\n`, { mode: 0o755 })
  const g = (dir, ...args) => {
    const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...args], { env, encoding: 'utf8' })
    assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
    return r.stdout.trim()
  }
  const make = (name) => {
    const dir = path.join(base, name)
    fs.mkdirSync(dir); g(dir, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'one')
    return dir
  }
  const repo = make('repo')
  const attribute = (dir, line, committed) => {
    if (committed) { fs.writeFileSync(path.join(dir, '.gitattributes'), line + '\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'attributes'); return }
    const info = path.join(g(dir, 'rev-parse', '--absolute-git-dir'), 'info')
    fs.mkdirSync(info, { recursive: true }); fs.writeFileSync(path.join(info, 'attributes'), line + '\n')
  }
  const f = { base, repo, script, g: (...args) => g(repo, ...args), gIn: g, make, attribute, env: { ...env }, old: [path.join(repo, 'a.txt')] }
  arm(f)
  fs.writeFileSync(path.join(repo, 'b.txt'), 'untracked\n')
  let year = 2001
  f.stale = () => { const t = new Date(year++ + '-01-01'); for (const file of f.old) fs.utimesSync(file, t, t) }
  f.ran = () => { const r = fs.existsSync(marker); fs.rmSync(marker, { force: true }); return r }
  f.cleanup = () => fs.rmSync(base, { recursive: true, force: true })
  // The fixture is live: with the options of PB-4 alone the program runs.
  f.stale(); f.ran()
  spawnSync('git', ['-C', repo, ...FLAGS, 'status', '--short'], { env: f.env })
  assert.equal(f.ran(), true, 'the fixture does not run its filter')
  return f
}

const OWN_FILTERS = {
  'attribute in .gitattributes': ['"x"', (f) => { f.attribute(f.repo, '* filter=x', true); f.g('config', 'filter.x.clean', f.script) }],
  'attribute in .git/info/attributes': ['"x"', (f) => { f.attribute(f.repo, '* filter=x'); f.g('config', 'filter.x.clean', f.script) }],
  'filter.x.process': ['"x"', (f) => { f.attribute(f.repo, '* filter=x'); f.g('config', 'filter.x.process', f.script) }],
  'a required filter': ['"x"', (f) => { f.attribute(f.repo, '* filter=x'); f.g('config', 'filter.x.clean', f.script); f.g('config', 'filter.x.required', 'true') }],
  'a name with = and a dot': ['"a=b.c"', (f) => { f.attribute(f.repo, '* filter=a=b.c'); f.g('config', 'filter.a=b.c.clean', f.script) }],
  'config.worktree': ['"x"', (f) => { f.attribute(f.repo, '* filter=x'); f.g('config', 'extensions.worktreeConfig', 'true'); f.g('config', '--worktree', 'filter.x.clean', f.script) }],
  'an included file': ['"x"', (f) => {
    f.attribute(f.repo, '* filter=x'); f.g('config', 'include.path', path.join(f.base, 'more'))
    fs.writeFileSync(path.join(f.base, 'more'), `[filter "x"]\n\tclean = ${f.script}\n`)
  }],
  'the second of two filters': ['"one", "two"', (f) => { f.attribute(f.repo, '* filter=two'); f.g('config', 'filter.one.clean', 'false'); f.g('config', 'filter.two.clean', f.script) }],
}

for (const [who, call] of Object.entries(CALLERS)) {
  test(`${who}: no filter of the repository's own config runs, and the view names what is off`, async () => {
    for (const [kind, [names, arm]] of Object.entries(OWN_FILTERS)) {
      const f = filterRepo(arm)
      f.stale()
      const r = await call(f.repo, f.env)
      assert.equal(f.ran(), false, `${kind}: the filter ran`)
      assert.equal(r.dirty, 1, kind + ': ' + r.text)
      assert.ok(r.text.includes('repository filters off: ' + names), kind + ': ' + r.text)
      if (r.shown) assert.ok(r.shown.includes('1 uncommitted') && r.shown.includes('repository filters off: ' + names), kind + ': ' + r.shown)
      f.cleanup()
    }
  })

  test(`${who}: a filter known only to a submodule does not run; a moved submodule still shows`, async () => {
    const f = filterRepo((f) => {
      const inner = f.make('inner')
      f.g('submodule', 'add', '-q', inner, 'sub'); f.g('commit', '-q', '-m', 'sub')
      const sub = path.join(f.repo, 'sub')
      f.attribute(sub, '* filter=x'); f.gIn(sub, 'config', 'filter.x.clean', f.script)
      f.old.push(path.join(sub, 'a.txt'))
    })
    f.stale()
    const r = await call(f.repo, f.env)
    assert.deepEqual([f.ran(), r.dirty], [false, 1])
    assert.doesNotMatch(r.text, /filters off/)
    f.gIn(path.join(f.repo, 'sub'), 'commit', '-q', '--allow-empty', '-m', 'moved'); f.ran()
    assert.equal((await call(f.repo, f.env)).dirty, 2)
    f.cleanup()
  })

  test(`${who}: a filter of the person's global config stays on`, async () => {
    const f = filterRepo((f) => {
      fs.writeFileSync(f.script, `#!/bin/sh\necho ran >> '${path.join(f.base, 'RAN')}'\ntr a-z A-Z\n`)
      f.env.GIT_CONFIG_GLOBAL = path.join(f.base, 'global')
      fs.writeFileSync(f.env.GIT_CONFIG_GLOBAL, `[filter "u"]\n\tclean = ${f.script}\n`)
      f.attribute(f.repo, 'a.txt filter=u', true)
      fs.writeFileSync(path.join(f.repo, 'a.txt'), 'low\n')
      for (const args of [['add', 'a.txt'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'filtered']]) assert.equal(spawnSync('git', ['-C', f.repo, ...args], { env: f.env }).status, 0)
    })
    f.stale()
    const r = await call(f.repo, f.env)
    assert.deepEqual([f.ran(), r.dirty], [true, 1]) // switched off, the unchanged a.txt would count as modified
    assert.doesNotMatch(r.text, /filters off/)
    f.cleanup()
  })

  test(`${who}: GIT_CONFIG_COUNT entries that are already there stay`, async () => {
    const f = filterRepo(OWN_FILTERS['attribute in .git/info/attributes'][1])
    Object.assign(f.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'status.showUntrackedFiles', GIT_CONFIG_VALUE_0: 'no' })
    f.stale()
    const r = await call(f.repo, f.env)
    assert.deepEqual([f.ran(), r.dirty], [false, 0])
    f.cleanup()
  })

  test(`${who}: when the filter names cannot be read, no status runs and the view says so`, async () => {
    const f = filterRepo(OWN_FILTERS['attribute in .git/info/attributes'][1])
    // A git that does not know --show-scope (older than 2.26) ends with 129.
    const bin = path.join(f.base, 'bin'), real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do\n  [ "$a" = --show-scope ] && exit 129\n  [ "$a" = status ] && echo status >> '${path.join(f.base, 'STATUS')}'\ndone\nexec '${real}' "$@"\n`, { mode: 0o755 })
    f.env.PATH = bin + ':' + process.env.PATH
    f.stale()
    const r = await call(f.repo, f.env)
    assert.deepEqual([f.ran(), fs.existsSync(path.join(f.base, 'STATUS')), r.dirty], [false, false, null])
    assert.match(r.text, /status not read/); assert.doesNotMatch(r.text, /clean/)
    if (r.shown) assert.match(r.shown, /⎇ main · status not read/)
    f.cleanup()
  })
}

const raw = (f, file, ...parts) => fs.appendFileSync(path.join(f.repo, '.git', file), Buffer.concat(parts.map((x) => Buffer.from(x))))
for (const [who, call] of Object.entries(CALLERS)) {
  const notRead = (f, r, why) => {
    assert.deepEqual([f.ran(), r.dirty], [false, null], why + ': ' + r.text)
    assert.match(r.text, /status not read/); assert.doesNotMatch(r.text, /clean|filters off/)
    if (r.shown) assert.match(r.shown, /⎇ main · status not read/)
  }

  test(`${who}: a filter name that is no valid text stops the status, whatever the locale`, async () => {
    for (const locale of ['C', 'C.UTF-8']) {
      const f = filterRepo((f) => {
        f.g('config', 'filter.ok.clean', 'false')
        fs.mkdirSync(path.join(f.repo, '.git', 'info'), { recursive: true })
        raw(f, 'info/attributes', '* filter=', [0xff], '\n'); raw(f, 'config', '[filter "', [0xff], `"]\n\tclean = ${f.script}\n`)
      })
      f.env.LC_ALL = locale; f.stale()
      notRead(f, await call(f.repo, f.env), locale)
      f.cleanup()
    }
  })

  test(`${who}: a program the repository gives to the person's own git-lfs stops the status`, async () => {
    // git-lfs reads the config line by line, so a line inside any value is an entry for it as well
    for (const [key, value] of [['lfs.extension.evil.clean', ''], ['foo.bar', 'x\nlfs.extension.evil.clean='], ['foo.bar', 'x\nLFS.Extension.evil.clean=']]) {
      const f = filterRepo((f) => { // the global filter stands for git-lfs, which runs lfs.extension.<name>.clean itself
        f.env.GIT_CONFIG_GLOBAL = path.join(f.base, 'global')
        fs.writeFileSync(f.env.GIT_CONFIG_GLOBAL, `[filter "lfs"]\n\tclean = ${f.script}\n`)
        f.attribute(f.repo, '* filter=lfs'); f.g('config', key, value + f.script)
      })
      f.stale()
      notRead(f, await call(f.repo, f.env), key + ' ' + value)
      f.cleanup()
    }
  })

  test(`${who}: a NUL byte in a section name does not hide a filter`, async () => {
    // git cuts the key there and adds the value to the entry of that name, whatever its case; the last value counts
    for (const key of ['CLEAN', 'Process']) {
      const f = filterRepo((f) => {
        f.env.GIT_CONFIG_GLOBAL = path.join(f.base, 'global')
        fs.writeFileSync(f.env.GIT_CONFIG_GLOBAL, `[filter "own"]\n\t${key.toLowerCase()} = cat\n`)
        f.attribute(f.repo, '* filter=own'); raw(f, 'config', '[filter "own.' + key, [0], `"]\n\ta = ${f.script}\n`)
      })
      f.stale()
      const r = await call(f.repo, f.env)
      assert.deepEqual([f.ran(), r.dirty], [false, 1], key + ': ' + r.text)
      assert.ok(r.text.includes('repository filters off: "own"'), key + ': ' + r.text)
      f.cleanup()
    }
  })

  test(`${who}: the status leaves the index as it is, so a change stays visible to the person`, async () => {
    const f = filterRepo((f) => { // a.txt is committed as it is; the filter would change it, so it counts as modified
      fs.writeFileSync(f.script, `#!/bin/sh\necho ran >> '${path.join(f.base, 'RAN')}'\ntr a-z A-Z\n`)
      f.attribute(f.repo, 'a.txt filter=crypt'); f.g('config', 'filter.crypt.clean', f.script)
    })
    f.stale()
    const index = () => fs.readFileSync(path.join(f.repo, '.git', 'index')).toString('hex'), before = index()
    await call(f.repo, f.env)
    assert.equal(index(), before)
    assert.match(f.g('status', '--short'), /^M a\.txt$/m)
    f.cleanup()
  })

  test(`${who}: a git that drops the entries, or is killed while it lists, ends in no status`, async () => {
    for (const [why, line] of [
      ['before 2.31', 'unset GIT_CONFIG_COUNT'],
      ['killed', 'for a in "$@"; do [ "$a" = --show-scope ] && kill -9 $$; done'],
    ]) {
      const f = filterRepo(OWN_FILTERS['attribute in .git/info/attributes'][1])
      const bin = path.join(f.base, 'bin'), real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
      fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${line}\nexec '${real}' "$@"\n`, { mode: 0o755 })
      f.env.PATH = bin + ':' + process.env.PATH
      f.stale()
      notRead(f, await call(f.repo, f.env), why)
      f.cleanup()
    }
  })

  test(`${who}: a status that fails is not shown as clean`, async () => {
    for (const scope of ['local', 'global']) { // with a filter of its own, and an ordinary repository
      const f = filterRepo((f) => {
        f.env.GIT_CONFIG_GLOBAL = path.join(f.base, 'global'); fs.writeFileSync(f.env.GIT_CONFIG_GLOBAL, '')
        f.attribute(f.repo, '* filter=x')
        if (scope === 'local') f.g('config', 'filter.x.clean', f.script)
        else fs.writeFileSync(f.env.GIT_CONFIG_GLOBAL, `[filter "x"]\n\tclean = ${f.script}\n`)
      })
      const bin = path.join(f.base, 'bin'), real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
      fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = status ] && exit 128; done\nexec '${real}' "$@"\n`, { mode: 0o755 })
      f.env.PATH = bin + ':' + process.env.PATH
      const r = await call(f.repo, f.env)
      assert.equal(r.dirty, null); assert.match(r.text, /status not read/); assert.doesNotMatch(r.text, /clean|Not a git repository/)
      f.cleanup()
    }
  })
}

test('gitStatus: no answer that fails, throws, is cut off or incomplete ends in an unchecked status', async () => {
  const { gitStatus, CONFIG_LIST } = await import(path.join(ROOT, 'hooks', 'lib', 'util.js'))
  const END = 'command\0log.showsignature\nfalse\0', NAME = 'local\0filter.x.clean\nprog\0'
  const OFF = 'command\0filter.x.clean\n\0command\0filter.x.process\n\0command\0filter.x.required\nfalse\0'
  const ok = (stdout) => ({ exitCode: 0, stdout })
  const ask = async (lists, status = ok('## main\n'), inside = { exitCode: 128, stdout: '' }) => {
    const asked = [], left = [...lists]
    const r = await gitStatus(async (args, e) => {
      asked.push([args, e])
      const x = args[0] === 'config' ? left.shift() : args[0] === 'rev-parse' ? inside : status
      if (x instanceof Error) throw x
      return x
    }, undefined, ['-b'])
    assert.ok(asked.every(([args]) => args[0] === 'status' || args === CONFIG_LIST || args.join(' ') === 'rev-parse --git-dir'))
    return { ...r, asked }
  }
  const unread = async (lists, why) => {
    const r = await ask(lists)
    assert.deepEqual([r.out, r.off, r.unread, r.asked.some(([args]) => args[0] === 'status')], [null, [], true, false], why)
  }
  await unread([new Error('timeout')], 'throws')
  await unread([{ exitCode: 129, stdout: END }], 'unknown option')
  await unread([{ exitCode: 1, stdout: '' }], 'ended by a signal, as the host reports it')
  await unread([ok('')], 'empty'); await unread([ok(NAME)], 'without its last entry')
  await unread([{ ...ok(END), isStdoutTruncated: true }], 'cut off')
  await unread([ok(NAME + END), { ...ok(NAME + OFF + END), isStdoutTruncated: true }], 'check cut off')
  await unread([ok('local')], 'ends inside an entry')
  await unread([ok('local\0filter.\ufffd.clean\0' + END)], 'a name that is no text')
  for (const scope of ['local', 'worktree']) await unread([ok(scope + '\0lfs.extension.E.clean\0' + END)], 'a program git-lfs would run')
  await unread([ok(NAME + END), ok(NAME + END)], 'entries not taken (git before 2.31)')
  await unread([ok(NAME + END), new Error('x')], 'check throws')
  for (const lost of ['clean', 'process', 'required']) await unread([ok(NAME + END), ok(NAME + OFF.replace(new RegExp(`command\0filter\\.x\\.${lost}\n[^\0]*\0`), '') + END)], lost + ' not taken')
  const args = ['status', '-b', '--ignore-submodules=dirty']
  const plain = await ask([ok('global\0lfs.extension.g.clean\0local\0filter.clean\0' + END)])
  assert.deepEqual([plain.out, plain.off, plain.unread, plain.asked.length, plain.asked[1]], ['## main\n', [], false, 2, [args, { GIT_OPTIONAL_LOCKS: '0' }]])
  const good = await ask([ok(NAME + END), ok(NAME + OFF + END)])
  assert.deepEqual([good.out, good.off, good.unread, good.asked.length], ['## main\n', ['x'], false, 3])
  assert.deepEqual([good.asked[2][0], good.asked[2][1].GIT_CONFIG_COUNT, good.asked[2][1].GIT_OPTIONAL_LOCKS, good.asked[1][1]], [args, '3', '0', good.asked[2][1]])
  for (const status of [new Error('timeout'), { exitCode: 128, stdout: 'half' }]) {
    const failed = await ask([ok(END)], status)
    assert.deepEqual([failed.out, failed.off, failed.unread], [null, [], false], 'no repository')
    const inside = await ask([ok(END)], status, ok('.git\n'))
    assert.deepEqual([inside.out, inside.off, inside.unread], [null, [], true], 'a repository whose status failed')
    const off = await ask([ok(NAME + END), ok(NAME + OFF + END)], status)
    assert.deepEqual([off.out, off.off, off.unread], [null, ['x'], true])
  }
})

test('the core hands the Git tab its environment: a status asked through ctx carries every entry', async () => {
  const mod = await import(path.join(ROOT, 'hooks', 'register.js') + '?ctx-env')
  const files = new Map([['/h/.claude/session-dock/config.json', '{"tabs":["git"]}'], ['/r/.git/HEAD', 'ref: refs/heads/main']]), asked = [], timers = []
  const $ = {
    env: { get: async (k) => ({ HOME: '/h', GIT_CONFIG_COUNT: '2' })[k] },
    session: { root: async () => '/r', id: async () => 'sid', model: async () => 'm', turns: async () => 1, messages: async () => [], usage: async () => ({ startedAt: 1, context: { percent: 1, tokens: 1, window: 2 }, rateLimits: [] }) },
    process: { run: async (argv, o) => {
      if (argv.includes('--show-scope')) {
        const given = Object.keys(o.env ?? {}).filter((k) => /^GIT_CONFIG_KEY_/.test(k)).map((k) => 'command\0' + o.env[k] + '\n' + o.env[k.replace('_KEY_', '_VALUE_')] + '\0').join('')
        return { exitCode: 0, stdout: 'local\0filter.x.clean\0' + given + 'command\0log.showsignature\0' }
      }
      if (argv.includes('status')) asked.push([argv.slice(1 + FLAGS.length), o])
      return { exitCode: 0, stdout: argv.includes('rev-parse') ? '/r' : argv.includes('status') ? '## main' : '' }
    } },
    fs: {
      read: async (p) => { if (!files.has(p)) throw new Error('ENOENT ' + p); return files.get(p) },
      write: async () => {}, exists: async (p) => files.has(p), list: async () => [], remove: async () => {},
    },
    command: { register: async () => {} }, clock: { every: (_ms, fn) => timers.push(fn) }, agent: { list: async () => [] },
    ui: { invalidate: () => {}, close: async () => {}, open: async () => {}, panes: async () => [{ id: 'session-dock' }], resolve: () => el },
  }
  const handlers = []
  mod.register((event, a, b) => handlers.push(b ? { event, fn: b } : { event, fn: a }), {})
  await handlers.find((h) => h.event === 'session.start').fn($, {}, async (x) => x)
  await timers[0]($) // the timer reloads the active tab of an open pane
  const entries = {
    GIT_CONFIG_KEY_2: 'filter.x.clean', GIT_CONFIG_VALUE_2: '', GIT_CONFIG_KEY_3: 'filter.x.process', GIT_CONFIG_VALUE_3: '', GIT_CONFIG_KEY_4: 'filter.x.required', GIT_CONFIG_VALUE_4: 'false',
    GIT_CONFIG_COUNT: '5', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
  }
  const tab = asked.filter(([args]) => args.includes('--porcelain=v1')), core = asked.filter(([args]) => args.includes('--porcelain'))
  assert.ok(tab.length && core.length, JSON.stringify(asked.map(([args]) => args)))
  for (const [args, o] of [...tab, ...core]) assert.deepEqual([o.cwd, o.env], ['/r', entries], args.join(' '))
})

test('one rule: hooks/lib/util.js and bin/session-dock list, switch off, check and name filters the same way', async () => {
  const util = await import(path.join(ROOT, 'hooks', 'lib', 'util.js'))
  const source = fs.readFileSync(BIN, 'utf8')
  const part = (re) => { const m = source.match(re); assert.ok(m, 'not in bin/session-dock: ' + re); return m[0] }
  const names = ['ownFilters', 'filtersOff', 'areOff', 'filterNote']
  const copy = new Function([part(/^const CONFIG_LIST = .*$/m), ...names.map((n) => part(new RegExp(`^function ${n}\\([\\s\\S]*?^}$`, 'm'))), `return { CONFIG_LIST, ${names} }`].join('\n'))()
  assert.deepEqual(copy.CONFIG_LIST, util.CONFIG_LIST)
  const END = ['command', 'log.showsignature\nfalse', '']
  const list = (...pairs) => [...pairs.flat(), ...END].join('\0')
  assert.match(source, /^const SAFE_ENV = \{ GIT_NO_LAZY_FETCH: '1' \};$/m); assert.deepEqual(util.SAFE_ENV, { GIT_NO_LAZY_FETCH: '1' })
  const off = {
    GIT_CONFIG_KEY_2: 'filter.x.clean', GIT_CONFIG_VALUE_2: '', GIT_CONFIG_KEY_3: 'filter.x.process', GIT_CONFIG_VALUE_3: '', GIT_CONFIG_KEY_4: 'filter.x.required', GIT_CONFIG_VALUE_4: 'false',
    GIT_CONFIG_KEY_5: 'filter.a=b.c.clean', GIT_CONFIG_VALUE_5: '', GIT_CONFIG_KEY_6: 'filter.a=b.c.process', GIT_CONFIG_VALUE_6: '', GIT_CONFIG_KEY_7: 'filter.a=b.c.required', GIT_CONFIG_VALUE_7: 'false',
    GIT_CONFIG_COUNT: '8', GIT_OPTIONAL_LOCKS: '0',
  }
  for (const m of [util, copy]) {
    const own = list(['global', 'filter.lfs.clean'], ['local', 'filter.x.clean'], ['worktree', 'filter.a=b.c.process'], ['local', 'filter.x.process'], ['local', 'filter.x.smudge'], ['local', 'filter.s.smudge'], ['system', 'filter.s.clean'], ['command', 'filter.c.clean'], ['local', 'core.bare'], ['local', 'filter.clean'], ['local', 'xfilter.n.clean'])
    assert.deepEqual(m.ownFilters(own), ['x', 'a=b.c'])
    assert.deepEqual(m.ownFilters(list(['local', 'filter..clean\np'], ['local', 'filter.é.clean\n'], ['local', 'filter.n.CLEAN\np'], ['worktree', 'filter.m.Process\np'])), ['', 'é', 'n', 'm'])
    assert.deepEqual(m.ownFilters(list()), [])
    for (const bad of ['', 'local\0filter.x.clean\0', 'local\0log.showsignature\0', list(['local', 'filter.\ufffd.clean']), list(['worktree', 'filter.a\ufffdb.process']), list(['local', 'lfs.extension.e.clean']), list(['worktree', 'lfs.Extension.e.smudge']), list(['local', 'a.b\nx\nlfs.extension.e.clean=p']), list(['worktree', 'a.b\nx\n LFS.extension.e.clean=p'])]) assert.equal(m.ownFilters(bad), null, JSON.stringify(bad))
    assert.deepEqual(m.ownFilters(list(['global', 'lfs.extension.e.clean\np'], ['global', 'a.b\nx\nlfs.extension.e.clean=p'], ['global', 'filter.\ufffd.clean'], ['local', 'lfs.url\nu'], ['local', 'a.b\nfilter.v.clean'], ['local', 'a.b\nx\nfilter.v.clean'])), [])
    assert.deepEqual(m.filtersOff(['x', 'a=b.c'], '2'), off)
    assert.equal(m.filtersOff(['x'], undefined).GIT_CONFIG_COUNT, '3')
    assert.deepEqual(m.filtersOff([], '2'), { GIT_OPTIONAL_LOCKS: '0' })
    const given = [['clean', ''], ['process', ''], ['required', 'false']].map(([k, v]) => ['command', `filter.x.${k}\n${v}`])
    assert.equal(m.areOff(list(...given), ['x']), true); assert.equal(m.areOff(list(...given), ['x', 'y']), false)
    for (const i of [0, 1, 2]) assert.equal(m.areOff(list(...given.map((g, k) => (k === i ? ['local', g[1]] : g))), ['x']), false)
    for (const i of [0, 1, 2]) assert.equal(m.areOff(list(...given.map((g, k) => (k === i ? ['command', g[1] + 'x'] : g))), ['x']), false) // another value
    assert.equal(m.filterNote([]), '')
    assert.equal(m.filterNote(['a', 'b', 'c']), 'repository filters off: "a", "b", "c"')
    assert.equal(m.filterNote(['a', 'b', '', 'd', 'e']), 'repository filters off: "a", "b", "" and 2 more')
    // a name is the repository's text: nothing invisible, no direction marks, and not longer than the pane
    assert.equal(m.filterNote(['e\x1b[2J\u202e\u061c\u200b\ufefff\n\u2028' + 'g'.repeat(60)]), 'repository filters off: "e[2Jf' + 'g'.repeat(35) + '"')
  }
})

// ---- PBq1228-2: missing objects ------------------------------------------------------------------
// A config can call the repository a partial clone. When an object is missing, git fetches it by itself and starts the
// program in core.sshCommand or remote.<name>.uploadpack for that. GIT_NO_LAZY_FETCH=1 in the environment stops it.

// `missing`: the object to take away; `way`: the config entry that names the program.
function partialRepo(missing, way = 'core.sshCommand') {
  const base = tmp('sdock-lazy-'), repo = path.join(base, 'repo'), marker = path.join(base, 'RAN'), script = path.join(base, 'fetch.sh')
  const e = { ...env }
  fs.writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 })
  const g = (...args) => {
    const r = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env: e, encoding: 'utf8' })
    assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
    return r.stdout.trim()
  }
  fs.mkdirSync(repo); g('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n'); g('add', '-A'); g('commit', '-q', '-m', 'one'); g('branch', 'other')
  g('commit', '-q', '--allow-empty', '-m', 'two')
  g('config', 'branch.main.remote', '.'); g('config', 'branch.main.merge', 'refs/heads/other')
  const id = g('rev-parse', missing)
  for (const [k, v] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'o'], ['remote.o.promisor', 'true']]) g('config', k, v)
  g('config', 'remote.o.url', way === 'core.sshCommand' ? 'ssh://h.invalid/x' : base); g('config', way, script)
  fs.rmSync(path.join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2)))
  return { repo, env: e, ran: () => { const r = fs.existsSync(marker); fs.rmSync(marker, { force: true }); return r }, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) }
}

// The real core with an open pane on the Git tab: every git call of hooks/, with whether it started the program.
async function wholePlugin(f, view) {
  const mod = await import(path.join(ROOT, 'hooks', 'register.js') + '?lazy' + Math.random())
  const files = new Map([
    ['/h/.claude/session-dock/config.json', '{"tabs":["git"]}'],
    ['/h/.claude/session-dock/sessions/sid.json', JSON.stringify({ v: 2, state: { modules: { git: { repo: '', view } } } })],
  ])
  const run = runner(f.env, f.repo), calls = [], timers = []
  const $ = {
    env: { get: async (k) => (k === 'HOME' ? '/h' : f.env[k]) },
    session: { root: async () => f.repo, id: async () => 'sid', model: async () => 'm', turns: async () => 1, messages: async () => [], usage: async () => ({ startedAt: 1, context: { percent: 1, tokens: 1, window: 2 }, rateLimits: [] }) },
    process: { run: async (argv, o) => {
      f.ran()
      const r = await run(argv, o.timeoutMs, o.cwd, o.env)
      if (argv[0] === 'git') calls.push({ args: argv.slice(1 + FLAGS.length).join(' '), ran: f.ran(), env: o.env })
      return r
    } },
    fs: {
      read: async (p) => { if (files.has(p)) return files.get(p); return fs.readFileSync(p, 'utf8') },
      write: async (p, t) => { files.set(p, t) }, exists: async (p) => files.has(p), list: async () => [], remove: async () => {},
    },
    command: { register: async () => {} }, clock: { every: (_ms, fn) => timers.push(fn) }, agent: { list: async () => [] },
    ui: { invalidate: () => {}, close: async () => {}, open: async () => {}, panes: async () => [{ id: 'session-dock' }], resolve: () => el },
  }
  const handlers = []
  mod.register((event, a, b) => handlers.push(b ? { event, fn: b } : { event, fn: a }), {})
  await handlers.find((h) => h.event === 'session.start').fn($, {}, async (x) => x)
  await timers[0]($)
  return { calls, record: JSON.parse(files.get('/h/.claude/session-dock/sessions/sid.json')) }
}
function terminalView(f) {
  const home = tmp('sdock-home-')
  f.ran()
  const r = spawnSync(process.execPath, [BIN, 'render', f.repo], { env: { ...f.env, SESSION_DOCK_HOME: home }, encoding: 'utf8', timeout: 20000 })
  fs.rmSync(home, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)
  return { ran: f.ran(), text: r.stdout.replace(/\x1b\[[0-9;]*m/g, '') }
}
const LAZY_CASES = [ // what is missing, the Git tab's view, calls that would start the program there
  ['HEAD^{tree}', 'status', ['status --porcelain --ignore-submodules=dirty', 'status --porcelain=v1 -b --ignore-submodules=dirty']],
  ['HEAD', 'graph', ['log --oneline -8', 'rev-list --left-right --count @{upstream}...HEAD', 'log --graph --all --decorate --oneline --color=never -n 60']],
]

test('the partial clone is live: without GIT_NO_LAZY_FETCH each of these calls starts the program', () => {
  for (const [missing, , wanted] of LAZY_CASES) {
    const f = partialRepo(missing)
    for (const args of [...wanted, missing === 'HEAD' ? 'log -1 --format=%h' : 'status --porcelain']) {
      f.ran()
      for (const [value, runs] of [[undefined, true], ['1', false]]) {
        spawnSync('git', ['-C', f.repo, ...FLAGS, ...args.split(' ')], { env: { ...f.env, ...(value && { GIT_NO_LAZY_FETCH: value }) } })
        assert.equal(f.ran(), runs, `${args} with ${value}`)
      }
    }
    f.cleanup()
  }
})

test('hooks/: no git call of the core or the Git tab fetches a missing object', async () => {
  for (const way of ['core.sshCommand', 'remote.o.uploadpack']) {
    for (const [missing, view, wanted] of LAZY_CASES) {
      const f = partialRepo(missing, way)
      const { calls } = await wholePlugin(f, view)
      assert.deepEqual(calls.filter((c) => c.ran).map((c) => c.args), [], way)
      for (const args of wanted) assert.ok(calls.some((c) => c.args === args), 'not asked: ' + args + ' in ' + JSON.stringify(calls.map((c) => c.args)))
      for (const c of calls) assert.equal(c.env?.GIT_NO_LAZY_FETCH, '1', c.args)
      f.cleanup()
    }
  }
})

test('bin/session-dock: no git call fetches a missing object, and the view comes at once', () => {
  for (const way of ['core.sshCommand', 'remote.o.uploadpack']) {
    for (const [missing] of LAZY_CASES) {
      const f = partialRepo(missing, way)
      const r = terminalView(f)
      assert.equal(r.ran, false, missing + ' ' + way)
      assert.match(r.text, /branch: \S+\n/)
      f.cleanup()
    }
  }
})

test('a real partial clone still shows its changed file in every view', async () => {
  const base = tmp('sdock-clone-'), from = path.join(base, 'from'), repo = path.join(base, 'repo')
  const g = (...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...args], { env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
  fs.mkdirSync(from); g('-C', from, 'init', '-q', '-b', 'main'); g('-C', from, 'config', 'uploadpack.allowFilter', 'true')
  for (const text of ['one\n', 'two\n']) { fs.writeFileSync(path.join(from, 'a.txt'), text); g('-C', from, 'add', '-A'); g('-C', from, 'commit', '-q', '-m', text.trim()) }
  g('clone', '-q', '--filter=blob:none', 'file://' + from, repo)
  assert.match(g('-C', repo, 'rev-list', '--objects', '--all', '--missing=print'), /^\?/m) // the first version of a.txt is not here
  fs.writeFileSync(path.join(repo, 'a.txt'), 'changed\n')
  const f = { repo, env: { ...env }, ran: () => false }
  const { record } = await wholePlugin(f, 'status')
  assert.deepEqual([record.view.git.dirty, record.view.git.status, record.view.git.log.split('\n').length], [1, 'M a.txt', 2])
  assert.match(terminalView(f).text, /uncommitted: 1\n/)
  fs.rmSync(base, { recursive: true, force: true })
})

test('status.branch=true in the config: the branch line is not counted as an uncommitted file', async () => {
  const base = tmp('sdock-branch-'), repo = path.join(base, 'repo')
  const g = (...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...args], { env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
  fs.mkdirSync(repo); g('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n'); g('add', '-A'); g('commit', '-q', '-m', 'one'); g('config', 'status.branch', 'true')
  assert.equal(g('status', '--short'), '## main\n') // the setting works in this git
  const f = { repo, env: { ...env }, ran: () => false }
  const { record } = await wholePlugin(f, 'status')
  assert.deepEqual([record.view.git.branch, record.view.git.dirty, record.view.git.status], ['main', 0, ''])
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')
  assert.equal((await wholePlugin(f, 'status')).record.view.git.dirty, 1)
  assert.match(terminalView(f).text, /uncommitted: 1\n/)
  fs.rmSync(base, { recursive: true, force: true })
})

test('a partial clone whose status needs a missing object: every view says "not read", none says "no repository" or "clean"', async () => {
  const base = tmp('sdock-clone-'), from = path.join(base, 'from'), repo = path.join(base, 'repo')
  const g = (...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
  const lines = Array.from({ length: 40 }, (_, i) => i + '\n').join('')
  fs.mkdirSync(from); g('-C', from, 'init', '-q', '-b', 'main'); g('-C', from, 'config', 'uploadpack.allowFilter', 'true')
  fs.writeFileSync(path.join(from, 'a.txt'), lines); g('-C', from, 'add', '-A'); g('-C', from, 'commit', '-q', '-m', 'one')
  fs.rmSync(path.join(from, 'a.txt')); fs.writeFileSync(path.join(from, 'b.txt'), lines + 'more\n'); g('-C', from, 'add', '-A'); g('-C', from, 'commit', '-q', '-m', 'two')
  g('clone', '-q', '--filter=blob:none', 'file://' + from, repo)
  g('-C', repo, 'reset', '-q', '--soft', 'HEAD~1') // to see the rename, git compares with the first version of a.txt, which is not here
  const { SAFE_ENV } = await import(path.join(ROOT, 'hooks', 'lib', 'util.js'))
  for (const [who, call] of Object.entries(CALLERS)) {
    const r = await call(repo, { ...env, ...(who === 'Git tab' && SAFE_ENV) }) // here the tab runs alone; in the plugin the core's ctx.run sets it
    assert.equal(r.dirty, null, who)
    assert.match(r.text, /status not read/, who); assert.doesNotMatch(r.text, /clean|Not a git repository/, who)
  }
  fs.rmSync(base, { recursive: true, force: true })
})
