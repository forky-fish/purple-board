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
const links = (ctx) => artifacts.render(ctx, el).flatMap((n) => n.children || []).flatMap((n) => n.children || []).filter((n) => n?.t === 'Link')

test('attached: the audit string (file: scheme, BEL and ESC before an artifact URL) is not stored', async () => {
  const seen = await seenOf(tag(`file:///etc/x${BEL}${ESC}]8;;evil//${A}`))
  // the artifact URL inside the text is still a plain mention, cut to the match
  assert.deepEqual(seen, [{ url: A, title: 'a', how: 'mentioned' }])
})

test('attached: a value with anything before or after the artifact URL is not an attachment', async () => {
  const bad = [
    `javascript:alert(1)//${A}`,
    `https://evil.example/?u=${A}`,
    ` ${A}`,
    `x${A}`,
    `${A}${ESC}]8;;https://evil.example${BEL}`,
    `${A}/../../settings`,
    `${A}?next=//evil.example`,
    `${A}#x`,
    `${A} https://evil.example`,
    `${A}\n`,
    `${A}\nhttps://evil.example`,
    `https://evil.example\n${A}`,
  ]
  for (const url of bad) {
    const seen = await seenOf(tag(url, 'Trusted Title'))
    assert.deepEqual(seen, [{ url: A, title: 'a', how: 'mentioned' }], JSON.stringify(url))
  }
  // all of them in one transcript: still nothing but the one exact URL
  const ctx = await loaded(...bad.map((url) => tag(url)))
  for (const i of ctx.live('artifacts').seen) assert.match(i.url, STRICT)
  for (const link of links(ctx)) { assert.match(link.href, STRICT); assert.doesNotMatch(link.label, CONTROLS) }
})

test('attached: an exact artifact URL is stored with its title, in both URL forms', async () => {
  const code = 'https://claude.ai/code/artifact/abc_DEF-1'
  assert.deepEqual(await seenOf(tag(A, 'Plain One'), tag(code, 'Code One')), [
    { url: code, title: 'Code One', how: 'attached' },
    { url: A, title: 'Plain One', how: 'attached' },
  ])
})

test('attached: the title loses C0, DEL and C1 characters; one that is empty after that gets the default', async () => {
  const dirty = `A${ESC}]8;;https://evil.example${BEL}B\x9b31mC\x7fD\nE\tF\x00\x1f\x80\x9f`
  const ctx = await loaded(tag(A, dirty), tag('https://claude.ai/artifact/b', `${ESC}${BEL}\x9b`), tag('https://claude.ai/artifact/c', 'Ünï cödé ✓ ~ \xa0!'))
  assert.deepEqual(ctx.live('artifacts').seen, [
    { url: 'https://claude.ai/artifact/c', title: 'Ünï cödé ✓ ~ \xa0!', how: 'attached' }, // 0x20, 0x7e and 0xa0 are the neighbours that stay
    { url: 'https://claude.ai/artifact/b', title: 'artifact', how: 'attached' },
    { url: A, title: 'A]8;;https://evil.exampleB31mCDEF', how: 'attached' },
  ])
  assert.deepEqual(links(ctx).map((l) => l.label), ['Ünï cödé ✓ ~ \xa0!', 'artifact', 'A]8;;https://evil.exampleB31mCDEF'])
})

test('published: a title from the page or from the file name loses control characters as well', async () => {
  const ctx = ctxOf({ files: {
    '/p/page.html': `<title> ${ESC}[31mRe${BEL}port\x9b </title>`,
    '/p/only.html': `<title>${ESC}${BEL} \x7f</title>`,
  } })
  const publish = (e, result) => artifacts.event(ctx, { type: 'tool', e: { tool: 'Artifact', ...e }, result })
  const items = () => ctx.data('artifacts', () => ({ items: [] })).items
  await publish({ file_path: '/p/page.html' }, 'https://claude.ai/artifact/p1')
  assert.equal(items()[0].title, '[31mReport')
  await publish({ file_path: '/p/only.html' }, 'https://claude.ai/artifact/p2') // nothing left of the title: the file name stays
  assert.equal(items()[0].title, 'only.html')
  await publish({ file_path: `/p/na${ESC}]0;x${BEL}me.md` }, 'https://claude.ai/artifact/p3')
  assert.equal(items()[0].title, 'na]0;xme.md')
  assert.equal(items()[0].file_path, `/p/na${ESC}]0;x${BEL}me.md`) // the path itself is kept as recorded: the browser view opens it by this name
  await publish({ file_path: `/p/${ESC}${BEL}` }, 'https://claude.ai/artifact/p4') // a name of control characters only
  assert.equal(items()[0].title, 'artifact')
  for (const link of links(ctx)) assert.doesNotMatch(link.label, CONTROLS)
  assert.equal(links(ctx).length, 4)
})
