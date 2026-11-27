---
id: US-004
kind: task
title: Boards TreeView in its own Activity Bar container
status: done
epic: EPIC-001
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-004: Boards TreeView in its own Activity Bar container

## Context

**Epic:** [EPIC-001](../../epics/EPIC-001.md)

## Goal

A "Persephone Boards" Activity Bar container with one view, "Boards", listing every board `BoardRegistry`
knows about, grouped by source (Workspace / Folders / User, only non-empty groups), refreshed whenever the
registry changes. Clicking a valid board runs `persephoneBoards.openBoard` (registered by US-005). Invalid boards
show an error and cannot be opened. An empty list shows a welcome view that points to the
`persephoneBoards.boardFolders` setting and to the workspace `.boards/` folder.

## Background

- Roadmap Phase 1 / architecture table: Boards list = `TreeView` in its own Activity Bar container.
- Registry API as implemented in `src/board/` (read, not just the doc): `BoardRegistry.list()` (sorted: source
  rank, then name), `get(key)`, `refresh()`, `onDidChange` (fires only when the list really changed).
  `BoardEntry` (`src/board/boardEntry.ts`): `key`, `id`, `folder: Uri`, `source: "workspace" | "folders" | "global"`,
  `status: "ok" | "invalid"`, `name`, `manifest?: ParsedManifest` (`manifest.manifest.version`, `.description`),
  `error?`, `issues: {level: "warning", field?, message}[]`, `hasEntryHtml`, `iconUri?`.
- `src/extension.ts` already registers `persephoneBoards.refresh` (rescans, logs the count) and awaits
  `registry.refresh()` at the end of `activate`. `package.json` already declares that command (title "Refresh",
  category "Persephone Boards") and the `persephoneBoards.boardFolders` setting (machine scope).
  `engines.vscode` is `^1.101.0`; `activationEvents` is `[]`.
- Direction: VS Code boards, no Persephone compatibility; nothing in this view depends on Persephone concepts.

### Contribution points (VS Code contribution API; no network in the authoring session, so these are
from the documented API shape and the `@types/vscode` 1.101 d.ts; the first run in the test instance is the check)

- `contributes.viewsContainers.activitybar`: `[{ "id": "persephoneBoards", "title": "Persephone Boards", "icon": "media/boards-activity.svg" }]`.
  Icon: a monochrome SVG (24x24 viewBox, single fill/stroke, `currentColor`-friendly or plain black/white; VS Code
  recolours Activity Bar SVG masks).
- `contributes.views`: `{ "persephoneBoards": [{ "id": "persephoneBoards.boards", "name": "Boards" }] }`.
  View ids must be globally unique; the container id is the key in `views`.
- Activation: since VS Code 1.74 a contributed view generates an implicit `onView:<id>` activation event, and our
  `engines.vscode` is far above that, so `activationEvents` stays `[]` for the view (US-005 adds its own
  `onWebviewPanel` event). Check: opening the container in a fresh window activates the extension.
- `contributes.viewsWelcome`: `[{ "view": "persephoneBoards.boards", "contents": "...", "when"?: "..." }]`. Shown
  by VS Code whenever the view's tree has no elements; no custom context key is needed. Markdown links
  `[text](command:id?args)` work; a link alone on its line renders as a button; args are a URL-encoded JSON array.
- `contributes.menus["view/title"]`: `{ "command": "persephoneBoards.refresh", "when": "view == persephoneBoards.boards", "group": "navigation" }`;
  the command gets `"icon": "$(refresh)"` so the title-bar button has an icon.
- `TreeItem` (d.ts:12235 on): `label`, `description`, `tooltip: string | MarkdownString`, `iconPath: string | IconPath`
  (`Uri`, `ThemeIcon`, `{light, dark}`), `id`, `contextValue`, `command`, `collapsibleState`.
  `window.createTreeView(viewId, { treeDataProvider })` returns a `TreeView` with `message`, `onDidChangeVisibility`.

## Design

### Tree shape

- Roots: one group node per source that has at least one entry, in registry order (Workspace, Folders, User).
  Labels: **Workspace** (boards from `<folder>/.boards/`), **Folders** (from `persephoneBoards.boardFolders`),
  **User** (extension global storage). Group items are expanded by default, have no command, `contextValue = "boardGroup"`,
  and their description is the count.
- Children: boards of that source, in the order `list()` returns them (already sorted).
- Item rules:

