// PBq1229-2: what the plugin writes with the host's `$.fs` (Notes tab, session record) replaces a file in one step.
// The fake `$.fs` works on real folders and answers as Claude Code 2.1.358 was measured to do: a missing file ends its
// message with "failed: ENOENT", `rename` refuses a link and replaces a read-only file, a new file has mode 600, and a
// call that the host does not know is a TypeError. `full` cuts every write off half way, as a full disk does.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT, tmp } from './helpers.mjs'

const { notePath, slug } = await import(path.join(ROOT, 'hooks', 'modules', 'notes.js'))
const el = Object.fromEntries(['Box', 'Text', 'Button', 'Input', 'Markdown', 'Code', 'Link'].map((k) => [k, (p) => ({ t: k, ...p })]))
const root = '/p/my_app'

function fakeFs(host, home) {
  // what changes a file stays in the folder of the test, whatever the code asks for
  const homes = [home, fs.realpathSync(home)] // the code writes to the path as given and to the real one
  const own = (p) => { if (!homes.some((h) => path.resolve(p).startsWith(h + path.sep))) throw new Error('outside the test: ' + p) }
  const call = (name, p, fn) => { if (['write', 'remove', 'rename'].includes(name)) own(p); try { return fn() } catch (e) { throw new Error(`session-dock: $.fs.${name}(${p}) failed: ${e.code}`) } }
  const put = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, { mode: 0o600 }) }
  return {
    read: async (p) => { if (host.deny?.test(p)) throw new Error(`session-dock: $.fs.read(${p}) failed: EACCES`); return call('read', p, () => fs.readFileSync(p, 'utf8')) },
    write: async (p, text) => {
      own(p); (host.writes ??= []).push(p)
      if (host.full) { put(p, text.slice(0, text.length / 2)); throw new Error(`session-dock: $.fs.write(${p}) failed: ENOSPC`) }
      call('write', p, () => put(p, text))
    },
    exists: async (p) => fs.existsSync(p),
    list: async (p) => call('list', p, () => fs.readdirSync(p).map((name) => ({ name, kind: 'file', mtimeMs: Date.now() }))),
    ...(!host.old && {
      stat: async (p, o) => call('stat', p, () => {
        if (host.noStat?.test(p)) throw Object.assign(new Error(), { code: 'EACCES' })
        const isLink = fs.lstatSync(p).isSymbolicLink(), there = fs.existsSync(p)
        return { kind: there ? 'file' : 'other', isLink, ...(o?.resolve && there && { realPath: fs.realpathSync(p) }) }
      }),
      remove: async (p) => call('remove', p, () => fs.unlinkSync(p)),
      rename: async (from, to) => {
        own(to); call('rename', from, () => fs.lstatSync(from))
        if (host.noRename) throw new Error(`session-dock: $.fs.rename(${from}) failed: EIO`)
        if (fs.existsSync(to) && !fs.lstatSync(to).isFile()) throw new Error(`session-dock: $.fs.rename: ${from} refused: it replaces a file, not a link or a directory`)
        call('rename', from, () => fs.renameSync(from, to))
      },
    }),
  }
}

// The real core with an open pane on the Notes tab.
async function plugin(t, host = {}) {
  const real = tmp(), home = path.join(tmp(), 'link'), dir = path.join(home, '.claude', 'session-dock')
  fs.symlinkSync(real, home) // as on macOS, where the temporary folder is behind a link
  t.after(() => fs.rmSync(real, { recursive: true, force: true }))
  const at = (file) => path.join(dir, file)
  const files = { project: notePath({ dir, root }, 'project'), global: notePath({ dir, root }, 'global'), old: at(`notes/projects/${slug(root)}.md`), record: at('sessions/sid.json') }
  fs.mkdirSync(path.dirname(files.project), { recursive: true }); fs.mkdirSync(at('sessions'))
  fs.writeFileSync(at('config.json'), '{"tabs":["notes"]}')
  host.setup?.(files)
  const $ = {
    fs: fakeFs(host, home), env: { get: async (k) => (k === 'HOME' ? home : undefined) },
    session: { root: async () => root, id: async () => 'sid', model: async () => 'm', turns: async () => 1, messages: async () => [], usage: async () => ({ startedAt: 1, context: { percent: 1, tokens: 1, window: 2 }, rateLimits: [] }) },
    process: { run: async (argv) => { if (argv[0] !== 'test') return { exitCode: 128, stdout: '' }; if (host.ask) return host.ask(); const r = spawnSync(argv[0], argv.slice(1)); return { exitCode: r.status, stdout: '' } } },
    command: { register: async () => {} }, clock: { every: () => {} }, agent: { list: async () => [] },
    ui: { invalidate: () => {}, close: async () => {}, open: async () => {}, panes: async () => [{ id: 'session-dock' }], resolve: () => el },
  }
  const mod = await import(path.join(ROOT, 'hooks', 'register.js') + '?write' + Math.random()), handlers = []
  mod.register((event, a, b) => handlers.push(b ? { event, match: a, fn: b } : { event, fn: a }), {})
  const fire = (event, e = {}) => handlers.find((h) => h.event === event).fn($, e, async (x) => x)
  await fire('session.start')
  const flat = (n) => [n, ...(n.children ?? []).filter((c) => c && typeof c === 'object').flatMap(flat)]
  const nodes = async () => flat(await handlers.find((h) => h.event === 'ui.render').fn($, { requestId: 'session-dock' }, async () => null))
  const press = async (key, n = 0) => { try { await (await nodes()).filter((x) => x.key === key)[n].onPress() } catch { /* the old code rejects */ } }
  const input = async () => (await nodes()).find((n) => n.t === 'Input')
  await fire('command.run', { args: 'notes' })
  return {
    host, files, fire, press, input,
    text: async () => (await nodes()).flatMap((n) => n.children ?? []).filter((c) => typeof c === 'string').join('\n'),
    add: async (scope, text) => {
      if (!(await nodes()).some((n) => n.label === `to: ${scope} (p)`)) await press('k-p')
      if (!(await input())) await press('k-a')
      try { await (await input()).onSubmit(text) } catch { /* the old code rejects */ }
    },
  }
}
const read = (file) => fs.readFileSync(file, 'utf8')
const names = (file) => fs.readdirSync(path.dirname(file)).sort()
const twoLists = (f) => { fs.writeFileSync(f.project, '- [ ] mine\n'); fs.writeFileSync(f.global, '- [ ] everywhere\n') }

