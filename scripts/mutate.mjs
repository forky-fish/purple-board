#!/usr/bin/env node
// Small mutation tester for the plugin's own code (no dependencies).
//
//   node scripts/mutate.mjs hooks/modules/notes.js [--limit 150] [--seed 1] [--list] [--lines 24,38] [--negate] [--extra] [--jobs 4] [--timeout-ms N]
//
// Copies the repository (without .git) into scratch directories, changes one operator at a time and runs the whole
// test suite on the copy; the working tree is never touched. A mutant no test notices "survives": an equivalent
// change or a gap in the tests. Verdicts follow the mutation contract: killed, survived, timeout, invalid.
// Before any mutant the unmutated tests must pass and a comment-only control in the same file must survive.
// The time limit is at least three times the unmutated run (30 s at least). Exit 0: every mutant is killed, survived or a
// `hang` in docs/survivors.json; 1: another timeout or an invalid mutant; 2: refused to run.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { applyMutant, classify, operatorOf } from './lib/mutate-result.mjs'
import { remove, startFolder } from '../tests/helpers.mjs'

const args = process.argv.slice(2)
const target = args.find((a, i) => !a.startsWith('--') && !/^--(limit|seed|lines|jobs|timeout-ms)$/.test(args[i - 1] ?? ''))
const usage = () => { console.error('usage: node scripts/mutate.mjs <file> [--limit N] [--seed N] [--list] [--lines a,b] [--negate] [--extra] [--jobs N] [--timeout-ms N]'); process.exit(2) }
const value = (name, form) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : form.test(args[i + 1] ?? '') ? args[i + 1] : usage() }
const opt = (name, fallback) => Number(value(name, /^\d+$/) ?? fallback)
if (!target) usage()
const limit = opt('limit', 150), seed = opt('seed', 1), jobs = Math.max(1, opt('jobs', 1)), given = opt('timeout-ms', 0)
const only = value('lines', /^\d+(,\d+)*$/)?.split(',').map(Number)
const root = resolve('.')
const source = readFileSync(join(root, target), 'utf8')
const lines = source.split('\n')

const BASE_SWAPS = [['<=', '<'], ['>=', '>'], ['===', '!=='], ['!==', '==='], ['&&', '||'], ['||', '&&'], ['<', '<='], ['>', '>='], [' + ', ' - '], [' - ', ' + '], [' * ', ' / '], ['true', 'false'], ['false', 'true'], ['??', '||']]
const EXTRA_SWAPS = [['Math.min(', 'Math.max('], ['Math.max(', 'Math.min('], [' += ', ' -= '], ['.startsWith(', '.endsWith('], ['.endsWith(', '.startsWith('], ['.some(', '.every('], ['.every(', '.some('], ['.slice(1)', '.slice(0)'], ['.at(-1)', '.at(0)'], ['Math.floor(', 'Math.ceil('], ['.trim()', ''], ['.length > 0', '.length > 1'], ['.sort(', '.reverse(']]
const SWAPS = args.includes('--extra') ? EXTRA_SWAPS : BASE_SWAPS

/** Walks the code outside comments and strings; calls visit(row, col, line) for every code column. */
function walk(visit) {
  let inBlock = false
  lines.forEach((line, row) => {
    const trimmed = line.trim()
    if (inBlock) { if (trimmed.includes('*/')) inBlock = false; return }
    if (trimmed.startsWith('/*')) { if (!trimmed.includes('*/')) inBlock = true; return }
    if (trimmed.startsWith('//') || trimmed.startsWith('#!') || trimmed.startsWith('import ') || trimmed.startsWith('*')) return
    let quote = ''
    for (let col = 0; col < line.length; col++) {
      const c = line[col]
      if (quote) { if (c === '\\') col++; else if (c === quote) quote = ''; continue }
      if (c === "'" || c === '"' || c === '`') { quote = c; continue }
      if (c === '/' && line[col + 1] === '/') break
      visit(row, col, line)
    }
  })
}

function candidates() {
  const out = []
  if (args.includes('--negate')) { // every single-line `if (cond)` becomes `if (!(cond))`
    walk((row, col, line) => {
      if (!line.startsWith('if (', col) || /[\w$]/.test(line[col - 1] ?? '')) return
      let depth = 1, quote = '', close = -1
      for (let i = col + 4; i < line.length; i++) {
        const c = line[i]
        if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue }
        if (c === "'" || c === '"' || c === '`') { quote = c; continue }
        if (c === '(') depth++
        else if (c === ')' && --depth === 0) { close = i; break }
      }
      if (close > 0) out.push({ row, col, from: 'if (', to: 'if (!(', close })
    })
    return out
  }
  walk((row, col, line) => {
    for (const [from, to] of SWAPS) {
      if (!line.startsWith(from, col)) continue
      if (from === '>' && line[col - 1] === '=') continue // `=>`
      if ((from === '<' || from === '>') && (line[col + 1] === '=' || line[col + 1] === from || line[col - 1] === from)) continue // `<=`, `>>`, `<<`
      if ((from === 'true' || from === 'false') && (/[\w$]/.test(line[col - 1] ?? '') || /[\w$]/.test(line[col + from.length] ?? ''))) continue
      if ((from === ' - ' || from === ' + ') && /^\s*(\/\/|\*)/.test(line)) continue
      out.push({ row, col, from, to })
      break
    }
  })
  return out
}

