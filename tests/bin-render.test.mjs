// bin/session-dock `render`, `init` and `reset`: card Markdown, live git facts, the state overview (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { BIN, ROOT, tmp, writeRecord } from './helpers.mjs'

const ANSI = /\x1b\[[0-9;]*m/g
const plain = (s) => s.replace(ANSI, '')
const NOW = () => Date.now()

function env(home, extra = {}) {
  const e = { ...process.env, SESSION_DOCK_HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...extra }
  delete e.SESSION_DOCK_SESSION; delete e.SESSION_DOCK_FILE
  return { ...e, ...extra }
}
function run(home, args, extra = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { env: env(home, extra), encoding: 'utf8' })
  return { out: r.stdout, err: r.stderr, status: r.status, text: plain(r.stdout) }
}
function project(card) {
  const home = tmp('sdock-home-'), proj = tmp('sdock-proj-')
  if (card !== undefined) { fs.mkdirSync(path.join(proj, '.claude'), { recursive: true }); fs.writeFileSync(path.join(proj, '.claude', 'dock.md'), card) }
  return { home, proj, render: (...extra) => run(home, ['render', proj, ...extra]), cleanup: () => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true }) } }
}
const rec = (id, cwd, over = {}) => ({ v: 2, updatedAt: NOW(), view: { session: { id, cwd, name: 'N-' + id, model: 'claude-opus-4-1' }, usage: {}, git: {}, commits: [], ...over.view }, state: over.state ?? {}, ...(over.rec ?? {}) })

test('card Markdown: headings, lists, quotes, rules, code, inline styles', () => {
  const card = ['# Title', '', '## Sub', '**bold**', '`code`', '*italic*', '[link](http://x)', 'DONE and OK', 'BLOCKED FAIL ERROR', 'WAIT GATE TODO', '- [ ] open task', '- [x] done task', '* bullet one', '  - nested', '1. first', '2) second', '> quoted', '---', '***', '```', 'raw   code | line', '```', 'after code', ''].join('\n')
  const p = project(card)
  const r = p.render()
  const lines = r.text.split('\n')
  for (const l of ['TITLE', '━━━━━', 'Sub', 'bold', 'code', 'italic', 'link', '☐ open task', '☑ done task', '• bullet one', '• nested', '1. first', '2. second', '│ quoted', 'raw   code | line', 'after code']) assert.ok(lines.includes(l), l)
  assert.equal(lines.filter((l) => l === '─'.repeat(42)).length, 2)
  const sty = (code, text) => `\x1b[${code}m${text}\x1b[0m`
  for (const [code, text] of [['33', '☐'], ['32', '☑'], ['1', 'bold'], ['36', 'code'], ['3', 'italic'], ['4', 'link'], ['32', 'DONE'], ['32', 'OK'], ['31', 'BLOCKED'], ['31', 'FAIL'], ['31', 'ERROR'], ['33', 'WAIT'], ['33', 'GATE'], ['33', 'TODO'], ['36', 'raw   code | line'], ['38;5;141', '•'], ['38;5;141', '1.'], ['38;5;141', '2.']]) assert.ok(r.out.includes(sty(code, text)), text)
  assert.ok(r.out.includes(sty('38;5;245', '│')))
  assert.ok(r.out.includes(sty('38;5;245', '─'.repeat(42))))
  assert.ok(r.out.includes(sty('38;5;141', '━━━━━'))); assert.ok(r.out.includes('\x1b[1m\x1b[38;5;141mTITLE\x1b[0m')); assert.ok(r.out.includes('\x1b[1m\x1b[38;5;141mSub\x1b[0m'))
  assert.ok(!lines.includes('━'.repeat(6)))
  const wide = project('# ' + 'W'.repeat(60) + '\n').render().text.split('\n')
  assert.ok(wide.includes('━'.repeat(42))) // the rule is cut to the width
  p.cleanup()
})