for (const why of ['full', 'noRename']) {
  test(`Notes tab: a write that fails (${why}) loses no old note, says so and keeps the typed text`, async (t) => {
    const p = await plugin(t, { setup: twoLists })
    for (const scope of ['project', 'global']) {
      const file = p.files[scope], before = read(file), folder = names(file)
      p.host[why] = true
      await p.add(scope, 'a new note')
      assert.deepEqual([read(file), names(file)], [before, folder], scope)
      assert.match(await p.text(), why === 'full' ? /note not saved: ENOSPC/ : /note not saved: EIO/)
      assert.equal((await p.input())?.value, 'a new note')
      await p.press('done', scope === 'project' ? 0 : 1) // every kind of change
      assert.deepEqual([read(file), names(file)], [before, folder], scope)
      p.host[why] = false
      ;(await p.input()).onInput?.('a new note!'); assert.equal((await p.input()).value, 'a new note!') // a redraw keeps what is typed since
      ;(await p.input()).onInput?.('a new note')
      await p.add(scope, (await p.input()).value) // the same text once more
      assert.deepEqual([read(file), names(file)], [before + '- [ ] a new note\n', folder], scope)
      assert.doesNotMatch(await p.text(), /not saved/)
      assert.equal(await p.input(), undefined)
      await p.press('del', scope === 'project' ? 1 : 2) // back to the start for the other list
      assert.equal(read(file), before)
    }
  })
}

test('Notes tab: a note that cannot be moved stays in its list', async (t) => {
  const p = await plugin(t, { setup: twoLists })
  p.host.deny = /global\.md$/
  await p.press('k-m')
  assert.deepEqual([read(p.files.project), read(p.files.global)], ['- [ ] mine\n', '- [ ] everywhere\n'])
  assert.match(await p.text(), /note not saved: EACCES/)
  p.host.deny = undefined
  await p.press('k-m')
  assert.deepEqual([read(p.files.project), read(p.files.global)], ['\n', '- [ ] everywhere\n- [ ] mine\n'])
})

test('Notes tab: a list that cannot be read is not taken for an empty one', async (t) => {
  for (const [scope, deny] of [['project', /my-app-[0-9a-f]{8}\.md$/], ['global', /global\.md$/]]) {
    const p = await plugin(t, { deny, setup: (f) => { twoLists(f); fs.writeFileSync(f.old, '- [ ] from before\n') } })
    const file = p.files[scope], before = read(file), folder = names(file)
    const shown = await p.text()
    assert.match(shown, /not read: EACCES/); assert.doesNotMatch(shown, /from before|no notes/)
    await p.add(scope, 'new')
    assert.deepEqual([read(file), names(file)], [before, folder], scope)
    assert.match(await p.text(), /note not saved: EACCES/)
  }
  // the file from before the hash counts the same: unreadable is not empty
  const p = await plugin(t, { deny: /my-app\.md$/, setup: (f) => fs.writeFileSync(f.old, '- [ ] from before\n') })
  await p.add('project', 'new')
  assert.equal(fs.existsSync(p.files.project), false)
  p.host.deny = undefined
  await p.add('project', 'new')
  assert.equal(read(p.files.project), '- [ ] from before\n- [ ] new\n')
})

