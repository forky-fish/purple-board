// PBq1224b-3: every project has its own notes file, also when two root paths read the same without punctuation.
// The file from before (without the hash of the path) is read as long as the project has none of its own, and is
// never changed: it holds no path, so nobody can tell which of two such projects its notes belong to.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { BIN, ROOT, freePort, request, tmp } from './helpers.mjs'

const { default: notes, notePath } = await import(path.join(ROOT, 'hooks', 'modules', 'notes.js'))
const el = Object.fromEntries(['Box', 'Text', 'Button', 'Input'].map((k) => [k, (p) => ({ t: k, ...p })]))
const fileOf = (root) => path.basename(notePath({ dir: '/D', root }, 'project'))

// The Notes tab of one project on a real folder.
function tab(dir, root) {
  const live = {}
  const ctx = {
    dir, root, live: (id) => (live[id] ??= {}), invalidate: () => {},
    readFile: async (p) => fs.readFileSync(p, 'utf8'),
    writeFile: async (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) },
  }
  const press = async (key) => { await notes.render(ctx, el)[0].children.find((b) => b.key === 'k-' + key).onPress() }
  return {
    texts: async () => { await notes.load(ctx); return live.notes.project.map((l) => l.text) },
    add: async (text) => { await press('a'); await notes.render(ctx, el).find((n) => n.t === 'Input').onSubmit(text) },
    remove: async () => { await press('d'); await press('d') },
    move: async () => { await press('m') },
    global: async () => { await notes.load(ctx); return live.notes.global.map((l) => l.text) },
  }
}

test('file name: readable part plus eight hex digits of the whole path', () => {
  assert.equal(fileOf('/home/u/proj'), 'home-u-proj-2eccfc35.md') // pinned: another hash would orphan every file
  assert.match(fileOf('/'), /^root-[0-9a-f]{8}\.md$/)
  const tail = 'x'.repeat(90)
  const groups = [['/h/my_app', '/h/my-app', '/h/my.app', '/h/my app'], ['/a/b', '/a-b'], ['/one/' + tail, '/two/' + tail], ['/h/é', '/h/ü', '/h']]
  for (const roots of groups) assert.equal(new Set(roots.map(fileOf)).size, roots.length, roots.join(' '))
  assert.equal(fileOf('/h/my-app/'), fileOf('/h/my-app')) // the same folder
  for (let i = 0; i < 2000; i++) assert.match(fileOf('/p/' + i), /^p-\d+-[0-9a-f]{8}\.md$/) // leading zeros stay
})

test('bin/session-dock names the files like the plugin', () => {
  const code = fs.readFileSync(BIN, 'utf8').match(/^const slug = [\s\S]*?^const notesFile = .*$/m)
  assert.ok(code, 'the functions are not where this test looks for them')
  const notesFile = new Function('path', 'HOME_DIR', code[0] + '; return notesFile')(path, '/D')
  const roots = ['/', '/h/my_app', '/h/my-app/', '/h/é 😀', '/p/368', '/x/' + 'y'.repeat(90), ...Array.from({ length: 200 }, (_, i) => '/p/' + i)]
  assert.equal(path.basename(notesFile('/p/368', 'project')), 'p-368-004aa74a.md') // a hash with a leading zero
  for (const root of roots) assert.equal(notesFile(root, 'project'), notePath({ dir: '/D', root }, 'project'), root)
  assert.equal(notesFile('/h', 'global'), notePath({ dir: '/D', root: '/h' }, 'global'))
})

