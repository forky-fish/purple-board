// PB-2: the browser view answers only to its own Host and accepts writes only from its own page.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { BIN, tmp, freePort, request, writeRecord } from './helpers.mjs'

let child, port, home, proj
const json = { 'content-type': 'application/json' }
const note = JSON.stringify({ op: 'add', scope: 'global', text: 'planted' })
const notesFile = () => path.join(home, 'notes', 'global.md')

before(async () => {
  home = tmp(); proj = tmp('sdock-proj-'); port = await freePort()
  writeRecord(home, { v: 2, updatedAt: Date.now(), view: { session: { id: 's1', cwd: proj, name: 'n' } }, state: {} })
  child = spawn(process.execPath, [BIN, 'serve', proj], {
    env: { ...process.env, SESSION_DOCK_HOME: home, SESSION_DOCK_PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'],
  })
  await new Promise((resolve, reject) => { // a server that never listens fails the run instead of hanging it
    child.stdout.once('data', resolve)
    child.once('exit', () => reject(new Error('server exited before it listened')))
    setTimeout(() => reject(new Error('server did not start')), 8000).unref()
  })
})
after(() => { child.kill(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true }) })

const own = () => `127.0.0.1:${port}`

test('foreign Host is refused with 421 on GET and POST', async () => {
  for (const [m, u, h, b] of [['GET', '/state', {}], ['GET', '/sessions', {}], ['POST', '/notes', json, note], ['POST', '/reset', json, '{}']]) {
    const r = await request(port, m, u, { host: 'evil.example', ...h }, b)
    assert.equal(r.status, 421, `${m} ${u}`)
  }
  assert.equal(fs.existsSync(notesFile()), false)
})

test('POST with a foreign Origin, cross-site fetch metadata or a non-JSON body is refused with 403', async () => {
  const base = { host: own() }
  const cases = [
    { ...base, ...json, origin: 'http://evil.example' },
    { ...base, ...json, 'sec-fetch-site': 'cross-site' },
    { ...base, 'content-type': 'text/plain' },
    { ...base },
  ]
  for (const h of cases) assert.equal((await request(port, 'POST', '/notes', h, note)).status, 403, JSON.stringify(h))
  assert.equal(fs.existsSync(notesFile()), false)
})

test('the right Host still works: reads, and a same-origin JSON POST', async () => {
  assert.equal((await request(port, 'GET', '/state', { host: own() })).status, 200)
  assert.equal((await request(port, 'GET', '/sessions', { host: `localhost:${port}` })).status, 200)
  const r = await request(port, 'POST', '/notes', { host: own(), ...json, origin: `http://${own()}` }, note)
  assert.equal(r.status, 200)
  assert.match(fs.readFileSync(notesFile(), 'utf8'), /planted/)
  assert.equal((await request(port, 'POST', '/reset', { host: own(), ...json }, '{}')).status, 204)
})
