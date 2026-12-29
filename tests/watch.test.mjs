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

test('a burst of changes is drawn once, not once per event', async () => {
  const home = tmp(); PROJ = tmp('sdock-proj-')
  const card = path.join(PROJ, '.claude', 'dock.md')
  fs.mkdirSync(path.dirname(card)); fs.writeFileSync(card, '# One\n')
  writeRecord(home, rec(1.5))
  const child = spawn(process.execPath, [BIN, 'watch', PROJ], { env: { ...process.env, SESSION_DOCK_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  child.stdout.on('data', (c) => { out += c })
  const until = async (what, ok) => { const end = Date.now() + 15000; while (!ok()) { assert.ok(Date.now() < end, 'timed out: ' + what); await sleep(20) } }
  const draws = () => out.split('\x1b[2J').length - 1
  try {
    await until('first draw', () => draws() >= 1)
    await sleep(300) // the watcher starts right after the first draw
    const before = draws()
    // two files in turn: the kernel joins equal events that follow each other
    for (let i = 1; i <= 10; i++) { fs.writeFileSync(card, '# Change ' + i + '\n'); fs.writeFileSync(card + '.bak', String(i)) }
    await until('the last change', () => /CHANGE 10/.test(out))
    await sleep(500) // time for the draws the other events asked for
    const extra = draws() - before
    assert.ok(extra >= 1 && extra <= 2, extra + ' draws for ten changes') // 2: the 5 s tick can fall into the wait
    // A later change is drawn by its own event as well. By the 5 s tick alone, three in a row would take more than 10 s.
    const start = Date.now()
    for (const n of ['A', 'B', 'C']) { fs.writeFileSync(card, `# Later ${n}\n`); await until('later change ' + n, () => out.includes('LATER ' + n)) }
    assert.ok(Date.now() - start < 8000, `three later changes took ${Date.now() - start} ms`)
  } finally {
    child.kill(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(PROJ, { recursive: true, force: true })
  }
})
