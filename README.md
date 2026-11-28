# Persephone Boards for VS Code

> **Status: early development.** See the [roadmap](doc/roadmap.md).

A VS Code extension that runs [Persephone](https://github.com/andriy-viyatyk/persephone) boards in VS Code, and lets an AI agent in VS Code chat drive VS Code through one discoverable tool.

## Boards

Boards are small HTML/JS apps, typically written by an AI agent in minutes: file viewers, report
boards, dev-tool boards that run scripts or shell commands. They are:

- listed in a **Boards** panel in the Activity Bar
- opened as editor tabs, or docked as sidebar / bottom-panel views
- bound to file types, so a board can be the **default editor** for `*.drawio`, `*.jsonl`, or any
  extension you choose
- described by a `board-manifest.json`, the same shape Persephone boards use

**A board runs in Persephone unchanged.** The page API is `window.persephone`, a strict subset of Persephone's board API
(same names, signatures and error texts), and styling uses Persephone's `--p-*` theme variables, so the same folder works in
both hosts. Persephone-only members (its browser, content providers, capabilities, toolbar and status bar) are
absent here: they are `undefined`, and a board that wants one feature-detects it with `persephone.x?.()`. Persephone-only
manifest keys are parsed and ignored with a warning. The full list of members, the absent list and the VS Code differences
are in the agent guide `guides["boards-api"]` and in [doc/persephone-subset.md](doc/persephone-subset.md). Boards from the
[persephone-boards catalog](https://github.com/andriy-viyatyk/persephone-boards) that stay inside this subset run here too.

## Your first board

A board is a folder with a manifest and an `index.html`. Put it in your workspace under
`.boards/<name>/`, or in any folder listed in the `persephoneBoards.boardFolders` setting:

```
.boards/hello-board/
  board-manifest.json   { "schemaVersion": 1, "name": "Hello Board", "author": "me", "minBridgeVersion": "1.30.0", "permissions": {} }
  index.html            links board-base.css first; inline <style> and <script> are fine
  board-base.css        Persephone's shared base styles (copied by Create Board and by the agent's boards.create)
  icon.svg              optional; use a fixed mid-grey such as #808080 (shown as an image, so currentColor is black)
```

Boards are single documents with no network access unless you grant `network` (see Network). Style them with the Persephone
`--p-*` variables (`var(--p-bg)`, `var(--p-text)`, `var(--p-accent)`, `var(--p-border)`, `var(--p-space-md)`, ...) and link
`board-base.css`, which sets the page background, text colour, a monospace font, themed scrollbars and checkboxes, and offers
opt-in `.p-toolbar`, `.p-btn`, `.p-input` classes. Never hardcode a colour or use the VS Code theme variables in a board.

```js
const count = (await persephone.storage.get('count')) ?? 0;     // saved per board, survives reloads
persephone.onThemeChange((theme) => { /* theme.isDark, theme.id; styling follows --p-* by itself */ });
```

The members you will use most (the complete reference is `guides["boards-api"]`):

| Member | Meaning |
|---|---|
| `persephone.version`, `.view`, `.locale.code` | Bridge version (`1.67.0`), `"main"`, UI language |
| `persephone.storage.get/set/delete/keys` | Persisted per-board JSON storage (survives closing and reloads) |
| `persephone.getTheme()`, `.onThemeChange(cb)` | `{ id, isDark, vars, graph }`; the callback runs now and on every change |
| `persephone.settings.get(id)`, `.onChange(cb)` | The board's own settings; see Board settings |
| `persephone.var.get/set/delete/keys` | Secrets kept in the OS secret store, outside the board folder |
| `persephone.notify`, `.clipboard.writeText` | A notification and the clipboard |
| `persephone.getFilePath()`, `.host.*` | The edited file and, for a content-host board, its text (see Boards as file editors) |
| `persephone.readFile/writeFile/listFolder/watch/...` | Files; see Files |
| `persephone.execute`, `.executeNode`, `.getJobs` | Programs and Node scripts; see Running programs |
| `persephone.fetch` | Network requests through the host; see Network |
| `persephone.aiVision.expose(root)` | Lets the agent read a model of the board |

Set `minBridgeVersion` to the highest version of the members you use (`1.30.0` is the floor; the guide has the table).

See `samples/workspace/.boards/hello-board/` for a working example; open `samples/workspace`
in the Extension Development Host (F5) to try it.

## Boards as file editors

A board that lists `fileMasks` in its manifest can edit matching files. `"editorKind": "content-host"` makes it the editor of
the document text:

```json
{ "schemaVersion": 1, "name": "Todo Board", "author": "me", "minBridgeVersion": "1.30.0", "permissions": {},
  "fileMasks": ["*.todo"], "editorPriority": 10, "editorName": "Todo list", "editorKind": "content-host" }
```

- **Open With... → Persephone Board** opens a file in the best matching board (highest
  `editorPriority`; a tie asks which board). VS Code keeps the file as a normal text document, so
  dirty state, Ctrl+S, undo/redo and hot exit work as usual.
- A content-host board reads and edits the text with `persephone.host`: `await getContent()` (once, in a `try`: it rejects when the
  page is not an editor), `setContent(text)` (synchronous, one undoable edit), `save()`, `getLanguage()` and
  `onContentChange((content, language) => ...)`, which is not called for the board's own writes. The text is raw (CRLF is kept);
  there is no dirty marker and no `setModified`: persist on change. `await persephone.getFilePath()` is the file path.
- **Persephone Boards: Use Board as Default Editor...** (also on a board's context menu in the Boards
  view) makes a board the default editor for one of its masks, in user or workspace settings.
  **Stop Using Board as Default Editor...** undoes it.

`samples/workspace/.boards/todo-board/` edits `samples/workspace/shopping.todo`.

This repository's own **Tasks board** (`.boards/tasks-board/`) is a worked example of the file API and `host` together: it is
the editor for `doc/active-work.md`, reads the YAML frontmatter of `doc/tasks` and `doc/epics`, and shows a sortable,
filterable grid that updates when a task document changes on disk. It uses `"fileSystem": "full"`, so after the trust prompt it reads the task
documents next to the opened `active-work.md` without asking again. Opened as a plain tab (no file), it asks once for the
repository folder. Make it the default for `active-work.md` with **Persephone Boards: Use Board as Default Editor...**; **Stop Using Board
as Default Editor...** undoes it.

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
- A board in a view has no hosted document (`persephone.host` is unavailable there), so boards that need a file should also
  work without it. Everything else is as in a tab, with the same permissions and the same trust prompt. A view that is not in
  a focused window when it needs the prompt shows a notification with **Review...** instead.
- Views can be dragged anywhere VS Code allows. A board in the bottom panel is wide and short: make its layout compact
  and scrollable.

## Permissions

A board gets no permissions unless its manifest asks for them, and what it asks for beyond the basics is only available after
you allow it. Declare `minBridgeVersion` (at least `1.30.0`) next to an object `permissions`:

```json
"minBridgeVersion": "1.41.0",
"permissions": { "fileSystem": "board", "execute": true }
```

- `fileSystem`: `false` (default), `"board"` (read and write files in the board's own folder, files you pick in its dialogs, and
  folders you let it remember) or `"full"` (read and write any file you can access).
- `execute`: `true` allows running programs and scripts, including shell commands.
- `network`: `false` (default), `"internet"` (public internet addresses only) or `"full"` (any address, including this
  computer and your local network). See Network.
- `openExternal`: `true` allows opening links and files in your browser or another app.
- `appScripting`: `true` allows `persephone.call(path, options?)`, which runs this extension's agent tree from the board: VS Code commands,
  settings, terminals and tasks. That is full control of VS Code, as strong as `execute`: grant it only to boards you trust, and never ask
  for it in a board that opens untrusted documents. A board cannot script other boards, the test window or this extension's own settings
  through it. The paths are specific to VS Code (see `guides["boards-api"]`); `samples/workspace/.boards/app-call-board` shows it.

The gate is not a feature flag: the members always exist, and a call without the permission fails with a
`permission-denied: "<flag>" ...` message (file and `fetch` promises reject, an `execute` handle fires its `error` event). A
board shows that message.

Asking for anything privileged shows a modal prompt, before the board loads, with the board name, its source folder and each
permission in plain words. **Allow** is remembered per board folder and request (a manifest that asks for something different
asks again); **Deny** or dismissing the prompt opens the board without the permission, for this session only. After a window
reload granted boards ask nothing; restored board tabs that were never allowed show a notification with a **Review...**
action instead of a prompt.

Boards from the workspace `.boards` folder are limited in Restricted Mode (untrusted workspace): they get
no extra permissions and no prompt until you trust the workspace. Boards from your own board folders are
not affected. **Persephone Boards: Reset Board Permissions...** forgets one board or all (also the folders and files it
remembered); the board's tooltip in the Boards view shows what it was granted, asks for or was denied. The grant is tied to
the manifest, not to the board's code: edits to a granted board's files keep its grant.

The prompt words `network` as "Load data from the internet (not from this computer or your local network)" for
`"internet"` and "Connect to any network address, including this computer and your local network" for `"full"`.

## Board settings

A board can declare settings that you edit on the Board Settings page, without any permission. Declare them in the
manifest (settings need `author` and `name`):

```json
"settings": [
  { "id": "lines", "type": "enum", "default": "12", "options": ["6", "12", "24"], "label": "Ticker lines",
    "description": "How many lines the script prints." },
  { "id": "verbose", "type": "boolean", "default": false },
  { "id": "repo", "type": "string", "default": "microsoft/vscode", "format": "folderPath" }
]
```

| Field | Meaning |
|---|---|
| `id` | Required. Letters, digits, `.`, `_`, `-`; 1-64 characters; starts with a letter or digit |
| `type` | Required: `boolean`, `string`, `number` or `enum` |
| `default` | Required, of that type (an `enum` default is one of its options). A `number` must be finite; a string at most 4096 characters |
| `label` | Shown on the page; falls back to the `id` |
| `description` | Optional help text |
| `options` | `enum` (strings) and `multiselect` only; shown as a dropdown or a checklist. On other types it is ignored with a warning |
| `format` | Optional: `folderPath`, `multiline` (needs `minBridgeVersion` 1.42.0) or `multiselect` (a `string`; the value is the selected ids joined by `,`; 1.43.0) |

A `secret` setting does not exist: keep secrets with `persephone.var`. Rules: at most 50 settings and 100 options per setting.
An invalid entry is dropped with a warning in the manifest issues; the board still loads. Values are kept per board and user, not
in the manifest. A setting you never changed follows the declared default, so a new default reaches you.

A board reads its settings; only you change them, on the Board Settings page:

| Member | Meaning |
|---|---|
| `await persephone.settings.get(id)` | The current value (an `enum` is a string; parse numbers in the board) |
| `persephone.settings.onChange(cb)` | `cb({ id, value })` once per changed id; no replay; returns an unsubscribe function |

```js
const lines = Number(await persephone.settings.get('lines')) || 12;
persephone.settings.onChange(({ id, value }) => { if (id === 'lines') update(Number(value)); });
```

**Board Settings page.** It shows the board's details, a form for its settings, and its permissions with **Revoke** and
**Ask again**. Open it with **Board Settings...** on a board's context menu in the Boards view, in a slot view's title menu, or
from the palette. A board cannot open it: its text says "Change this on the Board Settings page". **Revoke** reloads an open
board without the permission; **Ask again** prompts again, also after a deny. In Restricted Mode the permission buttons are
disabled.

## Files

The file API follows the board's `fileSystem` permission: `readFile(path, { encoding? })` (a string, `"base64"` or `"binary"`
for a `Uint8Array`), `writeFile(path, data)` (creates parent folders), `trashFile(path)`, `listFolder(path, { recursive?, masks?,
limit?, cursor? })` (paged: follow `nextCursor`; `masks` match the file name), `watch(path, callback, { recursive? })` (returns a
disposer), `getFileAccess(path)` (`{ read, write }`, never prompts), `openFileDialog`, `saveFileDialog`, `openFolderDialog` (each
answers a path array, or `undefined` when cancelled), `rememberFolder(path)`, `rememberFile(path)` and `openRawLink(href)`.

- **Paths.** A relative path resolves against the board folder; an absolute path is used as given. The target is resolved
  through links first, so a link out of the allowed area is judged by its destination.
- **Scope.** `"full"` allows everything you can access. `"board"` allows the board folder, files and folders the board picked in
  a dialog during this session, and folders or files you let it remember. A remembered folder is read and list only, a remembered
  file is read and write for that file. A board that hosts a document may read and watch exactly that file even with
  `fileSystem: false`.
- **Errors.** `error.code` is `ENOENT` for a missing file, `EISDIR`, `permission-denied` outside the scope, and for `listFolder` /
  `watch`: `not-found`, `not-directory`, `invalid-argument`, `too-many-watches`, `cursor-expired`.
- **Limits.** 64 MiB per file; `.git` is the only protected write target; at most 64 watches per board; watch batches merge per
  path (`deleted` then `created` becomes `changed`) and carry `rescan: true` after an overflow, `ended` when the watch is over;
  watch events come from the disk watcher, so unsaved editor buffers are invisible.
- **Opening.** `openRawLink` opens a file path in an editor, an `http(s)` link in VS Code's Simple Browser (or your browser with
  `openExternal`), and other schemes only with `openExternal`. `<a href>` clicks are routed the same way. `openContent` shows
  text in a new document (the Markdown preview for `md-view`).

