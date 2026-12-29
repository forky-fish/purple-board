// hooks/modules/{agents,command,help,ports}.js on fake contexts (mutation round H1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { ROOT } from './helpers.mjs'

const mod = (name) => import(path.join(ROOT, 'hooks', 'modules', name + '.js'))
const { default: agents } = await mod('agents')
const { commandModule } = await mod('command')
const { default: help } = await mod('help')
const { default: ports, parseSs } = await mod('ports')
const el = Object.fromEntries(['Box', 'Text', 'Button', 'Code'].map((k) => [k, (p) => ({ t: k, ...p })]))
const liveCtx = (extra = {}) => { const live = {}; return { live: (id) => (live[id] ??= {}), root: '/r', ...extra } }

test('agents: loading, empty, load failure, last 40 only', async () => {
  const ctx = liveCtx({ agents: async () => [] })
  assert.deepEqual(agents.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['wait', 'loading…', true]])
  await agents.load(ctx)
  assert.deepEqual(agents.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['none', 'No subagent in this session.', true]])
  const bad = liveCtx({ agents: async () => { throw new Error('x') } })
  await agents.load(bad)
  assert.deepEqual(agents.render(bad, el).map((n) => [n.key, n.children[0], n.dimColor]), [['error', 'Agents not read: x', true]])
  bad.agents = async () => []; await agents.load(bad)
  assert.equal(agents.render(bad, el)[0].key, 'none') // read again
  const many = liveCtx({ agents: async () => Array.from({ length: 45 }, (_, i) => ({ id: 'id' + i, status: 'idle' })) })
  await agents.load(many)
  assert.equal(many.live('agents').list.length, 40)
  assert.equal(many.live('agents').list[0].id, 'id5')
})

test('agents: one that still runs is shown however many have finished after it', async () => {
  const of = (n, status, from = 0) => Array.from({ length: n }, (_, i) => ({ id: status + (i + from), status }))
  const shown = async (list) => { const ctx = liveCtx({ agents: async () => list }); await agents.load(ctx); return agents.render(ctx, el).map((r) => r.key.slice(2)) }
  assert.deepEqual(await shown([...of(2, 'running'), ...of(45, 'completed')]), ['running0', 'running1', ...of(38, 'completed', 7).map((a) => a.id)])
  assert.deepEqual(await shown([...of(45, 'waiting'), ...of(3, 'failed')]), of(40, 'waiting').map((a) => a.id)) // no room for finished ones
})

test('agents: running ones first, colours, dimming, name fallbacks', async () => {
  const list = [
    { id: 'done-1', name: 'finished', status: 'completed', type: 'general' },
    { id: 'run-1', description: 'doing', status: 'running' },
    { id: 'fail-1', status: 'failed' },
    { id: 'wait-1', status: 'waiting', name: 'n'.repeat(80) },
    { id: 'pend-1', status: 'pending' },
    { id: 'abcdefghijkl', status: 'idle' },
    { id: 'kill-1', status: 'killed' },
  ]
  const ctx = liveCtx({ agents: async () => list })
  await agents.load(ctx)
  const rows = agents.render(ctx, el)
  assert.deepEqual(rows.map((r) => r.key), ['a-run-1', 'a-wait-1', 'a-pend-1', 'a-done-1', 'a-fail-1', 'a-abcdefghijkl', 'a-kill-1'])
  const part = (r, k) => r.children.find((c) => c.key === k)
  const byId = Object.fromEntries(rows.map((r) => [r.key.slice(2), r]))
  assert.deepEqual(['run-1', 'wait-1', 'pend-1', 'done-1', 'fail-1', 'abcdefghijkl', 'kill-1'].map((id) => part(byId[id], 'dot').color), ['yellow', 'red', 'yellow', 'green', 'red', 'green', 'red'])
  assert.deepEqual(['run-1', 'done-1', 'fail-1', 'abcdefghijkl', 'kill-1'].map((id) => part(byId[id], 'dot').dimColor), [false, true, false, false, false])
  assert.deepEqual(['run-1', 'done-1', 'fail-1', 'abcdefghijkl', 'kill-1'].map((id) => part(byId[id], 'name').dimColor), [false, true, true, false, true])
  assert.equal(part(byId['run-1'], 'name').children[0], 'doing')
  assert.equal(part(byId['wait-1'], 'name').children[0], 'n'.repeat(50))
  assert.equal(part(byId['abcdefghijkl'], 'name').children[0], 'abcdefgh')
  assert.equal(part(byId['done-1'], 'type').children[0], 'general'); assert.equal(part(byId['done-1'], 'type').color, 'cyan')
  assert.equal(part(byId['run-1'], 'type').children[0], '')
  assert.equal(part(byId['run-1'], 'status').children[0], 'running')
  assert.ok(rows.every((r) => part(r, 'status').dimColor === true && part(r, 'type').dimColor === true))
  assert.equal(byId['run-1'].columnGap, 2)
})

