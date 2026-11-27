# Persephone Boards for VS Code

> **Status: early development.** See the [roadmap](doc/roadmap.md).

A VS Code extension that brings the board idea from [Persephone](https://github.com/andriy-viyatyk/persephone)
to VS Code, and lets an AI agent drive VS Code through one discoverable MCP tool.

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

Boards are single documents with no network access; style them with the `--vscode-*` theme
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

The `document` members exist only when the board is opened as a file editor, never in a board tab.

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

## Dev-tool boards

A board that runs scripts or shell commands (a build button, a test runner, a log tail) asks for `execute` and
uses `boardApi.execute`; the full reference is the section above.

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

A complete example: `samples/workspace/.boards/dev-tool-board/` (streaming, Cancel, exit code, no-permission state).
`samples/workspace/.boards/fs-probe/` is a diagnostic board for the file API scope checks.

## About Persephone

[Persephone](https://github.com/andriy-viyatyk/persephone) is a developer notepad where boards
started: tabbed pages, specialized editors (grids, diagrams, markdown, logs), JavaScript/TypeScript
scripting, a built-in browser, and full agent control over MCP. Its boards can do much more than
VS Code allows an extension to do. If you like boards here, try them there — the
[board catalog](https://github.com/andriy-viyatyk/persephone-boards) has ready-made ones.

## Agent control

The extension runs a local MCP server with a single `call` tool built on
[ai-vision](https://github.com/andriy-viyatyk/ai-vision). An agent starts with `call` and no path,
and discovers what it can do from there: run VS Code commands, change settings, open and arrange
editors, use terminals, read diagnostics, and create, open, inspect and debug boards.

For pixel screenshots, the agent can start a separate, isolated VS Code instance (with your
approval) and attach to it over the Chrome DevTools Protocol. Your own VS Code window is never
exposed on a debug port.

## Development

Task tracking lives in [doc/active-work.md](doc/active-work.md). Agent instructions are in
[CLAUDE.md](CLAUDE.md).

Tooling needs Node >= 22.

- `npm install` (or `npm ci` for a reproducible install)
- `F5` in VS Code opens an Extension Development Host with the extension loaded from source
- `npm test` runs the integration smoke test in a downloaded VS Code 1.101.0 (`.vscode-test/`)
- `npm run dev:start` launches an isolated dev instance with the extension loaded; see [doc/dev-instance.md](doc/dev-instance.md)
- `npm run package` builds `persephone-boards-<version>.vsix`

## License

[MIT](LICENSE)