`samples/workspace/.boards/fs-probe/` is a diagnostic board for the scope checks (and a manual group for dialogs and remembered
folders).

## Running programs

A board with `"execute": true` that you granted can run programs and Node scripts. **It can run anything your
account can: grant it only to boards you trust** (the prompt says so; in Restricted Mode workspace boards do not get it).

```js
const job = persephone.execute('git --version', { name: 'git version' });   // one command line, run through the default shell
job.on('stdout', (chunk) => append(decoder.decode(chunk, { stream: true })));   // chunk is a Uint8Array
job.on('exit', ({ code, signal }) => done(code));
job.on('error', ({ message }) => show(message));          // spawn failures and permission-denied end up here
// A script bundled with the board, run on VS Code's own Node (no Node install needed):
const ticker = persephone.executeNode('scripts/ticker.js', ['--lines', '12']);
```

- **Options.** `execute(commandLine, { cwd?, env?, shell?, name? })`; `executeNode(script, args?, options?)` takes a script path
  relative to the board folder or absolute. The handle: `on("stdout" | "stderr", cb)`, `on("exit", cb)`, `on("error", cb)`,
  `getText()` (buffered), `write(data)`, `endStdin()`, `kill()`. `getJobs()` lists the live jobs.
- **Environment.** Your VS Code environment minus `VSCODE_*` and `ELECTRON_*`, plus `env`; `PERSEPHONE_BOARD_DATA` points to a
  per-board data folder. Secrets in your environment reach the program, as in a terminal.
