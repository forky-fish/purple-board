// session-dock core: /sdock opens a pane of tabs, each tab a module (hooks/modules/).
// The pane docks beside the transcript (fullscreen, 110+ columns) or sits above the prompt.
//
// Token rule: no hook here returns text into the transcript or prompt. Tool results pass
// through unchanged; everything the dock learns goes to its own files.
//
// State lives per session in ~/.claude/session-dock/sessions/<session id>.json; nothing is
// written into projects. The tmux and browser views (bin/session-dock) read the same files.
import overview from './modules/overview.js'
import gitTab from './modules/git.js'
import sessions from './modules/sessions.js'
import plan from './modules/plan.js'
import agents from './modules/agents.js'
import ports from './modules/ports.js'
import help from './modules/help.js'
import notes from './modules/notes.js'
import artifacts from './modules/artifacts.js'
import { fileModule } from './modules/file.js'
import { commandModule } from './modules/command.js'
import { MAX_COMMITS, SAFE_ENV, SAFE_GIT, cleaning, filterNote, gitStatus, isMissing } from './lib/util.js'

const PANE = 'session-dock'
const COMMAND = 'sdock'
const SAVE_EVERY_MS = 5000

export const BUILTIN = {
  overview,
  plan,
  sessions,
  agents,
  notes,
  artifacts,
  ports,
  card: fileModule({ id: 'card', title: 'Card', file: '.claude/dock.md', confine: true }),
  git: gitTab,
  help,
}
const DEFAULT_TABS = ['overview', 'plan', 'sessions', 'agents', 'notes', 'artifacts', 'ports', 'card', 'git', 'help']
const TAB_BAR_COLUMNS = 56 // above this the inactive tabs use their short titles

let options = {}

// PB-4: these calls run at session start, at every turn end and on every refresh, in the session root.
const runGit = ($, root, args, env = {}) => $.process.run(['git', ...SAFE_GIT, ...args], { cwd: root, timeoutMs: 5000, env: { ...env, ...SAFE_ENV } })
async function git($, root, args) {
  try {
    const r = await runGit($, root, args)
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return null
  }
}
let ctx = null // the session the dock follows; a new one after /clear or a resume inside the process
const known = new Map() // the sessions this process has followed, by id
let started = false // command and timer, once per load of this module (a hot reload starts over)
let line = Promise.resolve() // the calls of ensure(), one after the other

function emptyView() {
  return { session: {}, usage: {}, git: {}, commits: [] }
}

async function readJson($, path) {
  try { return JSON.parse(await $.fs.read(path)) } catch { return null }
}

// Global config: ~/.claude/session-dock/config.json. Project config: <root>/.claude/dock.json.
// { "tabs": ["overview", "git", { "id": "todo", "title": "Todo", "file": "TODO.md" },
//            { "id": "status", "title": "Status", "command": ["purplectl", "project", "status"] }] }
// A project config may list built-in and file tabs; command tabs count only from the global one.
//
// PBq1224b-1: a name or id from a config is never a key into Object.prototype. A built-in is looked up as an own
// key of BUILTIN ("__proto__" or "toString" is no module), an id is a string, and three names are no id at all.
// An object entry of a project config (a cloned repository) cannot take the id of a built-in either: it would
// show its file under that tab's key, live data and /sdock name.
const RESERVED_IDS = ['__proto__', 'constructor', 'prototype']
const validId = (id) => typeof id === 'string' && /^[\w-]{1,32}$/.test(id) && !RESERVED_IDS.includes(id)

export function buildTabs(globalConfig, projectConfig) {
  const fromProject = Array.isArray(projectConfig?.tabs)
  const list = (fromProject ? projectConfig.tabs : globalConfig?.tabs) || DEFAULT_TABS
  const tabs = []
  for (const entry of list) {
    if (typeof entry === 'string' && Object.hasOwn(BUILTIN, entry)) tabs.push(BUILTIN[entry])
    else if (entry && typeof entry === 'object' && validId(entry.id) && !(fromProject && Object.hasOwn(BUILTIN, entry.id))) {
      // a title is text or a number; anything else falls back to the id (String() of an object from JSON can throw)
      const title = String(['string', 'number'].includes(typeof entry.title) && entry.title ? entry.title : entry.id).slice(0, 20)
      if (typeof entry.file === 'string') tabs.push(fileModule({ id: entry.id, title, file: entry.file, confine: fromProject }))
      else if (!fromProject && Array.isArray(entry.command) && entry.command.length) tabs.push(commandModule({ id: entry.id, title, command: entry.command.map(String) }))
    }
  }
  return tabs.length ? tabs : DEFAULT_TABS.map((id) => BUILTIN[id])
}

