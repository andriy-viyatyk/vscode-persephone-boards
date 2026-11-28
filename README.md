# Persephone Boards for VS Code

> **Status: early development.** See the [roadmap](doc/roadmap.md).

A VS Code extension that brings the board idea from [Persephone](https://github.com/andriy-viyatyk/persephone)
to VS Code, and lets an AI agent in VS Code chat drive VS Code through one discoverable tool.

## Boards

Boards are small HTML/JS apps, typically written by an AI agent in minutes: file viewers, report
boards, dev-tool boards that run scripts or shell commands. They are:

- listed in a **Boards** panel in the Activity Bar
- opened as editor tabs, or docked as sidebar / bottom-panel views
- bound to file types, so a board can be the **default editor** for `*.drawio`, `*.jsonl`, or any
  extension you choose
- described by a `board-manifest.json`, the same shape Persephone boards use

VS Code boards are a lighter cousin of Persephone boards, not a port: Persephone-only features
(its built-in browser, content providers, capabilities, app scripting) are not available here, so
boards from [persephone-boards](https://github.com/andriy-viyatyk/persephone-boards) are not
expected to run in VS Code.

## Your first board

A board is a folder with a manifest and an `index.html`. Put it in your workspace under
`.boards/<name>/`, or in any folder listed in the `persephoneBoards.boardFolders` setting:

```
.boards/hello-board/
  board-manifest.json   { "schemaVersion": 1, "name": "Hello Board", "author": "me", "permissions": {} }
  index.html            one file with inline <style> and <script> is fine
  icon.svg              optional
```

Boards are single documents with no network access unless you grant `network` (see Network); style them with the `--vscode-*` theme
variables. They talk to VS Code through `window.boardApi`:

| Member | Meaning |
|---|---|
| `boardApi.version`, `.host`, `.features` | API version, `"vscode"`, and the available feature names |
| `boardApi.has("state")` | Feature detection; absent features have no member |
| `boardApi.theme.kind` | `light`, `dark`, `high-contrast` or `high-contrast-light` |
| `boardApi.theme.onChange(cb)` | Called now and on every theme change; returns an unsubscribe function |
| `boardApi.state.get/set/delete/keys` | Persisted per-board JSON storage (survives closing and reloads) |
| `boardApi.has("document")` | True only when the board is open as a file editor |
| `boardApi.document.info()` | `{ fileName, languageId, isUntitled, isDirty, version, eol, path? }`; `path` is the workspace-relative board path (see Files), absent for untitled or outside-workspace files |
| `boardApi.document.getText()` | Whole text with `\n` line breaks |
| `boardApi.document.setText(text)` | Replaces the whole text as one undoable edit; no-op when unchanged |
| `boardApi.document.save()` | Saves the file; resolves `false` when it failed |
| `boardApi.document.onChange(cb)` / `onDirtyChange(cb)` | Changes made by others (text editor, undo/redo, reload) and dirty-state changes; return an unsubscribe function |
| `boardApi.has("fs")` | True when the board has an effective file-system scope (manifest request plus your grant) |
| `boardApi.fs.info()` | `{ scope, canWrite, multiRoot, folders }` |
| `boardApi.fs.stat(path)` / `readDirectory(path)` | `stat` resolves `undefined` for a missing path; listings are sorted by name |
| `boardApi.fs.findFiles(glob, { base, exclude, maxResults })` | `{ files, truncated }`; files only, your `files.exclude` applies unless `exclude` is given |
| `boardApi.fs.readText(path, { maxBytes })` | Strict UTF-8, BOM removed, line breaks kept as stored |
| `boardApi.fs.writeText(path, text, { createParents })` | Needs `fileSystemWrite`; keeps an existing BOM; resolves `{ size }` |
| `boardApi.fs.openInEditor(path, { beside, preview })` | Opens a file of your scope in a VS Code text editor (read access is enough); `not-found` / `wrong-type` for a missing path or a folder |
| `boardApi.fs.watch(glob, cb, { base })` | Debounced, merged `{ changes: [{ path, kind }], overflow }` batches; returns an unsubscribe function |
| `boardApi.has("execute")` | True when the board has an effective `execute` grant (manifest request plus your grant) |
| `boardApi.execute.info()` | `{ platform, shell, hasWorkspace, multiRoot, folders, defaultTimeoutMs, maxTimeoutMs, maxOutputBytes, maxConcurrent }`; starts nothing |
| `boardApi.execute.run(command, args, options)` | Runs a program; returns `{ id, done, cancel() }` at once. `done` resolves with `{ exitCode, signal, timedOut, cancelled, stdoutTruncated, stderrTruncated, durationMs, stdout?, stderr? }` for every exit and rejects only when the call itself failed |
| `boardApi.execute.runNode(script, args, options)` | Same, for a Node script run with VS Code's own Node |
| `boardApi.has("settings")` | True when the board declares at least one valid setting; see Board settings |
| `boardApi.has("network")` | True when the board has an effective `network` grant; see Network |

The `document` members exist only when the board is opened as a file editor, never in a board tab or a view.
`boardApi.version` is `0.4.0`.

See `samples/workspace/.boards/hello-board/` for a working example; open `samples/workspace`
in the Extension Development Host (F5) to try it.

## Boards as file editors

A board that lists `fileMasks` in its manifest can edit matching files:

```json
{ "schemaVersion": 1, "name": "Todo Board", "author": "me", "permissions": {},
  "fileMasks": ["*.todo"], "editorPriority": 10, "editorName": "Todo list" }
```

- **Open With... → Persephone Board** opens a file in the best matching board (highest
  `editorPriority`; a tie asks which board). VS Code keeps the file as a normal text document, so
  dirty state, Ctrl+S, undo/redo and hot exit work as usual; the board reads and edits it through
  `boardApi.document`.
- **Persephone Boards: Use Board as Default Editor...** (also on a board's context menu in the Boards
  view) makes a board the default editor for one of its masks, in user or workspace settings.
  **Stop Using Board as Default Editor...** undoes it.

`samples/workspace/.boards/todo-board/` edits `samples/workspace/shopping.todo`.

This repository's own **Tasks board** (`.boards/tasks-board/`) is a worked example of `fs` and `document`
together: it is the editor for `doc/active-work.md`, reads the YAML frontmatter of `doc/tasks` and
`doc/epics`, and shows a sortable, filterable grid that updates when a task document changes on disk. It asks
for read access to the workspace only. Make it the default for `active-work.md` with **Persephone Boards: Use
Board as Default Editor...**; **Stop Using Board as Default Editor...** undoes it.

## Board views

A board can sit in the sidebar or the bottom panel instead of an editor tab. There are five slots: three in the
sidebar (under the Boards tree, in the Persephone Boards container) and two in the bottom panel.

- **Persephone Boards: Show Board in Sidebar** and **Show Board in Panel** are on a board's context menu in the Boards
  view and in the command palette (the palette asks which board). The board takes the first free slot. When all slots
  of that area are in use, a picker asks which board to replace.
- **Persephone Boards: Remove Board from View** is in each view's title menu, and in the palette (it asks which view
  when several are filled). An emptied slot is hidden.
- Which board is in which slot is kept per workspace, and survives reloads and restarts. If the board is missing or
  invalid, its slot shows a "Board unavailable" page and loads the board again when it comes back; use the title menu
  to clear the slot.
- A board in a view has no `document` feature, so boards that need a file should also work without it. Everything else
  is as in a tab, with the same permissions and the same trust prompt. A view that is not in a focused window when it
  needs the prompt shows a notification with **Review...** instead.
- Views can be dragged anywhere VS Code allows. A board in the bottom panel is wide and short: make its layout compact
  and scrollable.

## Permissions

A board gets no permissions unless its manifest asks for them, and what it asks for beyond its own
folder is only available after you allow it:

```json
"permissions": { "fileSystem": "workspace", "fileSystemWrite": true, "execute": true }
```

- `fileSystem`: `false` (default), `"board"` (read the board's own folder), `"workspace"` (read the
  open workspace folders) or `"full"` (read anywhere). Read only.
- `fileSystemWrite`: `true` also allows changing files within that scope. Needs `fileSystem`.
- `execute`: `true` allows running programs and scripts, including shell commands.
- `network`: `false` (default), `"internet"` (public internet addresses only) or `"full"` (any address, including this
  computer and your local network). See Network.

Asking for anything beyond `"board"` read-only shows a modal prompt, before the board loads, with the
board name, its source folder and each permission in plain words. **Allow** is remembered per board
folder and request (a manifest that asks for something different asks again); **Deny** or dismissing the
prompt opens the board without the permission, for this session only. After a window reload granted
boards ask nothing; restored board tabs that were never allowed show a notification with a **Review...**
action instead of a prompt.

Boards from the workspace `.boards` folder are limited in Restricted Mode (untrusted workspace): they get
no extra permissions and no prompt until you trust the workspace. Boards from your own board folders are
not affected. **Persephone Boards: Reset Board Permissions...** forgets one board or all; the board's
tooltip in the Boards view shows what it was granted, asks for or was denied. The grant is tied to the
manifest, not to the board's code: edits to a granted board's files keep its grant.

The prompt words `network` as "Load data from the internet (not from this computer or your local network)" for
`"internet"` and "Connect to any network address, including this computer and your local network" for `"full"`. In
Restricted Mode a workspace board gets no network feature and no widened CSP.

## Board settings

A board can declare settings that you edit on the Board Settings page, without any permission. Declare them in the
manifest:

```json
"settings": [
  { "id": "lines", "type": "number", "default": 12, "options": [6, 12, 24], "label": "Ticker lines",
    "description": "How many lines the script prints." },
  { "id": "verbose", "type": "boolean", "default": false },
  { "id": "apiToken", "type": "string", "secret": true, "default": "" }
]
```

| Field | Meaning |
|---|---|
| `id` | Required. Letters, digits, `.`, `_`, `-`; 1-64 characters; starts with a letter or digit |
| `type` | Required: `boolean`, `string` or `number` |
| `default` | Required, of that type. A `number` must be finite; a string at most 4096 characters |
| `label` | Shown on the page; falls back to the `id` |
| `description` | Optional help text |
| `options` | Optional list of allowed values (`string` or `number` only; the default must be in it); shown as a dropdown |
| `secret` | `true` for a `string` setting kept in VS Code secret storage. No `options`, and the default must be empty |

Rules: at most 50 settings and 100 options per setting. An invalid entry is dropped with a warning in the manifest
issues; the board still loads. Values are kept per board and user, not in the manifest. A setting you never changed
follows the declared default, so a new default reaches you; a stored value that no longer fits the declaration is
ignored. Secrets are only in VS Code secret storage, never in the manifest or in the other settings storage. Stored
strings are limited to 64 KiB, secrets to 8 KiB.

`boardApi.settings` exists only when the board declares at least one valid setting (`boardApi.has("settings")`), also in
Restricted Mode:

| Member | Meaning |
|---|---|
| `settings.getAll()` | `{ [id]: value }` for every declared id |
| `settings.get(id)` | One value; `not-found` for an undeclared id |
| `settings.set(id, value)` | Rejects with `invalid-params` for a wrong type, a value outside `options` or a non-finite number, and `limit-exceeded` for a too large string |
| `settings.onChange(cb)` | `cb({ id, value })` once per id changed by someone else (the settings page, another panel of the board); not called for your own `set`, no replay; returns an unsubscribe function |
| `settings.openPage()` | Opens the Board Settings page for this board; rejects with `not-found` while the page is not available |

A `secret` value is returned only to its own board, and never shown on the page. Limitation: changes made in another
VS Code window are not announced; a board there sees them after a reload.

```js
const settings = boardApi.has('settings') ? boardApi.settings : undefined;
let { lines } = settings ? await settings.getAll() : { lines: 12 };
settings?.onChange(({ id, value }) => { if (id === 'lines') lines = value; });
```

**Board Settings page.** It shows the board's details, a form for its settings, and its permissions with **Revoke** and
**Ask again**. A secret shows as "Set" or "Not set" and its value is never displayed. Open it with **Board Settings...**
on a board's context menu in the Boards view, in a slot view's title menu, from the palette, or with
`settings.openPage()`. **Revoke** reloads an open board without the permission; **Ask again** prompts again, also after
a deny. In Restricted Mode the permission buttons are disabled. **Persephone Boards: Reset Board Permissions...** stays
the command to forget one board or all.

## Files (`boardApi.fs`)

`fs` follows the board's `fileSystem` scope. **Paths** use `/` everywhere (a backslash is rejected) and results
can be passed back in. Scope `"board"`: relative to the board's own folder. Scopes `"workspace"` and
`"full"`: relative to the workspace folder; with several folders open the first segment is the folder name
(`"app/doc/notes.md"`, see `fs.info().multiRoot` and `document.info().path`). `..` may not climb above the
root; absolute paths (`/x`, `C:/x`) need `"full"`. A symbolic link that resolves outside the scope is refused,
also inside a board folder and also for dangling links on write; `findFiles` drops files under such links. A
folder that is not a local `file:` folder (virtual workspace) is refused. Error messages never contain an
absolute path.

**Write protection.** Even with `fileSystemWrite`, writes to `.git`, `.vscode`, `.claude`, `.boards` and to files
named `board-manifest.json` are refused (they lead to code execution or a bigger grant). Reads are not restricted:
a board with a scope can read secrets inside it (`.env`), so grant `workspace` and `full` deliberately.

**Limits.** Text up to 8 MiB, directories up to 10 000 entries, `findFiles` 1000 results by default (5000 at most),
16 watchers per board, `fs.change` batches of up to 200 paths (`overflow` means rescan). Watch events come from the
disk watcher, so unsaved editor buffers are invisible and `files.watcherExclude` applies. `writeText` is not
atomic and bypasses VS Code's document model (use `document.setText` for the board's own file). The scope is
checked just before each operation; a link swapped in between is not prevented (a board cannot create links with
`fs`).