- **Limits.** 8 live jobs per board (32 in VS Code); 64 MiB per stream in buffered mode (`getText`: the job is killed and the
  handle fires `error`); a streamed output has no cap and the host pauses the child when the page falls behind. There is no
  timeout.
- **Lifetime.** `kill()` ends the whole process tree. Closing the tab, reloading the page, revoking the grant and shutting
  VS Code down kill everything the board started. A killed process reports a non-zero `code` (check your own `cancelled` flag
  first, as the sample does).
- **Log.** The "Persephone Boards" output channel shows a start line (board name, command line, working folder, env variable
  names) and an exit line per job. Arguments after secret-looking flags and `Bearer ...` are replaced with `***`: a best
  effort. Env values and input are never logged.
- `executeNode` runs on VS Code's Node (`process.versions.node`); a board that needs `node:sqlite` is Persephone-first.

## Network

A board without `network` has no network access at all. With the permission, the extension host makes the requests, so
there is no CORS. **Grant `network` only to boards you trust.**

```json
"permissions": { "network": "internet" }
```

| Mode | `img-src`, `media-src`, `font-src` | Page `fetch`, XHR, WebSocket | Addresses for `persephone.fetch` |
|---|---|---|---|
| none | board only | blocked | refused |
| `"internet"` | board only (`data:`, `blob:`) | blocked | public only; loopback, private, link-local and similar addresses are refused |
| `"full"` | board only | blocked | any |

