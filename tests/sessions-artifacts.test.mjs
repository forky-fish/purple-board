// hooks/modules/{sessions,artifacts}.js on fake contexts (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const mod = (name) => import(path.join(ROOT, 'hooks', 'modules', name + '.js'))
const { default: sessions } = await mod('sessions')
const { default: artifacts } = await mod('artifacts')
const el = Object.fromEntries(['Box', 'Text', 'Link'].map((k) => [k, (p) => ({ t: k, ...p })]))
const MIN = 60000, HOUR = 60 * MIN

function fsCtx({ files = {}, claude = {}, sessionId = 'me', view = {} } = {}) {
  // files: dock state records by file name; claude: live session files by file name
  const live = {}, data = {}, now = Date.now()
  const ctx = {
    dir: '/home/u/.claude/session-dock', sessionId, root: '/r', now,
    view: { session: { id: 'me', name: 'MyName', cwd: '/w/mine', model: 'claude-opus-4-1' }, usage: { contextPercent: 33.4 }, git: { branch: 'dev' }, ...view },
    live: (id) => (live[id] ??= {}), data: (id, fresh) => (data[id] ??= fresh()),
    list: async (dir) => {
      if (dir === '/home/u/.claude/sessions') return Object.keys(claude).map((name) => ({ name }))
      if (dir === '/home/u/.claude/session-dock/sessions') return Object.entries(files).map(([name, f]) => ({ name, mtimeMs: now - (f.age ?? 0) }))
      throw new Error('ENOENT ' + dir)
    },
    readFile: async (p) => {
      const name = p.split('/').pop()
      const body = p.includes('/session-dock/sessions/') ? files[name]?.body : claude[name]
      if (body === undefined) throw new Error('ENOENT')
      return typeof body === 'string' ? body : JSON.stringify(body)
    },
  }
  return ctx
}
const rec = (id, extra = {}, view = {}) => ({ body: { v: 2, updatedAt: 0, view: { session: { id, name: 'N-' + id, cwd: '/w/' + id, model: 'claude-sonnet-4-5-20250929' }, usage: { contextPercent: 12 }, git: { branch: 'b-' + id }, ...view }, ...extra.rec }, ...extra })

test('sessions load: joins live files, status mapping, own session uses the live view, sort order', async () => {
  const ctx = fsCtx({
    files: { 'busy.json': rec('busy', { age: 5 * MIN }), 'wait.json': rec('wait', { age: 4 * MIN }), 'idle.json': rec('idle', { age: 3 * MIN }), 'odd.json': rec('odd', { age: 2 * MIN }), 'gone.json': rec('gone', { age: 1 * MIN }), 'me.json': rec('me', { age: 10 * MIN }) },
    claude: { 'a.json': { sessionId: 'busy', status: 'busy', name: 'Live busy' }, 'b.json': { sessionId: 'wait', status: 'waiting' }, 'c.json': { sessionId: 'idle', status: 'idle', updatedAt: Date.now() }, 'd.json': { sessionId: 'odd', status: 'strange' }, 'e.json': { sessionId: 'me', status: 'idle' }, 'f.txt': { sessionId: 'gone', status: 'busy' }, 'g.json': '{broken', 'h.json': { status: 'busy' } },
  })
  await sessions.load(ctx)
  const rows = ctx.live('sessions').rows
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [['wait', 'waiting'], ['busy', 'busy'], ['idle', 'idle'], ['odd', 'idle'], ['me', 'idle'], ['gone', 'gone']])
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
  assert.equal(byId.busy.name, 'Live busy'); assert.equal(byId.wait.name, 'N-wait')
  assert.deepEqual([byId.me.name, byId.me.project, byId.me.model, byId.me.context, byId.me.branch], ['MyName', 'mine', 'opus 4.1', 33.4, 'dev'])
  assert.deepEqual([byId.idle.name, byId.idle.project, byId.idle.model, byId.idle.context, byId.idle.branch], ['N-idle', 'idle', 'sonnet 4.5', 12, 'b-idle'])
  assert.ok(Math.abs(ctx.live('sessions').loadedAt - ctx.now) < 5000)
})

