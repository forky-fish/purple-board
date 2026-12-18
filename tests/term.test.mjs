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
