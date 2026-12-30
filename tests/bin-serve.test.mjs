// bin/session-dock `serve`: the browser views' JSON endpoints, notes, artifacts and reset (mutation round H1).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { BIN, ROOT, tmp, request, startServer } from './helpers.mjs'

const NOW = () => Date.now()
const servers = []
after(() => { for (const s of servers) s.kill() })

async function start({ records = [], live = [], card, env = {}, limit = false } = {}) {
  const base = tmp('sdock-srv-')
  const home = path.join(base, '.claude', 'session-dock'), proj = path.join(base, 'proj')
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true }); fs.mkdirSync(path.join(base, '.claude', 'sessions'), { recursive: true }); fs.mkdirSync(path.join(proj, '.claude'), { recursive: true })
  if (card !== undefined) fs.writeFileSync(path.join(proj, '.claude', 'dock.md'), card)
  const rec = (r) => ({ v: 2, updatedAt: NOW(), state: {}, ...r, view: { usage: {}, git: {}, commits: [], ...r.view, session: { cwd: proj, ...r.view?.session } } })
  for (const r of records) { const full = rec(typeof r === 'function' ? r(proj) : r); fs.writeFileSync(path.join(home, 'sessions', full.view.session.id + '.json'), JSON.stringify(full)) }
  live.forEach((l, i) => fs.writeFileSync(path.join(base, '.claude', 'sessions', i + '.json'), typeof l === 'string' ? l : JSON.stringify(l)))
  const { child, port, banner } = await startServer(proj, { env: { ...env, SESSION_DOCK_HOME: home }, limit })
  servers.push(child)
  const json = { host: `127.0.0.1:${port}`, 'content-type': 'application/json' }
  const get = (url) => request(port, 'GET', url, { host: json.host })
  const post = (url, body) => request(port, 'POST', url, json, JSON.stringify(body))
  return { base, home, proj, port, child, banner, get, post, parse: async (url) => JSON.parse((await get(url)).body), stop: () => { child.kill(); fs.rmSync(base, { recursive: true, force: true }) } }
}

test('serve: banner, the page, unknown paths, query strings', async () => {
  const s = await start()
  assert.equal(s.banner, `session-dock: http://127.0.0.1:${s.port} (${s.proj})\n`)
  const page = await s.get('/')
  assert.equal(page.status, 200); assert.equal(page.body, fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8'))
  assert.equal((await s.get('/?x=1')).status, 200)
  assert.equal((await s.get('/nope')).status, 404)
  assert.equal((await s.get('/state?x=1')).status, 200)
  s.stop()
})

test('serve /state: empty without a session; the record plus the card with one', async () => {
  const none = await start({ card: 'my card' })
  assert.deepEqual(await none.parse('/state'), {})
  none.stop()
  const s = await start({ card: 'my card', records: [{ view: { session: { id: 's1', name: 'Named' } }, updatedAt: 1234567890000 }] })
  const state = await s.parse('/state')
  assert.deepEqual([state.card, state.v, state.updatedAt, state.view.session.name], ['my card', 2, 1234567890000, 'Named'])
  const withoutCard = await start({ records: [{ view: { session: { id: 's1' } } }] })
  assert.equal((await withoutCard.parse('/state')).card, '')
  const r = await s.get('/state')
  assert.equal(r.status, 200)
  s.stop(); withoutCard.stop()
})

test('serve /sessions: rows joined with live files, order, names and models; current id', async () => {
  const now = NOW()
  const s = await start({
    records: [
      { view: { session: { id: 'busy1', name: 'rec name', model: 'claude-sonnet-4-5-20250929' }, usage: { contextPercent: 40 }, git: { branch: 'dev' } }, updatedAt: now - 5000 },
      { view: { session: { id: 'idle1', name: 'Idle', model: 'claude-opus-4-1' } }, updatedAt: now - 1000 },
      { view: { session: { id: 'gone1abcdefgh', model: 'Fable 5.2', cwd: '/x/y/proj-z' } }, updatedAt: now - 2000 },
      { view: { session: { id: 'odd1', model: 'strange', cwd: '' } }, updatedAt: now - 3000 },
      { view: { session: { id: 'old1' } }, updatedAt: now - 25 * 3600 * 1000 },
    ],
    live: ['{bad', { sessionId: 'busy1', status: 'busy', name: 'Live name', updatedAt: now + 5000 }, '{also bad', { sessionId: 'idle1', status: 'idle' }, { sessionId: 'odd1', status: 'weird' }, { status: 'busy' }],
  })
  const { rows, current } = await s.parse('/sessions')
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [['busy1', 'busy'], ['idle1', 'idle'], ['odd1', 'idle'], ['gone1abcdefgh', 'gone']])
  const by = Object.fromEntries(rows.map((r) => [r.id, r]))
  assert.equal(by.busy1.name, 'Live name'); assert.equal(by.idle1.name, 'Idle'); assert.equal(by.gone1abcdefgh.name, 'gone1abc')
  assert.deepEqual([by.busy1.model, by.idle1.model, by.gone1abcdefgh.model, by.odd1.model], ['sonnet 4.5', 'opus 4.1', 'fable 5.2', ''])
  assert.deepEqual([by.busy1.context, by.busy1.branch, by.gone1abcdefgh.project, by.odd1.project], [40, 'dev', 'proj-z', ''])
  assert.equal(by.busy1.updatedAt, now + 5000); assert.equal(by.idle1.updatedAt, now - 1000); assert.equal(by.gone1abcdefgh.updatedAt, now - 2000); assert.ok(rows.every((r) => r.id !== 'old1'))
  assert.equal(current, 'idle1') // the newest record of the project folder
  s.stop()
})