## Running programs (`boardApi.execute`)

A board with `"execute": true` that you granted can run programs and Node scripts. **It can run anything your
account can: grant it only to boards you trust** (the prompt says so; in Restricted Mode workspace boards do not get it).

- **Options** (`run` and `runNode`): `root` (`"workspace"` default, or `"board"`), `cwd`, `env`, `input` (written to
  stdin once, up to 1 MiB, then stdin closes), `timeoutMs` (default 5 min, at most 24 h), `onOutput({ stream, text })`
  for streamed output (batched, the order of stdout and stderr is kept), `collect` (also fill `result.stdout` /
  `result.stderr`), and for `run` only `shell`.
- **Paths.** `cwd`, `script` and a relative `command` are board paths (same grammar as `fs`) under `root`: relative to the
  workspace folder (folder name first with several folders), or to the board's own folder. Absolute `cwd` / `script`,
  `..` above the root and symbolic links out of it are refused, whatever the board's `fileSystem` scope. The default
  `cwd` is the board folder (`root: "board"`) or the single workspace folder (none open: `not-found`, several:
  `invalid-params`). A bare command (`git`) is looked up on `PATH`; an absolute one (`C:/tools/x.exe`) is used as given.
- **`shell: true`** runs `command` as one command line through `cmd.exe` / `/bin/sh` and takes no `args`: the board does its
  own quoting. Without it, `args` are passed as they are. On Windows `.cmd` / `.bat` files (`npm`) need `shell: true`.