const seeded = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
let all = candidates()
if (all.length > limit) { const r = seeded(seed); all = all.map((m) => [r(), m]).sort((a, b) => a[0] - b[0]).slice(0, limit).map((x) => x[1]).sort((a, b) => a.row - b.row || a.col - b.col) }
if (only) all = all.filter((m) => only.includes(m.row + 1))
if (args.includes('--list')) { for (const m of all) console.log(`${m.row + 1}:${m.col + 1} ${operatorOf(m)}  ${lines[m.row].trim().slice(0, 90)}`); process.exit(0) }

// The test of docs/survivors.json fails on every change of a listed line: as a judge it would count equivalent mutants as killed.
const testFiles = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.mjs') && f !== 'survivors.test.mjs').map((f) => `tests/${f}`)
const env = { ...process.env }
delete env.NODE_TEST_CONTEXT // set when this tool runs inside a test
const works = []
// Every run is the leader of its own process group; the whole group is killed on a timeout, after every run, on SIGTERM/SIGINT/SIGHUP
// and at exit (a mutant that loops would otherwise keep spinning in a grandchild). Only groups this tool created are signalled,
// and none after its leader has ended and what it left was killed: from then on the number may belong to another program.
const leaders = new Set()
const killGroup = (pid) => { if (leaders.has(pid)) try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } }
process.on('exit', () => { for (const p of leaders) killGroup(p); for (const w of works) remove(w) })
for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) process.on(signal, () => process.exit(code))
const MAX_OUTPUT = 64 * 1024 * 1024
// What the tests write to the temporary folder stays beside the copy they run in, and goes before the next run and with the copy.
let named = false
const emptyTmp = (work) => {
  const dir = join(dirname(work), 'tmp')
  remove(dir)
  if (!named && existsSync(dir)) { named = true; console.error(`not emptied, the next runs start with what is left: ${dir}`) }
  mkdirSync(dir, { recursive: true })
  return dir
}
const run = (work, limitMs) => new Promise((done) => {
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...testFiles], { cwd: work, env: { ...env, TMPDIR: emptyTmp(work) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  if (child.pid) leaders.add(child.pid)
  let stdout = '', timedOut = false, error = null
  child.stdout.on('data', (d) => { if (stdout.length < MAX_OUTPUT) stdout += d; else error ??= Object.assign(new Error('output over the buffer'), { code: 'ENOBUFS' }) })
  child.stderr.resume()
  const timer = setTimeout(() => { timedOut = true; killGroup(child.pid) }, limitMs)
  child.on('error', (e) => { error = e; if (child.pid === undefined) { clearTimeout(timer); done({ status: null, signal: null, stdout, error }) } })
  child.on('exit', () => { killGroup(child.pid); leaders.delete(child.pid) })
  child.on('close', (status, signal) => { clearTimeout(timer); done({ status, signal, stdout, error: timedOut ? Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) : error }) })
})
const newWork = () => {
  const base = startFolder(tmpdir(), 'sd-mutate'), work = join(base, 'copy')
  works.push(base)
  mkdirSync(work)
  for (const entry of readdirSync(root)) if (!['.git', 'node_modules', '.claude'].includes(entry)) cpSync(join(root, entry), join(work, entry), { recursive: true })
  return work
}
const refuse = (message) => { console.error(message); process.exit(2) }

const pool = Array.from({ length: jobs }, newWork)
for (const w of pool) if (readFileSync(join(w, target), 'utf8') !== source) refuse(`${target} changed while the run was set up`)
const started = Date.now()
const base = await run(pool[0], given || 600_000)
const baseMs = Date.now() - started
if (classify(base) !== 'survived') refuse(`the tests fail before any change (${classify(base)}):\n${String(base.stdout).slice(-800)}`)
const limitMs = given || Math.max(30_000, 3 * baseMs * Math.min(jobs, 2))
writeFileSync(join(pool[0], target), `${source}\n// neutral control\n`)
const control = classify(await run(pool[0], limitMs))
if (control !== 'survived') refuse(`neutral control: a comment added to ${target} came out ${control}`)
writeFileSync(join(pool[0], target), source)
console.log(`baseline ${(baseMs / 1000).toFixed(1)} s, limit ${Math.round(limitMs / 1000)} s, neutral control survived, ${all.length} mutants, ${jobs} job(s)`)

const ledgerFile = join(root, 'docs', 'survivors.json')
const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, 'utf8')) : []
const found = { killed: [], survived: [], timeout: [], invalid: [] }
let next = 0
await Promise.all(pool.map(async (work) => {
  const file = join(work, target)
  while (next < all.length) {
    const m = all[next++]
    writeFileSync(file, applyMutant(lines, m, lines[m.row]))
    found[classify(await run(work, limitMs))].push(m)
  }
  writeFileSync(file, source)
}))
for (const list of Object.values(found)) list.sort((a, b) => a.row - b.row || a.col - b.col)
const { killed, survived, timeout, invalid } = found
const judged = killed.length + survived.length
console.log(`${target}: ${all.length} mutants, ${killed.length} killed, ${survived.length} survived, ${timeout.length} timeout, ${invalid.length} invalid (${judged ? Math.round((100 * killed.length) / judged) : 100} % of ${judged} judged)`)
const entry = (m) => ledger.find((e) => e.file === target && e.line === lines[m.row].trim() && e.operator === operatorOf(m))
for (const [name, list] of [['SURVIVED', survived], ['TIMEOUT', timeout], ['INVALID', invalid]]) {
  for (const m of list) console.log(`  ${name} ${m.row + 1}:${m.col + 1} ${operatorOf(m)}${entry(m) ? ` [${entry(m).class}]` : ''}   ${lines[m.row].trim().slice(0, 110)}`)
}
process.exitCode = invalid.length || timeout.some((m) => entry(m)?.class !== 'hang') ? 1 : 0
