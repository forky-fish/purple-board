// Shared test helpers: a throwaway SESSION_DOCK_HOME and project folder, never the real ones.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const BIN = path.join(ROOT, 'bin', 'session-dock')

export function tmp(prefix = 'sdock-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
    s.on('error', reject)
  })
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