test('card Markdown: blank lines collapse, a heading gets one blank line before it, tables render', () => {
  const card = ['intro', '', '', '', '## Heading', 'text', '| Key | Value |', '| --- | --- |', '| a | 1 |', '| b | 2 |', '', '| Name | Size | Note |', '|:--|--|--|', '| x | 5 | fine |', '', '| only head |', '', 'end'].join('\n')
  const p = project(card)
  const lines = p.render().text.split('\n')
  const i = lines.indexOf('intro')
  assert.deepEqual(lines.slice(i, i + 4), ['intro', '', 'Heading', 'text'])
  assert.ok(lines.includes('a: 1'))
  assert.ok(lines.includes('b: 2'))
  assert.ok(lines.includes('Name: x') && lines.includes('Size: 5') && lines.includes('Note: fine'))
  assert.ok(lines.includes('only head'))
  assert.ok(!lines.some((l) => l.includes('---')))
  assert.ok(!lines.some((l) => /^\s*\|/.test(l)))
  p.cleanup()
})

test('card Markdown: long lines wrap to the width with the indent; long words stay whole', () => {
  const words = Array.from({ length: 30 }, (_, i) => 'word' + i).join(' ')
  const p = project('- ' + words + '\n\n' + 'x'.repeat(60) + '\n')
  const lines = p.render().text.split('\n')
  const bullet = lines.filter((l) => /word\d/.test(l))
  assert.ok(bullet.length >= 4)
  assert.ok(bullet.every((l) => l.length <= 42), bullet.map((l) => l.length).join())
  assert.ok(bullet[0].startsWith('• word0'))
  assert.ok(bullet.slice(1).every((l) => l.startsWith('  ')))
  assert.ok(lines.includes('x'.repeat(60)))
  const exact = project('a'.repeat(21) + ' ' + 'b'.repeat(20) + '\n') // 42 columns: fits one line
  assert.ok(exact.render().text.split('\n').includes('a'.repeat(21) + ' ' + 'b'.repeat(20)))
  const over = project('a'.repeat(21) + ' ' + 'b'.repeat(21) + '\n') // 43: wraps
  const o = over.render().text.split('\n')
  assert.ok(o.includes('a'.repeat(21)) && o.includes('b'.repeat(21)))
  p.cleanup(); exact.cleanup(); over.cleanup()
})

test('card: age line, no card, carriage returns and control characters', () => {
  const p = project('hello\r\nworld\x07\n')
  const file = path.join(p.proj, '.claude', 'dock.md')
  const age = (min) => { const t = new Date(Date.now() - min * 60000); fs.utimesSync(file, t, t); return p.render() }
  let r = age(0)
  assert.ok(r.text.includes('hello') && r.text.includes('world') && !r.out.includes('\x07') && !r.out.includes('\r'))
  assert.ok(r.text.trimEnd().includes('card updated just now')); assert.ok(r.out.includes('\x1b[38;5;245mcard updated just now'))
  assert.ok(age(1).text.includes('card updated 1 min ago'))
  assert.ok(age(59).text.includes('card updated 59 min ago')); assert.ok(age(59).out.includes('\x1b[38;5;245mcard updated 59 min ago'))
  r = age(60); assert.ok(r.text.includes('card updated 1 h ago')); assert.ok(r.out.includes('\x1b[38;5;245mcard updated 1 h ago')) // grey until it is more than 60
  r = age(61); assert.ok(r.text.includes('card updated 1 h ago')); assert.ok(r.out.includes('\x1b[33mcard updated 1 h ago'))
  assert.ok(age(150).text.includes('card updated 3 h ago')); assert.ok(age(89).text.includes('card updated 1 h ago'))
  fs.writeFileSync(file, 'last line\n\n\n\n'); assert.match(p.render().text, /last line\n\ncard updated/)
  p.cleanup()
  const none = project()
  const n = none.render().text
  assert.ok(n.includes('NO DOCK CARD')); assert.ok(n.includes('Create .claude/dock.md or run session-dock') && n.includes('init.'))
  none.cleanup()
  const custom = project(); const f = path.join(custom.proj, 'other.md'); fs.writeFileSync(f, 'custom card')
  const c = run(custom.home, ['render', custom.proj], { SESSION_DOCK_FILE: f })
  assert.ok(c.text.includes('custom card'))
  const missing = run(custom.home, ['render', custom.proj], { SESSION_DOCK_FILE: path.join(custom.proj, 'zzz.md') })
  assert.ok(missing.text.includes('NO DOCK CARD') && missing.text.includes('Create zzz.md or run'))
  custom.cleanup()
})

