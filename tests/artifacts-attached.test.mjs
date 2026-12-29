// PBQ2-1: an <artifact-attached> tag counts only when its url is an artifact URL from the first to the last
// character, and no title carries control characters into the pane's link (a transcript line is outside input).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const { default: artifacts } = await import(path.join(ROOT, 'hooks', 'modules', 'artifacts.js'))
const el = Object.fromEntries(['Box', 'Text', 'Link'].map((k) => [k, (p) => ({ t: k, ...p })]))
const BEL = '\x07', ESC = '\x1b'
const A = 'https://claude.ai/artifact/a'
const MENTION = [{ url: A, title: 'a', how: 'mentioned' }] // what the scan for plain URLs makes of the same text
const STRICT = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+$/
const CONTROLS = /[\x00-\x1f\x7f-\x9f]/

function ctxOf({ messages = [], files = {} } = {}) {
  const live = {}, data = {}
  return {
    live: (id) => (live[id] ??= {}), data: (id, fresh) => (data[id] ??= fresh()),
    messages: async () => messages,
    readFile: async (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
  }
}
const tag = (url, title = 't') => `<artifact-attached url="${url}" title="${title}">`
async function loaded(...texts) {
  const ctx = ctxOf({ messages: texts.map((text) => ({ role: 'assistant', text })) })
  await artifacts.load(ctx)
  return ctx
}
const seenOf = async (...texts) => (await loaded(...texts)).live('artifacts').seen
const itemsOf = (ctx) => ctx.data('artifacts', () => ({ items: [] })).items
const publish = (ctx, e, result) => artifacts.event(ctx, { type: 'tool', e: { tool: 'Artifact', ...e }, result })
const links = (ctx) => artifacts.render(ctx, el).flatMap((n) => n.children || []).flatMap((n) => n.children || []).filter((n) => n?.t === 'Link')

test('attached: the audit string (file: scheme, BEL and ESC before an artifact URL) is not stored', async () => {
  const seen = await seenOf(tag(`file:///etc/x${BEL}${ESC}]8;;evil//${A}`))
  // the artifact URL inside the text is still a plain mention, cut to the match
  assert.deepEqual(seen, MENTION)
})

test('attached: a value with anything before or after the artifact URL is not an attachment', async () => {
  const bad = [
    `javascript:alert(1)//${A}`,
    `https://evil.example/?u=${A}`,
    ` ${A}`,
    `x${A}`,
    `${A}${ESC}]8;;https://evil.example${BEL}`,
    `${A}/`,
    `${A}/index.html`,
    `${A}/../../settings`,
    `${A}?v=3`,
    `${A}?next=//evil.example`,
    `${A}#x`,
    `${A}.`,
    `${A}%0a`,
    `${A} `,
    `${A} https://evil.example`,
    `${A}\n`,
    `${A}\r\n`,
    `${A}\nhttps://evil.example`,
    `https://evil.example\n${A}`,
  ]
  for (const url of bad) assert.deepEqual(await seenOf(tag(url, 'Trusted Title')), MENTION, JSON.stringify(url))
  // all of them in one transcript: still nothing but the one exact URL, once
  const ctx = await loaded(...bad.map((url) => tag(url)))
  assert.deepEqual(ctx.live('artifacts').seen, MENTION)
  assert.deepEqual(links(ctx).map((l) => [l.href, l.label]), [[A, 'a']])
  // the pattern has no ignore-case: another spelling is no artifact URL at all, attached or mentioned
  for (const url of ['HTTPS://claude.ai/artifact/a', 'https://CLAUDE.AI/artifact/a', 'https://claude.ai/ARTIFACT/a', 'https://claude.ai/Code/artifact/a']) {
    assert.deepEqual(await seenOf(tag(url, 'Trusted Title')), [], url)
  }
})

test('attached: no single character before or after the URL passes, except one that makes the id longer', async () => {
  const beyond = ['\u2028', '\u2029', '\ufeff', '\u202e', '\u212a', '\uff41', '\u00e4', '\ud83d\ude00', '\ud800']
  const all = [...Array.from({ length: 0x100 }, (_, c) => String.fromCharCode(c)).filter((ch) => ch !== '"'), ...beyond] // a quote ends the attribute
  for (const ch of all) {
    const code = 'U+' + ch.codePointAt(0).toString(16)
    assert.deepEqual(await seenOf(tag(ch + A, 'T')), MENTION, 'before: ' + code)
    const longer = /^[A-Za-z0-9_-]$/.test(ch)
    assert.deepEqual(await seenOf(tag(A + ch, 'T')), longer ? [{ url: A + ch, title: 'T', how: 'attached' }] : MENTION, 'after: ' + code)
  }
})

test('attached: an exact artifact URL is stored with its title, in both URL forms', async () => {
  const code = 'https://claude.ai/code/artifact/abc_DEF-1'
  assert.deepEqual(await seenOf(tag(A, 'Plain One'), tag(code, 'Code One')), [
    { url: code, title: 'Code One', how: 'attached' },
    { url: A, title: 'Plain One', how: 'attached' },
  ])
})

test('titles: every C0, DEL and C1 character goes, a tab or line break becomes a space, nothing else changes', async () => {
  for (let c = 0; c < 0x100; c++) {
    const ch = String.fromCharCode(c)
    if (ch === '"') continue
    const want = /[\t\n\v\f\r]/.test(ch) ? 'a b' : c < 0x20 || (c >= 0x7f && c <= 0x9f) ? 'ab' : 'a' + ch + 'b'
    assert.deepEqual(await seenOf(tag(A, 'a' + ch + 'b')), [{ url: A, title: want, how: 'attached' }], 'U+' + c.toString(16))
  }
})

test('attached: a title is one clean line; one with nothing left gets the default', async () => {
  const cases = [
    [`A${ESC}]8;;https://evil.example${BEL}B\x9b31mC\x7fD\nE\tF\x00\x1f\x80\x9f`, 'A]8;;https://evil.exampleB31mCD E F'],
    ['\n\t\tQuarterly report\n\t\tQ3 2026\n\t', 'Quarterly report Q3 2026'], // a run of breaks is one space, the ends are trimmed
    ['Line one\r\nLine two', 'Line one Line two'],
    [`${ESC} Padded ${BEL}`, 'Padded'], // trimmed after the control characters are gone
    ['two  spaces stay', 'two  spaces stay'],
    ['Ünï cödé ✓ ~ \xa0!', 'Ünï cödé ✓ ~ \xa0!'],
    [`${ESC}${BEL}\x9b`, 'artifact'],
    [' \n\t ', 'artifact'],
    ['', 'artifact'],
  ]
  for (const [title, want] of cases) {
    const ctx = await loaded(tag(A, title))
    assert.deepEqual(ctx.live('artifacts').seen, [{ url: A, title: want, how: 'attached' }], JSON.stringify(title))
    assert.deepEqual(links(ctx).map((l) => [l.href, l.label]), [[A, want]], JSON.stringify(title))
  }
})

test('published: a title from the page or from the file name is cleaned the same way', async () => {
  const files = {
    '/p/page.html': `<title> ${ESC}[31mRe${BEL}port\x9b </title>`,
    '/p/lines.html': '<title>\n\t\tQuarterly report\n\t\tQ3 2026\n\t</title>',
    '/p/edge.html': `<title>${ESC} Edge ${BEL}</title>`,
    '/p/only.html': `<title>${ESC}${BEL} \x7f</title>`,
    '/p/real.html': '<title>Real Title</title>',
  }
  const ctx = ctxOf({ files })
  const top = () => itemsOf(ctx)[0]
  await publish(ctx, { file_path: '/p/page.html' }, 'https://claude.ai/artifact/p1')
  assert.equal(top().title, '[31mReport')
  await publish(ctx, { file_path: '/p/lines.html' }, 'https://claude.ai/artifact/p2')
  assert.equal(top().title, 'Quarterly report Q3 2026')
  await publish(ctx, { file_path: '/p/edge.html' }, 'https://claude.ai/artifact/p3')
  assert.equal(top().title, 'Edge')
  await publish(ctx, { file_path: '/p/only.html' }, 'https://claude.ai/artifact/p4') // nothing left of the title: the file name stays
  assert.equal(top().title, 'only.html')
  await publish(ctx, { file_path: `/p/na${ESC}]0;x${BEL}me.md` }, 'https://claude.ai/artifact/p5')
  assert.equal(top().title, 'na]0;xme.md')
  assert.equal(top().file_path, `/p/na${ESC}]0;x${BEL}me.md`) // the path itself is kept as recorded: the browser view opens it by this name
  await publish(ctx, { file_path: `/p/${ESC}${BEL}` }, 'https://claude.ai/artifact/p6') // a name of control characters only
  assert.equal(top().title, 'artifact')
  // a republish whose page title has nothing left keeps the title the artifact had, not the file name
  await publish(ctx, { file_path: '/p/real.html' }, 'https://claude.ai/artifact/p7')
  assert.equal(top().title, 'Real Title')
  files['/p/real.html'] = `<title>${ESC}${BEL}</title>`
  await publish(ctx, { file_path: '/p/real.html' }, 'https://claude.ai/artifact/p7')
  assert.deepEqual([top().url, top().title], ['https://claude.ai/artifact/p7', 'Real Title'])
  assert.deepEqual(links(ctx).map((l) => l.label), ['Real Title', 'artifact', 'na]0;xme.md', 'only.html', 'Edge', 'Quarterly report Q3 2026', '[31mReport'])
})

test('a title in a session record from before the filter is shown clean, and a republish stores it clean', async () => {
  const dirty = `Re${ESC}]8;;https://evil.example${BEL}port\x9b31m\nline two`
  const clean = 'Re]8;;https://evil.exampleport31m line two'
  const ctx = ctxOf()
  itemsOf(ctx).push({ url: 'https://claude.ai/artifact/old', title: dirty, file_path: '/p/old.md', at: Date.now() })
  ctx.live('artifacts').seen = [{ url: 'https://claude.ai/artifact/s', title: dirty, how: 'attached' }]
  assert.deepEqual(links(ctx).map((l) => [l.href, l.label]), [['https://claude.ai/artifact/old', clean], ['https://claude.ai/artifact/s', clean]])
  assert.equal(itemsOf(ctx)[0].title, dirty) // showing it does not rewrite the record
  await publish(ctx, { file_path: '/p/old.md' }, 'https://claude.ai/artifact/old') // the known title is taken over, cleaned
  assert.deepEqual(itemsOf(ctx).map((i) => i.title), [clean])
  for (const link of links(ctx)) assert.doesNotMatch(link.label, CONTROLS)
  assert.match(links(ctx)[0].href, STRICT)
})

// PBq1229-4: these characters show the text around them in another order than it is stored.
const BIDI = ['\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069']
const name = (ch) => 'U+' + ch.codePointAt(0).toString(16)

test('titles: the nine bidirectional controls go from an attached, a published and an old recorded title', async () => {
  for (const ch of BIDI) {
    const dirty = `gpj${ch}exe.png`, want = 'gpjexe.png'
    assert.deepEqual(await seenOf(tag(A, dirty)), [{ url: A, title: want, how: 'attached' }], 'attached ' + name(ch))
    const ctx = ctxOf({ files: { '/p/a.html': `<title>${dirty}</title>` } })
    await publish(ctx, { file_path: '/p/a.html' }, A)
    await publish(ctx, { file_path: `/p/${dirty}` }, A + '2') // no page title: the file name
    assert.deepEqual(itemsOf(ctx).map((i) => i.title), [want, want], 'published ' + name(ch))
    const old = ctxOf()
    itemsOf(old).push({ url: A, title: dirty, file_path: '/p/old.md', at: Date.now() })
    old.live('artifacts').seen = [{ url: A + '2', title: dirty, how: 'attached' }]
    assert.deepEqual(links(old).map((l) => l.label), [want, want], 'old record ' + name(ch))
  }
  assert.equal((await seenOf(tag(A, BIDI.join(''))))[0].title, 'artifact') // nothing left: the default
})

test('titles: right-to-left letters, the two direction marks and the neighbours of the controls stay', async () => {
  for (const text of ['שלום עולם', 'مرحبا', 'a\u200eb', 'a\u200fb', 'a\u2029b', 'a\u202fb', 'a\u2065b', 'a\u206ab']) {
    const ctx = await loaded(tag(A, text))
    assert.deepEqual([ctx.live('artifacts').seen[0].title, links(ctx)[0].label], [text, text], JSON.stringify(text))
  }
})