test('Notes tab: a link stays a link, a read-only file is not replaced', async (t) => {
  const p = await plugin(t, { setup: twoLists })
  const target = path.join(path.dirname(p.files.global), 'elsewhere', 'mine.md')
  fs.mkdirSync(path.dirname(target)); fs.writeFileSync(target, '- [ ] linked\n')
  fs.rmSync(p.files.global); fs.symlinkSync('elsewhere/mine.md', p.files.global)
  await p.add('global', 'b')
  assert.deepEqual([fs.lstatSync(p.files.global).isSymbolicLink(), read(target), names(target)], [true, '- [ ] linked\n- [ ] b\n', ['mine.md']])
  fs.rmSync(target) // a link whose file is not there yet
  await p.add('global', 'c')
  assert.deepEqual([fs.lstatSync(p.files.global).isSymbolicLink(), read(target), names(target)], [true, '- [ ] c\n', ['mine.md']])
  if (process.getuid?.() === 0) return
  fs.chmodSync(p.files.project, 0o444)
  const folder = names(p.files.project)
  await p.add('project', 'd')
  assert.deepEqual([read(p.files.project), names(p.files.project)], ['- [ ] mine\n', folder])
  assert.match(await p.text(), /note not saved: /)
})

test('session record: a write that fails leaves the old record, and no other file', async (t) => {
  const p = await plugin(t)
  await p.fire('session.end')
  const before = read(p.files.record)
  assert.equal(JSON.parse(before).v, 2)
  for (const why of ['full', 'noRename']) {
    p.host[why] = true
    await p.fire('session.end')
    assert.deepEqual([read(p.files.record), names(p.files.record)], [before, ['sid.json']], why)
    p.host[why] = false
  }
  await new Promise((r) => setTimeout(r, 5)); await p.fire('session.end')
  assert.ok(JSON.parse(read(p.files.record)).updatedAt > JSON.parse(before).updatedAt)
  assert.deepEqual(names(p.files.record), ['sid.json'])
})

test('a host without rename (before 2.1.333) writes as before and leaves no other file', async (t) => {
  const p = await plugin(t, { old: true, setup: twoLists })
  const folder = names(p.files.project)
  await p.add('project', 'new'); await p.add('global', 'new')
  assert.deepEqual([read(p.files.project), read(p.files.global)], ['- [ ] mine\n- [ ] new\n', '- [ ] everywhere\n- [ ] new\n'])
  await p.fire('session.end')
  assert.deepEqual([names(p.files.project), names(p.files.global), names(p.files.record)], [folder, ['global.md', 'projects'], ['sid.json']])
  assert.equal(JSON.parse(read(p.files.record)).v, 2)
})

// PBq1229b-12: the five gaps the review of #32 found.
test('the new file is made next to the file behind the link, and has another name each time', async (t) => {
  const p = await plugin(t, { setup: twoLists }), target = path.join(path.dirname(p.files.global), 'elsewhere', 'mine.md')
  fs.mkdirSync(path.dirname(target)); fs.writeFileSync(target, '- [ ] linked\n'); fs.rmSync(p.files.global); fs.symlinkSync('elsewhere/mine.md', p.files.global)
  p.host.writes = []; await p.add('global', 'b'); await p.add('global', 'c')
  assert.equal(p.host.writes.length, 2); assert.equal(new Set(p.host.writes).size, 2)
  for (const w of p.host.writes) { assert.equal(path.dirname(w), path.dirname(fs.realpathSync(target))); assert.match(path.basename(w), /^mine\.md\.\w+\.tmp$/) }
  assert.equal(read(target), '- [ ] linked\n- [ ] b\n- [ ] c\n')
})

test('a file whose state cannot be asked is not taken for a missing one', async (t) => {
  const p = await plugin(t, { setup: twoLists }), before = read(p.files.project), folder = names(p.files.project)
  p.host.noStat = /my-app-[0-9a-f]{8}\.md$/; p.host.writes = []; await p.add('project', 'new')
  assert.deepEqual([read(p.files.project), names(p.files.project), p.host.writes], [before, folder, []])
  assert.match(await p.text(), /note not saved: EACCES/)
})

test('only the answer "no" makes a file read-only: a question that cannot run or fails does not', async (t) => {
  for (const [what, ask, saved] of [['cannot run', () => { throw new Error('spawn test ENOENT') }, true], ['ends with 2', () => ({ exitCode: 2, stdout: '' }), true], ['says no', () => ({ exitCode: 1, stdout: '' }), false]]) {
    const p = await plugin(t, { setup: twoLists, ask }); await p.add('project', 'new')
    assert.equal(read(p.files.project), saved ? '- [ ] mine\n- [ ] new\n' : '- [ ] mine\n', what)
    if (!saved) assert.match(await p.text(), /note not saved: the file is read-only/)
  }
})
