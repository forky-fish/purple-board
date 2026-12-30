// PBq1229b-3: the browser page while its polls and the person's clicks cross. The whole script of web/index.html runs on
// a small stand-in for the document; every request waits until the test answers it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const html = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')
const script = html.match(/<script>([\s\S]*)<\/script>/)[1]
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate) }

function open(tab = 'overview') {
  const nodes = {}, writes = {}, requests = [], alerts = []
  let poll, later = []
  // an element: new html makes new elements of the ids and buttons in it, as in a real page
  const element = (id) => {
    let inner = '', buttons = []
    return {
      id, dataset: {}, value: '', className: '', hidden: false, textContent: '',
      get innerHTML() { return inner },
      set innerHTML(v) {
        inner = v; writes[id] = (writes[id] || 0) + 1
        for (const m of v.matchAll(/ id="([^"]+)"/g)) nodes[m[1]] = element(m[1])
        buttons = [...v.matchAll(/<button([^>]*)>/g)].filter((m) => /data-/.test(m[1])).map((m) => ({ dataset: Object.fromEntries([...m[1].matchAll(/data-(\w+)="([^"]*)"/g)].map((d) => [d[1], d[2]])), className: m[1].match(/class="([^"]*)"/)?.[1] || '' }))
      },
      querySelectorAll: () => buttons,
    }
  }
  for (const m of html.slice(0, html.indexOf('<script>')).matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)) { nodes[m[1]] = element(m[1]); nodes[m[1]].hidden = / hidden[ >]/.test(m[0]) }
  const context = {
    document: { getElementById: (id) => nodes[id] ?? null }, localStorage: { getItem: () => tab, setItem() {} },
    setInterval: (f) => { poll = f }, setTimeout: (f) => { later.push(f) }, alert: (t) => { alerts.push(t) },
    fetch: (url, o = {}) => new Promise((ok, no) => { requests.push({ url, method: o.method || 'GET', body: o.body, ok, no }) }),
  }
  vm.runInNewContext(script, context)
  const take = (url, method = 'GET') => { const i = requests.findIndex((r) => r.url === url && r.method === method); assert.ok(i >= 0, `no ${method} ${url} is waiting`); return requests.splice(i, 1)[0] }
  return {
    nodes, writes, alerts, requests,
    text: () => nodes.app.innerHTML + ['ov', 'cd', 'up'].map((id) => (nodes.app.innerHTML.includes(` id="${id}"`) ? nodes[id].innerHTML : '')).join(''),
    drawn: () => ['app', 'ov', 'cd'].reduce((n, id) => n + (writes[id] || 0), 0),
    list: () => nodes.nl?.innerHTML ?? nodes.app.innerHTML,
    warning: () => (nodes.off && !nodes.off.hidden ? nodes.off.textContent || '(an empty box)' : ''),
    poll: async () => { poll(); await settle() },
    later: async () => { const f = later; later = []; f.forEach((x) => x()); await settle() },
    answer: async (url, value, { method, status = 200 } = {}) => { take(url, method).ok({ ok: status < 400, status, json: async () => value }); await settle() },
    fail: async (url, method) => { take(url, method).no(new Error('refused')); await settle() },
    press: async (data) => { const b = [nodes.tabs, nodes.app, nodes.nl].filter(Boolean).flatMap((n) => n.querySelectorAll()).find((x) => Object.entries(data).every(([k, v]) => x.dataset[k] === v)); assert.ok(b, 'no button ' + JSON.stringify(data)); b.onclick(); await settle() },
  }
}
const state = (name = 'NAME') => ({ updatedAt: Date.now(), state: { modules: {} }, view: { session: { name, model: 'm' }, usage: {}, git: {}, commits: [] } })
const notes = (...project) => ({ project: project.map(([text, done], index) => ({ text, done, index })), global: [] })
const art = (title = 't', at = Date.now()) => ({ items: [{ url: 'https://claude.ai/artifact/a', title, at }] })
const isOverview = (p) => p.text().includes('Since you were away')

test('a late answer does not draw into another tab', async () => {
  const p = open()
  await p.press({ t: 'artifacts' }); await p.answer('/artifacts', art()); assert.match(p.text(), /Open original/)
  await p.answer('/state', state()); assert.match(p.text(), /Open original/); assert.ok(!isOverview(p))
  await p.press({ t: 'overview' }); await p.press({ t: 'sessions' })
  await p.answer('/sessions', { rows: [] }); assert.match(p.text(), /No session active/)
  await p.answer('/state', state()); assert.match(p.text(), /No session active/)
  await p.press({ t: 'artifacts' }); await p.press({ t: 'notes' }); await p.answer('/notes', notes(['n', false]))
  await p.answer('/artifacts', art()); assert.match(p.list(), /<span>n<\/span>/)
  await p.press({ t: 'sessions' }); await p.press({ t: 'overview' }); await p.answer('/state', state()); assert.ok(isOverview(p))
  await p.answer('/sessions', { rows: [] }); assert.ok(isOverview(p))
  await p.press({ t: 'notes' }); await p.press({ t: 'overview' }); await p.answer('/notes', notes()); assert.ok(isOverview(p))
})

test('back in a tab its content is there again, also when nothing has changed', async () => {
  const p = open('artifacts'); const same = art()
  await p.answer('/artifacts', same)
  await p.press({ t: 'overview' }); await p.answer('/state', state()); assert.ok(isOverview(p))
  await p.press({ t: 'artifacts' }); await p.answer('/artifacts', same); assert.match(p.text(), /Open original/); assert.equal(p.nodes.aa.innerHTML, 'just now')
  const list = notes(['kept', false])
  await p.press({ t: 'notes' }); await p.answer('/notes', list)
  await p.press({ t: 'overview' }); await p.answer('/state', state())
  await p.press({ t: 'notes' }); await p.answer('/notes', list); assert.match(p.nodes.nl.innerHTML, /<span>kept<\/span>/)
})

test('the chosen tab is marked without building the bar anew', async () => {
  const p = open(); await p.answer('/state', state())
  const bar = p.nodes.tabs.querySelectorAll(), built = p.writes.tabs
  const on = () => bar.filter((b) => b.className === 'on').map((b) => b.dataset.t)
  assert.deepEqual(on(), ['overview'])
  await p.press({ t: 'notes' }); assert.deepEqual(on(), ['notes'])
  await p.answer('/notes', notes()); await p.poll()
  assert.equal(p.writes.tabs, built)
})

test('a poll without news leaves the page alone; news are drawn', async () => {
  for (const [tab, url, a, b, want] of [
    ['overview', '/state', state('one'), state('two'), 'two'],
    ['sessions', '/sessions', { rows: [] }, { rows: [{ id: 'i', status: 'idle', name: 'new', project: 'p', model: 'm', updatedAt: Date.now() }] }, 'new'],
    ['artifacts', '/artifacts', art('one'), art('two'), 'two'],
  ]) {
    const p = open(tab); await p.answer(url, a); const n = p.drawn()
    await p.poll(); await p.answer(url, a); assert.equal(p.drawn(), n, tab)
    await p.poll(); await p.answer(url, b); assert.ok(p.text().includes(want), tab); assert.equal(p.drawn(), n + 1, tab)
  }
})

test('artifacts: the age moves on without loading the preview again', async () => {
  const p = open('artifacts'), at = Date.now() - 5 * 60000
  await p.answer('/artifacts', art('t', at)); const n = p.writes.app; assert.equal(p.nodes.aa.innerHTML, '5 min ago')
  await p.poll(); await p.answer('/artifacts', art('t', at - 60000)); assert.deepEqual([p.writes.app, p.nodes.aa.innerHTML], [n, '6 min ago'])
})

test('notes: the form stays through polls and changes, with its text; the lists follow', async () => {
  const p = open('notes'); await p.answer('/notes', notes(['t', false]))
  const input = p.nodes.nt, built = p.writes.app
  await p.poll(); await p.answer('/notes', notes(['t', false])); assert.equal(p.writes.app, built); assert.equal(p.writes.nl, 1)
  input.value = 'half a tho'
  await p.press({ op: 'toggle', i: '0' }); assert.deepEqual(JSON.parse(p.requests.find((r) => r.method === 'POST').body), { op: 'toggle', scope: 'project', index: 0, text: 't' })
  await p.answer('/notes', {}, { method: 'POST' }); await p.answer('/notes', notes(['t', true]))
  assert.match(p.list(), /☑/)
  assert.equal(p.nodes.nt, input); assert.equal(input.value, 'half a tho')
  await p.press({ op: 'delete', i: '0' }); await p.answer('/notes', {}, { method: 'POST' }); await p.answer('/notes', notes()); assert.match(p.list(), /no notes/)
  assert.equal(input.value, 'half a tho')
})

test('notes: a new note is sent to the chosen list, a failed one stays in the input', async () => {
  const p = open('notes'); await p.answer('/notes', notes())
  p.nodes.ns.value = 'global'; p.nodes.nt.value = ' new '
  p.nodes.nf.onsubmit({ preventDefault() {} }); await settle()
  assert.deepEqual(JSON.parse(p.requests[0].body), { op: 'add', scope: 'global', text: 'new' }); assert.equal(p.nodes.nt.value, '')
  await p.answer('/notes', { error: 'disk full' }, { method: 'POST', status: 500 })
  assert.equal(p.nodes.nt.value, 'new'); assert.deepEqual(p.alerts, ['Note not saved: disk full'])
})

test('a dock that does not answer is named, with the time of its last answer', async () => {
  for (const [tab, url, value] of [['overview', '/state', state()], ['sessions', '/sessions', { rows: [] }], ['notes', '/notes', notes()], ['artifacts', '/artifacts', art()]]) {
    const p = open(tab); assert.equal(p.warning(), '')
    await p.fail(url); assert.equal(p.warning(), 'The dock does not answer.', tab)
    await p.poll(); await p.answer(url, value); assert.equal(p.warning(), '', tab)
    const kept = p.text()
    await p.poll(); await p.fail(url); assert.match(p.warning(), /^The dock does not answer\. Last answer at \d\d:\d\d\.$/, tab); assert.equal(p.text(), kept)
    await p.poll(); await p.answer(url, {}, { status: 500 }); assert.match(p.warning(), /does not answer/, tab); assert.equal(p.text(), kept)
    await p.poll(); await p.answer(url, value); assert.equal(p.warning(), '', tab)
  }
})

test('a reset that did not reach the dock says so', async () => {
  const p = open(); await p.answer('/state', state())
  p.nodes.reset.onclick(); await settle(); await p.answer('/reset', null, { method: 'POST', status: 204 })
  assert.deepEqual(p.alerts, []); await p.later(); await p.answer('/state', state())
  p.nodes.reset.onclick(); await settle(); await p.fail('/reset', 'POST'); assert.deepEqual(p.alerts, ['Not reset: the dock does not answer'])
  p.nodes.reset.onclick(); await settle(); await p.answer('/reset', null, { method: 'POST', status: 404 }); assert.deepEqual(p.alerts.slice(1), ['Not reset: the dock has no record of this session'])
  p.nodes.reset.onclick(); await settle(); await p.answer('/reset', null, { method: 'POST', status: 409 }); assert.equal(p.alerts.at(-1), 'Not reset: this session has ended') // PBq1229b-18
  p.nodes.reset.onclick(); await settle(); await p.answer('/reset', null, { method: 'POST', status: 500 }); assert.equal(p.alerts.at(-1), 'Not reset: HTTP 500')
})

test('reset names the session that is shown, also when a poll changed only that', async () => {
  const p = open(), of = (id) => { const s = state(); s.view.session.id = id; return s }
  await p.answer('/state', of('one')); const drawn = p.text()
  const asked = async () => { p.nodes.reset.onclick(); await settle(); const { body } = p.requests.find((r) => r.url === '/reset'); await p.answer('/reset', null, { method: 'POST', status: 204 }); return JSON.parse(body) }
  assert.deepEqual(await asked(), { session: 'one' }); await p.later(); await p.answer('/state', of('two')); assert.equal(p.text(), drawn)
  assert.deepEqual(await asked(), { session: 'two' })
})

test('PBq1229b-19: the card is written only when its text is another one, whatever else changes', async () => {
  const p = open(), of = (percent, card, ago = 0) => ({ ...state(), updatedAt: Date.now() - ago, card, view: { ...state().view, usage: { contextPercent: percent } } })
  await p.answer('/state', of(10, '| a |')); const node = p.nodes.cd; assert.match(p.text(), /10%[^]*<h2>Card<\/h2>[^]*<table>[^]*updated just now/); assert.equal(p.writes.cd, 1)
  await p.poll(); await p.answer('/state', of(20, '| a |', 120000)); assert.match(p.text(), /20%[^]*updated 2 min ago/); assert.equal(p.writes.cd, 1); assert.equal(p.nodes.cd, node)
  await p.poll(); await p.answer('/state', of(20, '| b |', 120000)); assert.match(p.text(), /<th>b<\/th>/); assert.equal(p.writes.cd, 2)
  await p.poll(); await p.answer('/state', of(20, '', 120000)); assert.doesNotMatch(p.text(), /Card|<table>/)
  await p.poll(); await p.answer('/state', of(20, '| b |', 120000)); await p.press({ t: 'sessions' }); await p.answer('/sessions', { rows: [] }); assert.doesNotMatch(p.text(), /Card/)
  await p.press({ t: 'overview' }); await p.answer('/state', of(20, '| b |', 120000)); assert.match(p.text(), /20%[^]*<th>b<\/th>[^]*updated/); assert.equal(typeof p.nodes.reset.onclick, 'function') // back in the tab: all of it again
})