// PB-6: session files hold answer lines and file names and were never removed. At session start
// drop the records not touched for 30 days (by file time); the views read only the recent ones.
export const KEEP_RECORDS_MS = 30 * 24 * 3600 * 1000

export async function pruneRecords($, dir, now = Date.now()) {
  await prune($, dir + '/sessions', /\.(json|tmp)$/, now)
  // only what a note write that was killed left, `<file>.md.<id>.tmp`: never a note
  for (const folder of ['/notes', '/notes/projects']) await prune($, dir + folder, /\.md\.[\w-]+\.tmp$/, now)
}

async function prune($, base, name, now) {
  try {
    for (const entry of await $.fs.list(base)) {
      if (entry.kind === 'file' && name.test(entry.name) && now - entry.mtimeMs > KEEP_RECORDS_MS) {
        try { await $.fs.remove(base + '/' + entry.name) } catch { /* next start */ }
      }
    }
  } catch { /* no such folder yet */ }
}

// The state, tabs and record of one session. `last` is the session the dock followed before, if any.
async function open($, sessionId, root, last) {
  const dir = (await $.env.get('HOME')) + '/.claude/session-dock'
  if (!last) await pruneRecords($, dir)
  const saved = await readJson($, dir + '/sessions/' + sessionId + '.json')
  // Back in a session of before: it goes on where it was, with work that is still under way. Its record counts when
  // another process has written it since (the same session resumed in a second terminal).
  const kept = known.get(sessionId)
  if (kept && !(saved?.updatedAt > kept.lastSaved)) {
    Object.assign(kept, { tab: last?.tab, sized: last?.sized, busy: false, openedAt: Date.now(), visit: kept.visit + 1 })
    await enter($, kept, root)
    return kept
  }
  const state = saved?.v === 2 && saved.state ? saved.state : { since: Date.now(), head: '', modules: {} }
  const liveData = new Map() // by module id: a Map has no inherited keys
  const c = {
    root: '', sessionId, dir, state, tabs: [],
    tab: last?.tab,
    sized: last?.sized, // the pane stays open, with its size
    view: emptyView(),
    busy: false,
    lastSaved: 0,
    openedAt: Date.now(),
    visit: 1, // how often it was opened: work from before another session was shown can tell
    // Persistent per-session data of a module (saved with the session). The id is always an own key of
    // state.modules: an inherited member is not data, and `modules[id] = …` with the id "__proto__" would
    // replace the prototype instead of adding a key.
    data(id, make) {
      if (!Object.hasOwn(state.modules, id) || !state.modules[id]) Object.defineProperty(state.modules, id, { value: make(), writable: true, enumerable: true, configurable: true })
      return state.modules[id]
    },
    // Volatile data of a module (refilled by its load()).
    live(id) {
      if (!liveData.has(id)) liveData.set(id, {})
      return liveData.get(id)
    },
    dropLive() { for (const [id, d] of liveData) if (!d.adding) liveData.delete(id) }, // a note being typed stays
    heads: new Map(), // by folder: where the commits of this session began, for the way back
  }
  known.set(sessionId, c)
  await enter($, c, root)
  return c
}

// The folder of a session: at its start, and again when it moves (/cd, a worktree). The digest stays.
async function enter($, c, root) {
  const tabs = buildTabs(await readJson($, c.dir + '/config.json'), await readJson($, root + '/.claude/dock.json'))
  let head = c.state.head
  if (head && c.root) { // a worktree of the same repository knows the commit, another repository does not
    c.heads.set(c.root, head)
    head = c.heads.get(root) || ((await git($, root, ['rev-parse', '--verify', '--quiet', head + '^{commit}'])) ? head : '')
  }
  head ||= (await git($, root, ['rev-parse', '--short', 'HEAD'])) || ''
  c.dropLive()
  c.state.head = head
  Object.assign(c, { root, tabs, tab: tabs.some((m) => m.id === c.tab) ? c.tab : tabs[0].id })
}

