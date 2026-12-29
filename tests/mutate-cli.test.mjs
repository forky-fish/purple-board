// PBq1224b-7: scripts/mutate.mjs refuses an option without a usable value, and signals a process group once.
// It runs here on a project of two small files, never on this repository.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'scripts', 'mutate.mjs')
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sdock-mutate-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }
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
  const r = run(dir, ['a.mjs', '--jobs', '1'], { NODE_OPTIONS: `--require ${hook}` })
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