const { notePath, slug } = await import(path.join(ROOT, 'hooks', 'modules', 'notes.js')) // the plugin's name for the file
const noteFile = (s, scope) => notePath({ dir: s.home, root: s.proj }, scope)

test('serve /notes: add, toggle, delete with the shown text; wrong text or index changes nothing', async () => {
  const s = await start()
  assert.deepEqual(await s.parse('/notes'), { project: [], global: [] })
  let r = await s.post('/notes', { op: 'add', scope: 'global', text: '  first \n  note  ' })
  assert.equal(r.status, 200); assert.deepEqual(JSON.parse(r.body), { project: [], global: [{ index: 0, done: false, text: 'first note' }] })
  await s.post('/notes', { op: 'add', text: 'proj note' }) // scope defaults to project
  await s.post('/notes', { op: 'add', scope: 'other', text: 'also project' })
  assert.equal(fs.readFileSync(noteFile(s, 'project'), 'utf8'), '- [ ] proj note\n- [ ] also project\n')
  assert.equal(fs.readFileSync(noteFile(s, 'global'), 'utf8'), '- [ ] first note\n')
  await s.post('/notes', { op: 'add', scope: 'global', text: 'x'.repeat(600) })
  assert.equal((await s.parse('/notes')).global[1].text.length, 500)
  for (const bad of [{ op: 'add', text: '' }, { op: 'add', text: '   ' }, { op: 'add' }, { op: 'toggle', index: 0, text: 'wrong' }, { op: 'toggle', index: 9, text: 'proj note' }, { op: 'delete', index: 0, text: 'wrong' }, { op: 'nonsense', index: 0, text: 'proj note' }, { op: 'toggle', index: 0 }]) {
    const before = fs.readFileSync(noteFile(s, 'project'), 'utf8')
    assert.equal((await s.post('/notes', bad)).status, 200)
    assert.equal(fs.readFileSync(noteFile(s, 'project'), 'utf8'), before, JSON.stringify(bad))
  }
  await s.post('/notes', { op: 'toggle', index: 1, text: 'also project' })
  assert.equal(fs.readFileSync(noteFile(s, 'project'), 'utf8'), '- [ ] proj note\n- [x] also project\n')
  assert.deepEqual((await s.parse('/notes')).project, [{ index: 0, done: false, text: 'proj note' }, { index: 1, done: true, text: 'also project' }])
  await s.post('/notes', { op: 'toggle', index: 1, text: 'also project' })
  assert.equal(fs.readFileSync(noteFile(s, 'project'), 'utf8'), '- [ ] proj note\n- [ ] also project\n')
  await s.post('/notes', { op: 'delete', index: 0, text: 'proj note' })
  assert.equal(fs.readFileSync(noteFile(s, 'project'), 'utf8'), '- [ ] also project\n')
  await s.post('/notes', { op: 'delete', scope: 'global', index: 0, text: 'first note' })
  assert.equal((await s.parse('/notes')).global.length, 1)
  fs.writeFileSync(noteFile(s, 'project'), '# Heading\n- [ ] kept\n\ntext line\n- [X] upper\n')
  assert.deepEqual((await s.parse('/notes')).project, [{ index: 1, done: false, text: 'kept' }, { index: 4, done: true, text: 'upper' }])
  await s.post('/notes', { op: 'delete', index: 1, text: 'kept' })
  assert.equal(fs.readFileSync(noteFile(s, 'project'), 'utf8'), '# Heading\n\ntext line\n- [X] upper\n')
  const garbage = await request(s.port, 'POST', '/notes', { host: `127.0.0.1:${s.port}`, 'content-type': 'application/json' }, '{not json')
  assert.equal(garbage.status, 200)
  const get = await request(s.port, 'GET', '/notes?x=1', { host: `127.0.0.1:${s.port}` })
  assert.equal(get.status, 200)
  s.stop()
})