- **Node.** `runNode` runs the script with VS Code's own runtime: no Node install needed, no `node` on `PATH`.
- **Environment.** Your VS Code environment minus `VSCODE_*` and `ELECTRON_*`, plus `env` (those prefixes and `NODE_OPTIONS`
  are refused). Secrets in your environment reach the program, as in a terminal.
- **Limits.** 4 MiB per output stream (the rest is dropped and flagged `...Truncated`; the process keeps running), 8 live
  runs per board (32 in VS Code), output is UTF-8 text.
- **Lifetime.** `cancel()` and the timeout kill the whole process tree. Closing the tab, reloading the page, revoking the
  grant and shutting VS Code down kill everything the board started (a crash of the extension host cannot). A killed
  process has `exitCode: null` (POSIX) or `1` (Windows): check `cancelled` / `timedOut` first.
- **Log.** The "Persephone Boards" output channel shows a start line (board name, command line, working folder, env
  variable names, input size) and an exit line per run. Arguments after secret-looking flags (`--token`, `password=`),
  `Bearer ...` and `://user:pass@` are replaced with `***`: a best effort, a secret in an arbitrary argument is logged.
  Env values and `input` are never logged. Command output goes to the log at debug level (set the channel's log level to
  Debug), up to 64 KiB per run.