test('sessions load: window, limit, invalid records, name and time fallbacks', async () => {
  const files = { 'old.json': rec('old', { age: 24 * HOUR + MIN }), 'edge.json': rec('edge', { age: 23 * HOUR }), 'v1.json': { body: { v: 1, view: { session: { id: 'v1' } } }, age: 0 }, 'nosession.json': { body: { v: 2, view: {} }, age: 0 }, 'bad.json': { body: '{x', age: 0 }, 'notes.txt': rec('txt', { age: 0 }) }
  files['noid.json'] = { body: { v: 2, updatedAt: 5 * HOUR, view: { session: { cwd: '/w/p/' } } }, age: 2 * HOUR }
  files['hasid.json'] = { body: { v: 2, view: { session: { id: 'abcdefghijklmnop', cwd: '/w/q' }, usage: {}, git: {} } }, age: 3 * HOUR }
  const ctx = fsCtx({ files, claude: { 'x.json': { sessionId: 'noid', status: 'busy', updatedAt: 1 } } })
  await sessions.load(ctx)
  const rows = ctx.live('sessions').rows
  assert.deepEqual(rows.map((r) => r.id).sort(), ['abcdefghijklmnop', 'edge', 'noid'])
  const noid = rows.find((r) => r.id === 'noid'), hasid = rows.find((r) => r.id === 'abcdefghijklmnop')
  assert.equal(noid.name, 'noid'.slice(0, 8)); assert.equal(noid.project, 'p'); assert.equal(noid.status, 'busy')
  assert.equal(hasid.name, 'abcdefgh'); assert.equal(hasid.context, undefined); assert.equal(hasid.branch, undefined); assert.equal(hasid.model, '')
  assert.equal(hasid.updatedAt, ctx.now - 3 * HOUR)
  const upd = fsCtx({ files: { 'u.json': { body: { v: 2, updatedAt: 1000, view: { session: { id: 'u' } } }, age: 10 * HOUR } }, claude: { 'u.json': { sessionId: 'u', status: 'idle', updatedAt: ctx.now - 1 * HOUR } } })
  await sessions.load(upd)
  assert.equal(upd.live('sessions').rows[0].updatedAt, ctx.now - 1 * HOUR)
  const many = fsCtx({ files: Object.fromEntries(Array.from({ length: 50 }, (_, i) => 49 - i).map((i) => [`s${i}.json`, rec('s' + i, { age: i * MIN })])) })
  await sessions.load(many)
  const got = many.live('sessions').rows
  assert.equal(got.length, 40)
  assert.deepEqual(got.slice(0, 2).map((r) => r.id), ['s0', 's1'])
  assert.ok(got.every((r) => r.id !== 's40'))
  const realNow = Date.now
  try { // a file exactly 24 h old is out
    const edge = fsCtx({ files: { 'e.json': rec('e', { age: 24 * HOUR }), 'f.json': rec('f', { age: 24 * HOUR - 1 }) } })
    Date.now = () => edge.now
    await sessions.load(edge)
    assert.deepEqual(edge.live('sessions').rows.map((r) => r.id), ['f'])
  } finally { Date.now = realNow }
  const none = fsCtx({}); none.list = async () => { throw new Error('ENOENT') }
  await sessions.load(none)
  assert.deepEqual(none.live('sessions').rows, [])
})

test('sessions render: loading, empty, row layout, current marker, dimming, colours, context and branch', async () => {
  const ctx = fsCtx({})
  assert.deepEqual(sessions.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['wait', 'loading…', true]])
  ctx.live('sessions').rows = []
  assert.deepEqual(sessions.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['none', 'No session active in the last 24 hours.', true]])
  const now = Date.now()
  ctx.live('sessions').rows = [
    { id: 'me', status: 'busy', name: 'Mine', project: 'pm', model: 'opus 4', context: 49.5, branch: 'main', updatedAt: now - 5 * MIN },
    { id: 'w', status: 'waiting', name: 'W', project: 'pw', model: '', context: undefined, branch: undefined, updatedAt: now },
    { id: 'i', status: 'idle', name: 'I', project: 'pi', model: '', context: 0, branch: '', updatedAt: now },
    { id: 'g', status: 'gone', name: 'G', project: 'pg', model: '', updatedAt: now },
  ]
  const rows = sessions.render(ctx, el)
  const part = (r, k) => r.children.find((c) => c.key === k)
  assert.deepEqual(rows.map((r) => r.key), ['row-me', 'row-w', 'row-i', 'row-g'])
  assert.equal(rows[0].columnGap, 2)
  assert.deepEqual(rows.map((r) => part(r, 'dot').color), ['yellow', 'red', 'green', undefined])
  assert.deepEqual(rows.map((r) => part(r, 'dot').dimColor), [false, false, false, true])
  assert.deepEqual(rows.map((r) => part(r, 'name').children[0]), ['▸ Mine', 'W', 'I', 'G'])
  assert.deepEqual(rows.map((r) => part(r, 'name').bold), [true, false, false, false])
  assert.deepEqual(rows.map((r) => part(r, 'name').dimColor), [false, false, false, true])
  assert.deepEqual(rows.map((r) => part(r, 'project').dimColor), [false, false, false, true])
  assert.equal(part(rows[0], 'project').color, 'cyan')
  assert.deepEqual(rows.map((r) => part(r, 'ctx').children[0]), ['50%', '–', '0%', '–'])
  assert.deepEqual(rows.map((r) => part(r, 'branch').children[0]), ['⎇ main', '', '', ''])
  assert.deepEqual(rows.map((r) => part(r, 'ago').children[0]), ['5 min ago', 'just now', 'just now', 'just now'])
  assert.equal(part(rows[0], 'model').children[0], 'opus 4')
  for (const k of ['model', 'ctx', 'branch', 'ago']) assert.ok(rows.every((r) => part(r, k).dimColor === true), k)
})