test('serve /artifacts and /artifact-file: only files some session recorded, HTML only, sandboxed', async () => {
  const dirs = tmp('sdock-art-')
  fs.writeFileSync(path.join(dirs, 'unrecorded.html'), 'secret') // exists, but no session recorded it
  const page = path.join(dirs, 'page.html'), other = path.join(dirs, 'other.html'), note = path.join(dirs, 'note.txt'), missing = path.join(dirs, 'gone.html')
  for (const f of [page, other, note]) fs.writeFileSync(f, '<h1>' + path.basename(f) + '</h1>')
  const items = [{ url: 'https://claude.ai/artifact/a', title: 'A', file_path: page }, { url: 'https://claude.ai/artifact/b', title: 'B', file_path: note }, { url: 'https://claude.ai/artifact/c', title: 'C', file_path: missing }, { url: 'https://claude.ai/artifact/d', title: 'D' }]
  const s = await start({ records: [{ view: { session: { id: 'a1' } }, state: { modules: { artifacts: { items } } } }, { view: { session: { id: 'a2', cwd: '/elsewhere' } }, state: { modules: { artifacts: { items: [{ file_path: other }] } } } }] })
  const got = (await s.parse('/artifacts')).items
  assert.deepEqual(got.map((i) => [i.title, i.html]), [['A', true], ['B', false], ['C', false], ['D', false]])
  const file = (p) => s.get('/artifact-file?path=' + encodeURIComponent(p))
  const ok = await file(page)
  assert.equal(ok.status, 200); assert.equal(ok.body, '<h1>page.html</h1>')
  assert.equal((await file(other)).status, 200) // recorded by another session
  for (const bad of [note, missing, path.join(dirs, 'unrecorded.html'), 'page.html', '', '/etc/passwd']) assert.equal((await file(bad)).status, 404, bad)
  assert.equal((await s.get('/artifact-file')).status, 404)
  const raw = await new Promise((resolve) => { import('node:http').then(({ default: http }) => http.get({ host: '127.0.0.1', port: s.port, path: '/artifact-file?path=' + encodeURIComponent(page), headers: { host: `127.0.0.1:${s.port}` } }, (res) => { res.resume(); resolve(res.headers) })) })
  assert.deepEqual([raw['content-type'], raw['content-security-policy'], raw['cache-control']], ['text/html; charset=utf-8', 'sandbox allow-scripts', 'no-store'])
  const none = await start()
  assert.deepEqual(await none.parse('/artifacts'), { items: [] })
  assert.equal((await none.get('/artifact-file?path=' + encodeURIComponent(page))).status, 404)
  s.stop(); none.stop(); fs.rmSync(dirs, { recursive: true, force: true })
})

test('serve /reset: asks the plugin through a command file; 404 without a session; JSON replies are not cached', async () => {
  const none = await start()
  assert.equal((await none.post('/reset', {})).status, 404)
  assert.equal(fs.existsSync(path.join(none.home, 'cmd')), false)
  const s = await start({ records: [{ view: { session: { id: 'sess-9' } } }] })
  const r = await s.post('/reset', {})
  assert.equal(r.status, 204)
  const cmd = JSON.parse(fs.readFileSync(path.join(s.home, 'cmd', 'sess-9.json'), 'utf8'))
  assert.ok(Math.abs(cmd.reset - NOW()) < 10000)
  assert.equal((await s.get('/reset')).status, 404) // only POST
  const head = await new Promise((resolve) => { import('node:http').then(({ default: http }) => http.get({ host: '127.0.0.1', port: s.port, path: '/state', headers: { host: `127.0.0.1:${s.port}` } }, (res) => { res.resume(); resolve(res.headers) })) })
  assert.deepEqual([head['content-type'], head['cache-control']], ['application/json', 'no-store'])
  s.stop(); none.stop()
})