The page's own `fetch` is blocked by the Content-Security-Policy in both hosts, and remote images, scripts, styles and fonts do
not load. Read remote data with `persephone.fetch` and show a remote image through a `blob:` URL:

```js
const response = await persephone.fetch('https://api.github.com/repos/microsoft/vscode', { headers: { accept: 'application/json' }, timeout: 15000 });
const data = await response.json();                                   // a real Response: ok, status, headers.get(), json(), text(), blob()
const avatar = URL.createObjectURL(await (await persephone.fetch(data.owner.avatar_url)).blob());
```

- **Errors.** A refused address or a missing grant is a plain `Error` whose message starts `permission-denied: "network"`; a
  timeout or connection failure is a plain `Error` too. Aborting the `signal` rejects with an `AbortError`.
- **Limits.** Methods `GET HEAD POST PUT PATCH DELETE OPTIONS`; request body up to 1 MiB, response up to 16 MiB; `timeout` 30 s by
  default and 120 s at most (spans all redirects); `maxRedirects` up to 5; 6 requests in flight per board. Only `http:` and
  `https:`; no credentials in the URL. The headers `host`, `content-length`, `cookie`, `origin`, `accept-encoding` and `sec-*` are
  refused; `Authorization` and custom headers pass, and `Authorization` is dropped on a redirect to another origin. `set-cookie`
  is never visible. The default `User-Agent` is `PersephoneBoards/<version>`. `tor`, `proxy` and `rejectUnauthorized: false` are
  rejected with a `TypeError`.