// ---- artifacts

const URL1 = 'https://claude.ai/code/artifact/abc_DEF-1'
const publish = (ctx, e, result) => artifacts.event(ctx, { type: 'tool', e: { tool: 'Artifact', ...e }, result })
const artCtx = (extra = {}) => { const base = fsCtx(extra); base.readFile = extra.readFile ?? (async () => { throw new Error('ENOENT') }); return base }
const items = (ctx) => ctx.data('artifacts', () => ({ items: [] })).items

test('artifacts event: only publishes with a URL; title from <title>, then basename, then default', async () => {
  const ctx = artCtx({ readFile: async (p) => (p === '/p/page.html' ? '<html><TITLE lang="x"> My Page </TITLE>' : p === '/p/eq.html' ? '<title>a=b</title>' : p === '/p/big.html' ? '<title>' + 'x'.repeat(201) + '</title>' : '<html>no title') })
  await artifacts.event(ctx, { type: 'turn', e: { tool: 'Artifact' }, result: URL1 })
  await publish(ctx, { action: 'publish' }, 'no url here')
  await publish(ctx, { action: 'delete' }, URL1)
  await publish(ctx, { asset: true }, URL1)
  await artifacts.event(ctx, { type: 'tool', e: { tool: 'Other' }, result: URL1 })
  assert.deepEqual(items(ctx), [])
  await publish(ctx, { file_path: '/p/page.html' }, 'done ' + URL1 + ' ok')
  assert.deepEqual([items(ctx)[0].url, items(ctx)[0].title, items(ctx)[0].file_path], [URL1, 'My Page', '/p/page.html'])
  assert.ok(Math.abs(items(ctx)[0].at - Date.now()) < 5000)
  await publish(ctx, { file_path: '/p/notitle.html' }, { link: 'https://claude.ai/artifact/second' })
  assert.equal(items(ctx)[0].title, 'notitle.html')
  await publish(ctx, { file_path: '/p/notes.md' }, 'https://claude.ai/artifact/third')
  assert.equal(items(ctx)[0].title, 'notes.md')
  await publish(ctx, {}, 'https://claude.ai/artifact/fourth')
  assert.deepEqual([items(ctx)[0].title, items(ctx)[0].file_path], ['artifact', ''])
  await publish(ctx, { url: 'see https://claude.ai/code/artifact/fromurl' }, 42)
  assert.equal(items(ctx)[0].url, 'https://claude.ai/code/artifact/fromurl')
  await publish(ctx, { file_path: '/p/eq.html' }, 'https://claude.ai/artifact/eq')
  assert.equal(items(ctx)[0].title, 'a=b')
  await publish(ctx, { file_path: '/p/big.html' }, 'https://claude.ai/artifact/big')
  assert.equal(items(ctx)[0].title, 'big.html')
  await publish(ctx, { file_path: 7 }, 'https://claude.ai/artifact/nofile')
  assert.equal(items(ctx)[0].file_path, '')
  await publish(ctx, { action: 'publish', file_path: '/p/page.html' }, URL1) // republish: moved to the front, no duplicate
  assert.equal(items(ctx).filter((i) => i.url === URL1).length, 1)
  assert.equal(items(ctx)[0].url, URL1)
})