test('two projects with the same readable part do not share notes', async () => {
  const dir = tmp()
  const a = tab(dir, '/h/my_app'), b = tab(dir, '/h/my-app')
  await a.texts(); await a.add('only a'); await b.texts(); await b.add('only b')
  assert.deepEqual([await a.texts(), await b.texts()], [['only a'], ['only b']])
  assert.equal(fs.readdirSync(path.join(dir, 'notes', 'projects')).length, 2)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('an old file is picked up, stays as it was, and is not read again once the project has its own', async () => {
  const dir = tmp(), old = path.join(dir, 'notes', 'projects', 'h-my-app.md'), source = '# kept\n- [ ] from before\n'
  fs.mkdirSync(path.dirname(old), { recursive: true }); fs.writeFileSync(old, source)
  const a = tab(dir, '/h/my_app'), b = tab(dir, '/h/my-app')
  assert.deepEqual([await a.texts(), await b.texts()], [[undefined, 'from before'], [undefined, 'from before']])
  await a.add('new')
  assert.equal(fs.readFileSync(path.join(dir, 'notes', 'projects', fileOf('/h/my_app')), 'utf8'), source + '- [ ] new\n')
  assert.deepEqual(await b.texts(), [undefined, 'from before'])
  await b.remove()
  assert.deepEqual([await a.texts(), await b.texts()], [[undefined, 'from before', 'new'], [undefined]]) // deleted stays deleted
  assert.equal(fs.readFileSync(old, 'utf8'), source)
  fs.rmSync(dir, { recursive: true, force: true })
})

// PBq1224b-9: a file of its own that holds no note is still the project's file.
test('an own file without a note is not taken for none: what was moved or cleared does not come back from the old file', async () => {
  const dir = tmp(), projects = path.join(dir, 'notes', 'projects'), old = path.join(projects, 'h-my-app.md')
  fs.mkdirSync(projects, { recursive: true }); fs.writeFileSync(old, '- [ ] from before\n')
  const a = tab(dir, '/h/my_app'), b = tab(dir, '/h/my-app')
  const shown = async (t) => (await t.texts()).filter((text) => text !== undefined)
  assert.deepEqual(await shown(a), ['from before'])
  await a.move()
  assert.deepEqual([await shown(a), await a.global()], [[], ['from before']])
  assert.deepEqual(await shown(b), ['from before']) // the other project has no file of its own yet
  fs.writeFileSync(path.join(projects, fileOf('/h/my-app')), '') // emptied by hand
  assert.deepEqual(await shown(b), [])
  assert.equal(fs.readFileSync(old, 'utf8'), '- [ ] from before\n')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('an old file never stands in for the global list', async () => {
  const dir = tmp()
  fs.mkdirSync(path.join(dir, 'notes', 'projects'), { recursive: true }); fs.writeFileSync(path.join(dir, 'notes', 'projects', 'h-x.md'), '- [ ] old\n')
  const live = {}
  await notes.load({ dir, root: '/h/x', live: () => live, readFile: async (p) => fs.readFileSync(p, 'utf8') })
  assert.deepEqual([live.project.length, live.global], [1, []])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the browser view uses the same files: own file first, else the old one, which it never writes', async () => {
  const home = tmp(), base = tmp('sdock-proj-'), proj = path.join(base, 'my_app')
  fs.mkdirSync(proj)
  const folder = path.join(home, 'notes', 'projects')
  const old = path.join(folder, proj.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) + '.md')
  fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(old, '- [ ] from before\n')
  const port = await freePort()
  const child = spawn(process.execPath, [BIN, 'serve', proj], { env: { ...process.env, SESSION_DOCK_HOME: home, SESSION_DOCK_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
  const host = { host: '127.0.0.1:' + port }
  try {
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('serve ended'))) })
    const list = async () => JSON.parse((await request(port, 'GET', '/notes', host)).body).project.map((n) => n.text)
    assert.deepEqual(JSON.parse((await request(port, 'GET', '/notes', host)).body).global, [])
    const post = (body) => request(port, 'POST', '/notes', { ...host, 'content-type': 'application/json' }, JSON.stringify(body))
    assert.deepEqual(await list(), ['from before'])
    assert.equal((await post({ op: 'add', scope: 'project', text: 'new' })).status, 200)
    assert.deepEqual(await list(), ['from before', 'new'])
    assert.equal(fs.readFileSync(path.join(folder, fileOf(proj)), 'utf8'), '- [ ] from before\n- [ ] new\n') // the plugin's name for it
    for (const text of ['from before', 'new']) await post({ op: 'delete', scope: 'project', index: 0, text })
    assert.deepEqual(await list(), [])
    assert.equal(fs.readFileSync(old, 'utf8'), '- [ ] from before\n')
  } finally {
    child.kill(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true })
  }
})