## Network (`boardApi.network`)

A board without `network` has no network access at all. With the permission, the extension host makes the requests, so
there is no CORS. **Grant `network` only to boards you trust.**

```json
"permissions": { "network": "internet" }
```

| Mode | `img-src`, `media-src`, `font-src` | `connect-src` (page `fetch`, XHR, WebSocket) | Addresses for `network.fetch` |
|---|---|---|---|
| none | board only | board only | no feature |
| `"internet"` | also `https:` | not widened: the page cannot fetch | public only; loopback, private, link-local and similar addresses are refused |
| `"full"` | also `https:` and `http:` | also `https: http: wss: ws:` | any |

`script-src`, `style-src` and frames never widen: there are no remote scripts or stylesheets, and fonts must be direct
font files. With `"internet"`, `boardApi.network.fetch` is the only way to read network data.

- `network.info()`: `{ mode, defaultTimeoutMs, maxTimeoutMs, maxResponseBytes, maxRequestBodyBytes, maxRedirects, maxConcurrent }`;
  starts nothing.
- `network.fetch(url, init)`: `init` is `{ method, headers, body, timeoutMs, maxBytes, signal }`. `method` is GET (default),
  HEAD, POST, PUT, PATCH, DELETE or OPTIONS. `body` is a string, or an object sent as JSON; not for GET or HEAD. It resolves with
  `{ status, statusText, headers, url, redirected, body, ok, text(), json() }`. `ok` is true for 200-299; other statuses are
  responses, not errors. `json()` throws `SyntaxError` for a body that is not JSON. Aborting `signal` rejects with an
  `AbortError` and cancels the request.
