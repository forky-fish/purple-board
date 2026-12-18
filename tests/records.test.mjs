// PB-6: old session records are pruned at session start; the views read only recent ones by file time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { BIN, ROOT, tmp, writeRecord } from './helpers.mjs'

const DAY = 24 * 3600 * 1000
const age = (home, id, days) => { const t = new Date(Date.now() - days * DAY); fs.utimesSync(path.join(home, 'sessions', id + '.json'), t, t) }
const rec = (id, cwd, name, updatedAt) => ({ v: 2, updatedAt, view: { session: { id, cwd, name }, usage: {}, git: {}, commits: [] }, state: {} })

test('prune: records older than 30 days are removed, others kept', async () => {
  const { pruneRecords } = await import(path.join(ROOT, 'hooks', 'register.js'))
  const home = tmp()
  for (const [id, days] of [['old', 40], ['mid', 10], ['new', 0]]) { writeRecord(home, rec(id, '/x', id, Date.now())); age(home, id, days) }
  fs.writeFileSync(path.join(home, 'sessions', 'keep.txt'), 'not a record')
  const $ = { fs: {
    list: async (d) => fs.readdirSync(d).map((name) => { const st = fs.statSync(path.join(d, name)); return { name, kind: st.isFile() ? 'file' : 'other', mtimeMs: st.mtimeMs } }),
    remove: async (p) => fs.rmSync(p),
  } }
  await pruneRecords($, home)
  assert.deepEqual(fs.readdirSync(path.join(home, 'sessions')).sort(), ['keep.txt', 'mid.json', 'new.json'])
  fs.rmSync(home, { recursive: true, force: true })
})

test('views: allRecords reads only records of the last 24 h by file time; --session still finds an old one', () => {
  const home = tmp(), proj = tmp('sdock-proj-')
  // the old file claims the newest updatedAt: only its file time keeps it out
  writeRecord(home, rec('recent', proj, 'RECENT-SESSION', Date.now() - 1000)); age(home, 'recent', 0)
  writeRecord(home, rec('stale', proj, 'STALE-SESSION', Date.now())); age(home, 'stale', 3)
  const run = (...a) => execFileSync(process.execPath, [BIN, 'render', proj, ...a], { env: { ...process.env, SESSION_DOCK_HOME: home }, encoding: 'utf8' })
  const out = run()
  assert.match(out, /RECENT-SESSION/)
  assert.doesNotMatch(out, /STALE-SESSION/)
  assert.match(run('--session', 'stale'), /STALE-SESSION/)
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true })
})