test('command module: runs argv, prefers stdout, then stderr, then a note; failures are shown', async () => {
  const run = (r) => async (cmd) => { assert.deepEqual(cmd, ['echo', 'hi']); if (r instanceof Error) throw r; return r }
  const m = commandModule({ id: 'c1', title: 'Echo', command: ['echo', 'hi'] })
  assert.equal(m.id, 'c1'); assert.equal(m.title, 'Echo')
  assert.equal(m.help.about, 'Output of `echo hi`, run in the project root while this tab is shown.')
  assert.deepEqual(m.help.keys, [])
  const check = async (result, expected) => {
    const ctx = liveCtx({ run: run(result) })
    await m.load(ctx)
    assert.equal(ctx.live('c1').text, expected)
  }
  await check({ stdout: ' out \n', stderr: 'err' }, 'out')
  await check({ stdout: '  ', stderr: ' err\n' }, 'err')
  await check({ stdout: '', stderr: '' }, '(no output)')
  await check(new Error('boom'), 'command failed: Error: boom')
})

test('command module render: command line and clipped output', () => {
  const m = commandModule({ id: 'c1', title: 'Echo', command: ['echo', 'hi'] })
  const ctx = liveCtx()
  let [cmd, out] = m.render(ctx, el)
  assert.deepEqual([cmd.key, cmd.dimColor, cmd.children[0], out.key, out.source], ['cmd', true, '$ echo hi', 'out', '…'])
  ctx.live('c1').text = 'x'.repeat(20000);
  [, out] = m.render(ctx, el)
  assert.ok(out.source.length < 9600 && out.source.endsWith('… (cut off)'))
})

test('command module: an exit code other than 0 is shown', async () => {
  const m = commandModule({ id: 'c1', title: 'Echo', command: ['echo', 'hi'] })
  const keys = async (r) => { const ctx = liveCtx({ run: async () => r }); await m.load(ctx); return m.render(ctx, el).map((n) => [n.key, n.source ?? n.children[0]]) }
  assert.deepEqual(await keys({ exitCode: 3, stdout: 'half', stderr: 'disk error' }), [['cmd', '$ echo hi'], ['exit', 'exit code 3'], ['out', 'half']])
  assert.deepEqual((await keys({ exitCode: 0, stdout: 'all', stderr: '' })).map((k) => k[0]), ['cmd', 'out'])
  const ctx = liveCtx({ run: async () => ({ exitCode: 3, stdout: 'x', stderr: '' }) }); await m.load(ctx)
  ctx.run = async () => { throw new Error('gone') }; await m.load(ctx)
  assert.deepEqual(m.render(ctx, el).map((n) => n.key), ['cmd', 'out']) // the code of an earlier run is not that of this one
})