test('init creates the card from the template once; unknown commands fail with usage', () => {
  const p = project()
  const first = run(p.home, ['init', p.proj])
  assert.match(first.out, /^created: .*\.claude\/dock\.md\n$/)
  assert.equal(fs.readFileSync(path.join(p.proj, '.claude', 'dock.md'), 'utf8'), fs.readFileSync(path.join(ROOT, 'templates', 'dock.md'), 'utf8'))
  assert.match(run(p.home, ['init', p.proj]).out, /^exists: /)
  const bad = run(p.home, ['frobnicate'])
  assert.equal(bad.status, 2); assert.match(bad.err, /usage: session-dock open\|watch\|render\|init\|serve\|reset/)
  const noTmux = spawnSync(process.execPath, [BIN, 'open', p.proj], { env: { ...env(p.home), TMUX: '' }, encoding: 'utf8' })
  assert.equal(noTmux.status, 1); assert.match(noTmux.stderr, /needs to run inside tmux/)
  p.cleanup()
})

test('live git facts below the card; none outside a repository', () => {
  const p = project('card\n')
  assert.ok(!p.render().text.includes('Live'))
  const g = (...a) => spawnSync('git', ['-C', p.proj, ...a], { env: env(p.home), encoding: 'utf8' })
  g('init', '-q', '-b', 'trunk'); fs.writeFileSync(path.join(p.proj, 'a.txt'), 'a'); g('add', '.'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'first commit')
  let t = p.render().text
  assert.match(t, /Live\n/); assert.match(t, /branch: trunk/); assert.match(t, /last: [0-9a-f]+ first commit \(/); assert.match(t, /uncommitted: 0/)
  assert.ok(t.split('\n').filter((l) => l === '─'.repeat(42)).length >= 1)
  fs.writeFileSync(path.join(p.proj, 'b.txt'), 'b'); fs.writeFileSync(path.join(p.proj, 'c.txt'), 'c')
  const r = p.render()
  assert.match(r.text, /uncommitted: 2/); assert.ok(r.out.includes('\x1b[33m2\x1b[0m'))
  assert.ok(p.render().out.includes('\x1b[36mtrunk\x1b[0m'))
  p.cleanup()
  const empty = project('card\n'); const e = (...a) => spawnSync('git', ['-C', empty.proj, ...a], { env: env(empty.home), encoding: 'utf8' })
  e('init', '-q', '-b', 'main')
  assert.doesNotMatch(empty.render().text, /Live/) // no commit yet: HEAD does not resolve
  assert.ok(p.render().out.includes('\x1b[32m0\x1b[0m') === false)
  empty.cleanup()
})

test('session state: nothing found; chosen session; newest wins; recent window; --session', () => {
  const p = project('card\n')
  assert.match(p.render().text, /no session found for this directory: start Claude Code here with the session-dock plugin/)
  writeRecord(p.home, rec('older', p.proj, { rec: { updatedAt: NOW() - 5000 } })); writeRecord(p.home, rec('newer', p.proj, { rec: { updatedAt: NOW() } }))
  writeRecord(p.home, rec('foreign', '/somewhere/else', { rec: { updatedAt: NOW() + 99999 } }))
  assert.match(p.render().text, /N-newer/); assert.doesNotMatch(p.render().text, /N-older|N-foreign/)
  assert.match(p.render('--session', 'older').text, /N-older/)
  assert.match(p.render('--session', 'foreign').text, /N-foreign/)
  assert.match(run(p.home, ['render', p.proj], { SESSION_DOCK_SESSION: 'older' }).text, /N-older/)
  assert.match(p.render('--session', 'ghost').text, /no session found/)
  assert.match(p.render('--session').text, /N-newer/) // a missing id: no choice
  fs.writeFileSync(path.join(p.home, 'sessions', 'junk.json'), '{broken'); for (const [n, o] of [['v1', { v: 1, view: { session: { id: 'v1', cwd: p.proj } } }], ['noview', { v: 2, view: {} }], ['nothing', { v: 2 }]]) fs.writeFileSync(path.join(p.home, 'sessions', n + '.json'), JSON.stringify({ updatedAt: NOW() + 50000, ...o }))
  fs.writeFileSync(path.join(p.home, 'sessions', 'note.txt'), 'x')
  assert.match(p.render().text, /N-newer/)
  p.cleanup()
})

function overview(over = {}, { age = 0, extra = {} } = {}) {
  const p = project('card\n')
  writeRecord(p.home, { v: 2, updatedAt: NOW() - age, view: { session: { id: 's1', cwd: p.proj, name: 'My session', model: 'claude-opus-4-1', busy: false, ...over.session }, usage: over.usage ?? {}, git: over.git ?? {}, commits: over.commits ?? [] }, state: over.state ?? {}, ...extra })
  const r = p.render()
  p.cleanup()
  return r
}
const sty = (code, text) => `\x1b[${code}m${text}\x1b[0m`

test('overview: head line with status dot, name and model; stale sessions are marked', () => {
  let r = overview()
  assert.ok(r.out.startsWith(`${sty('32', '● idle').replace('\x1b[0m', '\x1b[0m')} \x1b[1m\x1b[38;5;141mMy session\x1b[0m \x1b[38;5;245mclaude-opus-4-1\x1b[0m\n`))
  assert.ok(overview({ session: { busy: true } }).out.startsWith('\x1b[33m● working\x1b[0m'))
  r = overview({ session: { busy: true } }, { age: 11 * 60000 })
  assert.ok(r.out.startsWith('\x1b[38;5;245m● idle (no update)\x1b[0m'))
  assert.ok(overview({}, { age: 9 * 60000 }).out.startsWith('\x1b[32m● idle\x1b[0m'))
  assert.ok(overview({ session: { name: '', model: '' } }).text.startsWith('● idle session '))
})

test('overview: branch line, sync arrows, dirty count', () => {
  const line = (git) => overview({ git }).text.split('\n').find((l) => l.startsWith('⎇'))
  assert.equal(line({ branch: 'main' }), '⎇ main · clean')
  assert.equal(line({ branch: 'main', dirty: 3 }), '⎇ main · 3 uncommitted')
  assert.equal(line({ branch: 'main', ahead: 2 }), '⎇ main ↑2 ↓0 · clean')
  assert.equal(line({ branch: 'main', behind: 4 }), '⎇ main ↑0 ↓4 · clean')
  assert.equal(line({ branch: '' }), '⎇ detached · clean')
  assert.equal(line({}), undefined); assert.equal(line({ branch: null }), undefined)
})

test('overview: alarm, meters, trend, cost, plan line', () => {
  const usage = { contextPercent: 85, rateLimits: [{ kind: 'five_hour', percentUsed: 90 }, { kind: 'seven_day', percentUsed: 64.6 }, { kind: 'weekly_opus_x', percentUsed: 65 }], costUsd: 12.345 }
  const state = { modules: { overview: { history: [0, 50, 100] }, plan: { items: [{ status: 'completed' }, { status: 'in_progress', activeForm: 'Testing' }, { status: 'pending' }] } } }
  const r = overview({ usage, state })
  const lines = r.text.split('\n')
  assert.ok(lines.includes(' ⚠ context 85% · 5h 90% '))
  assert.ok(r.out.includes('\x1b[1;7;31m ⚠ context 85% · 5h 90% \x1b[0m'))
  assert.ok(lines.includes('context ' + '█'.repeat(14) + '░'.repeat(2) + ' 85%')); assert.ok(lines.includes('5h      ' + '█'.repeat(14) + '░'.repeat(2) + ' 90%'))
  assert.ok(lines.includes('7d      ' + '█'.repeat(10) + '░'.repeat(6) + ' 65%')); assert.ok(lines.includes('weekly_ ' + '█'.repeat(10) + '░'.repeat(6) + ' 65%'))
  assert.ok(r.out.includes(`\x1b[31m${'█'.repeat(14)}`)); assert.ok(r.out.includes(`\x1b[33m${'█'.repeat(10)}`)); assert.ok(overview({ usage: { contextPercent: 64 } }).out.includes(`\x1b[32m${'█'.repeat(10)}`))
  assert.ok(lines.includes('trend   ▁▅█')); assert.ok(lines.includes('cost    $12.35')); assert.ok(lines.includes('☰ plan 1/3, now: Testing'))
  assert.ok(overview({ usage: { contextPercent: 84.9, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] } }).text.split('\n').every((l) => !l.includes('⚠')))
  assert.ok(overview({ usage: { rateLimits: [{ kind: 'seven_day', percentUsed: 99.5 }] } }).text.includes(' ⚠ 7d 100% '))
  const empty = overview({ usage: {} }).text.split('\n')
  assert.ok(empty.includes('context ' + '░'.repeat(16) + ' –')); assert.ok(overview({ usage: { contextPercent: 0 } }).text.includes('context ' + '░'.repeat(16) + ' 0%'))
  const past = overview({ usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 92, resetsAt: '2000-01-01T00:00:00Z' }, { kind: 'seven_day', percentUsed: 93, resetsAt: '2999-01-01T00:00:00Z' }] } }).text
  assert.ok(past.includes('5h      ' + '░'.repeat(16) + ' –')); assert.ok(past.includes(' ⚠ 7d 93% '))
  assert.ok(empty.every((l) => !l.startsWith('trend') && !l.startsWith('cost') && !l.startsWith('☰')))
  assert.ok(overview({ usage: { costUsd: 0 } }).text.includes('cost    $0.00'))
  assert.ok(overview({ usage: { contextPercent: 250 } }).text.includes('█'.repeat(16) + ' 100%')); assert.ok(overview({ usage: { contextPercent: -5 } }).text.includes('░'.repeat(16) + ' 0%'))
  assert.ok(overview({ state: { modules: { overview: { history: [50] } } } }).text.split('\n').every((l) => !l.startsWith('trend')))
  const plan = (items) => overview({ state: { modules: { plan: { items } } } }).text.split('\n').find((l) => l.startsWith('☰'))
  assert.equal(plan([{ status: 'completed' }, { status: 'completed' }]), '☰ plan 2/2, all done'); assert.equal(plan([{ status: 'completed' }, { status: 'pending' }]), '☰ plan 1/2'); assert.equal(plan([]), undefined)
  assert.equal(overview({ usage: { contextPercent: 40, rateLimits: [{ kind: 'five_hour', percentUsed: 85 }] } }).text.includes(' ⚠ 5h 85% '), true)
})

