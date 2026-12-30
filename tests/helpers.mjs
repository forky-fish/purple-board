// Shared test helpers: a throwaway SESSION_DOCK_HOME and project folder, never the real ones.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const BIN = path.join(ROOT, 'bin', 'session-dock')

// A new folder for a test. All of one process are in one folder, which goes when the process ends, by a signal too.
// SIGKILL leaves it: the first tmp() of a later process removes it, an hour after its last change at the earliest. Jobs
// in a pid namespace of their own can share the folder of the machine: an id from another one says nothing here, so
// the name holds the namespace too, and there the age alone decides, after six hours.
let run = ''
export function tmp(prefix = 'sdock-') {
  run ||= startRun(os.tmpdir())
  return fs.mkdtempSync(path.join(run, prefix))
}

// rmSync stops at the first thing it cannot remove. Then every folder is made writable and its entries go one by one. Links
// are not followed: lstat decides what a folder is. What still stays is for a later start.
export function remove(at) {
  try { return fs.rmSync(at, { recursive: true, force: true }) } catch { /* one by one */ }
  try {
    if (!fs.lstatSync(at).isDirectory()) return
    fs.chmodSync(at, 0o700)
    for (const name of fs.readdirSync(at)) remove(path.join(at, name))
    fs.rmdirSync(at)
  } catch { /* a later start tries again */ }
}
const gone = (pid) => { try { process.kill(pid, 0); return false } catch (e) { return e.code === 'ESRCH' } }

const pidSpace = () => { try { return fs.readlinkSync('/proc/self/ns/pid').match(/\d+/)[0] } catch { return '0' } } // no /proc: macOS

// A new folder <kind>-<pid>-<namespace>-…, after those of the same kind that a killed process left are gone.
export function startFolder(base, kind) {
  const space = pidSpace()
  for (const name of fs.readdirSync(base)) {
    const [, pid, from] = (name.startsWith(kind + '-') && name.slice(kind.length).match(/^-(\d+)-(\d+)-/)) || [], dir = path.join(base, name)
    const here = from === space
    if (!pid || (here && !gone(+pid))) continue
    const s = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (s?.isDirectory() && s.uid === process.getuid() && Date.now() - s.mtimeMs > (here ? 1 : 6) * 3600_000) remove(dir)
  }
  return fs.mkdtempSync(path.join(base, `${kind}-${process.pid}-${space}-`))
}

function startRun(base) {
  const dir = startFolder(base, 'sdock-run')
  process.on('exit', () => remove(dir))
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => { remove(dir); process.kill(process.pid, signal) })
  return dir
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
    s.on('error', reject)
  })
}

// Starts `session-dock serve <dir>` and waits until it listens: { child, port, banner }. freePort gives its port back
// before the server takes it, so another process can be faster (FT-26): then it starts again with a new port, at most
// five times. Any other early end fails at once and says what the server wrote.
// limit: no file of this server grows over 1 KiB, a write stops there with an error as on a full disk.
export async function startServer(dir, { env = {}, limit = false, nextPort = freePort } = {}) {
  for (let again = 5; ; again--) {
    const port = await nextPort()
    const command = [process.execPath, BIN, 'serve', dir]
    if (limit) command.unshift('bash', '-c', `trap '' XFSZ; ulimit -f 1; exec "$@"`, 'bash')
    const child = spawn(command[0], command.slice(1), { env: { ...process.env, ...env, SESSION_DOCK_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
    let err = ''
    child.stderr.on('data', (d) => { err += d })
    const banner = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error('server did not start: ' + err)) }, 8000)
      child.stdout.once('data', (d) => { clearTimeout(timer); resolve(String(d)) })
      child.once('error', (e) => { clearTimeout(timer); reject(e) })
      child.once('close', () => { clearTimeout(timer); resolve(null) })
    })
    if (banner !== null) return { child, port, banner }
    if (!again || !err.includes(`port ${port} is in use`)) throw new Error('server exited before it listened: ' + err)
  }
}

// Raw request: lets a test set any Host header.
export function request(port, method, url, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers, setHost: false }, (res) => {
      let data = ''
      res.on('data', (c) => { data += c })
      res.on('end', () => resolve({ status: res.statusCode, body: data }))
    })
    req.on('error', reject)
    req.setTimeout(8000, () => req.destroy(new Error('request timed out'))) // a hung server fails the test instead of ending it
    if (body !== undefined) req.write(body)
    req.end()
  })
}

export function writeRecord(home, record) {
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true })
  fs.writeFileSync(path.join(home, 'sessions', record.view.session.id + '.json'), JSON.stringify(record))
}