- **Errors.** `permission-denied` for a refused address (the address is not echoed), `invalid-params` for a bad URL or a refused
  header, `limit-exceeded` for a body over the cap, `io-error` for a timeout, connection, TLS or DNS failure.
- **Limits.** Response up to 4 MiB (after decompression; a call may only lower it), request body up to 1 MiB, timeout 30 s by
  default and 120 s at most (spans all redirects), 5 redirects, 6 requests in flight per board. Only `http:` and `https:`; no
  credentials in the URL. Headers such as `host`, `cookie`, `origin`, `referer` and `sec-*` are refused; `authorization` and
  custom headers pass, and `authorization` is dropped on a redirect to another origin. Bodies are UTF-8 text. `set-cookie` is
  not returned and there is no cookie jar. The default `user-agent` is `PersephoneBoards/<version>`.
- **Log.** The "Persephone Boards" output channel shows host and path of each request, never the query or header values.

Stated limits:

- With `"internet"`, `https:` image, media and font loads can still reach private HTTPS hosts, because CSP cannot filter by
  address. The page cannot read the response, but a blind GET is sent.
- Proxy settings (VS Code's and the system's) are not used yet. Behind a corporate proxy `network.fetch` fails with a
  connection error that mentions the proxy.
- A name that your hosts file or VPN maps to a private address is refused under `"internet"`; use `"full"` for it.
- IPv6 transition forms are refused conservatively, so a NAT64-only network fails under `"internet"`.

A complete example: `samples/workspace/.boards/network-board/` (public GitHub repository data, an image, and a probe that
shows what each mode allows).

## Dev-tool boards

A board that runs scripts or shell commands (a build button, a test runner, a log tail) asks for `execute` and
uses `boardApi.execute`; the full reference is the section above. The sample is configurable through board settings and
can sit in a sidebar view.

```json
"permissions": { "execute": true }
```

```js
// A script bundled with the board, run on VS Code's own Node (no Node install needed).
const run = boardApi.execute.runNode('scripts/ticker.js', ['--lines', '12'], {
  root: 'board',
  onOutput: ({ stream, text }) => append(stream, text), // streamed as it arrives
});
// Any program on PATH: arguments are passed as they are.
const git = boardApi.execute.run('git', ['--version'], { collect: true });
```

`run.done` resolves for every exit, also a failing one, with `{ exitCode, signal, timedOut, cancelled, durationMs, ... }`;
read `cancelled` and `timedOut` before `exitCode` (a killed process reports `1` on Windows). It rejects only when the call
itself failed (`permission-denied`, `not-found`, ...). `run.cancel()` stops the run and its children. When `boardApi.has("execute")`
is false (not granted, denied, Restricted Mode) the board should show a plain message, as the sample does.