test('overview: the away digest and the timeline', () => {
  const state = { modules: { overview: { away: { turns: 3, workMs: 150000, files: ['a', 'b', 'c', 'd', 'e', 'f'], tests: 2, agents: 1, pushes: 1 }, timeline: Array.from({ length: 7 }, (_, i) => ({ at: new Date(2026, 0, 1, 9, i).getTime(), text: 'line ' + i })) } } }
  const commits = ['c1 ' + 'x'.repeat(60), 'c2', 'c3', 'c4', 'c5']
  const r = overview({ state, commits })
  const lines = r.text.split('\n')
  assert.ok(lines.includes('Since you were away (session-dock reset)'))
  assert.ok(lines.includes('• 3 turns, 3 min of work') && lines.includes('• 5 commits, pushed'))
  assert.ok(lines.includes('c1 ' + 'x'.repeat(35)) && lines.includes('c4') && !lines.includes('c5')) // cut to the width minus 4; the digest shows four
  assert.ok(lines.some((l) => l.startsWith('• 6 files edited: c, d, e, f') || l.includes('6 files edited: c, d, e, f'))); assert.ok(!lines.some((l) => l.includes('a, b')))
  assert.ok(lines.includes('• tests run 2x') && lines.includes('• 1 subagents'))
  assert.ok(lines.includes('Timeline')); const tl = lines.filter((l) => /^\d\d:\d\d line/.test(l))
  assert.deepEqual(tl, ['09:02 line 2', '09:03 line 3', '09:04 line 4', '09:05 line 5', '09:06 line 6'])
  assert.ok(r.out.includes('\x1b[38;5;141m•\x1b[0m 3 turns')); assert.ok(r.out.includes('\x1b[36mc2\x1b[0m'))
  const bare = overview().text.split('\n')
  assert.ok(bare.includes('• 0 turns, 0 min of work')); assert.ok(bare.every((l) => !l.includes('commits') && !l.includes('files edited') && !l.includes('tests run') && !l.includes('subagents') && l !== 'Timeline'))
  assert.ok(overview({ commits: Array(20).fill('c') }).text.includes('• 20 commits')); assert.ok(overview({ commits: Array(21).fill('c') }).text.includes('• 20+ commits'))
  const items = [{ status: 'completed' }], plan = (gone) => overview({ state: { modules: { plan: { items, gone } } } }).text
  assert.ok(plan().includes('☰ plan 1/1, all done')); assert.ok(plan({ done: 4, open: 0 }).includes('☰ plan 5/5, all done')); assert.match(plan({ done: 4, open: 2 }), /☰ plan 5\/7\n/)
  assert.ok(overview({ commits: ['only'] }).text.includes('• 1 commits')); assert.ok(!overview({ commits: ['only'] }).text.includes('pushed'))
  assert.ok(overview({ state: { modules: { overview: { away: { workMs: 89999 } } } } }).text.includes('1 min of work'))
})

