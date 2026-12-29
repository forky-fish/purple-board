// PBQ2-4: the page builds HTML with `esc`, also inside "…" attributes (href, data-t). The page has no
// module to import, so the two one-line functions are taken out of web/index.html and run on their own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const page = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')
const line = (start) => {
  const found = page.split('\n').filter((l) => l.startsWith(start))
  assert.equal(found.length, 1, `one line starts with ${start}`)
  return found[0]
}
const { esc, noteList } = vm.runInNewContext(`${line('const esc=')}\n${line('function noteList(')}\n;({ esc, noteList })`)

test('page esc: the five HTML characters, quotes included; other values become text', () => {
  assert.equal(esc(`<a href="x" title='y'>&`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;')
  assert.equal(esc('""\'\''), '&quot;&quot;&#39;&#39;')
  assert.equal(esc('&quot;'), '&amp;quot;')
  assert.equal(esc('plain ` * text'), 'plain ` * text')
  assert.deepEqual([esc(5), esc(null)], ['5', 'null'])
})

test('page notes: a quote in a note is escaped once and cannot end its attribute', () => {
  const html = noteList([{ index: 0, done: false, text: `a" onclick="x' & <b>` }], 'project', 'Notes')
  const safe = 'a&quot; onclick=&quot;x&#39; &amp; &lt;b&gt;'
  assert.equal(html.split(`data-t="${safe}"`).length - 1, 2)
  assert.ok(html.includes(`<span>${safe}</span>`))
})
