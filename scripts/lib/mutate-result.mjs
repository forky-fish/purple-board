// Verdicts of scripts/mutate.mjs, per the mutation contract (purple-orchestrator docs/mutation-contract.md, section 1).

/** What one `node --test --test-reporter=tap` run says about a mutant: { status, signal, stdout, error? }. */
export function classify(result) {
  if (result.error?.code === 'ETIMEDOUT') return 'timeout'
  if (result.error || result.signal) return 'invalid' // spawn error, output over the buffer, crash
  const out = String(result.stdout ?? '')
  const count = (name) => { const all = [...out.matchAll(new RegExp(`^# ${name} (\\d+)$`, 'gm'))]; return all.length ? Number(all.at(-1)[1]) : null }
  const tests = count('tests'), fail = count('fail'), cancelled = count('cancelled')
  if (!tests || fail === null) return 'invalid' // no summary, or nothing ran
  // a test file that does not load is reported as one failed test named like the file: no verdict about the tests
  const failed = [...out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1])
  if (failed.some((name) => !/\.test\.mjs$/.test(name))) return cancelled && !fail ? 'timeout' : 'killed'
  if (failed.length) return 'invalid'
  if (fail) return 'killed'
  if (cancelled) return 'timeout'
  return result.status === 0 ? 'survived' : 'invalid'
}

/** The source with one operator changed. Refuses a mutant whose line is no longer the text it was generated from. */
export function applyMutant(lines, m, expected) {
  const line = lines[m.row]
  if (line !== expected) throw new Error(`line ${m.row + 1} changed since the mutants were listed`)
  const out = lines.slice()
  out[m.row] = m.close ? line.slice(0, m.col) + m.to + line.slice(m.col + m.from.length, m.close) + ')' + line.slice(m.close) : line.slice(0, m.col) + m.to + line.slice(m.col + m.from.length)
  return out.join('\n')
}

export const operatorOf = (m) => `${m.from.trim()} -> ${m.to.trim()}`
