// PBq1224b-7: scripts/mutate.mjs refuses an option without a usable value, and signals a process group once.
// It runs here on a project of two small files, never on this repository.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmp as newFolder } from './helpers.mjs'

const SCRIPT = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'scripts', 'mutate.mjs')
const tmp = (t) => { const d = newFolder('sdock-mutate-'); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }
const project = (dir, extra = '') => {
  fs.mkdirSync(path.join(dir, 'tests'))
  fs.writeFileSync(path.join(dir, 'a.mjs'), 'export const yes = true\nexport const no = false\n')
  fs.writeFileSync(path.join(dir, 'tests', 'a.test.mjs'), `import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { yes, no } from '../a.mjs'\n${extra}\ntest('a', () => assert.deepEqual([yes, no], [true, false]))\n`)
}
const run = (cwd, args, env = {}) => {
  const e = { ...process.env, ...env }
  delete e.NODE_TEST_CONTEXT
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: e, encoding: 'utf8' })
  return { status: r.status, out: r.stdout, err: r.stderr }
}

test('an option without a usable value ends with the usage line and exit 2', (t) => {
  const dir = tmp(t); project(dir)
  const names = ['jobs', 'limit', 'seed', 'timeout-ms', 'lines']
  const bad = names.flatMap((n) => [['a.mjs', '--' + n], ['a.mjs', '--' + n, 'x'], ['a.mjs', '--' + n, ''], ['a.mjs', '--' + n, '--list']])
  bad.push(['a.mjs', '--jobs', '-1'], ['a.mjs', '--jobs', '1.5'], ['a.mjs', '--lines', '1,'], ['a.mjs', '--lines', '1,x'], [])
  for (const args of bad) {
    // --list ends every accepted call before a test runs
    const r = run(dir, args.includes('--list') || !args.length ? args : [...args.slice(0, 1), '--list', ...args.slice(1)])
    assert.deepEqual([r.status, r.out], [2, ''], args.join(' '))
    assert.match(r.err, /^usage: node scripts\/mutate\.mjs <file> .*\n$/, args.join(' ')) // one line, no stack
  }
  const good = run(dir, ['--list', '--jobs', '2', '--limit', '5', '--seed', '0', '--timeout-ms', '0', '--lines', '2,7', 'a.mjs'])
  assert.deepEqual([good.status, good.err, good.out], [0, '', '2:19 false -> true  export const no = false\n'])
})

test('every run is signalled once, as a group, and leaves no process behind', (t) => {
  const dir = tmp(t), log = path.join(tmp(t), 'log'), hook = log + '.cjs', left = log + '.left'
  // each run of the tests leaves a program behind that would live for a minute
  project(dir, `import { spawn } from 'node:child_process'\nimport { appendFileSync } from 'node:fs'\nconst c = spawn('sleep', ['60'], { stdio: 'ignore' }); c.unref(); appendFileSync(${JSON.stringify(left)}, c.pid + '\\n')`)
  fs.writeFileSync(hook, `const real = process.kill; process.kill = (pid, signal) => { require('fs').appendFileSync(${JSON.stringify(log)}, pid + ' ' + signal + '\\n'); return real.call(process, pid, signal) }`)
  // a temporary folder of its own: for the folder of another run beside its own, the start asks with signal 0 whether that run still lives (FT-28)
  const r = run(dir, ['a.mjs', '--jobs', '1'], { TMPDIR: tmp(t), NODE_OPTIONS: `--require ${hook}` })
  assert.equal(r.status, 0, r.err)
  assert.match(r.out, /a\.mjs: 2 mutants, 2 killed, 0 survived, 0 timeout, 0 invalid/)
  const signals = fs.readFileSync(log, 'utf8').trim().split('\n')
  assert.equal(signals.length, 4, signals.join(', ')) // unchanged, neutral control, two mutants
  assert.equal(new Set(signals).size, 4)
  assert.ok(signals.every((s) => /^-\d+ SIGKILL$/.test(s)), signals.join(', '))
  const pids = fs.readFileSync(left, 'utf8').trim().split('\n').map(Number)
  assert.equal(pids.length, 4)
  const alive = (pid) => { try { return /^State:\s+[^ZX]/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8')) } catch { return false } }
  assert.deepEqual(pids.filter(alive), [])
})

// PBq1229-5: tests/survivors.test.mjs fails on every change of a listed line, so it cannot judge a mutant of one.
test('a mutant of a line in docs/survivors.json is judged by the real tests, not by the test of that list', (t) => {
  const dir = tmp(t); project(dir)
  const line = 'export const pick = (n, on = true) => (on ? n ?? 0 : -1)'
  fs.writeFileSync(path.join(dir, 'b.mjs'), line + '\n')
  fs.writeFileSync(path.join(dir, 'tests', 'b.test.mjs'), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { pick } from '../b.mjs'\ntest('b', () => assert.deepEqual([pick(3), pick(0), pick()], [3, 0, 0]))\n")
  for (const f of ['survivors.test.mjs', 'helpers.mjs']) fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), f), path.join(dir, 'tests', f)) // our own list test
  fs.mkdirSync(path.join(dir, 'docs'))
  fs.writeFileSync(path.join(dir, 'docs', 'survivors.json'), JSON.stringify([{ file: 'b.mjs', line, operator: '?? -> ||', class: 'equivalent', evidence: 'read', reason: 'the same for every number' }]))
  const r = run(dir, ['b.mjs'])
  assert.equal(r.status, 0, r.err)
  assert.match(r.out, /b\.mjs: 2 mutants, 1 killed, 1 survived, 0 timeout, 0 invalid/) // true -> false is caught by b.test.mjs
  assert.match(r.out, /SURVIVED 1:\d+ \?\? -> \|\| \[equivalent\]/)
  // the list test does its own work in a normal run: it fails when the line is another one
  const listTest = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return spawnSync(process.execPath, ['--test', 'tests/survivors.test.mjs'], { cwd: dir, env: e }).status }
  assert.equal(listTest(), 0)
  fs.writeFileSync(path.join(dir, 'b.mjs'), line.replace('??', '||') + '\n')
  assert.equal(listTest(), 1)
})