- **Log.** The "Persephone Boards" output channel shows host and path of each request, never the query or header values.

Stated limits:

- Proxy settings (VS Code's and the system's) are not used yet. Behind a corporate proxy `persephone.fetch` fails with a
  connection error that mentions the proxy.
- A name that your hosts file or VPN maps to a private address is refused under `"internet"`; use `"full"` for it.
- IPv6 transition forms are refused conservatively, so a NAT64-only network fails under `"internet"`.

A complete example: `samples/workspace/.boards/network-board/` (public GitHub repository data, an avatar through a `blob:` URL,
an optional token kept with `persephone.var`, and a probe that shows what the permission allows).

## Dev-tool boards

A board that runs scripts or shell commands (a build button, a test runner, a log tail) asks for `execute` and
uses `persephone.execute` / `executeNode`; the reference is the section above. The sample is configurable through board settings
and can sit in a sidebar view.

```json
"permissions": { "execute": true }
```

The user is asked once per board and requested permissions ("Run programs and scripts on this computer"); **Persephone Boards:
Reset Board Permissions...** makes it ask again. Without the grant the first run shows the `error` event text
(`permission-denied: "execute" ...`); the board does not need a "needs permission" panel. A board with `execute` can run anything
your account can: grant it only to boards you trust.

A complete example: `samples/workspace/.boards/dev-tool-board/` (streaming, Cancel, exit code, enum settings, the denial text).

## Moving a board to Persephone

Copy the board folder (with `board-base.css`) into a Persephone board location, open it and trust it: the same files run
unchanged. What differs is in the host, not in the board: the trust prompt and dialogs look like Persephone's, `var.show()`
opens Persephone's variable editor, `executeNode` runs on Persephone's Node, `getTheme().id` is a Persephone theme id, and the
VS Code limits (file size, job counts, fetch caps, notification flood cap) do not apply. A board stays portable as long as it
sticks to the rules in `guides["boards"]`: relative URLs, no remote resources, no Web Workers or frames, no
`alert`/`confirm`/`prompt`, `--p-*` styling, `?.` for members on the absent list, and a `minBridgeVersion` that matches the members
it uses. A board that needs something Persephone-only (its browser, toolbar, capabilities) says so in its description.

## About Persephone

