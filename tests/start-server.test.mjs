// PBq1229-3 (FT-26): the helper that starts `session-dock serve` for the tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { freePort, request, startServer, tmp } from './helpers.mjs'

const home = { SESSION_DOCK_HOME: '/nonexistent' }
// Holds a port until the test ends, also when it fails: an open listener would keep the run from ending.
const holdPort = (t) => new Promise((resolve, reject) => {
  const s = net.createServer()
  t.after(() => s.close())
  s.on('error', reject)
  s.listen(0, '127.0.0.1', () => resolve(s.address().port))
})
// A server that comes up ends with its test, also where the test expects none.
const start = async (t, options) => {
  const s = await startServer('/', { ...options, env: { ...home, ...options.env } })
  t.after(() => s.child.kill())
  return s
}

test('startServer: a port that another process took meanwhile leads to a new one', async (t) => {
  const held = await holdPort(t), asked = []
  const nextPort = async () => { asked.push(asked.length ? await freePort() : held); return asked.at(-1) }
  const s = await start(t, { nextPort })
  assert.deepEqual([asked[0], s.port === held, s.port], [held, false, asked.at(-1)])
  assert.match(s.banner, new RegExp(`http://127\\.0\\.0\\.1:${s.port} `))
  assert.equal((await request(s.port, 'GET', '/state', { host: `127.0.0.1:${s.port}` })).status, 200)
})

test('startServer: it gives up after five more tries', async (t) => {
  const held = await holdPort(t)
  let asked = 0
  await assert.rejects(start(t, { nextPort: async () => { asked++; return held } }), new RegExp(`server exited before it listened: .*port ${held} is in use`))
  assert.equal(asked, 6)
})

test('startServer: any other early end fails at once and says why', async (t) => {
  const dir = tmp('sdock-start-'), hook = path.join(dir, 'hook.cjs')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(hook, "require('net').Server.prototype.listen = function () { process.nextTick(() => this.emit('error', new Error('no such luck'))) }")
  let asked = 0
  await assert.rejects(start(t, { env: { NODE_OPTIONS: `--require ${hook}` }, nextPort: async () => { asked++; return freePort() } }), /server exited before it listened: session-dock: no such luck/)
  assert.equal(asked, 1)
})
