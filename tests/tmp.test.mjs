// PBq1229b-14: a test process removes its folders, also when it fails or is ended; what SIGKILL leaves goes at the next start.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { ROOT, remove, tmp } from './helpers.mjs'

const HELPERS = pathToFileURL(path.join(ROOT, 'tests', 'helpers.mjs')).href
const START = `const { tmp } = await import(${JSON.stringify(HELPERS)}); const fs = await import('node:fs'); const dir = tmp('sdock-x-'); fs.writeFileSync(dir + '/file', '1'); console.log(dir);`
const args = (code) => ['--input-type=module', '-e', START + code]
const SPACE = (() => { try { return fs.readlinkSync('/proc/self/ns/pid').match(/\d+/)[0] } catch { return '0' } })()
const left = (base) => fs.readdirSync(base).sort()
const old = (file, minutes = 61) => { const t = new Date(Date.now() - minutes * 60000); fs.utimesSync(file, t, t) }
// a process that made a folder and waits; ends it with the signal
const ended = async (base, signal) => {
  const child = spawn(process.execPath, args('setInterval(() => {}, 1000)'), { env: { ...process.env, TMPDIR: base }, stdio: ['ignore', 'pipe', 'inherit'] })
  const dir = String(await new Promise((r) => child.stdout.once('data', r))).trim()
  assert.ok(fs.existsSync(dir + '/file')); assert.ok(dir.startsWith(base + '/'))
  child.kill(signal)
  assert.deepEqual(await new Promise((r) => child.once('close', (code, by) => r([code, by]))), [null, signal]) // still ends by the signal
}

test('a process that ends, also with an error, leaves no folder', () => {
  const base = tmp()
  for (const [code, status] of [['', 0], ['tmp(); throw new Error("x")', 1], ['process.exit(3)', 3]]) {
    const r = spawnSync(process.execPath, args(code), { env: { ...process.env, TMPDIR: base }, encoding: 'utf8' })
    assert.equal(r.status, status, r.stderr); assert.match(r.stdout, /sdock-x-/); assert.deepEqual(left(base), [], code)
  }
})

test('a process that is ended by a signal leaves no folder', async () => {
  const base = tmp()
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) { await ended(base, signal); assert.deepEqual(left(base), [], signal) }
})

test('what a killed process left goes at a later start: only of a process that is gone, and after an hour', async () => {
  const base = tmp(), start = () => assert.equal(spawnSync(process.execPath, args(''), { env: { ...process.env, TMPDIR: base } }).status, 0)
  await ended(base, 'SIGKILL')
  const [killed] = left(base); assert.match(killed, new RegExp(`^sdock-run-\\d+-${SPACE}-`))
  const others = [`sdock-run-${process.pid}-${SPACE}-lives`, 'sdock-home-other', 'sdock-run-x-other', 'sdock-run-7-other', 'other']
  for (const name of others) { fs.mkdirSync(path.join(base, name)); old(path.join(base, name), 400) }
  start(); assert.deepEqual(left(base), [killed, ...others].sort()) // it is young
  old(path.join(base, killed)); start(); assert.deepEqual(left(base), [...others].sort())
})

test('a folder of another pid namespace goes by its age alone: an id from there says nothing here', async () => {
  const base = tmp(), start = () => assert.equal(spawnSync(process.execPath, args(''), { env: { ...process.env, TMPDIR: base } }).status, 0)
  await ended(base, 'SIGKILL')
  const free = left(base)[0].split('-')[2]; fs.rmSync(path.join(base, left(base)[0]), { recursive: true })
  const names = [free, process.pid].map((pid) => `sdock-run-${pid}-1${SPACE}-other`)
  for (const name of names) { fs.mkdirSync(path.join(base, name)); old(path.join(base, name), 359) }
  start(); assert.deepEqual(left(base), [...names].sort()) // its process may live
  for (const name of names) old(path.join(base, name), 361)
  start(); assert.deepEqual(left(base), [])
})

test('what cannot be removed at once does not keep the rest: a read-only folder goes too, a link only itself', () => {
  const base = tmp(), away = tmp(), locked = path.join(away, 'locked')
  fs.mkdirSync(locked); fs.writeFileSync(path.join(locked, 'mine'), 'kept'); fs.chmodSync(locked, 0o500)
  const code = `const ro = dir + '/a'; fs.mkdirSync(ro + '/deep', { recursive: true }); fs.writeFileSync(ro + '/deep/file', '1')
    for (const at of [ro, dir]) { fs.symlinkSync(${JSON.stringify(locked)}, at + '/link'); fs.symlinkSync(${JSON.stringify(path.join(locked, 'mine'))}, at + '/file-link') }
    fs.chmodSync(ro + '/deep', 0o500); fs.chmodSync(ro, 0o500); fs.mkdirSync(dir + '/z'); fs.writeFileSync(dir + '/z/file', '1'); tmp('sdock-y-')`
  const r = spawnSync(process.execPath, args(code), { env: { ...process.env, TMPDIR: base }, encoding: 'utf8' })
  try {
    assert.equal(r.status, 0, r.stderr); assert.deepEqual(left(base), [])
    assert.deepEqual([fs.readFileSync(path.join(locked, 'mine'), 'utf8'), fs.statSync(locked).mode & 0o777, fs.statSync(path.join(locked, 'mine')).mode & 0o200], ['kept', 0o500, 0o200])
  } finally { fs.chmodSync(locked, 0o700) }
})

test('PBq1229b-21: a link that cannot be removed keeps its target as it is', () => {
  const base = tmp(), target = path.join(base, 'target'), locked = path.join(base, 'locked'), link = path.join(locked, 'link')
  fs.mkdirSync(target); fs.writeFileSync(path.join(target, 'mine'), 'kept'); fs.chmodSync(target, 0o750)
  fs.mkdirSync(locked); fs.symlinkSync(target, link); fs.chmodSync(locked, 0o500)
  assert.ok(fs.realpathSync(link).startsWith(fs.realpathSync(base) + path.sep)) // whatever remove() does, it stays in the folder of this test
  try {
    remove(link)
    assert.deepEqual([left(target), fs.readFileSync(path.join(target, 'mine'), 'utf8'), fs.statSync(target).mode & 0o777], [['mine'], 'kept', 0o750])
  } finally { fs.chmodSync(locked, 0o700) }
})

// The words in two parts, so that this file does not name itself.
const DIRECT = new RegExp('mkd' + 'temp|tmp' + 'dir')
// Files that need the word: it is in the source of a small project, whose tests look at the folder they are given.
const NEED = ['mutate-cli.test.mjs']
test('every test gets its folders from tmp()', () => {
  assert.match("fs.mkdirSync(os.tmp" + "dir() + '/x')", DIRECT); assert.doesNotMatch('env: { TMPDIR: base }', DIRECT)
  for (const file of fs.readdirSync(path.join(ROOT, 'tests'))) {
    if (file !== 'helpers.mjs' && !NEED.includes(file)) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'tests', file), 'utf8'), DIRECT, file)
  }
})