test('card Markdown: paragraphs keep one blank line between them', () => {
  const lines = project('para one\n\n\npara two\n').render().text.split('\n')
  const i = lines.indexOf('para one')
  assert.deepEqual(lines.slice(i, i + 3), ['para one', '', 'para two'])
})

test('overview: meter colours switch exactly at 65 and 85 percent; a trend needs two values', () => {
  const bar = (p) => overview({ usage: { contextPercent: p } }).out.split('\n').find((l) => l.includes('context') && l.includes('%') && !l.includes('⚠'))
  assert.ok(bar(85).includes('\x1b[31m')); assert.ok(bar(84).includes('\x1b[33m')); assert.ok(bar(65).includes('\x1b[33m')); assert.ok(bar(64).includes('\x1b[32m'))
  const trend = (history) => overview({ state: { modules: { overview: { history } } } }).text.split('\n').find((l) => l.startsWith('trend'))
  assert.equal(trend([10, 90]), 'trend   ▁█'); assert.equal(trend([10]), undefined); assert.equal(trend([]), undefined)
})

test('--session in front of the command, and init below missing folders', () => {
  const p = project('card\n')
  writeRecord(p.home, rec('older', p.proj, { rec: { updatedAt: NOW() - 5000 } })); writeRecord(p.home, rec('newer', p.proj))
  const r = run(p.home, ['--session', 'older', 'render', p.proj])
  assert.match(r.text, /N-older/)
  const nested = path.join(p.proj, 'a', 'b', 'dock.md')
  assert.match(run(p.home, ['init', p.proj], { SESSION_DOCK_FILE: nested }).out, /^created: /)
  assert.ok(fs.existsSync(nested))
  p.cleanup()
})