test('what the tests leave in the temporary folder goes with every run, also after a time limit', (t) => {
  const dir = tmp(t), base = tmp(t), seen = path.join(tmp(t), 'seen')
  project(dir, `import fs from 'node:fs'\nimport os from 'node:os'\nfs.appendFileSync(${JSON.stringify(seen)}, fs.readdirSync(os.tmpdir()).length + ' ' + os.tmpdir() + '\\n'); fs.mkdirSync(os.tmpdir() + '/sdock-left')\nif (!yes) while (true);`)
  const r = run(dir, ['a.mjs', '--jobs', '1', '--timeout-ms', '6000'], { TMPDIR: base })
  assert.match(r.out, /a\.mjs: 2 mutants, 1 killed, 0 survived, 1 timeout/, r.err)
  assert.deepEqual(fs.readdirSync(base), [])
  const runs = fs.readFileSync(seen, 'utf8').trim().split('\n'); assert.equal(runs.length, 4)
  assert.ok(runs.every((l) => l.startsWith('0 ' + base + '/')), runs.join(', ')) // empty at the start of every run
})

test('PBq1229b-15: a read-only folder that the tests leave does not end the run and goes', (t) => {
  const dir = tmp(t), base = tmp(t), seen = path.join(tmp(t), 'seen')
  project(dir, `import fs from 'node:fs'\nconst at = process.env.TMPDIR\nfs.appendFileSync(${JSON.stringify(seen)}, fs.readdirSync(at).length + '\\n'); fs.mkdirSync(at + '/ro'); fs.writeFileSync(at + '/ro/file', '1'); fs.chmodSync(at + '/ro', 0o500)`)
  const r = run(dir, ['a.mjs', '--jobs', '1'], { TMPDIR: base })
  assert.match(r.out, /a\.mjs: 2 mutants, 2 killed, 0 survived, 0 timeout/, r.err)
  assert.deepEqual([fs.readdirSync(base), fs.readFileSync(seen, 'utf8')], [[], '0\n0\n0\n0\n'])
})

test('PBq1229b-21: a temporary folder that cannot be emptied is named once, and the run goes on', (t) => {
  const dir = tmp(t), base = tmp(t), hook = path.join(tmp(t), 'hook.cjs')
  project(dir, `import fs from 'node:fs'\nfs.mkdirSync(process.env.TMPDIR + '/' + (process.env.LEAVE || 'plain'), { recursive: true })`)
  // an own folder can always be removed, so here the calls refuse one name, and a folder that holds it
  fs.writeFileSync(hook, `const fs = require('fs'), path = require('path')
    for (const name of ['rmSync', 'rmdirSync']) { const real = fs[name]; fs[name] = (at, ...rest) => { if (path.basename(at) === 'stuck' || fs.existsSync(at + '/stuck')) throw new Error('refused'); return real(at, ...rest) } }`)
  const NODE_OPTIONS = `--require ${hook}`
  for (const jobs of ['1', '2']) {
    const r = run(dir, ['a.mjs', '--jobs', jobs], { TMPDIR: base, NODE_OPTIONS, LEAVE: 'stuck' })
    assert.equal(r.status, 0, r.err); assert.match(r.out, /a\.mjs: 2 mutants, 2 killed, 0 survived, 0 timeout/)
    assert.match(r.err, /^not emptied, the next runs start with what is left: (\/[^\n]*\/tmp)\n$/); assert.ok(r.err.includes(base + '/sd-mutate-'))
  }
  assert.equal(run(dir, ['a.mjs', '--jobs', '1'], { TMPDIR: base, NODE_OPTIONS }).err, '') // nothing left, nothing said
})

test('PBq1229b-15: the folder of a killed run goes at a later start, when it is old and its process is gone', async (t) => {
  const dir = tmp(t), base = tmp(t); project(dir)
  const env = { ...process.env, TMPDIR: base }; delete env.NODE_TEST_CONTEXT
  const child = spawn(process.execPath, [SCRIPT, 'a.mjs', '--jobs', '1'], { cwd: dir, env, stdio: 'ignore' }), end = new Promise((r) => child.once('close', r))
  while (!fs.readdirSync(base).length && child.exitCode === null) await new Promise((r) => setTimeout(r, 5))
  child.kill('SIGKILL'); await end
  const [killed] = fs.readdirSync(base); assert.match(killed, /^sd-mutate-\d+-\d+-/)
  const space = killed.split('-')[3], lives = `sd-mutate-${process.pid}-${space}-lives`, others = [lives, 'sd-mutate-other', `sdock-run-${killed.split('-')[2]}-${space}-x`]
  const old = (name) => { const at = new Date(Date.now() - 61 * 60000); fs.utimesSync(path.join(base, name), at, at) }
  for (const name of others) { fs.mkdirSync(path.join(base, name)); old(name) }
  const again = () => { const r = run(dir, ['a.mjs', '--jobs', '1', '--limit', '1'], { TMPDIR: base }); assert.equal(r.status, 0, r.err); return fs.readdirSync(base).sort() }
  assert.deepEqual(again(), [killed, ...others].sort()) // it is young
  old(killed); assert.deepEqual(again(), [...others].sort())
})
