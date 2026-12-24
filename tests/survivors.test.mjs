// Survivor ledger (mutation contract, section 3): a ledger line that no longer occurs in its file is stale.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const ledger = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'survivors.json'), 'utf8'))

test('survivors.json: every entry is complete and its line still occurs in its file', () => {
  for (const e of ledger) {
    assert.ok(['equivalent', 'unreachable', 'untestable', 'hang', 'open'].includes(e.class), `${e.file}: class ${e.class}`)
    assert.ok(['measured', 'read'].includes(e.evidence), `${e.file}: evidence ${e.evidence}`)
    assert.ok(e.reason && e.operator && e.line, `${e.file}: incomplete entry`)
    const lines = fs.readFileSync(path.join(ROOT, e.file), 'utf8').split('\n').map((l) => l.trim())
    assert.ok(lines.includes(e.line), `stale ledger entry: "${e.line}" no longer occurs in ${e.file}`)
  }
  const counts = {}
  for (const e of ledger) counts[e.class + '/' + e.evidence] = (counts[e.class + '/' + e.evidence] ?? 0) + 1
  console.log('survivor ledger:', JSON.stringify(counts))
})