test('open: splits the tmux window with the dock; width, session and exit status are passed on', () => {
  const p = project('card\n'); const bin = tmp('sdock-fakebin-'); const log = path.join(bin, 'log.json')
  fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\nnode -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ argv: process.argv.slice(2), session: process.env.SESSION_DOCK_SESSION || null }))' "${log}" "$@"\nexit \${FAKE_TMUX_EXIT:-0}\n`, { mode: 0o755 })
  const open = (extra, args = ['open', p.proj]) => spawnSync(process.execPath, [BIN, ...args], { env: { ...env(p.home), PATH: bin + ':' + process.env.PATH, TMUX: '/tmp/tmux-x/default,1,0', ...extra }, encoding: 'utf8' })
  let r = open({})
  assert.equal(r.status, 0)
  assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')), { argv: ['split-window', '-h', '-d', '-l', '44', '-c', p.proj, process.execPath, BIN, 'watch', p.proj], session: null })
  r = open({ SESSION_DOCK_WIDTH: '60', FAKE_TMUX_EXIT: '3' }, ['--session', 'abc', 'open', p.proj])
  assert.equal(r.status, 3)
  assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')), { argv: ['split-window', '-h', '-d', '-l', '60', '-c', p.proj, process.execPath, BIN, 'watch', p.proj, '--session', 'abc'], session: null })
  open({ SESSION_DOCK_SESSION: 'from-env' }); assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')).argv.slice(-3), [p.proj, '--session', 'from-env'])
  const gone = spawnSync(process.execPath, [BIN, 'open', p.proj], { env: { ...env(p.home), PATH: '/nonexistent', TMUX: '1' }, encoding: 'utf8' })
  assert.equal(gone.status, 1) // tmux could not be started
  p.cleanup(); fs.rmSync(bin, { recursive: true, force: true })
})