test('serve /reset: the session the page shows is the one that starts over, also when another one is newer', async () => {
  const s = await start({ records: [{ view: { session: { id: 'shown' } }, updatedAt: NOW() - 5000 }, { view: { session: { id: 'newer' } } }, { view: { session: { id: 'old', cwd: '/x' } } }] })
  const old = new Date(NOW() - 48 * 3600_000); fs.utimesSync(path.join(s.home, 'sessions', 'old.json'), old, old)
  fs.writeFileSync(path.join(s.home, 'sessions', 'odd.json'), JSON.stringify({ v: 2, updatedAt: 1, state: {}, view: { session: { id: '../odd', cwd: s.proj } } }))
  const cmds = () => { try { return fs.readdirSync(path.join(s.home, 'cmd')).sort() } catch { return [] } }
  for (const session of ['ghost', '../sessions/shown', '../odd', 'shown.json', '', 7, null, ['shown']]) assert.equal((await s.post('/reset', { session })).status, 404, JSON.stringify(session))
  assert.deepEqual(cmds(), []); assert.equal(fs.existsSync(path.join(s.home, 'odd.json')), false)
  assert.equal((await s.post('/reset', { session: 'shown' })).status, 204); assert.deepEqual(cmds(), ['shown.json'])
  assert.equal((await s.post('/reset', { session: 'old' })).status, 204); assert.deepEqual(cmds(), ['old.json', 'shown.json']) // whatever its age
  assert.equal((await s.post('/reset', {})).status, 204); assert.deepEqual(cmds(), ['newer.json', 'old.json', 'shown.json']) // no id: the newest, as before
  s.stop()
})

test('serve /artifact-file: also a file of the chosen session, whatever its age', async () => {
  const dirs = tmp('sdock-art-'), page = path.join(dirs, 'page.html'), other = path.join(dirs, 'other.html'); fs.writeFileSync(page, 'mine'); fs.writeFileSync(other, 'not chosen')
  const records = [['old', page], ['old2', other]].map(([id, file_path]) => ({ view: { session: { id } }, state: { modules: { artifacts: { items: [{ url: 'https://claude.ai/artifact/a', title: 'A', file_path }] } } } }))
  for (const [env, want] of [[{ SESSION_DOCK_SESSION: 'old' }, [200, 404]], [{}, [404, 404]]]) {
    const s = await start({ records, env }), then = new Date(NOW() - 48 * 3600_000)
    for (const id of ['old', 'old2']) fs.utimesSync(path.join(s.home, 'sessions', id + '.json'), then, then)
    assert.deepEqual([(await s.get('/artifact-file?path=' + encodeURIComponent(page))).status, (await s.get('/artifact-file?path=' + encodeURIComponent(other))).status], want)
    s.stop()
  }
})

test('serve: an oversized body is cut off and the notes stay untouched', async () => {
  const s = await start()
  const big = JSON.stringify({ op: 'add', text: 'y'.repeat(30000) })
  await request(s.port, 'POST', '/notes', { host: `127.0.0.1:${s.port}`, 'content-type': 'application/json' }, big).catch(() => {})
  assert.equal(fs.existsSync(noteFile(s, 'project')), false)
  s.stop()
})

test('serve /sessions: within one status the most recently updated session comes first', async () => {
  const now = NOW()
  const ids = [['a-old', 5000], ['a-new', 1000], ['b-new', 1000], ['b-old', 9000], ['c-mid', 3000]]
  const s = await start({ records: ids.map(([id, age]) => ({ view: { session: { id } }, updatedAt: now - age })) })
  const { rows } = await s.parse('/sessions')
  assert.deepEqual(rows.map((r) => r.id).filter((id) => id !== 'b-new' && id !== 'a-new'), ['c-mid', 'a-old', 'b-old'])
  assert.deepEqual(rows.map((r) => r.updatedAt), [...rows.map((r) => r.updatedAt)].sort((a, b) => b - a))
  s.stop()
})

