// A card whose only table lines are separator rows must render, not fall back to "No dock card"
// (a render error used to be swallowed by the missing-card handler).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { BIN, tmp } from './helpers.mjs'

const render = (card) => {
  const home = tmp(), proj = tmp('sdock-proj-')
  fs.mkdirSync(path.join(proj, '.claude'))
  if (card !== null) fs.writeFileSync(path.join(proj, '.claude', 'dock.md'), card)
  const out = execFileSync(process.execPath, [BIN, 'render', proj], { env: { ...process.env, SESSION_DOCK_HOME: home }, encoding: 'utf8' })
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true })
  return out
}

test('separator-only table rows do not hide the card', () => {
  for (const sep of ['|---|---|', '| :--- |', '|--|']) {
    const out = render(`# Plan\n${sep}\n- item after\n`)
    assert.match(out, /PLAN/, sep)
    assert.match(out, /item after/, sep)
    assert.doesNotMatch(out, /NO DOCK CARD/, sep)
  }
})

test('a missing card still shows the hint, a real table still renders', () => {
  assert.match(render(null), /NO DOCK CARD/)
  assert.match(render('| k | v |\n|---|---|\n| name | value |\n'), /name.*value/)
})