test('PBq1229b-8: a card whose real path is outside the folder is refused; one inside, and the one the person set, are read', () => {
  const p = project('MINE\n'), out = tmp('sdock-out-'), card = path.join(p.proj, '.claude', 'dock.md'), secret = path.join(out, 'dock.md')
  fs.writeFileSync(secret, 'SECRET\n'); fs.writeFileSync(path.join(p.proj, 'in.md'), 'INSIDE\n')
  const put = (target) => { fs.rmSync(card); fs.symlinkSync(target, card) }, flat = (r) => r.text.replace(/\s+/g, ' ')
  const refused = 'Refused: .claude/dock.md is not a path inside the session folder.'
  put(secret); let r = p.render(); assert.ok(flat(r).includes(refused)); assert.ok(!r.text.includes('SECRET')); assert.ok(!/card updated|NO DOCK CARD/.test(r.text))
  put('../in.md'); assert.match(p.render().text, /INSIDE\n\ncard updated/)
  fs.rmSync(path.join(p.proj, '.claude'), { recursive: true }); fs.symlinkSync(out, path.join(p.proj, '.claude')); r = p.render(); assert.ok(flat(r).includes(refused)); assert.ok(!r.text.includes('SECRET'))
  assert.match(run(p.home, ['render', p.proj], { SESSION_DOCK_FILE: secret }).text, /SECRET/)
  const next = p.proj + '-2'; fs.mkdirSync(next); fs.writeFileSync(path.join(next, 'x.md'), 'NEXT DOOR\n'); fs.rmSync(path.join(p.proj, '.claude')); fs.mkdirSync(path.join(p.proj, '.claude')); fs.symlinkSync(path.join(next, 'x.md'), card)
  assert.ok(flat(p.render()).includes(refused)) // a name that only begins like the folder's
  fs.rmSync(card); fs.writeFileSync(card, 'MINE\n'); const alias = path.join(out, 'alias'); fs.symlinkSync(p.proj, alias)
  assert.match(run(p.home, ['render', alias]).text, /MINE/) // the folder itself may be a link
  p.cleanup()
})

test('PBq1229b-8: a card that is no regular file does not hold up the view', () => {
  const p = project('x\n'), card = path.join(p.proj, '.claude', 'dock.md'), fifo = path.join(p.proj, 'pipe')
  fs.rmSync(card); for (const f of [card, fifo]) assert.equal(spawnSync('mkfifo', [f]).status, 0)
  const view = (extra) => spawnSync(process.execPath, [BIN, 'render', p.proj], { env: env(p.home, extra), encoding: 'utf8', timeout: 5000 })
  for (const [extra, name] of [[{}, '.claude/dock.md'], [{ SESSION_DOCK_FILE: fifo }, 'pipe']]) {
    const r = view(extra); assert.equal(r.status, 0, name); assert.ok(plain(r.stdout).replace(/\s+/g, ' ').includes(`Refused: ${name} is not a regular file.`), name)
  }
  fs.rmSync(card); fs.mkdirSync(card); assert.match(plain(view({}).stdout).replace(/\s+/g, ' '), /is not a regular file/)
  p.cleanup()
})

test('PBq1229b-16: a table keeps the rows that begin with an option; only the line below the head is left out', () => {
  const p = project('| Flag | Does |\n|:--|--:|\n| --watch | draws again |\n| -- | ends the options |\n| -v | version |\n\n| Name | Use | Note |\n| -- | :-: | - |\n| --jobs | N | -- |\n| -- | -- | -- |\n\n| Option | Effect |\n| --again | re-draws |\n')
  const lines = p.render().text.split('\n').map((l) => l.trim())
  for (const l of ['--watch: draws again', '--: ends the options', '-v: version', '--again: re-draws', 'Name: --jobs', 'Note: --']) assert.ok(lines.includes(l), l)
  assert.equal(lines.filter((l) => l === 'Name: --').length, 1) // a row of dashes further down is a row
  assert.ok(!lines.some((l) => /:-|-:|Name: :|^:?-+:?: /.test(l) && l !== '--: ends the options'), lines.join('\n'))
  p.cleanup()
})

test('PBq1229b-16: a table that is only a line of dashes does not fail, and one row with a cell of dashes stays', () => {
  const p = project('| --- | --- |\n\nend\n\n| a | b |\n| -- | text |\n'), r = p.render()
  assert.match(r.text, /\nend\n/); assert.match(r.text, /--: text/); assert.ok(!r.text.includes('render error')); p.cleanup()
})