async function start($) {
  try {
    await $.command.register({ name: COMMAND, description: 'Session dock: overview, digest since reset, more tabs', immediate: true })
  } catch { /* already registered in this load */ }

  // Timers touch git only while the pane is open; the command file lets the browser view press Reset.
  $.clock.every(Math.max(5, options.refreshSeconds || 15) * 1000, async () => {
    try {
      const c = await ensure($)
      const cmdFile = c.dir + '/cmd/' + c.sessionId + '.json'
      if (await $.fs.exists(cmdFile)) {
        const cmd = await readJson($, cmdFile)
        await $.fs.write(cmdFile, '{}')
        if (cmd?.reset >= c.openedAt) await reset($, c) // an older one meant what was shown before this session was opened
      }
      if (await isOpen($)) await refresh($, c)
    } catch { /* next tick */ }
  })
  started = true
}

async function isReadOnly($, path) {
  try { return (await $.process.run(['test', '-w', path], { cwd: ctx.root, timeoutMs: 5000 })).exitCode === 1 } catch { return false }
}

// `$.fs.write` is not one step: cut short (a full disk), it leaves the file empty or half written. So the text goes into
// a file next to it, and `$.fs.rename` puts that in its place in one step. The file behind a link is replaced, not the link.
let oneStep = false // true once this host has shown that it has $.fs.rename (Claude Code 2.1.333)
async function replaceFile($, path, text, keepReadOnly) {
  const id = '.' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + '.tmp'
  if (!oneStep) {
    // A plugin may not ask whether a call is there, only call it: with no such file, a host that has it says "missing".
    try { await $.fs.rename(path + id, path + id) } catch (error) { oneStep = isMissing(error) }
    if (!oneStep) return $.fs.write(path, text)
  }
  let target
  try {
    target = (await $.fs.stat(path, { resolve: true })).realPath
    if (!target) return $.fs.write(path, text) // a link whose file is not there yet: nothing to lose
  } catch (error) {
    if (!isMissing(error)) throw error
    target = path
    keepReadOnly = false
  }
  // rename replaces a read-only file too, which a write would refuse
  if (keepReadOnly && await isReadOnly($, target)) throw new Error('the file is read-only')
  try {
    await $.fs.write(target + id, text)
    await $.fs.rename(target + id, target)
  } catch (error) {
    try { await $.fs.remove(target + id) } catch { /* it was never made */ }
    throw error
  }
}

// What modules may do, as closures over this dispatch's $ (the plugin API never leaves this file).
function io($, c) {
  return {
    readFile: (path) => $.fs.read(path),
    writeFile: (path, text) => replaceFile($, path, text, true),
    exists: (path) => $.fs.exists(path),
    realPath: async (path) => (await $.fs.stat(path, { resolve: true })).realPath,
    list: (path) => $.fs.list(path),
    agents: () => $.agent.list(),
    messages: () => $.session.messages(),
    run: (argv, timeoutMs = 15000, cwd = c.root, env = {}) => $.process.run(argv, { cwd, timeoutMs, env: { ...env, ...SAFE_ENV } }), // env: set over the session's own
    gitConfigCount: () => $.env.get('GIT_CONFIG_COUNT'),
    reset: async () => reset($, await present($, c)),
    invalidate: () => $.ui.invalidate('ui.render'),
    refresh: async () => refresh($, await present($, c)),
    // Ask for a pane size (columns when docked, rows when inline); {} goes back to the default.
    // Opening an open pane only retitles it, so the pane is closed and opened again.
    resize: async (size) => {
      (await present($, c)).sized = c.sized // the session shown now has to give the size back
      await $.ui.close({ id: PANE })
      return $.ui.open({ id: PANE, title: 'Dock', focus: true, closeOnEscape: true, ...size })
    },
  }
}

// Every hook calls this first and works on what it gives. After a hot reload session.start does not run again, and
// after /clear or a resume inside the process neither: the process goes on under a new session id (PBq1229b-1).
async function ensure($) {
  const sessionId = await $.session.id()
  const root = await $.session.root()
  if (started && ctx.sessionId === sessionId && ctx.root === root) return Object.assign(ctx, io($, ctx)) // nothing new: no waiting
  const mine = line.then(() => follow($))
  line = mine.catch(() => {})
  return mine
}

