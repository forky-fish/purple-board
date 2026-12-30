# Dock modules

The dock core (`hooks/register.js`) owns the pane, the tab strip, the per-session state
file and the refresh timer. Everything shown in a tab is a module in `hooks/modules/`.

## Module contract

```js
export default {
  id: 'example',            // unique, [\w-]{1,32}
  title: 'Example',         // tab label
  short: 'Ex',              // optional shorter label for inactive tabs when the bar is crowded
  event(ctx, ev) {},        // optional, may be async
  async load(ctx) {},       // optional
  render(ctx, el) { return [ /* elements */ ] },
}
```

- `event(ctx, ev)` is called for each thing that happens in the session, whether or not the tab
  is shown. `ev` is `{ type: 'tool', e, result }` (a finished tool call; `result` is
  the host's envelope, `{ result, text, isError? }` or `{ deny }` when the call did not run), `{ type: 'turn', e }`
  (a finished turn) or `{ type: 'reset' }`. Use it to record facts.
- `load(ctx)` is async and runs on refresh (pane open, tab switch, timer, reload key) only
  while the module's tab is the active one. Use it to read files or run commands.
- `render(ctx, el)` is sync and returns an array of elements. `el` holds the pane's
  constructors: `Box`, `Text`, `Button`, `Input`, `Select`, `Link`, `Code`, `Markdown`.
  Every top-level element needs a unique `key`. `Code` takes `source` (not children),
  `Markdown` takes `text` (about 10k characters at most; use `clip()` from `lib/util.js`).

`ctx` provides:

| Member | Meaning |
|---|---|
| `ctx.root`, `ctx.sessionId`, `ctx.dir` | project root, session id, `~/.claude/session-dock`. After `/clear` or a resume inside the process a module gets another `ctx`; when the session moves to another folder `root` changes and the live data is empty: keep neither in a module variable |
| `ctx.data(id, makeDefault)` | persistent per-session data, saved with the session file |
| `ctx.live(id)` | volatile object, refilled by `load()` |
| `ctx.view` | shared live facts: `session`, `usage`, `git`, `commits` |
| `ctx.state` | the whole saved state (`since`, `head`, `modules`) |
| `ctx.readFile`, `writeFile`, `exists`, `list`, `run(argv, timeoutMs, cwd, env)`, `agents()` | I/O (files, a command, by default in the project root; `cwd` and `env` optional, `env` is set over the session's environment; the session's agent list). Ask for `git status` only through `gitStatus` in `hooks/lib/util.js`: it switches off the filters of the repository's own config. Changes inside a submodule are not shown, only that it stands at another commit. `ctx.view.git.dirty` is `null` when the status was not read, and `ctx.view.git` is empty without a repository |
| `ctx.realPath(path)` | the path behind all links, as the host sees it; throws when there is no such file, `undefined` when the host does not say |
| `ctx.gitConfigCount()` | `GIT_CONFIG_COUNT` of the session, for `gitStatus` |
| `ctx.reset()`, `ctx.invalidate()`, `ctx.refresh()` | start a new window, redraw, reload the active tab |
| `ctx.resize({ columns, rows })` | ask for a pane size (columns when docked, rows when inline; `{}` = default); set `ctx.sized = true` and the core gives the size back on the next tab switch. The person's own resizing wins. |

## Rules

1. **The plugin API `$` stays in `hooks/register.js`.** It is only used as `$.noun.event(...)`,
   passed only to functions in that file, and never stored in an object or passed across an
   import. Modules get I/O through the `ctx` closures built by `io($)` in `register.js`;
   add a closure there when a module needs something new. (The core deletes files of its own, old
   session records and temporary ones; modules get no delete.)
2. **Element props.** `Code` takes `source`, `Markdown` takes `text`. The constructors in `el` take terminal
   sequences and control characters out of every text (tab and line ends stay): the host would refuse the whole pane.
3. **Token rule.** No hook returns or injects text into the transcript or prompt, and
   `tool.call` results pass through unchanged. Modules never touch the model's context.
4. **The dock never breaks a session.** Every hook is wrapped in try/catch and ignores
   failures; a failing module shows its error in its own tab only.

Run `claude plugin validate .` after every change.

## Adding a built-in module

1. Create `hooks/modules/<name>.js` with the contract above (pure helpers go in `lib/util.js`).
2. Import it in `hooks/register.js` and add it to `BUILTIN`.
3. Add its id to `DEFAULT_TABS` if it should show by default. Prefer hiding clutter when
   a tab is empty over hiding the tab.
4. Test `render()` with a fake `el` (functions returning `{type, props}`) and a fake `ctx`,
   then try it in a session.
5. If the browser view should show it too, add an endpoint in `bin/session-dock` and a tab in
   `web/index.html` (read-only unless the data is meant to be edited there).

## Configuration

Two optional JSON files choose the tabs and their order:

- global: `~/.claude/session-dock/config.json`
- project: `<root>/.claude/dock.json` (when it has a `tabs` list it replaces the global one)

```json
{
  "tabs": [
    "overview", "plan", "sessions", "notes", "artifacts", "git",
    { "id": "todo", "title": "Todo", "file": "TODO.md" },
    { "id": "disk", "title": "Disk", "command": ["df", "-h", "."] }
  ]
}
```

- A string is a built-in module: `overview`, `plan`, `sessions`, `agents`, `notes`, `artifacts`, `ports`, `card`, `git`, `help`.
- `{ id, title, file }` shows a Markdown file (relative to the project root, or absolute).
- `{ id, title, command }` shows the output of a command given as an argv array (no shell).
  **Command tabs are honoured only in the global config**, so a cloned repository cannot make
  the dock run anything.
- An `id` is a string matching `[\w-]{1,32}` and not `__proto__`, `constructor` or `prototype`
  (as a key these name members every object inherits). **In a project config an entry of this
  kind cannot take the id of a built-in module** (`git`, `notes`, …): it would show its file under
  that tab's key, live data and `/sdock` name. An entry that breaks a rule is skipped without a
  message; when no entry of a list is valid, the default tabs are shown. A `title` that is not
  text or a number is replaced by the id.
- Without any config the tabs are `overview, plan, sessions, agents, notes, artifacts, ports, card, git, help`.
- With many tabs the bar can get wide: when the full titles exceed about 56 columns, inactive
  tabs show their `short` title (the active one always shows the full title), and the bar wraps
  if it still does not fit. Hotkeys `1`..`9` select the first nine tabs.
- The refresh interval is the plugin option `refreshSeconds` (default 15, minimum 5).

## Files

| Path | Content |
|---|---|
| `~/.claude/session-dock/sessions/<id>.json` | per-session state and last view |
| `~/.claude/session-dock/cmd/<id>.json` | commands for a running session, e.g. `{"reset": <ms>}`; one from before the session was opened is ignored |
| `~/.claude/session-dock/notes/global.md` | global notes, `- [ ] text` per line |
| `~/.claude/session-dock/notes/projects/<slug>-<hash>.md` | notes of one project (slug and hash of its root path); a `<slug>.md` from before is read until the project saves a note, and is never changed. A session that started before the update goes on with `<slug>.md` until it restarts; what it writes there does not show once the project has its own file |

`session-dock serve` replaces a notes file in one step: a change that fails leaves the old notes as they were.
The plugin does the same for a notes file, for its session record and for every `ctx.writeFile`, with the host's
`$.fs.rename` (Claude Code 2.1.333 or later). On an older host it writes with `$.fs.write`, which is not one step: when
that is cut short, by a full disk for example, the file can be left empty or partly written. A file the plugin has
replaced is readable by its owner alone (mode 600, the host's choice); the server keeps the mode. Neither replaces a
read-only notes file, and neither takes one that cannot be read for an empty one.

A new file is made next to the old one for that, so a note needs a folder that takes a new file: where only the file
itself may be written, the Notes tab says "note not saved: EACCES".

At the start of a session the plugin removes the session records (and temporary files next to them) that were not
written for 30 days, and temporary files of that age that a note write which was killed left (`<file>.md.<id>.tmp`).
Where a notes file is a link, such a rest lies next to the file it points to, and stays there.
Notes and command files stay until you delete them.
