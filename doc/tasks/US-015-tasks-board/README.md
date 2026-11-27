---
id: US-015
kind: task
title: Tasks board
status: done
epic: EPIC-003
priority: medium
dependsOn: [US-013]
created: 2026-11-27
updated: 2026-11-27
tags: [board, sample, tasks]
completed: 2026-11-27
---

# US-015: Tasks board

**Epic:** [EPIC-003](../../epics/EPIC-003.md) (its Decisions section is binding)
**Depends on:** [US-013](../US-013-fs-bridge/README.md) (`boardApi.fs`, `document.info().path`), through it US-012 (the grant)
**Data format:** the [`task-docs`](../../../.claude/skills/task-docs/SKILL.md) skill

## Goal

A real board committed in this repo, `.boards/tasks-board/`, that is the custom editor for
`doc/active-work.md`. It reads every `doc/tasks/US-*/README.md` and `doc/epics/EPIC-*.md`, parses the
YAML frontmatter and shows a sortable, filterable, searchable grid of tasks and epics with an
Active/All switch and a details pane. It updates live when a task document changes on disk. It asks
for read access only (`fileSystem: "workspace"`). It is the screenshot / demo-video board of the
project and a worked example of a board that uses `fs` and `document` together.

It also adds one small host method to the existing `fs` feature, `fs.openInEditor` (section "Host
addition"), so a task document opens in VS Code from the board.

Out of scope: editing tasks from the board (no write access), parsing the body of
`active-work.md` for membership (the frontmatter is the machine truth), any other host API
addition, a Markdown library, the dev-tool board (US-016).

## Background (verified findings)

- **Data format** (task-docs skill). Task fields: `id` (`US-###`), `kind: task`, `title`, `status`
  (`planned | ready | implementing | implemented | done | abandoned`), `epic`, `priority`
  (`high|medium|low`), `dependsOn` (`[US-###, ...]`), `notBefore`, `created`, `updated`, `completed`,
  `tags`. Epic fields: `id` (`EPIC-###`), `kind: epic`, `title`, `status` (`planned | active | done |
  abandoned`), `phase` (integer), dates, `tags`. Plain YAML only: scalars, `[a, b]` flow lists, no
  nested maps, no multi-line strings. A `title` is double-quoted when it starts with a backtick or
  contains `: ` (real example: `title: "`fs` bridge feature"` in US-013). "Keep custom fields someone
  else added": the parser keeps unknown keys.
- **Real data today** (checked): all 14 task documents and 3 epic documents start with `---` on line 1.
  `doc/tasks/completed.md` and `doc/epics/completed.md` have no frontmatter and are **not** read: a
  `done` task keeps its own `README.md` with `status: done` (CLAUDE.md: "Ask before deleting a task
  folder"), so "All" is complete from the folders alone. `doc/active-work.md` has no frontmatter
  either; it is the file the board is the editor for, not a data source.
- **Active/All semantics** (from the skill's status table): *Active* = tasks `planned`, `ready`,
  `implementing`, `implemented`; epics `planned`, `active`. *All* adds `done` and `abandoned`. A
  `planned` task with `notBefore` is **Scheduled**: shown with a "scheduled" marker and the date, and
  a due date in the past gets a "due" marker (the dashboard rule "mention any entry whose date has
  passed"). Active excludes nothing else; the dashboard's Active/Planned split is a presentation
  choice not present in the frontmatter, so the board shows the real status.
- **Board folder and manifest**: the workspace source is `<workspace>/.boards/` (`boardSources.ts`),
  so `.boards/tasks-board/` at the repo root is discovered when this repo is opened, and committed.
  Masks match the **basename** (`matchesFileMask`, `fileMask.ts`); `folderMasks` gate by folder
  (`matchesBoardMaskParts`: all masks must also match the folder, an unknown folder skips the gate).
  `isEditableMask('active-work.md')` is true (no `/`, no glob syntax other than `*`/`?`), so "Use Board
  as Default Editor..." can write a `workbench.editorAssociations` entry for it.
- **`fs` API** (final types in `src/bridge/protocol.ts`, `BoardFs`): `info()` (`scope`, `canWrite`,
  `multiRoot`, `folders`), `findFiles(pattern, {base})` -> `{files, truncated}` (board paths that feed
  straight into `readText`), `readText(path)` (strict UTF-8, BOM stripped, line breaks as stored, so
  split on `/\r?\n/`), `watch(pattern, cb, {base})` -> unsubscribe (batched, debounced 100 ms, with
  `overflow`; disk events only, unsaved buffers are invisible). `document.info().path` is the
  workspace-relative path (`doc/active-work.md`, folder-name prefix in multi-root), absent for untitled
  or outside-workspace documents. `has('fs')` is true only for an effective scope, which for
  `workspace` needs the user's grant; in Restricted Mode a workspace board gets none (EPIC-003).
- **No bridge API opens a file in VS Code today.** Checked `protocol.ts`: `document` is the board's own file
  only; `fs` reads and writes; nothing calls `showTextDocument`. A webview link click is not routed to
  the extension either. Decided (Concerns 1): this task adds `fs.openInEditor`; the details pane stays
  as a quick look.
- **Webview constraints**: CSP is `default-src 'none'`, `script-src ${cspSource} 'unsafe-inline'`,
  `style-src ... 'unsafe-inline'`, so `<script src="app.js">` next to `index.html` loads (the
  `<base>` is the board folder; `boardHtml.ts`). Theming only through `--vscode-*` (CLAUDE.md).
  `boardApi` is a global injected by the bootstrap before board scripts.
- **Tests and tooling** (read): `tsconfig.json` `rootDir: src`, `include: src`, no `allowJs`; tests are
  compiled to `out/` with `tsc -p . --outDir out` and run by `vscode-test` in VS Code 1.101 with the
  `main` launch (glob `out/test/!(fsworkspace)/**/*.test.js`, mocha `tdd`). Tests locate repo files with
  `path.resolve(__dirname, '../../..')` (`boardManifest.test.ts`). `eslint.config.mjs` lints `**/*.ts`
  with the TS rules, and `js.configs.recommended` applies to `.js` too, with no browser globals, so a
  board `.js` file under `.boards/` would fail `no-undef` on `document` unless configured.
  `.vscodeignore` has no `.boards/**`, so the folder would be packaged into the `.vsix`.
- **UX reference (behaviour only)**: the Persephone Dev Dashboard board: grid of all items parsed
  from frontmatter, per-column filters, free-text search, an Active/All switch, a details view with
  the document. Nothing of its code, CSS or `lib/` is used; this board is plain code written for this
  repo, no third-party library.

## Design

### Files (`.boards/tasks-board/`)

| File | Job |
|---|---|
| `board-manifest.json` | Name, masks, priority, permissions |
| `index.html` | Markup and CSS (`--vscode-*` only); loads the two scripts |
| `tasks-model.js` | **Pure**: frontmatter parser, normalisation, model, filters, sort, counts. No DOM, no `boardApi`. UMD footer: `module.exports` under Node/mocha, `window.TasksModel` in the page |
| `app.js` | The board: reads through `boardApi`, renders with DOM calls (`createElement` / `textContent`), events, watch |

Manifest:

```json
{
  "schemaVersion": 1,
  "name": "Tasks Board",
  "description": "Grid of tasks and epics from the YAML frontmatter of doc/tasks and doc/epics. Editor for doc/active-work.md.",
  "author": "Persephone Boards",
  "version": "0.1.0",
  "fileMasks": ["active-work.md"],
  "folderMasks": ["doc"],
  "editorPriority": 10,
  "editorName": "Tasks board",
  "permissions": { "fileSystem": "workspace" }
}
```

`editorPriority: 10` (as the todo sample) so it is offered by "Use Board as Default Editor..." and wins
"Open With... -> Persephone Board". It never becomes the default by itself: the user runs the command,
and the workspace-level association is the user's choice (Concerns 3). `folderMasks: ["doc"]` stops
the board claiming an unrelated `active-work.md` elsewhere (verify `normalizeFolderMasks` accepts a bare
folder name; folder matching is anchored at the END of the path, so `doc` matches `<ws>/doc`).
`permissions` has `fileSystem: "workspace"` only: no `fileSystemWrite`, no `execute`.

### Frontmatter parser (`tasks-model.js`, `parseFrontmatter(text)`)

Input is the whole file text (any line breaks; a leading BOM is already stripped by `fs`, strip a
`﻿` anyway). Returns `{ data, warnings, bodyStart }`:

- The block must start on **line 1** with `---` (trailing spaces allowed) and end at the next line
  that is exactly `---`. No block, or no closing `---` -> `{ data: {}, warnings: ['no frontmatter'] ...}`.
  Only the first 64 lines are scanned for the closing marker (a runaway file cannot make us parse a
  megabyte as YAML).
- Each non-blank, non-`#` line must be `key: value` with key `[A-Za-z_][\w-]*`. A line that is not
  (nested map, list item `- x`, indentation, multi-line scalar) gives a warning
  `line N: unsupported YAML` and is skipped; the rest still parses.
- Value forms: `[a, b, "c, d"]` flow list (split on commas outside quotes, items trimmed and
  unquoted; `[]` empty), double-quoted string (`\"` and `\\` unescaped, nothing else), single-quoted
  string (`''` -> `'`), plain scalar (trimmed, inline ` #` comment stripped only for plain scalars), and
  the plain scalars `true`/`false`/integers are **kept as strings** except `phase`, which the model
  converts with `Number`. Everything stays a string so dates are compared as `YYYY-MM-DD` text and no
  YAML date type quirks appear. Unterminated quote or bracket -> warning, value kept raw.
- Duplicate key: last wins, warning. Unknown keys kept in `data` and shown in the details pane.

### Model (`buildModel(docs)`)

`docs` is `[{ path, text }]` (the board's read results). Per file, `normalizeItem({ path, text })`
returns an item:

```
{ key, path, kind: 'task'|'epic'|'unknown', id, title, status, epic, priority, phase, dependsOn[],
  notBefore, created, updated, completed, tags[], extra:{...}, warnings:[...], order }
```

- `kind` from frontmatter; if missing/invalid, inferred from the path (`/tasks/` -> task, `/epics/` ->
  epic) with a warning; `id` falls back to the folder / file name prefix (`US-013`, `EPIC-003`) with a
  warning; `title` falls back to the first `# ` heading or the id. **Rows are never dropped for bad
  frontmatter**: the row shows a warning marker (a text "!" badge plus a `title` tooltip listing
  `warnings`, not colour alone). Unknown `status` -> kept, warning "unknown status", sorted last,
  counts as Active (visible rather than hidden). A `dependsOn` or `epic` pointing at an id not found
  gets a warning on that item (a link to nothing); an `id` that does not match its folder prefix gets a
  warning; a duplicate id gets a warning on both.
- Status order (sorting and grouping): tasks `implementing, implemented, ready, planned, done,
  abandoned`; epics `active, planned, done, abandoned`; unknown last. Sort of the Status column uses
  this order, not alphabet. ID sorts naturally (`US-9` before `US-10`; numeric part compared as a number),
  dates as text, priority `high, medium, low, (none)`.
- Relations: `epic` -> the epic item (`epicTitle` shown in a tooltip); per epic counts
  `{ total, byStatus }` and `done/total` for a progress cell on epic rows; `blockedBy` = `dependsOn`
  entries whose task is not `implemented`/`done` (shown as a "blocked" marker with the ids).
- `scheduled` = `status planned && notBefore`; `due` = `scheduled && notBefore <= today` (today passed
  in as a parameter `YYYY-MM-DD` for tests).

### Filters, search, sort (pure, same file)

`applyView(items, view)` with `view = { scope: 'active'|'all', kind: 'all'|'task'|'epic', status: Set,
epic: Set, priority: Set, text: string, sort: {col, dir} }`. Text search is case-insensitive over id,
title, epic id, status, tags and (after the details load) nothing else: only frontmatter, so it is
instant and needs no body reads. Words are ANDed. Empty selection in a facet means "no filter".
Facet option lists (statuses, epics, priorities) come from the current data with counts, computed over the
items that pass the *other* filters.

### UI (`index.html` + `app.js`)

Typical editor width 900-1400 px, height 600-900 px; the layout is a header, a toolbar, the grid and a
details pane below (stacked, since a docked side pane is cramped in half-width editors; a CSS
container query puts it beside the grid at >= 1100 px).

- **Header**: board title "Tasks", summary (`14 tasks, 3 epics - 6 active`), a "last scanned" time and a
  warning count button (`2 documents with problems`, click filters to rows with warnings). A segmented
  Active / All switch (default Active; remembered in `boardApi.state` key `view`, together with
  sort and the facet selections, restored on load, ignored if malformed).
- **Toolbar**: search input (placeholder "Search id, title, epic, tag", `/` focuses it, Esc clears),
  kind select (All / Tasks / Epics), status, epic and priority multi-selects (small `<details>`
  popovers with checkboxes, plain HTML, labelled), a "Clear filters" button shown when any filter is
  set.
- **Grid** (`<table>` with `<thead>`/`<tbody>`, real `<th scope="col">`): columns **ID, Kind, Title,
  Status, Epic, Priority, Deps, Updated**. Epic rows show a done/total bar in the Epic column instead of
  an epic id. Status is a coloured chip using `--vscode-charts-*` / `--vscode-badge-*` /
  `--vscode-testing-icon-*` variables **plus the status word** (never colour alone). Header click sorts
  (second click reverses; `aria-sort` set); the default sort is status order then updated descending,
  with epics before their tasks when grouped (a "Group by epic" toggle: epic header rows with the
  tasks beneath, default off). Warning rows get a leading "!" badge. Row count under the grid: `Showing
  9 of 17`.
- **Keyboard**: the table body is one tab stop (roving `tabindex`); Up/Down/Home/End move the selected
  row, Enter opens the document beside (`fs.openInEditor`), Space shows details, `/` search, `a` toggles Active/All, Esc closes details. Double-click on a row also opens the document beside; single click selects and shows
  details. Header
  buttons and the filter controls are ordinary focusable elements; visible `:focus-visible` outline from
  `--vscode-focusBorder`. Selected row uses `--vscode-list-activeSelectionBackground` and the hover
  `--vscode-list-hoverBackground`.
- **Details pane** (below / beside): selected item's id, title, status chip, a two-column table of all
  frontmatter fields including unknown ones, its path as selectable text, a dependency list (ids that
  are clickable to jump to that row), the epic link (jumps to the epic row), the warnings, then the
  **document body** read with `fs.readText` and shown by the safe renderer below. For an epic, the task
  list of that epic (ids, titles, statuses; each jumps to its row). An **Open** button (and Ctrl/Cmd+Enter) opens the document beside; hidden when
  `boardApi.fs.openInEditor` is absent (feature detection); an open failure shows its error code next to
  the button. A "Close" button.
- **Safe body renderer** (`renderMarkdown(text, container)` in `app.js`, ~70 lines, builds nodes with
  `createElement` and `textContent` only; **no `innerHTML`/`insertAdjacentHTML`/`outerHTML` anywhere in
  the board**, enforced by a unit test that greps the two scripts): ATX headings `#`..`####`, fenced code
  blocks, bullet and numbered list items (flat), blockquote lines, tables as preformatted text, blank-line
  paragraphs, inline `` `code` `` spans; everything else (links, bold, HTML) stays literal text. Links
  are not clickable (text only: navigation inside the webview is not wanted and there is no open
  API). The body is capped at 200 000 characters in the pane with "(truncated)".
- **Dashboard tab**: a second view next to the grid, "Dashboard", showing the text of `active-work.md`
  itself from `boardApi.document.getText()` through the same renderer, kept current by
  `document.onChange` (so edits made in a text editor tab of the same file show up) and with an
  unsaved-changes marker from `onDirtyChange`. Read-only. Rationale in Concerns 2.
- **Empty and error states** (each a clear, themed message in the page, never a blank screen or an
  exception): see "Failure behaviour".
- **Live updates**: after the first scan, `fs.watch('{tasks/*/README.md,epics/*.md}', rescan, { base })`.
  The host already debounces; the board additionally coalesces: a rescan in progress sets a "again"
  flag and runs once more when done. `overflow` or any change -> a **full rescan** (cheap: ~30 small
  files, read with concurrency 6; no per-path bookkeeping, also sidesteps path-case differences on
  Windows). The selected item and scroll position survive a rescan (selection by id, not row index).
  A small "updated" flash is not used (motion); the "last scanned" time changes instead.

### Host addition: `fs.openInEditor` (Decided by supervisor 2026-11-27)

`boardApi.fs.openInEditor(path, { beside?: boolean, preview?: boolean }): Promise<void>`: opens a file
of the board's scope in a normal VS Code text editor. Same feature (`fs`), no new feature name, bridge
version stays `0.3.0`. Wire method `fs.openInEditor`, `requires: 'fs.read'`. Host behaviour: resolve `path`
with the US-013 `PathGuard` in **read** mode (same normalisation, scope, `realpath` containment,
non-`file:` refusal), require an existing **file** (missing -> `not-found`, folder -> `wrong-type`), then
`vscode.window.showTextDocument(uri, { preview: preview ?? false, viewColumn: beside ? ViewColumn.Beside :
ViewColumn.Active })` on the resolved URI. No content crosses the bridge. Errors map through `mapFsError`
(no absolute path in messages). The board uses `beside: true`.

- [x] `src/bridge/protocol.ts`: `BoardFs.openInEditor` and `BoardFsOpenOptions` with JSDoc.
- [x] `src/bridge/fsMethods.ts`: `fs.openInEditor` in `createFsMethods` (`requires: 'fs.read'`),
      `openInEditor` in `BoardFsPort`, validation (`path` string; `beside`/`preview` boolean or absent).
- [x] `src/fs/boardFs.ts`, or a small `src/fs/editorOpener.ts` if that keeps one job per module: guard
      resolve, file check, `showTextDocument` through an injected `show(uri, options)` function so unit
      tests need no UI.
- [x] `src/webview/boardApi.ts`: `createFs` gains `openInEditor` (request `fs.openInEditor`, resolves
      `undefined`).
- [x] Tests: `src/test/bridge/fsMethods.test.ts` (validation, `requires`, port call shape),
      `src/test/webview/boardApi.test.ts` (request shape), an opener/`boardFs` test with a fake `show`
      (missing, folder, `..`, link out, beside/preview mapping, a `findFiles` result accepted) and one real
      `showTextDocument` integration check that the active editor is the file.
- [x] `README.md`: `boardApi.fs.openInEditor` row in the `boardApi` table.

### Locating the data (`app.js` bootstrap)

1. `!boardApi.has('fs')` -> message page: "This board needs read access to the workspace. Allow it in
   the permission prompt, or run **Persephone Boards: Reset Board Permissions...** and reopen. In
   Restricted Mode (untrusted workspace) workspace boards get no file access: trust the workspace."
2. `fs.info()`: `scope === 'board'` cannot happen for this manifest, but guard: message. `multiRoot`
   is handled by the path (step 3), no special case.
3. `base`: with `has('document')`, `info().path` (e.g. `doc/active-work.md`, `app/doc/active-work.md`)
   minus the file name. No path (untitled, outside the workspace) -> message "Open the file
   `doc/active-work.md` of a workspace folder with Open With... -> Persephone Board". Without `document`
   (board opened as a tab from the Boards view): single-root workspace (`info().folders.length === 1`,
   `!multiRoot`) -> base `doc`; otherwise the same message. (Concerns 4.)
4. `findFiles('tasks/*/README.md', { base })` and `findFiles('epics/*.md', { base })`; `truncated` ->
   a banner "more than N files; list is incomplete" (cannot happen at 1000 but handled). `base` that
   does not exist: `findFiles` returns nothing or rejects `not-found` -> message "no doc/tasks
   folder found next to <path>".
5. Read each file; one read failing (`not-text`, `limit-exceeded`, `io-error`, deleted between find and
   read) -> a row from the path alone with a warning containing the error **code** and message
   (fixed messages, no absolute path by US-013 design). The scan promise never rejects: every board
   call is wrapped; a top-level `catch` renders "Could not read the task documents: <code>".
6. The code paths for a bridge call that rejects with `BoardBridgeError` use `error.code` and
   `error.message` only through `textContent`.

### Failure behaviour summary

| Situation | Result |
|---|---|
| No `fs` | Message with the three remedies above |
| No document path / base not found | Message naming what to open |
| No frontmatter / unclosed block | Row stays; warning "no frontmatter"; kind and id inferred from path |
| Unsupported YAML line | Warning on the row; other fields still parsed |
| Unknown status / kind | Row stays; warning; status sorts last; counted Active |
| Missing `epic` / `dependsOn` target | Warning on that row |
| File unreadable | Row from path with the error code as warning |
| Zero task documents | Empty-state text, not an empty table |
| Active filter hides everything | "No active items. Switch to All" with the switch focusable |
| Watcher creation fails (`limit-exceeded`, etc.) | Board works; "live updates unavailable" in the header; manual "Rescan" button |
| `state` get/set fails | Ignored (view not remembered) |

A manual **Rescan** button is always present (also useful in Restricted workflows and when the
watcher misses an event under `files.watcherExclude`).

## Testing plan

The board's pure logic lives in `tasks-model.js` so it can be unit-tested without a browser:

- The file is UMD-style: `if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.TasksModel = api;`. `index.html` loads it with `<script src="tasks-model.js">` before
  `app.js`.
- `src/test/board/tasksBoardModel.test.ts` loads it with `require(path.join(REPO_ROOT, '.boards',
  'tasks-board', 'tasks-model.js'))`, `REPO_ROOT = path.resolve(__dirname, '../../..')` (the same
  idiom as `boardManifest.test.ts`), typed through a small local interface (no `allowJs`, no changes to
  `tsconfig.json`). It runs in the existing `main` mocha launch (glob
  `out/test/!(fsworkspace)/**`), so `npm test` covers it with no config change. A `.js` file is not
  compiled by `tsc`, and it is not in `out/`; reading it straight from the repo root is the point.
- Cases: parser (every value form, quoted title with `: ` and backticks, escapes, `[]`, flow list with
  a quoted comma, CRLF input, BOM, no frontmatter, unclosed block, unsupported lines, duplicates,
  inline comment, unknown keys kept); `normalizeItem` fallbacks; status order and natural ID sort;
  Active vs All per status (all six task and four epic statuses); scheduled/due with an injected
  `today`; epic counts; dangling `epic`/`dependsOn`; duplicate id; `applyView` facets, text AND search,
  empty selections, facet counts; `renderMarkdown` is not unit-tested (DOM), see below.
- **Real-data test**: reads `doc/tasks/US-*/README.md` and `doc/epics/EPIC-*.md` of this repo with
  `fs` and asserts `buildModel` yields **zero warnings** and that every task's `epic` resolves and each
  `title` equals its H1 text after `US-###: `. This is the guard that keeps the task-docs format and the
  board in agreement (a future document that breaks the format fails `npm test`).
- **Source guard test**: asserts neither `app.js` nor `tasks-model.js` contains `innerHTML`,
  `insertAdjacentHTML`, `outerHTML`, `document.write`, `eval(` or `new Function` (the XSS rule is
  structural).
- **Manifest test**: `parseBoardManifest` (the module in `src/board/`, real API checked at
  implementation time) on the board's `board-manifest.json`: no issues, `fileMasks` claims
  `active-work.md` in folder `doc`, not `other/active-work.md`'s sibling `notes.md`, permissions
  `fileSystem: "workspace"` and no write/execute.
- The DOM layer (`app.js`) is verified by the main session in the isolated test instance (CDP):
  grid renders from this repo's `doc/`, filters/search/sort, Active/All, details, live update by
  changing a task's `status` on disk, the no-`fs` message (reset permissions / deny), narrow width
  (600 px) and typical width (1200 px) screenshots, console clean. Not an automated test: boards
  have no DOM test harness here and adding jsdom is not worth it for a sample.

## Implementation plan

Order: model and tests first (pure, quick), then the page, then repo plumbing, then verification.
US-013 must have landed (`fs` in `protocol.ts`, `document.info().path`).

### 1. Pure model
- [x] `.boards/tasks-board/tasks-model.js`: `parseFrontmatter`, `normalizeItem`, `buildModel`,
      `compareItems`/status order/natural ID, `isActive`, scheduled/due, `applyView`, facet counts,
      UMD export. ES2019-safe syntax (no build step; VS Code's Chromium is far newer, kept plain for
      readability).
- [x] `src/test/board/tasksBoardModel.test.ts`: all cases of "Testing plan" (parser, model, view,
      real data, source guard, manifest).
- [x] (inline in the test instead of fixture files, see Notes) `test-fixtures/tasks-board/` : a few small `.md` samples for the odd-frontmatter cases (CRLF,
      BOM written with explicit bytes in the test instead if a fixture file would be normalised by git).

### 2. Board page
- [x] `.boards/tasks-board/board-manifest.json` (as above) and an `icon.svg` (like the other samples:
      `currentColor`, no hardcoded colours).
- [x] `.boards/tasks-board/index.html`: structure, CSS with `--vscode-*` variables only (no hex, no
      `rgb(`, checked by the source guard test as well), landmarks (`header`, `main`, table caption
      for screen readers), `lang`, labels on every control, `prefers-reduced-motion` respected (no
      animation is planned).
- [x] `.boards/tasks-board/app.js`: bootstrap and failure states, scan, render, sort/filter wiring,
      keyboard, details pane, `renderMarkdown`, Dashboard tab, watch with coalescing, `state` persistence,
      theme (nothing to do: variables update by themselves; no `theme.onChange` needed).

### 3. Repo plumbing
- [x] `eslint.config.mjs`: a block for `.boards/**/*.js` (browser globals `document`, `window`,
      `boardApi`, `setTimeout`, `clearTimeout`, `console`, `requestAnimationFrame`; `module` as a
      `readonly`/`writable` global for the UMD footer; `sourceType: 'script'`), so `npm run lint`
      passes without per-line disables. If the existing `.ts`-scoped rules do not apply to `.js`
      files, only `js.configs.recommended` does: that is the intended level.
- [x] `.vscodeignore`: add `.boards/**` (the extension package must not ship the repo's own boards).
- [x] `README.md`: one short paragraph under "Boards as file editors": the Tasks board of this repo is
      a worked example (`fs` + `document`), with the path, and how to make it the default for
      `active-work.md`: **Persephone Boards: Use Board as Default Editor...** (also on the board's context
      menu in the Boards view); **Stop Using Board as Default Editor...** undoes it.
- [x] `doc/active-work.md` and EPIC-003's table: keep the US-015 entry in sync at each status change
      (at start, "Implementing"); `.claude/skills/task-docs/SKILL.md` already names the board, no edit
      needed unless a field is added.

### 4. Verification (main session, not delegated)
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass.
- [x] Isolated test instance (user-approved launch per memory): open `doc/active-work.md` with Open (see "Supervisor verification" at the end)
      With... -> Persephone Board; one trust prompt; grid lists 17+ items; screenshots at 1200 and 600
      px; console and extension host clean; edit a task `status` on disk -> grid updates without reload;
      deny the prompt -> the no-`fs` message; Reopen as Text works (`Persephone Boards: Reopen as Text`
      command exists in `package.json`).

## Concerns / Open questions

1. **Opening the task document from the board.** *Decided by supervisor 2026-11-27:* done in this task
   through `fs.openInEditor` (section "Host addition"); the details pane stays as a quick look. Double-click,
   Enter or the Open button opens the file beside.
2. **Does the board show or edit the markdown of `active-work.md`?** *Decided by supervisor 2026-11-27 (read-only Dashboard tab accepted).* Proposed: read-only
   "Dashboard" tab rendered from `document.getText()`; the file stays an ordinary text file (VS Code
   keeps the document; "Persephone Boards: Reopen as Text", or Open With... -> Text Editor, gives the
   editor; the board has a hint line saying so). Editing from the board is deliberately not offered:
   the file is agent-maintained prose with a strict structure, a grid cannot edit it faithfully, and
   `fs.writeText` would need `fileSystemWrite` (a stronger grant and a prompt line for a viewer).
   Parsing the dashboard to cross-check it against the frontmatter ("dashboard says Active, task says
   done") would be valuable but is parsing prose that the task-docs skill only describes in words;
   left out (a possible later "drift" check).
3. **Default editor for `active-work.md`.** *Decided by supervisor 2026-11-27 (priority 10, offered not forced; README says how to set the default).* With `editorPriority: 10` the board is offered, never
   forced; opening `doc/active-work.md` normally stays the text editor until the user runs "Use Board
   as Default Editor...". A committed `.vscode/settings.json` association is not added (it would hijack
   everyone's text view). Alternative: `editorPriority: 0` (only reachable through Open With). Verify at
   implementation time that a priority-0 board still appears in Open With before choosing; keeping 10
   is the recommendation because the todo sample does the same.
4. **Tab mode without `document`.** *Decided by supervisor 2026-11-27 (accepted).* A board opened from the Boards view has no `document`, so no path.
   Plan: fall back to base `doc` for a single-root workspace, message otherwise. Alternative: refuse
   tab mode with the message always (simpler, one code path). The fallback is a convenience for the
   demo video (open from the Boards view); say if you prefer the strict version.
5. **Folder structure assumption.** *Decided by supervisor 2026-11-27 (accepted).* The board assumes `doc/tasks/*/README.md` and `doc/epics/*.md`
   next to `active-work.md`, i.e. this repo's layout. It is not a generic dashboard. Making the two
   globs a manifest or `state` setting is possible later; not now (YAGNI, and the format is repo-specific
   by design).
6. **Event coverage.** `fs.watch` sees disk changes only: a task document edited but not yet saved does
   not update the grid (expected for a viewer), and `files.watcherExclude` could hide `doc/` (it does
   not by default). The Rescan button is the backstop.
7. **`.boards/` is linted and packaged.** ESLint covers `.boards/**/*.js` only through the new config
   block, and `.vscodeignore` must exclude it from the `.vsix`. Both are in the plan, since forgetting
   the second silently ships the repo's own board in the extension package.
8. **Markdown rendering is deliberately partial.** Headings, lists, code, paragraphs, inline code; no
   links, tables or emphasis. Task documents are mostly lists, tables and links, so tables show as
   preformatted text and links as plain text. Acceptable for a first version; a fuller renderer can be
   added later in the same file with the same `textContent`-only rule. No library is vendored (no
   license to check, nothing to maintain).
9. **No DOM tests.** The page is verified in the test instance, not by automated tests; the pure model
   and the real-data test carry the regression risk.
10. **Dependency on US-013 details.** The plan uses `findFiles(..., { base })`, `readText`, `watch`,
    `info().folders/multiRoot` and `document.info().path` exactly as the final `protocol.ts` types
    declare them; re-check names before implementing in case US-013 changes.

## Notes (implementation)

- Odd-frontmatter cases (CRLF, BOM, unclosed block, unsupported lines) are built inline in
  `src/test/board/tasksBoardModel.test.ts` with explicit strings; no `test-fixtures/tasks-board/` files.
- `fs.openInEditor` lives in `BoardFs` (`src/fs/boardFs.ts`, `show` injectable through `BoardFsDeps`), not a new
  module. Path-guard refusals are `permission-denied` (as for every other `fs` method), not `invalid-params`.
- `isDocumentPath` in `tasks-model.js` skips `_`-prefixed folders (`doc/tasks/_template`) and `epics/completed.md`;
  the plan's globs would otherwise have produced warning rows for both.
- Manifest permissions are read from `parseBoardManifest(...).manifest.permissions.flags`.
- `doc/tasks/_template` has `epic: EPIC-XXX`, hence the filter above.
- The `fsworkspace` integration test waits after closing editors and retries the temp-dir cleanup longer: an open
  editor on the temp tree kept `ws/doc` busy (EBUSY) on Windows.
- Verified here: `npm run typecheck`, `npm run lint`, `npm test` (main 417 passing, fsworkspace 25 passing).
  `app.js` (DOM layer) is not exercised yet: that is the isolated-instance item.

## Acceptance criteria

- [x] `.boards/tasks-board/` exists and is discovered by the extension when this repo is opened;
      its manifest claims `active-work.md` in a `doc` folder, requests `fileSystem: "workspace"` and
      nothing else, and parses without issues.
- [x] Opening `doc/active-work.md` with Open With... -> Persephone Board shows the grid after the one
      trust prompt: every task and epic document of this repo, with the statuses of their frontmatter,
      Active by default and All on the switch.
- [ ] Sorting (status order, natural ID, dates), the kind/status/epic/priority filters, the free-text — not verified at completion: sorting, filters, search and state survival not recorded in the supervisor verification
      search and "Clear filters" work, and the view survives a reload (`state`).
- [ ] Double-click, Enter or the Open button opens the selected item's document in a text editor beside — not verified at completion: only the Open button was exercised live; double-click and Enter not recorded
      the board (`fs.openInEditor`); missing, folder and out-of-scope paths are refused with the mapped
      error; the host method has unit and integration tests and a README row.
- [ ] The details pane shows all frontmatter fields (unknown ones too), dependencies, epic, warnings — not verified at completion: unknown-field display and the script/img plain-text check not recorded in the live verification
      and the document body through a renderer that never uses `innerHTML`; a task document containing
      `<script>` or `<img onerror>` text shows it as plain text.
- [x] Changing a task's `status` in its file (saved) updates the grid within about a second without a
      reload; creating and deleting a task folder adds and removes the row.
- [ ] A document with missing, unclosed or partly unsupported frontmatter, an unknown status, or a — not verified at completion: covered by model unit tests only; the visible warning row was not checked live
      dangling epic/dependency still gets a row with a visible warning; nothing throws.
- [ ] Without `fs` (permission denied, or Restricted Mode) the board shows the explanatory message and — not verified at completion: no-fs state of this board (permission denied / Restricted Mode) not checked live
      stays usable (Dashboard tab still works through `document`).
- [ ] The Dashboard tab shows `active-work.md`, follows edits made elsewhere, and shows the unsaved — not verified at completion: only rendering and link resolution were checked live; follow-edits and unsaved marker not recorded
      marker; the file is reachable as text through "Reopen as Text".
- [ ] Only `--vscode-*` colours; readable in a light and a dark theme; keyboard operation as listed, — not verified at completion: light/dark theme, keyboard operation and screenshot checks not recorded
      visible focus, status never conveyed by colour alone; looks good at about 1200 x 800 and stays
      usable at 600 px width (screenshots taken in the test instance).
- [x] Unit tests (parser, model, view, real data of this repo, manifest, source guard) pass in
      `npm test`; `npm run typecheck` and `npm run lint` are clean, `.vscodeignore` excludes
      `.boards/**`, no console errors or CSP violations in the test instance.
- [x] README mentions the board; the dashboard entry and EPIC-003's table are in sync.

## Supervisor verification (test instance, repo root as workspace, 2026-11-27)

- Open With... > Persephone Board on `doc/active-work.md`: one trust prompt listing only "Read files in the open workspace folders"; the grid shows this repo's 16 tasks and 3 epics with statuses, priorities, deps and the epic progress bar; Active / All; row click opens the details pane; Open shows the README beside; changing a task's `status` on disk rescans and updates the grid within ~1 s. No console errors.
- Round 1 findings fixed by the implementer: wrong "Reopen as Text" hint, raw inline markdown, narrow-layout wrapping. Re-checked: Dashboard renders bold/italic/code, task-list checkboxes and links; at ~650 px the Kind/Deps/Updated columns hide and nothing wraps badly.
- Round 2, fixed by the supervisor in `app.js`: the Dashboard tab was rendered before `resolveBase()`, so relative links resolved against the workspace root (`tasks/...` instead of `doc/tasks/...`, FileNotFound in the log); `startDashboard()` now runs after `resolveBase()`. Backticks inside link text are stripped. Re-checked: clicking "Permission grants and trust" opens `doc/tasks/US-012-permission-grants/README.md` beside.