// For a button: its drawing may be from before the change.
const present = ($, c) => ensure($).catch(() => c)

async function follow($) {
  const sessionId = await $.session.id()
  const root = await $.session.root()
  if (ctx?.sessionId !== sessionId) {
    const last = ctx
    const next = await open($, sessionId, root, last)
    if (last) {
      await save($, last, true)
      next.stale = true
    }
    ctx = next
  } else if (ctx.root !== root) {
    await enter($, ctx, root)
    ctx.stale = true
  }
  Object.assign(ctx, io($, ctx))
  if (!started) await start($)
  return ctx
}

async function loadView($, c) {
  const root = c.root, visit = c.visit
  const usage = await $.session.usage()
  const branch = await git($, root, ['branch', '--show-current'])
  const head = await git($, root, ['rev-parse', '--short', 'HEAD'])
  const { out, off } = await gitStatus((args, env) => runGit($, root, args, env), await $.env.get('GIT_CONFIG_COUNT'), ['--porcelain']) // not --short: status.branch=true adds a line to that
  const status = (out || '').trim()
  const log = await git($, root, ['log', '--oneline', '-8'])
  const upstream = await git($, root, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])
  let commits = []
  if (c.state.head && head && c.state.head !== head) {
    const range = await git($, root, ['log', '--oneline', '-' + (MAX_COMMITS + 1), c.state.head + '..HEAD'])
    if (range) commits = range.split('\n')
  }
  const [behind, ahead] = upstream ? upstream.split(/\s+/).map(Number) : [undefined, undefined]
  const previous = c.view.session
  const info = await readJson($, (await $.env.get('HOME')) + '/.claude/sessions/' + (await sessionFile($, c)))
  const model = await $.session.model(), turns = await $.session.turns()
  // moved, or another session, meanwhile (nothing is awaited after this): these are not its facts. The next refresh reads them anew.
  if (c.root !== root || await $.session.id() !== c.sessionId || c.visit !== visit) return
  c.view = {
    session: {
      id: c.sessionId, name: info?.name ?? previous.name, model, cwd: root,
      startedAt: usage.startedAt, turns, busy: c.busy,
    },
    usage: {
      contextPercent: usage.context.percent, contextTokens: usage.context.tokens, contextWindow: usage.context.window,
      rateLimits: usage.rateLimits, costUsd: usage.cost?.usd,
    },
    git: branch === null ? {} : { branch, head, ahead, behind, dirty: out === null ? null : status.split('\n').filter(Boolean).length, status, log: log || '', ...(off.length && { filterNote: filterNote(off) }) },
    commits,
  }
}

// ~/.claude/sessions/<pid>.json carries the session's name; remember which file is ours.
async function sessionFile($, c) {
  if (c.sessionFile) return c.sessionFile
  try {
    const home = await $.env.get('HOME')
    for (const entry of await $.fs.list(home + '/.claude/sessions')) {
      const name = String(entry.name)
      if (!name.endsWith('.json')) continue
      const info = await readJson($, home + '/.claude/sessions/' + name)
      if (info?.sessionId === c.sessionId) return (c.sessionFile = name)
    }
  } catch { /* no directory */ }
  return 'none'
}

async function save($, c, force) {
  if (ctx !== c && ctx?.sessionId === c.sessionId) return // late work for a record that was opened again meanwhile
  const now = Date.now()
  if (!force && now - c.lastSaved < SAVE_EVERY_MS) return
  // The dock shows the newest record of the folder: late work for a session that is over keeps the time of its last save.
  if (ctx === c || !c.lastSaved) c.lastSaved = now
  try {
    const record = { v: 2, updatedAt: c.lastSaved, state: c.state, view: c.view }
    await replaceFile($, c.dir + '/sessions/' + c.sessionId + '.json', JSON.stringify(record, null, 1))
  } catch { /* the dock never breaks a session */ }
}

// Modules may handle events asynchronously; one that fails never affects the others or the session.
async function dispatch(c, ev) {
  for (const module of c.tabs) {
    try { await module.event?.(c, ev) } catch { /* a module never breaks a session */ }
  }
}

