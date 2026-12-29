// PBq1229b-2: the plan line and the commit count of the page's overview. The page's script runs on plain objects.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const script = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1]
async function overview({ commits = [], plan } = {}) {
  const nodes = {}
  const node = (id) => (nodes[id] ??= { dataset: {}, innerHTML: '', querySelectorAll: () => [] })
  const state = { updatedAt: Date.now(), state: { modules: { plan } }, view: { session: {}, usage: {}, git: {}, commits } }
  vm.runInNewContext(script, { document: { getElementById: node }, localStorage: { getItem: () => null }, setInterval: () => {}, fetch: async () => ({ json: async () => state }) })
  await new Promise(setImmediate)
  return node('app').innerHTML
}

test('page overview: more commits than were read say so', async () => {
  assert.match(await overview({ commits: Array(20).fill('c') }), /<li>20 commits</)
  assert.match(await overview({ commits: Array(21).fill('c') }), /<li>20\+ commits</)
})

test('page overview: tasks that left the list stay in the count', async () => {
  const items = [{ status: 'completed' }]
  assert.match(await overview({ plan: { items } }), /☰ plan 1\/1, all done</)
  assert.match(await overview({ plan: { items, gone: { done: 4, open: 0 } } }), /☰ plan 5\/5, all done</)
  assert.match(await overview({ plan: { items, gone: { done: 4, open: 2 } } }), /☰ plan 5\/7</)
})