| Entry | Label | Description | Icon | Tooltip | Command | `contextValue` |
|---|---|---|---|---|---|---|
| `ok`, has `index.html` | `entry.name` | `v<version>` if the manifest has one, else the folder path shortened (`~` for home, relative to the workspace folder for workspace boards) | `entry.iconUri` (svg/png) else codicon `layout` | markdown: name, description, folder path, `issues` as a list | `persephoneBoards.openBoard` with argument `entry.key` | `board.ok` |
| `ok`, no `index.html` (`hasEntryHtml` false) | `entry.name` | "no index.html" | `ThemeIcon("warning", ThemeColor("list.warningForeground"))` | as above plus "This board has no index.html" | none | `board.noEntry` |
| `invalid` | `entry.name` | "invalid" | `ThemeIcon("error", ThemeColor("list.errorForeground"))` | `entry.error` + folder path | none | `board.invalid` |

- `TreeItem.id` = `entry.key` (group: `group:<source>`), so selection and expansion survive refreshes.
- `.ico` icons may not render in a tree: use `iconUri` only for `.svg`/`.png`, otherwise the codicon fallback.
- A board with warning-level `issues` but status ok stays openable; the issues are in the tooltip.
- The click passes the **key string**, not the entry object (serialisable, and US-005's command resolves it through
  `registry.get`).

### Refresh