test('help: general lines, then every other tab with about and keys; own tab skipped', () => {
  const ctx = { tabs: [{ id: 'help', title: 'Help', help: { about: 'self' } }, { id: 'a', title: 'Alpha', help: { about: 'About A', keys: ['x  do', 'y  undo'] } }, { id: 'b', title: 'Beta' }] }
  const out = help.render(ctx, el)
  assert.equal(out[0].key, 'h-general'); assert.equal(out[0].children[0], 'Session dock')
  const general = out.filter((n) => /^g\d+$/.test(n.key))
  assert.equal(general.length, 8)
  assert.match(general[0].children[0], /^\/sdock {12}open the dock/)
  assert.match(general[7].children[0], /^Config: /)
  const rest = out.slice(1 + general.length).map((n) => [n.key, n.children[0], n.dimColor])
  assert.deepEqual(rest, [
    ['sp-a', ' ', undefined], ['h-a', 'Alpha', undefined], ['about-a', 'About A', undefined],
    ['k-a0', '  x  do', true], ['k-a1', '  y  undo', true],
    ['sp-b', ' ', undefined], ['h-b', 'Beta', undefined], ['about-b', 'No description.', undefined],
  ])
  assert.ok(!out.some((n) => n.key === 'h-help'))
})

// PBq1229b-5: "local" is a promise that nobody else in the network reaches the port.
test('parseSs: a port is local only when every address of it is', () => {
  const at = (...addresses) => parseSs(addresses.map((a) => `LISTEN 0 511 ${a} 0.0.0.0:* users:(("node",pid=42,fd=20))`).join('\n')).map((r) => [r.port, r.local])
  assert.deepEqual(at('127.0.0.1:3000', '*:3000'), [[3000, false]])
  assert.deepEqual(at('*:3000', '127.0.0.1:3000'), [[3000, false]])
  assert.deepEqual(at('127.0.0.1:3000', '192.168.1.5:3000', '[::1]:3000'), [[3000, false]]) // the open one in the middle
  assert.deepEqual(at('127.0.0.1:3000', '[::1]:3000'), [[3000, true]])
  assert.deepEqual(at('127.0.0.1:3000', '*:3001'), [[3000, true], [3001, false]]) // another port says nothing about this one
  assert.deepEqual(at('[::ffff:127.0.0.1]:8080'), [[8080, true]]) // how a dual-stack socket shows 127.0.0.1
  assert.deepEqual(at('[::ffff:10.0.0.1]:8080'), [[8080, false]])
})

test('parseSs: port, process, pid, local or open; skips short lines, foreign processes, duplicates', () => {
  const text = [
    'LISTEN 0 4096 127.0.0.1:7777 0.0.0.0:* users:(("node",pid=1234,fd=20))',
    'LISTEN 0 4096 0.0.0.0:8080 0.0.0.0:* users:(("python3",pid=55,fd=3))',
    'LISTEN 0 4096 [::1]:9000 [::]:* users:(("srv",pid=7,fd=3))',
    'LISTEN 0 4096 localhost:9001 0.0.0.0:* users:(("lh",pid=8,fd=3))',
    'LISTEN 0 4096 [::]:9002 [::]:* users:(("six",pid=9,fd=3))',
    'LISTEN 0 4096 127.0.0.1:7777 0.0.0.0:* users:(("node",pid=1234,fd=21))',
    'LISTEN 0 4096 127.0.0.1:7777 0.0.0.0:* users:(("node",pid=1235,fd=21))',
    'LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*',
    'LISTEN 0 4096 0.0.0.0:* 0.0.0.0:* users:(("noport",pid=3,fd=1))',
    'short line',
    '',
  ].join('\n')
  assert.deepEqual(parseSs(text), [
    { port: 7777, name: 'node', pid: 1234, local: true }, { port: 8080, name: 'python3', pid: 55, local: false },
    { port: 9000, name: 'srv', pid: 7, local: true }, { port: 9001, name: 'lh', pid: 8, local: true },
    { port: 9002, name: 'six', pid: 9, local: false }, { port: 7777, name: 'node', pid: 1235, local: true },
  ])
  assert.deepEqual(parseSs(undefined), [])
  assert.deepEqual(parseSs('x y z 127.0.0.1:80 users:(("five",pid=4,fd=1))'), [{ port: 80, name: 'five', pid: 4, local: true }]) // exactly five fields
  assert.deepEqual(parseSs('  \tLISTEN 0 1 127.0.0.1:81 0.0.0.0:* users:(("lead",pid=5,fd=1))').map((r) => r.port), [81]) // leading blanks
  assert.deepEqual(parseSs('a b c 0.0.0.0:90 e users:(("twin",pid=6,fd=1))\na b c 0.0.0.0:91 e users:(("twin",pid=6,fd=2))').map((r) => r.port), [90, 91]) // one process, two ports
  assert.deepEqual(parseSs('a b c 1:2 e users:(("x",pid=1,fd=1))'), [{ port: 2, name: 'x', pid: 1, local: false }])
  assert.equal(parseSs('a b c d e users:(("",pid=4,fd=1))').length, 0)
  assert.equal(parseSs('a b c 127.0.0.1:80 e users:(("x",pid=4,fd=1))')[0].local, true)
  assert.equal(parseSs('a b c 1127.0.0.1:80 e users:(("x",pid=4,fd=1))')[0].local, false)
})

