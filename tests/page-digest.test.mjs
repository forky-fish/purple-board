// PBq1229b-2: the plan line and the commit count of the page's overview. The page's script runs on plain objects.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const script = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1]
async function overview({ commits = [], plan, usage = {} } = {}) {
  const nodes = {}
  const node = (id) => (nodes[id] ??= { dataset: {}, innerHTML: '', querySelectorAll: () => [] })
  const state = { updatedAt: Date.now(), state: { modules: { plan } }, view: { session: {}, usage, git: {}, commits } }
  vm.runInNewContext(script, { document: { getElementById: node }, localStorage: { getItem: () => null }, setInterval: () => {}, fetch: async () => ({ json: async () => state }) })
  await new Promise(setImmediate)
  return (node('app').innerHTML + node('ov').innerHTML)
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

test('page overview: a value that was not read or has run out shows a dash and gives no alarm', async () => {
  const values = (html) => [...html.matchAll(/class="fill" style="width:(\d+)%[^>]*><\/div><\/div><span>([^<]*)</g)].map((m) => [m[1], m[2]])
  assert.deepEqual(values(await overview()), [['0', '–']])
  const past = await overview({ usage: { contextPercent: 0, rateLimits: [{ kind: 'five_hour', percentUsed: 92, resetsAt: '2000-01-01T00:00:00Z' }, { kind: 'seven_day', percentUsed: 93, resetsAt: '2999-01-01T00:00:00Z' }] } })
  assert.deepEqual(values(past), [['0', '0%'], ['0', '–'], ['93', '93%']])
  assert.match(past, /class="alarm">⚠ 7 d 93%</)
})