test('serve: a body of exactly 20000 characters is still read; the page is served for every window size', async () => {
  const s = await start()
  const head = '{"op":"add","text":"', tail = '"}'
  const body = head + 'z'.repeat(20000 - head.length - tail.length) + tail
  assert.equal(body.length, 20000)
  const r = await request(s.port, 'POST', '/notes', { host: `127.0.0.1:${s.port}`, 'content-type': 'application/json' }, body)
  assert.equal(r.status, 200)
  assert.equal((await s.parse('/notes')).project.length, 1)
  s.stop()
})

// PBQ2-3: a note that could not be written is an error for the page, not a 200 with the old list.
test('serve /notes: a failed write answers 500 with the reason, and the server keeps running', async () => {
  const s = await start()
  fs.writeFileSync(path.join(s.home, 'notes'), 'a file where the folder should be')
  for (const scope of ['project', 'global']) {
    const r = await s.post('/notes', { op: 'add', scope, text: 'lost?' })
    assert.equal(r.status, 500, scope)
    assert.deepEqual(Object.keys(JSON.parse(r.body)), ['error']); assert.match(JSON.parse(r.body).error, /EEXIST|ENOTDIR/)
  }
  assert.deepEqual(await s.parse('/notes'), { project: [], global: [] })
  fs.rmSync(path.join(s.home, 'notes'))
  const ok = await s.post('/notes', { op: 'add', text: 'kept' }) // the same server, once the folder can be made
  assert.deepEqual([ok.status, JSON.parse(ok.body).project.map((n) => n.text)], [200, ['kept']])
  s.stop()
})

test('serve /notes: JSON that is no object changes nothing and is no server error', async () => {
  const s = await start()
  for (const body of ['null', '5', '"x"', '[]', '', '{bad']) {
    const r = await request(s.port, 'POST', '/notes', { host: `127.0.0.1:${s.port}`, 'content-type': 'application/json' }, body)
    assert.deepEqual([r.status, JSON.parse(r.body)], [200, { project: [], global: [] }], body)
  }
  s.stop()
})

// PBq1229-1: a change that fails leaves the notes as they were.
const notesOf = (s, scope) => notePath({ dir: s.home, root: s.proj }, scope)
const put = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); if (mode) fs.chmodSync(file, mode) }
const names = (file) => fs.readdirSync(path.dirname(file)).sort()

test('serve /notes: a write that stops half way answers 500 and loses no old note', async () => {
  const s = await start({ limit: true })
  const old = Array.from({ length: 60 }, (_, i) => `- [ ] note number ${i} with some words\n`).join('')
  for (const scope of ['project', 'global']) {
    const file = notesOf(s, scope)
    put(file, old)
    const before = names(file)
    for (const change of [{ op: 'add', text: 'one more' }, { op: 'toggle', index: 0, text: 'note number 0 with some words' }]) {
      const r = await s.post('/notes', { ...change, scope })
      assert.deepEqual([r.status, fs.readFileSync(file, 'utf8') === old, names(file)], [500, true, before], scope + ' ' + change.op)
      assert.match(JSON.parse(r.body).error, /EFBIG/)
    }
    assert.equal((await s.parse('/notes'))[scope].length, 60)
    put(file, '- [ ] short\n') // the same server still writes what fits
    assert.deepEqual([(await s.post('/notes', { op: 'add', scope, text: 'fits' })).status, fs.readFileSync(file, 'utf8')], [200, '- [ ] short\n- [ ] fits\n'])
    assert.deepEqual(names(file), before)
  }
  s.stop()
})

test('serve /notes: a notes file that cannot be read is not taken for an empty one', async () => {
  const dir = tmp('sdock-deny-'), hook = path.join(dir, 'hook.cjs'), deny = path.join(dir, 'deny')
  fs.writeFileSync(hook, `const fs = require('fs'), real = fs.readFileSync
fs.readFileSync = (p, ...rest) => {
  if (/(-[0-9a-f]{8}|global)\\.md$/.test(String(p)) && fs.existsSync(${JSON.stringify(deny)})) throw Object.assign(new Error('EACCES: permission denied, open'), { code: 'EACCES' })
  return real(p, ...rest)
}`)
  const s = await start({ env: { NODE_OPTIONS: `--require ${hook}` } })
  // the file from before the hash can be read: it must not stand in for the unreadable one either
  put(path.join(s.home, 'notes', 'projects', slug(s.proj) + '.md'), '- [ ] from before\n')
  for (const scope of ['project', 'global']) {
    const file = notesOf(s, scope)
    put(file, '- [ ] mine\n')
    const before = names(file)
    fs.writeFileSync(deny, '')
    const r = await s.post('/notes', { op: 'add', scope, text: 'new' })
    assert.deepEqual([r.status, fs.readFileSync(file, 'utf8'), names(file)], [500, '- [ ] mine\n', before], scope)
    assert.match(JSON.parse(r.body).error, /EACCES/)
    assert.equal((await s.get('/notes')).status, 200) // the page keeps its list
    fs.rmSync(deny)
    assert.deepEqual([(await s.post('/notes', { op: 'add', scope, text: 'new' })).status, fs.readFileSync(file, 'utf8')], [200, '- [ ] mine\n- [ ] new\n'], scope)
  }
  s.stop(); fs.rmSync(dir, { recursive: true, force: true })
})

