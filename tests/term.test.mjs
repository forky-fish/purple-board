// PB-3: control sequences from the card, git and session state never reach the terminal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { BIN, tmp, writeRecord } from './helpers.mjs'

const OSC_TITLE = '\x1b]0;TITLE-SET\x07'
const OSC_CLIP = '\x1b]52;c;RlI0\x07'

test('render strips OSC title and OSC 52 sequences from card, commit subject and state', () => {
  const home = tmp(), proj = tmp('sdock-proj-')
  fs.mkdirSync(path.join(proj, '.claude'))
  fs.writeFileSync(path.join(proj, '.claude', 'dock.md'), `# Dock\n- Next: ${OSC_TITLE} and ${OSC_CLIP} end\n`)
  const g = (...a) => execFileSync('git', ['-C', proj, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
  g('init', '-q'); g('commit', '-q', '--allow-empty', '-m', `subject ${OSC_CLIP}`)
  writeRecord(home, { v: 2, updatedAt: Date.now(), view: { session: { id: 's', cwd: proj, name: `n${OSC_TITLE}` }, commits: [`c ${OSC_CLIP}`] }, state: {} })
  const out = execFileSync(process.execPath, [BIN, 'render', proj], { env: { ...process.env, SESSION_DOCK_HOME: home }, encoding: 'utf8' })
  assert.ok(out.includes('Dock'.toUpperCase()), 'card rendered')
  assert.ok(out.includes('subject'), 'git facts rendered')
  assert.ok(!out.includes('\x07'), 'no BEL')
  assert.ok(!/\x1b\]/.test(out), 'no OSC introducer')
  assert.ok(!out.includes('\x1b]52') && !out.includes('\x1b]0'), 'no title or clipboard sequence')
  // only our own colour codes remain
  assert.ok(!/\x1b(?!\[[0-9;]*m)/.test(out), 'only SGR escapes')
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true })
})

test('render strips bidirectional controls: text is shown in the order it is stored', () => {
  const home = tmp(), proj = tmp('sdock-proj-')
  const marks = ['\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069']
  fs.mkdirSync(path.join(proj, '.claude'))
  fs.writeFileSync(path.join(proj, '.claude', 'dock.md'), '# Dock\n- ' + marks.map((m, i) => `w${i}${m}x`).join('-') + ' \u2029\u202f\u2065\u206a שלום\n')
  writeRecord(home, { v: 2, updatedAt: Date.now(), view: { session: { id: 's', cwd: proj, name: 'gpj\u202eexe.png' }, commits: [] }, state: {} })
  const out = execFileSync(process.execPath, [BIN, 'render', proj], { env: { ...process.env, SESSION_DOCK_HOME: home, COLUMNS: '200' }, encoding: 'utf8' })
  for (const m of marks) assert.ok(!out.includes(m), 'U+' + m.codePointAt(0).toString(16))
  assert.ok(out.includes('gpjexe.png'))
  const text = out.replace(/\x1b\[[0-9;]*m/g, '')
  for (let i = 0; i < marks.length; i++) assert.ok(text.includes(`w${i}x`), 'w' + i)
  assert.ok(text.includes('שלום') && text.includes('\u2065') && text.includes('\u206a'), 'right-to-left letters and the neighbours of the two ranges stay')
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true })
})