const SS = 'LISTEN 0 1 127.0.0.1:9000 0.0.0.0:* users:(("a",pid=11,fd=1))\nLISTEN 0 1 0.0.0.0:80 0.0.0.0:* users:(("b",pid=12,fd=1))\nLISTEN 0 1 0.0.0.0:7000 0.0.0.0:* users:(("c",pid=13,fd=1))\n'
const portsCtx = (answer) => {
  const calls = []
  const ctx = liveCtx({ run: async (argv, timeout) => { calls.push([argv, timeout]); return answer(argv) } })
  return { ctx, calls }
}

test('ports load: marks processes whose cwd is the project, sorts mine first then by port', async () => {
  const cwds = { 11: '/r', 12: '/other', 13: '/r/sub', 14: '/rx' }
  const { ctx, calls } = portsCtx((argv) => argv[0] === 'ss' ? { exitCode: 0, stdout: SS + 'LISTEN 0 1 0.0.0.0:6000 0.0.0.0:* users:(("d",pid=14,fd=1))\n', stderr: '' } : { stdout: (cwds[argv[1].split('/')[2]] ?? '') + '\n' })
  await ports.load(ctx)
  assert.deepEqual(calls[0], [['ss', '-ltnpH'], 5000])
  assert.deepEqual(calls[1], [['readlink', '/proc/11/cwd'], 2000])
  assert.deepEqual(ctx.live('ports').rows.map((r) => [r.port, !!r.mine]), [[7000, true], [9000, true], [80, false], [6000, false]])
  assert.equal(ctx.live('ports').error, '')
})

test('ports load: errors, limits and vanished processes', async () => {
  for (const answer of [() => { throw new Error('no ss') }, () => ({ exitCode: 1, stdout: '', stderr: 'x' }), () => ({ exitCode: 0, stdout: '', stderr: 'denied' })]) {
    const { ctx } = portsCtx(answer)
    await ports.load(ctx)
    assert.equal(ctx.live('ports').error, 'ss is not available (package iproute2).')
    assert.deepEqual(ctx.live('ports').rows, [])
  }
  const empty = portsCtx(() => ({ exitCode: 0, stdout: '', stderr: '' }))
  await ports.load(empty.ctx)
  assert.equal(empty.ctx.live('ports').error, ''); assert.deepEqual(empty.ctx.live('ports').rows, [])
  const gone = portsCtx((argv) => { if (argv[0] === 'ss') return { exitCode: 0, stdout: SS, stderr: '' }; throw new Error('gone') })
  await ports.load(gone.ctx)
  assert.equal(gone.ctx.live('ports').rows.length, 3)
  assert.ok(gone.ctx.live('ports').rows.every((r) => r.mine === false)) // a process that is gone is not the project's
  const big = Array.from({ length: 50 }, (_, i) => `LISTEN 0 1 0.0.0.0:${1000 + i} 0.0.0.0:* users:(("p",pid=${100 + i},fd=1))`).join('\n')
  const many = portsCtx((argv) => argv[0] === 'ss' ? { exitCode: 0, stdout: big, stderr: '' } : { stdout: '/r\n' })
  await ports.load(many.ctx)
  assert.equal(many.ctx.live('ports').rows.length, 40)
  assert.equal(many.calls.length, 1 + 50)
  assert.equal(many.ctx.live('ports').rows.filter((r) => r.mine).length, 40)
})

