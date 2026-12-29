// PBq1229-3 (FT-26): the helper that starts `session-dock serve` for the tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { freePort, request, startServer, tmp } from './helpers.mjs'

const home = { SESSION_DOCK_HOME: '/nonexistent' }
const holder = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => resolve(s)) })

test('startServer: a port that another process took meanwhile leads to a new one', async () => {
  const taken = await holder(), held = taken.address().port, asked = []
  const nextPort = async () => { asked.push(asked.length ? await freePort() : held); return asked.at(-1) }
  const s = await startServer('/', { env: home, nextPort })
  try {
    assert.deepEqual([asked[0], s.port === held, s.port], [held, false, asked.at(-1)])
    assert.match(s.banner, new RegExp(`http://127\\.0\\.0\\.1:${s.port} `))
    assert.equal((await request(s.port, 'GET', '/state', { host: `127.0.0.1:${s.port}` })).status, 200)
  } finally { s.child.kill(); taken.close() }
})

test('startServer: it gives up after five more tries', async () => {
  const taken = await holder(), held = taken.address().port
  let asked = 0
  await assert.rejects(startServer('/', { env: home, nextPort: async () => { asked++; return held } }), new RegExp(`server exited before it listened: .*port ${held} is in use`))
  assert.equal(asked, 6)
  taken.close()
})

test('startServer: any other early end fails at once and says why', async () => {
  const dir = tmp('sdock-start-'), hook = path.join(dir, 'hook.cjs')
  fs.writeFileSync(hook, "require('net').Server.prototype.listen = function () { process.nextTick(() => this.emit('error', new Error('no such luck'))) }")
  let asked = 0
  await assert.rejects(startServer('/', { env: { ...home, NODE_OPTIONS: `--require ${hook}` }, nextPort: async () => { asked++; return freePort() } }), /server exited before it listened: session-dock: no such luck/)
  assert.equal(asked, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})
