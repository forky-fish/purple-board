// PBq1229b-9: the card in the page reads as in the terminal view. The whole script of web/index.html runs on plain objects.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const script = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1]
async function drawn(card) {
  const nodes = {}, node = (id) => (nodes[id] ??= { dataset: {}, innerHTML: '', querySelectorAll: () => [] })
  const state = { updatedAt: Date.now(), state: {}, view: { session: { name: 'n', model: 'm' }, usage: {}, git: {} }, card }
  vm.runInNewContext(script, { document: { getElementById: node }, localStorage: { getItem: () => null }, setInterval: () => {}, fetch: async () => ({ json: async () => state }) })
  await new Promise(setImmediate)
  const html = node('app').innerHTML, start = '<div class="card">', from = html.indexOf(start)
  assert.ok(from >= 0, 'the card was not drawn')
  return html.slice(from + start.length, html.indexOf('</div>', from))
}

test('page card: the example gives a table and no raw pipe', async () => {
  const html = await drawn(fs.readFileSync(new URL('../examples/dock.md', import.meta.url), 'utf8'))
  assert.ok(html.includes('<table><tr><th>Item</th><th>Value</th></tr><tr><td>Model</td><td>Sonnet</td></tr><tr><td>PR</td><td>#12 draft</td></tr></table>'), html)
  assert.ok(!html.includes('|')); assert.ok(!html.includes('---'))
})

test('page card: what is in a cell is escaped, and code and bold work there', async () => {
  const html = await drawn('| <i>h</i> | b |\n|:--|--:|\n| <img src=x onerror="y"> | **b** `c` |')
  assert.equal(html, '<table><tr><th>&lt;i&gt;h&lt;/i&gt;</th><th>b</th></tr><tr><td>&lt;img src=x onerror=&quot;y&quot;&gt;</td><td><b>b</b> <code>c</code></td></tr></table>')
})

test('page card: only the line below the head is left out of a table', async () => {
  assert.equal(await drawn('| a | b |\n| --watch | -- |\n| -- | -- |\n| - | x |'), '<table><tr><th>a</th><th>b</th></tr><tr><td>--watch</td><td>--</td></tr><tr><td>--</td><td>--</td></tr><tr><td>-</td><td>x</td></tr></table>')
  assert.equal(await drawn('| only |'), '<table><tr><th>only</th></tr></table>')
})

test('page card: a code fence keeps its text as written, escaped, also without an end', async () => {
  assert.equal(await drawn('a\n```js\n**x** <b>\n\n# no head\n| no | table |\n- no item\n```\n**y**'), '<p>a</p><pre>**x** &lt;b&gt;\n\n# no head\n| no | table |\n- no item</pre><p><b>y</b></p>')
  assert.equal(await drawn('```\n<i>`x`'), '<pre>&lt;i&gt;`x`</pre>')
})

test('page card: headings to the sixth level, seven # are text', async () => {
  assert.equal(await drawn('### c\n#### d <\n###### f\n####### g'), '<h3>c</h3><h4>d &lt;</h4><h6>f</h6><p>####### g</p>')
})

test('page card: a list, a table and a fence end each other; a list goes on after an empty line, a table does not', async () => {
  assert.equal(await drawn('- a\n\n- [x] b\n| h |\n- c\n```\nd\n```\n- e'), '<ul><li>a</li><li>☑ b</li></ul><table><tr><th>h</th></tr></table><ul><li>c</li></ul><pre>d</pre><ul><li>e</li></ul>')
  assert.equal(await drawn('| h |\n\n| i |\ntext'), '<table><tr><th>h</th></tr></table><table><tr><th>i</th></tr></table><p>text</p>')
})
