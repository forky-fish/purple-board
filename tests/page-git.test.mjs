// PBq1228-3: the git line of the page's overview. The whole script of web/index.html runs here, on a page of plain objects.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const script = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1]
async function gitLine(git) {
  const nodes = {}
  const node = (id) => (nodes[id] ??= { dataset: {}, innerHTML: '', querySelectorAll: () => [] })
  const state = { updatedAt: Date.now(), state: {}, view: { session: { name: 'n', model: 'm' }, usage: {}, git } }
  vm.runInNewContext(script, { document: { getElementById: node }, localStorage: { getItem: () => null }, setInterval: () => {}, fetch: async () => ({ json: async () => state }) })
  await new Promise(setImmediate)
  const line = (node('app').innerHTML + node('ov').innerHTML).match(/<code>m<\/code> · ([\s\S]*?)<\/div>/)
  assert.ok(line, 'the overview was not drawn')
  return line[1]
}

test('page overview: a view without git facts is not called clean', async () => {
  assert.equal(await gitLine({}), 'no git repository')
})

test('page overview: the git facts there are', async () => {
  assert.equal(await gitLine({ branch: 'main', dirty: 0 }), 'main · clean')
  assert.equal(await gitLine({ branch: 'a<b', dirty: 2 }), 'a&lt;b · 2 uncommitted')
  assert.equal(await gitLine({ branch: 'main', dirty: null }), 'main · status not read')
  assert.equal(await gitLine({ branch: '', dirty: 0 }), 'no branch · clean') // a detached head
  assert.equal(await gitLine({ branch: 'main', dirty: 0, filterNote: 'f <x>' }), 'main · clean<br>f &lt;x&gt;')
})