[Persephone](https://github.com/andriy-viyatyk/persephone) is a developer notepad where boards
started: tabbed pages, specialized editors (grids, diagrams, markdown, logs), JavaScript/TypeScript
scripting, a built-in browser, and full agent control over MCP. Its boards can do much more than
VS Code allows an extension to do. If you like boards here, try them there — the
[board catalog](https://github.com/andriy-viyatyk/persephone-boards) has ready-made ones.

## Agent control

Needs VS Code 1.106 or newer.

The extension gives AI agents one tool, built on [ai-vision](https://github.com/andriy-viyatyk/ai-vision), in two ways in:

- the VS Code chat tool `persephone_call` (VS Code chat with Copilot; reference it with `#persephone`), and
- the MCP server `persephone-vscode` (Claude Code in VS Code or in a terminal, Codex, any MCP client), where the tool
  is called `call`.

Both serve the same tree. The agent starts with the tool and no path, and discovers what it can do from there. Chat
extension tools are visible to models only when the setting `chat.extensionTools.enabled` is on (this applies to the chat
tool only).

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
  (`guides["recipes"]`, `guides["boards"]`, `guides["boards-api"]`, `guides["vision"]`)

Reads and read-only methods need no confirmation. Method calls and assignments ask you to confirm, and are refused
while the workspace is not trusted (Restricted Mode). Lines and characters are 0-based, file targets are workspace
paths, absolute paths or uris, and long lists are capped with `total` and `shown`.

### MCP server for agents outside VS Code chat

Some agents (the Claude Code extension for VS Code, Claude Code or Codex in a terminal) cannot see VS Code chat tools.
They reach the extension through an MCP server named `persephone-vscode`. Do not confuse it with the Persephone app's
own `persephone` server:

| MCP server | What it controls | Tool as Claude Code shows it |
|---|---|---|
| `persephone` | The Persephone app | `mcp__persephone__call` |
| `persephone-vscode` | This extension: one VS Code window, its boards and editor | `mcp__persephone-vscode__call` |

**Settings page.** The gear in the header of the Boards view (or **Persephone Boards: Settings** in the Command Palette) opens
the Persephone Boards Settings tab. It turns the MCP server on or off, shows whether it runs in this window and whether
Claude Code (user scope) knows it, connects an agent, and manages the extra board folders and the editor associations. It
also links to VS Code's Settings filtered to this extension.

Run **Persephone Boards: Set up MCP for Agents** from the Command Palette. It turns the setting
`persephoneBoards.mcp.enabled` on, copies a small bridge script to `~/.persephone-vscode/bin/persephone-vscode-mcp.js`,
and offers four ways to connect your agent: add it to Claude Code (user scope) in a terminal, or copy the Claude Code
command, a Codex `config.toml` snippet, or `.mcp.json` JSON. The bridge runs with `node` when it is on your PATH,
otherwise with VS Code's own runtime (`ELECTRON_RUN_AS_NODE=1`; unverified on macOS). Restart your agent session
afterwards. These steps are what the command does; client behaviour is expected, not yet tested with every client.

- **What it opens.** Nothing until you run the command. Then each VS Code window listens on `127.0.0.1` at a random port,
  protected by a random token, and writes `~/.persephone-vscode/windows/<pid>.json` (in your user profile) so
  the bridge can find it. Turning the setting off removes the file and closes the port.
- **Which window.** The bridge picks the window whose workspace folder contains the agent's working directory, then the
  folders the client reports as MCP roots, then `--workspace <folder>` or `PERSEPHONE_VSCODE_WORKSPACE` (these two
  outrank the others when given), then the only window. With several windows and no match it returns an error that lists them.
- **Confirmations.** Reads run at once. A method call or assignment shows a modal dialog in VS Code (Allow once, Allow for
  this session for low-risk board steps, Deny); no answer in 120 seconds is a deny. Calls are refused in Restricted Mode.
  Keep the window visible while an agent works.
- **Limits.** Local windows only: remote, WSL and container windows are not supported.

### Building boards with an agent

Ask the agent for a board ("a board that counts the TODO lines in the open file"). It reads `guides["boards"]` and
`guides["boards-api"]`, creates a skeleton with `boards.create` (into `.boards/<name>/`, with `board-base.css`), edits the files
with its own file tools, opens the
board and debugs it without screenshots: it reads the page's console and errors (including blocked scripts and failed
bridge calls), takes a text snapshot of the page, clicks and types by element ref, waits for text and reloads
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