// The time and the commit are set in the queue of `ensure`: a change of the folder that is under way would write the old commit
// over the new one. The modules come after it, outside: one that calls ctx.refresh() would wait for itself there.
async function reset($, c) {
  const since = Date.now()
  const mine = line.then(async () => {
    c.state.since = since
    c.heads.clear()
    c.state.head = (await git($, c.root, ['rev-parse', '--short', 'HEAD'])) || ''
  })
  line = mine.catch(() => {})
  await mine
  await dispatch(c, { type: 'reset' })
  await refresh($, c)
}

async function refresh($, c) {
  c.stale = false
  try { await loadView($, c) } catch { /* keep the last view */ }
  const active = c.tabs.find((m) => m.id === c.tab)
  try { await active?.load?.(c) } catch { /* module shows what it has */ }
  await save($, c, true)
  $.ui.invalidate('ui.render')
}

async function isOpen($) {
  return (await $.ui.panes()).some((pane) => pane.id === PANE)
}

export function register(on, userOptions) {
  options = userOptions

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try { await ensure($) } catch { /* the dock stays off */ }
    return result
  })

  on('turn.start', async ($, e, next) => {
    try {
      if (!e.agentId) {
        const c = await ensure($)
        c.busy = true
        c.view.session.busy = true
        if (await isOpen($)) c.invalidate()
      }
    } catch { /* ignore */ }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const began = e.agentId ? null : ensure($).catch(() => null) // the call counts in this session; the tool does not wait for it
    const result = await next(e)
    try {
      if (!e.agentId) {
        const now = await ensure($) // follows a tool that moved the folder
        const c = (await began) ?? now
        await dispatch(c, { type: 'tool', e, result })
        await save($, c, c !== now) // nothing else saves the record of a session that is over
      }
    } catch { /* ignore */ }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    try {
      if (!e.agentId) {
        const c = await ensure($)
        c.busy = false
        await loadView($, c) // commits and usage are fresh at the end of each turn
        await dispatch(c, { type: 'turn', e })
        await save($, c, true)
        if (await isOpen($)) c.invalidate()
      }
    } catch { /* ignore */ }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    try { if (ctx) await save($, ctx, true) } catch { /* ignore */ }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const c = await ensure($)
    const arg = e.args.trim()
    if (arg === 'close') { await $.ui.close({ id: PANE }); return {} }
    if (arg === 'reset') { await reset($, c); return {} }
    if (c.tabs.some((m) => m.id === arg)) c.tab = arg
    await refresh($, c)
    await $.ui.open({ id: PANE, title: 'Dock', focus: true, closeOnEscape: true })
    return {}
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE || !ctx) return next(e)
    let c = ctx
    try { c = await ensure($) } catch { /* what there is */ }
    if (c.stale) refresh($, c).catch(() => {}) // another session or folder: draw now, again with its data
    const el = cleaning($.ui.resolve(e))
    const { Box, Text, Button } = el
    const crowded = c.tabs.reduce((n, m) => n + m.title.length + 2, 0) > TAB_BAR_COLUMNS
    const tabs = c.tabs.map((m, i) =>
      Button({
        key: 'tab-' + m.id, label: crowded && c.tab !== m.id && m.short ? m.short : m.title, hotkey: m.id === 'help' ? 'h' : i < 9 ? String(i + 1) : undefined, plain: true, dimColor: c.tab !== m.id,
        onPress: async () => {
          const now = await present($, c)
          if (now.tabs.some((x) => x.id === m.id)) now.tab = m.id
          await refresh($, now)
          if (now.sized) { now.sized = false; await now.resize({}) } // a tab that resized the pane gives the size back
        },
      }))
    const active = c.tabs.find((m) => m.id === c.tab) || c.tabs[0]
    let body
    try {
      body = active.render(c, el, e)
    } catch (error) {
      body = [Text({ key: 'error', color: 'red', children: [active.id + ': ' + String(error)] })]
    }
    return Box({
      flexDirection: 'column',
      children: [
        Box({ key: 'tabs', flexDirection: 'row', columnGap: 2, flexWrap: 'wrap', children: [...tabs, Button({ key: 'reload', label: '↻', hotkey: 'r', plain: true, dimColor: true, onPress: c.refresh })] }),
        Text({ key: 'gap', children: [' '] }),
        ...body,
      ],
    })
  })
}