test('artifacts event: a republish keeps the known title and file; a circular result is survivable; list capped at 50', async () => {
  const ctx = artCtx()
  await publish(ctx, { file_path: '/p/a.md' }, URL1)
  await publish(ctx, {}, URL1)
  assert.deepEqual([items(ctx)[0].title, items(ctx)[0].file_path], ['a.md', '/p/a.md'])
  const loop = {}; loop.self = loop
  await publish(ctx, { url: 'https://claude.ai/artifact/viaurl' }, loop)
  assert.equal(items(ctx)[0].url, 'https://claude.ai/artifact/viaurl')
  const big = artCtx()
  for (let i = 0; i < 55; i++) await publish(big, {}, 'https://claude.ai/artifact/n' + i)
  assert.equal(items(big).length, 50)
  assert.equal(items(big)[0].url, 'https://claude.ai/artifact/n54')
})

test('artifacts load: attached and linked artifacts from messages', async () => {
  const ctx = artCtx()
  ctx.messages = async () => [
    { role: 'user', text: 'look at https://claude.ai/code/artifact/user1 please' },
    { role: 'assistant', text: 'see https://claude.ai/artifact/asst1', toolResults: [{ text: '<artifact-attached url="https://claude.ai/artifact/att1" title="Attached One"> x' }, { text: '<artifact-attached url="https://claude.ai/artifact/att2" title="">' }, { text: '<artifact-attached url="https://example.com/x" title="Bad">' }, {}] },
    { role: 'assistant', text: 'again https://claude.ai/code/artifact/user1' },
    {},
  ]
  await artifacts.load(ctx)
  assert.deepEqual(ctx.live('artifacts').seen, [
    { url: 'https://claude.ai/artifact/att2', title: 'artifact', how: 'attached' },
    { url: 'https://claude.ai/artifact/att1', title: 'Attached One', how: 'attached' },
    { url: 'https://claude.ai/artifact/asst1', title: 'asst1', how: 'mentioned' },
    { url: 'https://claude.ai/code/artifact/user1', title: 'user1', how: 'linked by you' },
  ])
  const attachedWins = artCtx()
  attachedWins.messages = async () => [{ role: 'assistant', text: '<artifact-attached url="https://claude.ai/artifact/q" title="T"> and https://claude.ai/artifact/q' }]
  await artifacts.load(attachedWins)
  assert.deepEqual(attachedWins.live('artifacts').seen, [{ url: 'https://claude.ai/artifact/q', title: 'T', how: 'attached' }])
  const failing = artCtx(); failing.messages = async () => { throw new Error('x') }
  await artifacts.load(failing)
  assert.deepEqual(failing.live('artifacts').seen, [])
  const notArray = artCtx(); notArray.messages = async () => ({ not: 'a list' })
  await artifacts.load(notArray)
  assert.deepEqual(notArray.live('artifacts').seen, [])
})

test('artifacts render: empty, published, attached, both with a gap; published ones are not listed twice', async () => {
  const ctx = artCtx()
  assert.deepEqual(artifacts.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['none', 'No artifact in this session yet.', true]])
  const now = Date.now()
  items(ctx).push({ url: 'https://claude.ai/artifact/p1', title: 'Pub', at: now - 2 * HOUR })
  let out = artifacts.render(ctx, el)
  assert.deepEqual(out.map((n) => n.key), ['title', 'a-https://claude.ai/artifact/p1'])
  assert.equal(out[0].children[0], 'Published in this session')
  const [link, ago] = out[1].children
  assert.deepEqual([link.children[0].href, link.children[0].label, ago.children[0], ago.dimColor, out[1].columnGap], ['https://claude.ai/artifact/p1', 'Pub', '2 h ago', true, 2])
  ctx.live('artifacts').seen = [{ url: 'https://claude.ai/artifact/p1', title: 'dup', how: 'mentioned' }, { url: 'https://claude.ai/artifact/s1', title: 'Seen', how: 'attached' }]
  out = artifacts.render(ctx, el)
  assert.deepEqual(out.map((n) => n.key), ['title', 'a-https://claude.ai/artifact/p1', 'gap', 'title2', 's-https://claude.ai/artifact/s1'])
  assert.equal(out[2].children[0], ' '); assert.equal(out[3].children[0], 'Attached or linked')
  const [slink, how] = out[4].children
  assert.deepEqual([slink.children[0].label, how.children[0], how.dimColor], ['Seen', 'attached', true])
  items(ctx).length = 0
  out = artifacts.render(ctx, el)
  assert.deepEqual(out.map((n) => n.key), ['title2', 's-https://claude.ai/artifact/p1', 's-https://claude.ai/artifact/s1'])
})
