# Writing boards

## What a board is

Boards are small HTML/JS apps, typically written by an AI agent in minutes: file viewers, report
boards, dev-tool boards that run scripts or shell commands. They are:

- listed in a **Boards** panel in the Activity Bar
- opened as editor tabs, or docked as sidebar / bottom-panel views
- bound to file types, so a board can be the **default editor** for `*.drawio`, `*.jsonl`, or any
  extension you choose
- described by a `board-manifest.json`, the same shape Persephone boards use

**A board runs in Persephone unchanged.** The page API is `window.persephone`, a strict subset of Persephone's board API
(same names, signatures and error texts), and styling uses Persephone's `--p-*` theme variables, so the same folder works in
both hosts. Persephone-only members (its browser, content providers, capabilities, secondary views) are
absent here: they are `undefined`, and a board that wants one feature-detects it with `persephone.x?.()`. Persephone-only
manifest keys are parsed and ignored with a warning. The full list of members, the absent list and the VS Code differences
are in the agent guide `guides["boards-api"]` and in [doc/persephone-subset.md](../doc/persephone-subset.md). Boards from the
[persephone-boards catalog](https://github.com/andriy-viyatyk/persephone-boards) that stay inside this subset run here too.

## Your first board

A board is a folder with a manifest and an `index.html`. Put it in your workspace under
`.boards/<name>/`, in any workspace sub-folder listed in `persephoneBoards.workspaceBoards` (This Workspace), or in any
folder listed in `persephoneBoards.boardFolders` (All Workspaces); see [Board lists](#board-lists-this-workspace-and-all-workspaces):

```
.boards/hello-board/
  board-manifest.json   { "schemaVersion": 1, "name": "Hello Board", "author": "me", "minBridgeVersion": "1.30.0", "permissions": {} }
  index.html            links board-base.css first; inline <style> and <script> are fine
  board-base.css        Persephone's shared base styles (copied by the agent's boards.create)
  icon.svg              the tab and tree icon; agents always add one; use a fixed mid-grey such as #808080 (shown as an image, so currentColor is black)
```

Boards are single documents with no network access unless you grant `network` (see [Network](network.md)). Style them with the Persephone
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
| `persephone.settings.get(id)`, `.onChange(cb)` | The board's own settings; see [Board settings](board-settings.md) |
| `persephone.var.get/set/delete/keys` | Secrets kept in the OS secret store, outside the board folder |
| `persephone.notify`, `.clipboard.writeText` | A notification and the clipboard |
| `persephone.getFilePath()`, `.host.*` | The edited file and, for a content-host board, its text (see [Boards as file editors](#boards-as-file-editors)) |
| `persephone.readFile/writeFile/listFolder/watch/...` | Files; see [Files](files.md) |
| `persephone.execute`, `.executeNode`, `.getJobs` | Programs and Node scripts; see [Running programs](running-programs.md) |
| `persephone.fetch` | Network requests through the host; see [Network](network.md) |
| `persephone.aiVision.expose(root)` | Lets the agent read a model of the board |

Set `minBridgeVersion` to the highest version of the members you use (`1.30.0` is the floor; the guide has the table).

See `samples/workspace/.boards/hello-board/` for a working example; open `samples/workspace`
in the Extension Development Host (F5) to try it.

## Board lists: This Workspace and All Workspaces

Boards are used where they are; nothing is copied. Two settings say which folders hold boards. Each entry is either a board
folder (it has a `board-manifest.json`) or a folder whose direct sub-folders are boards.

| List | Setting | Entries | Stored in |
|---|---|---|---|
| **This Workspace** | `persephoneBoards.workspaceBoards` | Relative to the workspace folder, for example `tools/boards` or `.` | `.vscode/settings.json` (can be committed; in a multi-root workspace each folder has its own list) |
| **All Workspaces** | `persephoneBoards.boardFolders` | Absolute paths; `~` and `${userHome}` work | Your user settings (this machine only) |

Rules for the workspace list: an entry must stay **inside** its workspace folder. Absolute paths, `~` and `..` are ignored
with a warning in the *Persephone Boards* output, and so is an entry that resolves outside through a link, because the file is
part of the repository. Only the workspace folder's own value counts (a value in your user settings is not used). Boards from
this list are **workspace boards**, exactly like those in `.boards/`: they are limited in Restricted Mode (see
[Permissions](permissions.md)). A folder that is reachable from several lists is listed once.

To add a board you already have on disk:

- **Open its `board-manifest.json`.** VS Code asks *"<name>" is a Persephone board. Add it to VS Code?* with **Add to This
  Workspace** (only when the board is inside a workspace folder), **Add for All Workspaces** and **Don't Ask Again**. Closing
  the notification does nothing, and the question is not repeated for that folder in the same session. A board that is already
  listed (same folder, or the same `author` and `name` as a listed board) is never offered, and neither is an invalid or
  incompatible manifest.
- **Click Add Board** in the editor title bar, or run **Persephone Boards: Add Board** from the Command Palette, while that
  manifest is open. It asks which list unless only All Workspaces applies.
- **Right-click a board in the Boards view** for **Add to / Remove from This Workspace** and **Add to / Remove from All
  Workspaces**. The items depend on where the board comes from: a board in `.boards/` offers only Add to All Workspaces, and a
  board that is found through a listed parent folder (or the user board storage) offers no Remove, because there is no entry
  of its own; edit the setting in that case.

Add for All Workspaces is offered even in an untrusted workspace: the board then belongs to your own folders, and still asks
for its permissions before it gets any. Set `persephoneBoards.suggestAddingBoards` to `false` (or choose **Don't Ask Again**)
to stop the notification; the button and the command stay.

Both lists can be edited on the Persephone Boards Settings page (gear in the Boards view): **This Workspace** per workspace
folder, **All Workspaces** for your user settings.

## Boards as file editors

A board that lists `fileMasks` in its manifest can edit matching files. In the Boards view such boards are listed under
**Editors** (collapsed) in their group, apart from the **Boards** you open from the panel. `"editorKind": "content-host"` makes it
the editor of the document text:

```json
{ "schemaVersion": 1, "name": "Todo Board", "author": "me", "minBridgeVersion": "1.30.0", "permissions": {},
  "fileMasks": ["*.todo"], "editorPriority": 10, "editorName": "Todo list", "editorKind": "content-host" }
```

- **Every board with `fileMasks` becomes the default editor of those files automatically**: when the board appears, when its
  manifest changes, and for existing boards at startup. It writes only the User `workbench.editorAssociations` (never a
  repository file); `*` and `*.*` are not applied. `editorPriority` only orders boards that share a mask (the highest opens; a tie
  asks which board). **Open With... → Persephone Board** also opens a file in the best matching board. For a content-host board VS Code keeps the file as
  a normal text document, so dirty state, Ctrl+S, undo/redo and hot exit work as usual.
- The user keeps the last word: after **Reopen Editor With...** then **Configure default editor for '*.x'...** (or deleting the
  entry), the extension never sets that mask again. Turn the automatic default off with the setting `persephoneBoards.autoDefaultEditor`.
  A mapped file whose board is not available in the current window opens as text, with a message.
- **Change the default editor of a file type** (for an agent: `guides["recipes"]`): set `workbench.editorAssociations` in User
  settings, for example `"*.md": "default"` (VS Code's text editor) or another editor's id; `persephoneBoards.editor` is the board editor of content-host boards and `persephoneBoards.binaryEditor` the one of plain boards (the extension picks the right one when it writes the mapping).
- A content-host board reads and edits the text with `persephone.host`: `await getContent()` (once, in a `try`: it rejects when the
  page is not an editor), `setContent(text)` (synchronous, one undoable edit), `save()`, `getLanguage()` and
  `onContentChange((content, language) => ...)`, which is not called for the board's own writes. The text is raw (CRLF is kept);
  there is no dirty marker and no `setModified`: persist on change. `await persephone.getFilePath()` is the file path.
- **Persephone Boards: Pin Board as Default Editor...** (also on a board's context menu in the Boards view) is the explicit,
  troubleshooting version: it pins a board to one of its masks (also `*` or `*.*`), in user or workspace settings, in both
  `persephoneBoards.editorAssociations` and `workbench.editorAssociations`. **Unpin Board as Default Editor...** removes it and
  also an automatic mapping, and the extension does not set that mask again.

`samples/workspace/.boards/todo-board/` edits `samples/workspace/shopping.todo`.

### Binary files

A plain board (`editorKind` `"simple"`, the default) reads its file itself, so it can be the editor of a **binary** file type
(`.xlsx`, `.docx`, `.pptx`, `.exe`, `.ttf`, `.pfx`, ...), which VS Code's text editor refuses ("File seems to be binary"). The
extension routes by `editorKind`, with no list of extensions and no manifest key of its own:

| `editorKind` | View type | Editor | Document |
|---|---|---|---|
| `content-host` | `persephoneBoards.editor` (**Persephone Board**) | custom text editor | a text document (save, undo, hot exit) |
| `simple` | `persephoneBoards.binaryEditor` (**Persephone Board (file)**) | read-only custom editor | none: the board gets the file path |

- The board does `const path = await persephone.getFilePath()` and `await persephone.readFile(path, { encoding: "binary" })`
  (a `Uint8Array`; `"base64"` is the same bytes). With `fileSystem: false` a board can read exactly the file it was opened for
  (nothing else). The file is read whole and crosses the bridge as base64, so the 64 MiB per-file cap applies; a larger file fails
  with the bridge-limit error, which the board should show.
- There is no `host.*` (`getContent` rejects), no `setModified` and the editor is never dirty. One editor per file: opening it
  again moves the existing tab. Both editors are `option` entries in **Open With...** and **Reopen Editor With...**.
- The automatic default (and **Pin Board as Default Editor...**) write the view type that matches the board's kind;
  mappings written by earlier versions are retargeted at startup. A content-host board opened from the binary editor shows a page
  that links to the text editor.
- `samples/workspace/.boards/bytes-board/` shows the size and the first 256 bytes of `samples/workspace/sample.bytes`.
- Of the Persephone catalog boards, excel-viewer, word-viewer, powerpoint-viewer, pe-viewer, font-viewer and cert-viewer work this
  way. sqlite-viewer and pdf-viewer are not supported in VS Code (no table picker without `secondaryViews`; the pdf.js viewer
  runs in a nested frame, which the board CSP does not allow); they stay Persephone-only.

This repository's own **Tasks board** (`.boards/tasks-board/`) is a worked example of the file API and `host` together: it is
the editor for `doc/active-work.md`, reads the YAML frontmatter of `doc/tasks` and `doc/epics`, and shows a sortable,
filterable grid that updates when a task document changes on disk. It uses `"fileSystem": "full"`, so after the trust prompt it reads the task
documents next to the opened `active-work.md` without asking again. Opened as a plain tab (no file), it asks once for the
repository folder. It becomes the default for `active-work.md` automatically (**Persephone Boards: Pin Board as Default Editor...** pins it explicitly; **Unpin Board
as Default Editor...** undoes either).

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

## Moving a board to Persephone

Copy the board folder (with `board-base.css`) into a Persephone board location, open it and trust it: the same files run
unchanged. What differs is in the host, not in the board: the trust prompt and dialogs look like Persephone's, `var.show()`
opens Persephone's variable editor, `executeNode` runs on Persephone's Node, `getTheme().id` is a Persephone theme id, and the
VS Code limits (file size, job counts, fetch caps, notification flood cap) do not apply. A board stays portable as long as it
sticks to the rules in `guides["boards"]`: relative URLs, no remote resources, no Web Workers or frames, no
`alert`/`confirm`/`prompt`, `--p-*` styling, `?.` for members on the absent list, and a `minBridgeVersion` that matches the members
it uses. A board that needs something Persephone-only (its browser, secondary views, capabilities) says so in its description.

### Toolbar and footer

`persephone.toolbar` (`set`, `update`, `setText`, `onAction`), `persephone.statusBar` (`set`, `update`, `onAction`) and
`persephone.setStatusText` work with Persephone's names, validation, caps (8 controls, 8 status items) and warnings, so a board
that declares them at top level runs unchanged. The bars are drawn inside the board's own page, and only while they have something to
show: the toolbar needs a visible control or non-empty `setText()` text, the footer a non-hidden item or non-empty `setStatusText()` text.
A board that never uses them has no chrome and no layout change (the sample `chrome-board` shows every control type).

- **Layout.** Declared chrome takes the top 30px and the bottom 30px of the window, reserved with padding on `<html>`. Size the layout
  with `html, body { height: 100% }` plus flex or grid (works in both hosts). Do not use `vh` / `min-height: 100vh`,
  `position: fixed; inset: 0`, absolute positioning against the viewport, or sticky / fixed headers at `top: 0`: they collide with the bars
  here (in Persephone the board is already below its bar, so they work there). Keep `html` padding at zero, without `!important`.
- **Differences from Persephone.** The **...** button appears only while a `placement: "board-menu"` menu has items and lists only the board's
  items (no Reload, Open log or Properties); there are no Explorer, history or editor-switch buttons and no text-slot tooltip; `select` is a native
  `<select>`; the chrome is isolated from board CSS and from `querySelectorAll`; plain keys typed in the toolbar do not reach board hotkey
  handlers.
- **Versions.** The base is at the 1.30.0 floor; a text `button` / `menu` `label` and `placement: "board-menu"` need 1.35.0,
  `placement: "start"` and `input` 1.38.0, status-bar `variant: "chip"` 1.42.0, `breadcrumb` 1.49.0. Declare the highest of the features you use.
- **Agents** reach controls through the page tools by `data-name`: `board-toolbar-control-<id>`, `board-toolbar-more`, menu rows
  `board-control-<controlId>-<itemId>`, `board-status-bar-item-<id>`.

---

[Back to the README](../README.md)
