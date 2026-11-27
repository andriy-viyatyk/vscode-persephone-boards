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
| `boardApi.document.info()` | `{ fileName, languageId, isUntitled, isDirty, version, eol }` |
| `boardApi.document.getText()` | Whole text with `\n` line breaks |
| `boardApi.document.setText(text)` | Replaces the whole text as one undoable edit; no-op when unchanged |
| `boardApi.document.save()` | Saves the file; resolves `false` when it failed |
| `boardApi.document.onChange(cb)` / `onDirtyChange(cb)` | Changes made by others (text editor, undo/redo, reload) and dirty-state changes; return an unsubscribe function |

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