test('serve /notes: a change keeps the mode of the file, a link and a file that is read-only', async (t) => {
  const s = await start()
  const add = async (text) => (await s.post('/notes', { op: 'add', scope: 'global', text })).status
  const file = notesOf(s, 'global'), mode = (f) => (fs.statSync(f).mode & 0o777).toString(8)
  for (const m of [0o600, 0o666]) { // 666: more than the usual umask leaves
    put(file, '- [ ] a\n', m)
    assert.deepEqual([await add('b'), mode(file), names(file)], [200, m.toString(8), ['global.md']])
  }
  fs.rmSync(file)
  const target = path.join(s.base, 'elsewhere', 'mine.md')
  put(target, '- [ ] linked\n'); fs.symlinkSync('../../../elsewhere/mine.md', file)
  assert.deepEqual([await add('b'), fs.lstatSync(file).isSymbolicLink(), fs.readFileSync(target, 'utf8'), names(target)], [200, true, '- [ ] linked\n- [ ] b\n', ['mine.md']])
  fs.rmSync(target) // a link whose file is not there yet
  assert.deepEqual([await add('c'), fs.lstatSync(file).isSymbolicLink(), fs.readFileSync(target, 'utf8')], [200, true, '- [ ] c\n'])
  fs.rmSync(file); put(file, '- [ ] fixed\n', 0o444)
  if (process.getuid?.() !== 0) assert.deepEqual([await add('d'), fs.readFileSync(file, 'utf8'), names(file)], [500, '- [ ] fixed\n', ['global.md']])
  s.stop()
})