test('ports render: error, loading, empty, rows', () => {
  const ctx = liveCtx(); const d = ctx.live('ports')
  assert.deepEqual(ports.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['wait', 'loading…', true]])
  d.rows = []
  assert.deepEqual(ports.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['none', 'No listening port of yours.', true]])
  d.rows = [{ port: 80, name: 'web', pid: 5, local: false, mine: true }, { port: 9000, name: 'db', pid: 6, local: true }]
  const rows = ports.render(ctx, el)
  const part = (r, k) => r.children.find((c) => c.key === k)
  assert.deepEqual(rows.map((r) => r.key), ['p-80-5', 'p-9000-6'])
  assert.deepEqual(rows.map((r) => part(r, 'mark').children[0]), ['●', ' '])
  assert.equal(part(rows[0], 'mark').color, 'green')
  assert.deepEqual(rows.map((r) => part(r, 'port').bold), [true, false])
  assert.deepEqual(rows.map((r) => part(r, 'port').children[0]), ['   80', ' 9000'])
  assert.deepEqual(rows.map((r) => part(r, 'name').children[0]), ['web', 'db'])
  assert.deepEqual(rows.map((r) => part(r, 'pid').children[0]), ['pid 5', 'pid 6'])
  assert.deepEqual(rows.map((r) => part(r, 'scope').children[0]), ['open', 'local'])
  assert.ok(rows.every((r) => part(r, 'pid').dimColor === true && part(r, 'scope').dimColor === true))
  assert.equal(rows[0].columnGap, 2)
  d.error = 'broken'
  assert.deepEqual(ports.render(ctx, el).map((n) => [n.key, n.children[0], n.dimColor]), [['err', 'broken', true]])
})

test('ports load: the project\'s own server comes first and marked wherever ss lists it', async () => {
  for (const count of [30, 45]) { // more rows than were checked before; more than are shown
    const ss = Array.from({ length: count }, (_, i) => `LISTEN 0 1 0.0.0.0:${1000 + i} 0.0.0.0:* users:(("p",pid=${100 + i},fd=1))`).join('\n')
    const last = 99 + count
    const { ctx } = portsCtx((argv) => argv[0] === 'ss' ? { exitCode: 0, stdout: ss, stderr: '' } : { stdout: argv[1] === `/proc/${last}/cwd` ? '/r\n' : '/other\n' })
    await ports.load(ctx)
    const { rows } = ctx.live('ports')
    assert.deepEqual([rows[0].pid, rows[0].mine, rows.filter((r) => r.mine).length, rows.length], [last, true, 1, Math.min(count, 40)])
    assert.equal(ports.render(ctx, el)[0].children.find((c) => c.key === 'mark').children[0], '●')
  }
})

test('ports load: one process is looked up once, and at most 200 are', async () => {
  const line = (port, pid) => `LISTEN 0 1 0.0.0.0:${port} 0.0.0.0:* users:(("p",pid=${pid},fd=1))`
  const twin = portsCtx((argv) => argv[0] === 'ss' ? { exitCode: 0, stdout: [line(81, 7), line(82, 7), line(83, 8)].join('\n'), stderr: '' } : { stdout: argv[1] === '/proc/7/cwd' ? '/r\n' : '/x\n' })
  await ports.load(twin.ctx)
  assert.equal(twin.calls.length, 1 + 2)
  assert.deepEqual(twin.ctx.live('ports').rows.map((r) => [r.port, r.mine]), [[81, true], [82, true], [83, false]])
  const flood = portsCtx((argv) => argv[0] === 'ss' ? { exitCode: 0, stdout: Array.from({ length: 300 }, (_, i) => line(1000 + i, 100 + i)).join('\n'), stderr: '' } : { stdout: '/r\n' })
  await ports.load(flood.ctx)
  assert.equal(flood.calls.length, 1 + 200)
})
