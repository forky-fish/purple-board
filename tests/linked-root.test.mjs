// PBq1229b-22: a project that is opened through a link is the same project. Git answers with the real path, and a record or
// an argument can hold the other one. Real folders, links and git; nothing here is a stand-in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { BIN, ROOT, request, startServer, tmp, writeRecord } from './helpers.mjs'

const { default: git } = await import(path.join(ROOT, 'hooks', 'modules', 'git.js'))
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
delete env.SESSION_DOCK_SESSION; delete env.SESSION_DOCK_FILE

// real/proj (a repository, with nested/ and sub/in/ in it), real/plain/inner; `up` links to real, `at` to proj, `plain` to plain
function folders() {
  const base = tmp('sdock-link-'), real = path.join(base, 'real')
  for (const dir of ['proj', 'proj/nested', 'proj/sub/in', 'plain/inner']) {
    const at = path.join(real, dir); fs.mkdirSync(at, { recursive: true })
    assert.equal(spawnSync('git', ['init', '-q', '-b', 'main', at], { env }).status, 0)
  }
  fs.symlinkSync('real', path.join(base, 'up')); fs.symlinkSync('real/proj', path.join(base, 'at')); fs.symlinkSync('real/plain', path.join(base, 'plain'))
  return (name) => path.join(base, name)
}

async function listed(root) {
  const live = {}, store = {}
  await git.load({
    root, state: {}, data: (id, make) => (store[id] ||= make()), live: (id) => (live[id] ||= {}),
    readFile: async (p) => fs.readFileSync(p, 'utf8'), gitConfigCount: async () => undefined,
    run: async (argv, _ms, cwd = root, more = {}) => { const r = spawnSync(argv[0], argv.slice(1), { cwd, env: { ...env, ...more }, encoding: 'utf8' }); return { exitCode: r.status, stdout: r.stdout } },
  })
  return live.git.repos.map((r) => r.rel)
}

test('Git tab: a root behind a link has its repository once, as ".", and the nested ones', async () => {
  const at = folders(), all = ['.', 'nested', 'sub/in']
  for (const root of ['real/proj', 'up/proj', 'at']) assert.deepEqual(await listed(at(root)), all, root)
  for (const root of ['real/proj/sub', 'up/proj/sub', 'at/sub']) assert.deepEqual(await listed(at(root)), ['proj (outside root)', 'in'], root) // the root is in the repository
  for (const root of ['real/plain', 'up/plain', 'plain']) assert.deepEqual(await listed(at(root)), ['inner'], root) // no repository around it
  const odd = at('real/t\nop'); assert.equal(spawnSync('git', ['init', '-q', '-b', 'main', odd], { env }).status, 0)
  assert.deepEqual(await listed(odd), ['.'], 'a line break in the name')
})

const record = (id, cwd, age = 0) => ({ v: 2, updatedAt: Date.now() - age, state: {}, view: { session: { id, cwd, name: 'N-' + id }, usage: {}, git: {}, commits: [] } })
const dock = (home, ...args) => spawnSync(process.execPath, [BIN, ...args], { env: { ...env, SESSION_DOCK_HOME: home }, encoding: 'utf8' }).stdout

test('session-dock: a folder and a link to it show the same session, whichever of them the record has', () => {
  const at = folders()
  for (const [recorded, given] of [['real/proj', 'at'], ['real/proj', 'up/proj'], ['at', 'real/proj'], ['at', 'up/proj'], ['real/proj', 'real/proj']]) {
    const home = tmp('sdock-home-'); writeRecord(home, record('mine', at(recorded))); writeRecord(home, record('other', at('real/plain'), -5000)) // newer, of another folder
    assert.match(dock(home, 'render', at(given)), /N-mine/, given); assert.doesNotMatch(dock(home, 'render', at(given)), /N-other/)
    assert.equal(dock(home, 'reset', at(given)), 'reset requested\n'); assert.ok(fs.existsSync(path.join(home, 'cmd', 'mine.json')))
  }
  const home = tmp('sdock-home-'), gone = at('gone'); writeRecord(home, record('left', gone)); writeRecord(home, record('empty', undefined, -5000))
  assert.match(dock(home, 'render', gone), /N-left/) // a folder that is no longer there: by its name
  assert.doesNotMatch(dock(home, 'render', at('gone2')), /N-/)
  writeRecord(home, record('nowhere', '', -9000)) // a record without a folder is of none, also not of the one the command runs in
  assert.doesNotMatch(spawnSync(process.execPath, [BIN, 'render'], { cwd: at('real/plain'), env: { ...env, SESSION_DOCK_HOME: home }, encoding: 'utf8' }).stdout, /N-/)
})

test('serve: through a link the page has the session and the notes that the plugin writes', async () => {
  const at = folders(), { notePath, slug } = await import(path.join(ROOT, 'hooks', 'modules', 'notes.js'))
  // the folder of the record, the given one, the hours since the last session, the folder that names the file
  for (const [recorded, given, hours, named] of [
    ['real/proj', 'at', 0, 'real/proj'], ['at', 'real/proj', 0, 'at'],
    ['at', 'at', 25, 'at'], ['at', 'real/proj', 25, 'at'], ['real/proj', 'at', 25, 'real/proj'], // no session to show any more, the notes are the same
    [null, 'at', 0, 'real/proj'], [null, 'at', 0, 'at'], // no record left: the file that is there
  ]) {
    const home = tmp('sdock-home-'), then = Date.now() / 1000 - hours * 3600
    if (recorded) { writeRecord(home, record('mine', at(recorded), hours * 3600e3)); fs.utimesSync(path.join(home, 'sessions', 'mine.json'), then, then) }
    const file = notePath({ dir: home, root: at(named) }, 'project'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '- [ ] mine\n')
    const { child, port } = await startServer(at(given), { env: { SESSION_DOCK_HOME: home } })
    try {
      const headers = { host: `127.0.0.1:${port}`, 'content-type': 'application/json' }, get = async (url) => JSON.parse((await request(port, 'GET', url, headers)).body)
      if (recorded && !hours) { assert.equal((await get('/state')).view.session.id, 'mine'); assert.equal((await get('/sessions')).current, 'mine') }
      assert.deepEqual((await get('/notes')).project.map((n) => n.text), ['mine'], [recorded, given, hours, named].join())
      const added = await request(port, 'POST', '/notes', headers, JSON.stringify({ op: 'add', scope: 'project', text: 'new' })); assert.ok(added.status < 300)
      assert.deepEqual(JSON.parse(added.body).project.map((n) => n.text), ['mine', 'new']) // the answer is of the same file
      assert.equal(fs.readFileSync(file, 'utf8'), '- [ ] mine\n- [ ] new\n'); assert.equal(fs.readdirSync(path.dirname(file)).length, 1) // no second file
    } finally { child.kill() }
  }
  const home = tmp('sdock-home-'), old = path.join(home, 'notes', 'projects', slug(at('at')) + '.md'); fs.mkdirSync(path.dirname(old), { recursive: true }); fs.writeFileSync(old, '- [ ] before\n')
  const { child, port } = await startServer(at('at'), { env: { SESSION_DOCK_HOME: home } }) // no record, and a file from before the hash in the name
  try { assert.deepEqual(JSON.parse((await request(port, 'GET', '/notes', { host: `127.0.0.1:${port}` })).body).project.map((n) => n.text), ['before']) } finally { child.kill() }
})