// PBQ2-2: a server that cannot listen says so in one line instead of an uncaught error with a stack.
async function failing(port) {
  const child = spawn(process.execPath, [BIN, 'serve', ROOT], { env: { ...process.env, SESSION_DOCK_HOME: '/nonexistent', SESSION_DOCK_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
  servers.push(child)
  let out = '', err = ''
  child.stdout.on('data', (d) => { out += d; child.kill() }) // it listens after all: end it, or the test waits for ever
  child.stderr.on('data', (d) => { err += d })
  const code = await new Promise((resolve) => child.once('close', resolve))
  return { code, out, err }
}

test('serve: a taken port ends with one line and exit 1, and the first server keeps running', async () => {
  const s = await start()
  assert.deepEqual(await failing(s.port), { code: 1, out: '', err: `session-dock: port ${s.port} is in use; set SESSION_DOCK_PORT\n` })
  assert.equal((await s.get('/state')).status, 200)
  s.stop()
})

test('serve: another listen error is named, not called a taken port', async () => {
  // a preload script makes listen fail with EACCES, as a port below 1024 does for a user
  const dir = tmp('sdock-listen-'), hook = path.join(dir, 'hook.cjs')
  fs.writeFileSync(hook, "require('net').Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EACCES: permission denied 127.0.0.1:80'), { code: 'EACCES' }))); return this }\n")
  const before = process.env.NODE_OPTIONS
  process.env.NODE_OPTIONS = `--require ${hook}`
  let r
  try { r = failing(80) } finally { if (before === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = before }
  assert.deepEqual(await r, { code: 1, out: '', err: 'session-dock: listen EACCES: permission denied 127.0.0.1:80\n' })
  fs.rmSync(dir, { recursive: true, force: true })
})

// PBQ2-5: a SESSION_DOCK_PORT that is no port number.
test('serve: a port that is no port number ends with one line that names the variable, and exit 1', async () => {
  for (const port of ['70000', '65536', 'abc', '-1', '80.5', 'Infinity', 'a\nb']) {
    assert.deepEqual(await failing(port), { code: 1, out: '', err: `session-dock: SESSION_DOCK_PORT is no port number: ${JSON.stringify(port)}\n` }, port)
  }
})

test('serve: a usable port is passed on, and without the variable it is 7777', async () => {
  // a preload script prints the port instead of listening: 7777 may belong to a dock that runs on this machine
  const dir = tmp('sdock-port-'), hook = path.join(dir, 'hook.cjs')
  fs.writeFileSync(hook, "require('net').Server.prototype.listen = (port) => { console.log(typeof port, port); process.exit(0) }")
  for (const [given, port] of [[undefined, 7777], ['', 7777], ['0', 0], ['1', 1], ['65535', 65535]]) {
    const env = { ...process.env, SESSION_DOCK_HOME: '/nonexistent', NODE_OPTIONS: `--require ${hook}`, SESSION_DOCK_PORT: given }
    if (given === undefined) delete env.SESSION_DOCK_PORT
    const child = spawn(process.execPath, [BIN, 'serve', ROOT], { env, stdio: ['ignore', 'pipe', 'inherit'] })
    servers.push(child)
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    const code = await new Promise((resolve) => child.once('close', resolve))
    assert.deepEqual([code, out], [0, `number ${port}\n`], String(given))
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

test('PBq1229b-8: /state says "refused" for a card whose real path is outside the folder', async () => {
  const s = await start({ card: 'x', records: [{ view: { session: { id: 's1' } } }] }), card = path.join(s.proj, '.claude', 'dock.md'), secret = path.join(s.base, 'secret.md')
  fs.writeFileSync(secret, 'SECRET'); fs.rmSync(card); fs.symlinkSync(secret, card)
  assert.equal((await s.parse('/state')).card, 'Refused: .claude/dock.md is not a path inside the session folder.')
  fs.rmSync(card); fs.writeFileSync(card, 'my card'); assert.equal((await s.parse('/state')).card, 'my card'); s.stop()
  const own = await start({ env: { SESSION_DOCK_FILE: secret }, records: [{ view: { session: { id: 's1' } } }] }); fs.mkdirSync(path.dirname(secret), { recursive: true }); fs.writeFileSync(secret, 'SECRET')
  assert.equal((await own.parse('/state')).card, 'SECRET'); own.stop(); fs.rmSync(path.dirname(secret), { recursive: true, force: true })
})

test('PBq1229b-9: /state sends the card without control characters, as the terminal view shows it', async () => {
  const s = await start({ card: '# a\u202eb\x1b[31mc\r\n\td\n', records: [{ view: { session: { id: 's1' } } }] })
  assert.equal((await s.parse('/state')).card, '# ab[31mc\n\td\n'); s.stop()
})

test('PBq1229b-18: a reset for a session that has ended is refused, in the page and in the terminal', async () => {
  const quiet = NOW() - 5 * 60000, s = await start({ live: [{ sessionId: 'on' }], records: [{ updatedAt: quiet - 1000, view: { session: { id: 'on' } } }, { updatedAt: quiet, view: { session: { id: 'over' } } }, { updatedAt: NOW() - 20000, view: { session: { id: 'fresh' } } }] })
  const asked = () => { try { return fs.readdirSync(path.join(s.home, 'cmd')).sort() } catch { return [] } }, code = async (session) => (await s.post('/reset', { session })).status
  const cli = (id) => spawnSync(process.execPath, [BIN, 'reset', s.proj, '--session', id], { env: { ...process.env, SESSION_DOCK_HOME: s.home }, encoding: 'utf8' }).stdout.trim()
  assert.equal(await code('over'), 409); assert.equal(cli('over'), 'this session has ended'); assert.deepEqual(asked(), [])
  assert.equal(await code('none'), 404); assert.deepEqual(asked(), [])
  assert.equal(await code('on'), 204); assert.deepEqual(asked(), ['on.json'])
  assert.equal(await code('fresh'), 204); assert.equal(cli('fresh'), 'reset requested') // written just now: it runs, whatever the list says
  const live = path.join(s.base, '.claude', 'sessions'); fs.rmSync(live, { recursive: true }); assert.equal(await code('over'), 204) // nobody knows
  fs.mkdirSync(live); assert.equal(await code('over'), 204); s.stop()
})
