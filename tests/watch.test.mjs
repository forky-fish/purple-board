// The watch sidebar survives a render error and recovers on the next change.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { BIN, tmp, writeRecord } from './helpers.mjs'

const rec = (cost) => ({ v: 2, updatedAt: Date.now(), view: { session: { id: 's', cwd: PROJ, name: 'WATCH-OK' }, usage: { costUsd: cost }, git: {}, commits: [] }, state: {} })
let PROJ
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('a throwing render shows an error line, keeps the process alive and recovers', async () => {
  const home = tmp(); PROJ = tmp('sdock-proj-')
  const card = path.join(PROJ, '.claude', 'dock.md')
  fs.mkdirSync(path.dirname(card)); fs.writeFileSync(card, '# One\n')
  writeRecord(home, rec('not a number')) // costUsd.toFixed throws in the overview
  const child = spawn(process.execPath, [BIN, 'watch', PROJ], { env: { ...process.env, SESSION_DOCK_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = '', exited = null
  child.stdout.on('data', (c) => { out += c }); child.stderr.on('data', (c) => { out += c })
  child.on('exit', (code) => { exited = code })
  try {
    await sleep(800)
    assert.equal(exited, null, 'process still running after the failing first draw')
    assert.match(out, /dock render error/)
    writeRecord(home, rec(1.5)); fs.writeFileSync(card, '# Two\n') // fix the record, trigger fs.watch
    await sleep(800)
    assert.equal(exited, null)
    assert.match(out, /WATCH-OK/, 'recovered and drew the session')
  } finally {
    child.kill(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(PROJ, { recursive: true, force: true })
  }
})