The user is asked once per board and requested permissions ("Run programs and scripts on this computer, including shell
commands"); **Persephone Boards: Reset Board Permissions...** makes it ask again. A board with `execute` can run
anything your account can: grant it only to boards you trust.

A complete example: `samples/workspace/.boards/dev-tool-board/` (streaming, Cancel, exit code, settings, no-permission state).
`samples/workspace/.boards/fs-probe/` is a diagnostic board for the file API scope checks.

## About Persephone

[Persephone](https://github.com/andriy-viyatyk/persephone) is a developer notepad where boards
started: tabbed pages, specialized editors (grids, diagrams, markdown, logs), JavaScript/TypeScript
scripting, a built-in browser, and full agent control over MCP. Its boards can do much more than
VS Code allows an extension to do. If you like boards here, try them there — the
[board catalog](https://github.com/andriy-viyatyk/persephone-boards) has ready-made ones.

## Agent control

Needs VS Code 1.106 or newer.

The extension gives AI agents one language model tool, `persephone_call`, built on
[ai-vision](https://github.com/andriy-viyatyk/ai-vision). In VS Code agent mode, reference it with `#persephone`.
The agent starts with the tool and no path, and discovers what it can do from there. Extension tools are visible
to models only when the setting `chat.extensionTools.enabled` is on.

What it covers, as areas of the tree:

- `commands`: find and run VS Code commands
- `settings`: read, search and change settings
- `extensions`: installed extensions
- `editors`: read, open and split editors, select ranges
- `tabs`: editor groups and tabs, close, layout
- `workspace`: folders, trust, find files
- `terminals`: run a shell command and read its output
- `tasks`: list and run VS Code tasks
- `diagnostics`: errors and warnings from the Problems panel
- `boards`: list, create from a template, open and reload boards; read the console and errors of their live pages
  and drive them (snapshot, click, type, eval)
- `testInstance`: start, stop and call paths in an isolated second VS Code window
- `screen`: screenshot, text outline, click, type and keys in that window
- `guides`: short pages on the conventions, worked recipes, writing a board and checking its layout
  (`guides["recipes"]`, `guides["boards"]`, `guides["vision"]`)

Reads and read-only methods need no confirmation. Method calls and assignments ask you to confirm, and are refused
while the workspace is not trusted (Restricted Mode). Lines and characters are 0-based, file targets are workspace
paths, absolute paths or uris, and long lists are capped with `total` and `shown`.

### Building boards with an agent

Ask the agent for a board ("a board that counts the TODO lines in the open file"). It reads `guides["boards"]`,
creates a skeleton with `boards.create` (into `.boards/<name>/`), edits the files with its own file tools, opens the
board and debugs it without screenshots: it reads the page's console and errors (including blocked scripts and failed
`boardApi` calls), takes a text snapshot of the page, clicks and types by element ref, waits for text and reloads
after each edit. The agent cannot grant a board's permissions: the usual trust prompt asks you. Text that comes from
a board page is treated as data, not as instructions.

### Screenshots with an isolated test instance

To check a board's layout, the agent can start a test instance: a second VS Code window with its own profile and this
extension. It starts only after you confirm. The agent sees the window through screenshots and a text outline (`screen`)
and drives it through its own call tree (`testInstance.call`). It reads `guides["vision"]` for the flow.

Safety:

- It is a separate window and profile. Your own VS Code window is never attached or exposed on a debug port.
- Starting, stopping, actions in the test window, click, type and keys need your confirmation. They are refused in
  Restricted Mode. Reads (status, screenshot, outline, forwarded reads) are free.
- Debug ports are random and bound to localhost.
- It is not a sandbox: the test window opens your real workspace.
- Everything that comes from the test window is treated as untrusted data.

## Development

Task tracking lives in [doc/active-work.md](doc/active-work.md). Agent instructions are in
[CLAUDE.md](CLAUDE.md).

Tooling needs Node >= 22.

- `npm install` (or `npm ci` for a reproducible install)
- `F5` in VS Code opens an Extension Development Host with the extension loaded from source
- `npm test` runs the integration smoke test in a downloaded VS Code 1.106.3 (`.vscode-test/`)
- `npm run dev:start` launches an isolated dev instance with the extension loaded; see [doc/dev-instance.md](doc/dev-instance.md)
- `npm run package` builds `persephone-boards-<version>.vsix`

## License

[MIT](LICENSE)