`BoardsTreeProvider` subscribes to `registry.onDidChange` and fires `onDidChangeTreeData` with no argument (full
refresh, the list is small). The title-bar Refresh button runs the existing `persephoneBoards.refresh`. The view is
registered **after** the first scan (`activate` already awaits `registry.refresh()`), so the welcome view does not
flash while the initial scan runs (a view without a provider shows VS Code's loading state).

### Welcome view

```
No boards found.
Add a folder whose sub-folders are boards:
[Open Boards Folders Setting](command:workbench.action.openSettings?%5B%22persephoneBoards.boardFolders%22%5D)
Or create a `.boards/<name>/` folder with a `board-manifest.json` and an `index.html` in your workspace.
[Refresh](command:persephoneBoards.refresh)
```

The settings button relies on `workbench.action.openSettings` accepting a query string argument (verify in the test
instance; fallback is the `{ query: "persephoneBoards.boardFolders" }` object form).

### Module split

- `src/views/boardTreeModel.ts` (pure, no `vscode` import): `buildBoardTree(entries, home?, workspaceRoots?)`
  returns groups and items as plain data (kind, key, label, description, state `ok|noEntry|invalid`, icon kind,
  tooltip parts, issues), including the description/path-shortening rules. Unit-testable.
- `src/views/boardsTreeProvider.ts` (one job: `TreeDataProvider<BoardTreeNode>`): maps the model to `TreeItem`s
  (ThemeIcon/Uri/MarkdownString/command), owns the change emitter, `dispose()`. Takes a narrow registry interface
  (`{ list(): readonly BoardEntry[]; onDidChange: Event<void> }`), not the class.

## Sequencing

The click command `persephoneBoards.openBoard` is registered by **US-005** (`BoardHost`). The planned order for the
single implementing agent is **US-005, US-006, then US-004**. If US-004 must land earlier, the tree item still
references the command id; clicking before US-005 shows VS Code's "command not found" notification, so
acceptance criteria for the click are checked only after US-005. Nothing else in US-004 depends on US-005/006.

## Implementation plan

All paths relative to the repo root. Prerequisites: US-001 scaffold (`package.json`, `src/extension.ts`), US-003
registry. Click behaviour needs US-005.

- [x] `media/boards-activity.svg`: monochrome Activity Bar icon (also usable as the fallback board icon source).
- [x] `package.json` `contributes`: `viewsContainers.activitybar` (`persephoneBoards`), `views`
      (`persephoneBoards.boards`), `viewsWelcome` (text above), `menus."view/title"` (Refresh), and `"icon": "$(refresh)"`
      on `persephoneBoards.refresh`.
- [x] `src/views/boardTreeModel.ts`: pure model and rules (table above).
- [x] `src/views/boardsTreeProvider.ts`: `BoardsTreeProvider implements TreeDataProvider<BoardTreeNode>, Disposable`.
- [x] `src/extension.ts`: after the first `registry.refresh()`, `window.createTreeView("persephoneBoards.boards",
      { treeDataProvider, showCollapseAll: false })`; push the provider and the view to `context.subscriptions`.
      No other change (the `persephoneBoards.refresh` command stays as is).
- [x] Unit tests (`src/test/views/boardTreeModel.test.ts`): grouping (empty groups omitted, order), description rules
      (version, home `~`, workspace-relative), the three entry states, `.ico` falls back to the codicon, tooltip lists issues and
      the error, ids stable across calls.
- [x] Integration test (`src/test/views/boardsTreeProvider.test.ts`): provider with a fake registry: `getChildren()`
      roots/children, `getTreeItem` fields (command only for `board.ok`, `command.arguments[0] === entry.key`), a fake
      `onDidChange` fires `onDidChangeTreeData`.
- [ ] Agent check in the isolated test instance (US-002): the container icon is in the Activity Bar; with a workspace — not verified at completion: only the container icon and the Workspace group were seen (US-007 Notes); welcome view, invalid row, Refresh and live manifest-edit update were not exercised
      containing `.boards/sample/` the board appears under "Workspace"; with none the welcome view shows with working
      buttons; an invalid manifest shows the error row and a tooltip; Refresh works; editing the manifest name updates the
      tree without Refresh (watcher + `onDidChange`).

## Concerns / Open questions

1. **Contribution details are unverified against live docs** (no network while writing); every point above is checked in the
   first test-instance run, notably the implicit `onView` activation, the button-style welcome link and the
   `openSettings` query argument.
2. **Welcome view vs. only-invalid list.** Only invalid entries make the tree non-empty, so the welcome text does not show
   although no board is usable. Acceptable (the error rows explain); revisit if confusing.
3. **Group nodes for a single source.** Always showing group headers costs a click level when everything comes from one
   source; chosen for clarity of where a board lives. Could flatten when only one group exists; easy to change in the model.
4. **Path display** for outside-workspace folders can be long; the description is shortened but the full path is in the tooltip.
5. **No context menu yet.** `contextValue` values are reserved for later commands (Reveal in Explorer, Reload, Use as default
   editor in Phase 2); none are contributed now.
6. **Icon format.** Only `.svg`/`.png` board icons are used; `.ico` boards show the codicon.
7. **Command argument shape** (key string) must match what US-005's `persephoneBoards.openBoard` accepts (it accepts a key).

## Acceptance criteria

- [x] An Activity Bar container "Persephone Boards" with the icon from `media/` and a "Boards" view exists; opening it activates
      the extension in a fresh window.
- [x] Boards are listed grouped by source with only non-empty groups; names, descriptions and icons follow the table.
- [x] Clicking a valid board runs `persephoneBoards.openBoard` with its key (end to end after US-005).
- [ ] Invalid and no-`index.html` boards show the error / warning icon and tooltip, and clicking them does nothing. — not verified at completion: error/warning rows were not exercised in the test instance (unit tests only)
- [ ] The tree updates when a board is added, removed or its manifest changes, and via the title-bar Refresh button. — not verified at completion: live update on manifest edit and the title-bar Refresh were not exercised in the test instance
- [ ] With no boards, the welcome view appears; its settings button opens Settings filtered to — not verified at completion: welcome view was not exercised in the test instance
      `persephoneBoards.boardFolders`; the hint mentions `.boards/`.
- [x] Unit and integration tests pass; lint/typecheck clean; `boardTreeModel.ts` imports nothing from `vscode`.
- [x] README / roadmap mention of the view stays accurate; dashboard updated by the coordinator. (dashboard: supervisor)

## Implementation progress

Implemented 2026-11-27 (102 tests passing in total after this task). Left unticked: the agent check in the isolated test instance and all acceptance boxes (the supervisor verifies them).

Notes (2026-11-27):
- Model (`src/views/boardTreeModel.ts`) has only `import type` from vscode and also owns `shortenPath` (workspace-relative `/`-separated, `~` for home, case-insensitive on win32/darwin) and `escapeMarkdown`; the provider builds the `MarkdownString` tooltip from the plain tooltip parts. The provider's path options (home, workspace roots) are injectable, as is the registry (`BoardListSource`).
- `package.json`: `viewsContainers.activitybar`, `views`, `viewsWelcome` (text per the plan), `menus."view/title"`, `$(refresh)` icon on `persephoneBoards.refresh`. `media/boards-activity.svg` was added in US-005 time (same folder as `board.svg`).
- Tree clicks pass the key string; `persephoneBoards.openBoard` (US-005, `src/host/openBoardCommand.ts`) accepts it.
- Not verified here (supervisor): implicit `onView` activation, button-style welcome link and the `openSettings` query argument, container icon, live tree update on manifest edit.

## Related

- [US-003 Board registry](../US-003-board-registry/README.md), [US-005 Board host](../US-005-board-host/README.md) (owns `persephoneBoards.openBoard`), [EPIC-001](../../epics/EPIC-001.md)
