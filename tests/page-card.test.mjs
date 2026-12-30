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
  const html = ['app', 'ov', 'cd'].map((id) => node(id).innerHTML).join(''), start = '<div class="card">', from = html.indexOf(start)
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
  assert.equal(await drawn('| a | b |\n| --watch | -- |\n| -- | -- |\n| - | x |'), '<table><tr><th>a</th><th>b</th></tr><tr><td><span class="nb">--watch</span></td><td>--</td></tr><tr><td>--</td><td>--</td></tr><tr><td>-</td><td>x</td></tr></table>')
  assert.match(await drawn('| a | b |\n| --watch | re-draws |'), /re-draws/) // no line of dashes: it stays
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

// PBq1229b-19
const text = (html) => html.replace(/<[^>]*>/g, '')
test('page card: the example leaves no raw mark of a list, a quote or a rule', async () => {
  const html = await drawn(fs.readFileSync(new URL('../examples/dock.md', import.meta.url), 'utf8') + '\n+ plus\n\n---\n')
  assert.match(html, /<ol><li value="1" data-n="1">Focus ring[^<]*<\/li><li value="2" data-n="2">Open PR[^<]*<\/li><\/ol>/); assert.match(html, /<blockquote>Example data only\.<\/blockquote><ul><li>plus<\/li><\/ul><hr>$/)
  assert.doesNotMatch(text(html), /\d\. |\+|---/); assert.doesNotMatch(text(html), /&gt;/)
})

test('page card: a numbered list keeps the numbers as written, and other lines end it', async () => {
  assert.equal(await drawn('3. a\n4) b\n\n7. c\n- d\n+ [x] e\n* [ ] f\n8. g\ntext\n1.no\n1 no'), '<ol><li value="3" data-n="3">a</li><li value="4" data-n="4">b</li><li value="7" data-n="7">c</li></ol><ul><li>d</li><li>☑ e</li><li>☐ f</li></ul><ol><li value="8" data-n="8">g</li></ol><p>text</p><p>1.no</p><p>1 no</p>')
  assert.equal(await drawn('1. a\n| h |\n2. b\n# c\n3. d\n```\ne\n```'), '<ol><li value="1" data-n="1">a</li></ol><table><tr><th>h</th></tr></table><ol><li value="2" data-n="2">b</li></ol><h1>c</h1><ol><li value="3" data-n="3">d</li></ol><pre>e</pre>')
})

test('page card: quotes and rules as the terminal view reads them', async () => {
  assert.equal(await drawn('- a\n> b\n>c\n>\n > d\n---\n - - -\n***\n  -----  \n--\n**'), '<ul><li>a</li></ul><blockquote>b</blockquote><blockquote>c</blockquote><blockquote><br></blockquote><p> &gt; d</p><hr><ul><li>- -</li></ul><hr><hr><p>--</p><p>**</p>')
})

test('page card: markup is escaped in each form, code and bold work there', async () => {
  const x = '<b onclick="x">`c` **d**', want = '&lt;b onclick=&quot;x&quot;&gt;<code>c</code> <b>d</b>'
  for (const [mark, html] of [['1. ', `<ol><li value="1" data-n="1">${want}</li></ol>`], ['+ ', `<ul><li>${want}</li></ul>`], ['> ', `<blockquote>${want}</blockquote>`]]) assert.equal(await drawn(mark + x), html, mark)
})

test('page card: an option is not broken after its dashes, and its text has nothing added', async () => {
  const nb = (s) => `<span class="nb">${s}</span>`
  assert.equal(await drawn('run --watch, -v (`--no-color`) "--x" **-y**'), `<p>run ${nb('--watch')}, ${nb('-v')} (<code>${nb('--no')}-color</code>) &quot;${nb('--x')}&quot; <b>${nb('-y')}</b></p>`)
  for (const line of ['a--b c-d - e -- f ---g', 'x -', 'PR-12 2026-12-30']) assert.equal(await drawn(line), `<p>${line}</p>`)
  const line = 'use --watch or -v, not a-b'; assert.equal(text(await drawn(line)), line)
  assert.match(fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), /\.nb\{white-space:nowrap\}/)
})

test('PBq1229b-23: a list number is there as written, in a column as wide as the longest one', async () => {
  const li = (n, text) => `<li value="${n}" data-n="${n}">${text}</li>`
  assert.equal(await drawn('007. a\n8. b'), `<ol style="--n:3">${li('007', 'a')}${li('8', 'b')}</ol>`)
  assert.equal(await drawn('1. a\n12345. b\n3. c'), `<ol style="--n:5">${li('1', 'a')}${li('12345', 'b')}${li('3', 'c')}</ol>`) // the longest, not the first or the last
  assert.equal(await drawn('2147483648. a'), `<ol style="--n:10">${li('2147483648', 'a')}</ol>`)
  const long = '9'.repeat(40); assert.equal(await drawn(long + '. a'), `<ol style="--n:12">${li(long, 'a')}</ol>`) // the text stays in the window
  assert.equal(await drawn('1. a\n99. b'), `<ol>${li('1', 'a')}${li('99', 'b')}</ol>`) // as before
  assert.equal(await drawn('12345. a\n- b\n1. c'), `<ol style="--n:5">${li('12345', 'a')}</ol><ul><li>b</li></ul><ol>${li('1', 'c')}</ol>`) // each list has its own
  const css = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.match(css, /\.card ol\{[^}]*list-style:none/); assert.match(css, /\.card ol\[style\]\{padding-left:var\(--w\)\}/)
  assert.match(css, /\.card ol>li::before\{content:attr\(data-n\)"\.";float:left;/) // a float: a long first word stays beside its number, and so does the text beside a number of several lines
  assert.match(css, /\.card ol>li::after\{[^}]*clear:left\}/) // the next item starts below such a number
})
