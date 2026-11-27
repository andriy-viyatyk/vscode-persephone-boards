---
id: US-017
kind: task
title: Board views (sidebar and panel slots)
status: done
epic: EPIC-004
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [views, host, bridge]
---

# US-017: Board views (sidebar and panel slots)

**Epic:** [EPIC-004](../../epics/EPIC-004.md) (its "View slots" decision is binding)
**Blocks:** US-018 to US-021 (each touches `protocol.ts`, `boardApi.ts` and `extension.ts`; this task goes first). US-019 adds a "Board Settings" entry to the slot title menus created here; US-021 adds a sidebar sample.

## Goal

Show any board in the sidebar or the bottom panel, not only in an editor tab:

1. Five fixed **slots**: 3 `WebviewView`s in the Persephone Boards sidebar container, 2 in a new bottom-panel container. A slot is hidden while empty and shows the board's name as its title while filled.
2. Commands "Show Board in Sidebar", "Show Board in Panel" (tree context menu and command palette with a board picker) and "Remove Board from View" (the view's title menu).
3. The slot to board choice is stored per workspace and survives a window reload.
4. A board in a view runs with the same bridge, permission check, trust prompt, waiting page, live reload on grant change and process / watcher cleanup as a tab board. Host kind `view`: base features plus granted ones, no `document`.

Out of scope: a manifest placement field, settings and the Board Settings entry (US-018 / US-019), network (US-020), a sample board (US-021), moving the existing tab / editor code onto the new session class (see Concerns 9).

## Background (verified findings)

### What exists today (all verified in source, 2026-11-27)

- **`src/host/boardPanel.ts`** wraps one `vscode.WebviewPanel`. It does five jobs in one class: title + icon (`entry.name`, `boardIconFor`), `hooks.attach?.(panel, entry, { kind: 'tab' })`, `livePanels.register(entry, (mode) => this.reload(mode))`, the first-load waiting page and `loadBoardHtml` (`reload(mode)` with `nextMode` / `loadedOnce`), and dispose. Only the title / icon / `reveal()` / `create` / `adopt` parts are panel-specific.
- **`src/host/boardLoader.ts`** is already webview-agnostic: `loadBoardHtml(webview: vscode.Webview, entry, context, host)` awaits `hooks.beforeLoad` (the trust prompt), reads `index.html`, builds the document (CSP, `<base>`, `board-key` / `board-id` metas, `hooks.headFragments`). `boardWebviewOptions(entry, extensionUri)` returns `{ enableScripts, localResourceRoots: [entry.folder, dist/webview] }`. `RETAIN_CONTEXT_WHEN_HIDDEN = true`. `BoardPanelContext { extensionUri, hooks?, livePanels?, log }`. **No change needed.**
- **`src/host/boardPanelHooks.ts`**: `BoardHostContext = { kind: 'tab'; mode? } | { kind: 'editor'; document; mode? }`. `BoardPanelHooks.attach?(panel: vscode.WebviewPanel, entry, host)` is the only place the hook type names `WebviewPanel`; its implementation only needs `.webview`.
- **`src/host/boardBridgeAttach.ts`** `attachBoardBridge(panel: Pick<vscode.WebviewPanel, 'webview'>, entry, host, services, log, options)` already accepts anything with a `webview` (so a `WebviewView` fits). It branches `if (host.kind === 'tab') { ...no document }` else uses `host.document`, so a third kind would fall into the `document` branch and crash: this must become `host.kind === 'editor'`. It returns `vscode.Disposable.from(bridge, [sync,] fsDisposable, executeDisposable)`; disposing it disposes the `BoardFs` (watch registry) and the `ExecuteSession`, whose `dispose()` calls `killAll('panel closed', { silent: true })` (`src/execute/executeSession.ts:244`). Per-page cleanup (`onPageStart`: `dropWatches` + `killAll('page reload')`) is hooked to the bridge's `hello`. So **process / watcher cleanup on view disposal comes for free once the session disposes the `attach` result**; `extension.ts` also passes the shared `ProcessRegistry` whose `dispose()` kills everything on deactivation.
- **`src/bridge/bootContext.ts`**: `featuresForHost(kind: 'tab' | 'editor')` returns `[...BASE_FEATURES, 'document']` for `editor`, else `[...BASE_FEATURES]`; `boardFeatures(kind, grant)` appends granted registered features. Callers: `extension.ts:50` (boot meta, passes `host.kind`) and `boardBridgeAttach.ts:53` (`hello`). Existing tests call it with the literals `'tab'` / `'editor'`.
- **`src/host/livePanelRegistry.ts`** is generic: `register(entry, reload: (mode) => Promise<void>)`. Nothing is panel-specific except naming. `extension.ts:70` reloads `livePanels.reloadWhere(change.matches, change.reloadMode)` on permission changes. A view only has to register its reload.
- **Trust flow**: `hooks.beforeLoad` = `permissions.ensure(entry, host.mode ?? 'ask')`. Modes (`src/permissions/permissionService.ts`): `ask` (modal, a session deny is respected), `ask-again` (user-initiated), `toast`, `silent`. `BoardPanel` uses `ask-again` for a user open of a new tab, `toast` for an adopted (restored) panel; `BoardEditorProvider` uses `vscode.window.state.focused ? 'ask' : 'toast'` for a restored editor. Views follow the same rules (see Design, modes).
- **`BoardHost`** (`src/host/boardHost.ts`) tracks tab panels in `Map<entry.key, BoardPanel>` (one tab per board) and restores them with `registerWebviewPanelSerializer`. Restore resolves by `boardKey`, falling back to `boardId`, refreshing the registry first if it is empty. Views are not tracked by it and the single-tab rule does not apply to them.
- **`src/views/`** is only the Boards tree: `boardsTreeProvider.ts` (`getTreeItem` sets `item.command = openBoard` with `[node.key]` only for `node.state === 'ok'`), `boardTreeModel.ts` (`contextValue`: `board.ok`, `board.ok.editor`, `board.noEntry`, `board.invalid`; group nodes use `boardGroup`). `package.json` menus use `viewItem == board.ok.editor` today. A tree context-menu command receives the `BoardTreeNode` (an object with `key`); `openBoardCommand.ts` already accepts "a key string or an object with `key`".
- **`src/host/openBoardCommand.ts`** contains the only board quick pick (`registry.list().filter(status ok && hasEntryHtml)` -> `{ label, description: folder.fsPath, key }`). The new commands need the same pick, so extract it rather than copy it (Implementation plan, step 6).
- **`package.json`** today: one activity-bar container `persephoneBoards` with one tree view `persephoneBoards.boards`; `activationEvents` are only `onWebviewPanel:persephoneBoards.board` and `onCustomEditor:persephoneBoards.editor`; `engines.vscode ^1.101.0`; `capabilities.untrustedWorkspaces.supported = "limited"`.
- **Identity**: `BoardEntry.key` is the normalized folder path (stable across rescans, machine-specific), `BoardEntry.id` is `author/name` from the manifest or else the key (and is attacker-controlled for a workspace board, see US-012). `BoardStateStore` is keyed by `entry.id`; grants by `grantKeyFor(entry) = id|key`. A view uses the same `BoardEntry`, so state, grants and trust behave identically to a tab (nothing new keyed by view).
- **Registry changes**: `BoardRegistry.onDidChange` fires only when the list signature changes; entries are replaced by new objects on every rescan (`registry.get(key)` returns the current one). A running tab keeps the old `entry` it was opened with; views do the same for the running page.

### VS Code API (verified in `node_modules/@types/vscode/index.d.ts`, `@types/vscode` ~1.101)

- `window.registerWebviewViewProvider(viewId, provider, options?: { webviewOptions?: { retainContextWhenHidden?: boolean } })` (line 11689). Registration is per view id; there is no way to register a provider for a dynamic number of views, hence the fixed slots.
- `WebviewViewProvider.resolveWebviewView(view, context, token)`: "called when a view first becomes visible. This may happen when the view is first loaded or when the user hides and then shows a view again" (line 10285). "The provider must set the webview's `.html`". It can run **more than once per slot** with a new `WebviewView` each time.
- `WebviewView`: `viewType`, `webview`, `title?`, `description?`, `badge?`, `onDidDispose` ("Views are disposed when they are explicitly hidden by a user (right click in a view and uncheck the webview view)"), `visible`, `onDidChangeVisibility`, `show(preserveFocus?)` (lines 10172 to 10238). `show()` exists only on a resolved view.
- `WebviewViewResolveContext.state` is the webview's persisted state; unnecessary here (see Design, restore), because the slot choice lives in `workspaceState`.
- `retainContextWhenHidden` on the registration options keeps the iframe when the view is hidden; same semantics as for panels. The extension already exports `RETAIN_CONTEXT_WHEN_HIDDEN`.
- A `Webview`'s `options` are settable after creation (`webview.options = boardWebviewOptions(...)` is what `BoardPanel.adopt` and `BoardEditorProvider` already do), so a view can switch boards by re-applying options and `html`.

### Verified against VS Code behaviour that is NOT in the typings (must be checked in the test instance, task step 9)

These are not API facts I could verify offline; the plan is written so that a wrong answer costs a small fix, and each is in the supervisor checklist:

1. A container whose views are all hidden by `when` disappears (extension containers are registered with hide-if-empty). If not, the panel container is hidden some other way or an empty-state message is shown.
2. Hiding a view via its `when` key: whether `WebviewView.onDidDispose` fires, and whether `resolveWebviewView` is called again with a new view when the key turns true again, or the old resolved view is reused. The slot controller handles both (Design, slot controller).
3. The auto-generated `<viewId>.focus` command reveals (and resolves) a view that just became visible.
4. A view contributed with `"type": "webview"` and a `when` clause activates the extension when it becomes visible (implicit `onView:` activation, engine >= 1.74) but cannot activate it while its `when` key is false (see Concerns 1).
5. `view/title` menu commands on a webview view receive no useful argument (assumed none; the plan does not rely on one).

## Design

### Slot table (`src/slots/slotTable.ts`, pure)

```
type SlotArea = 'sidebar' | 'panel';
interface SlotDefinition { id: 'sidebar1' | ... | 'panel2'; area: SlotArea; viewId: string; contextKey: string; label: string }
```

Ids: `persephoneBoards.sidebarSlot1..3` (container `persephoneBoards`) and `persephoneBoards.panelSlot1..2` (container `persephoneBoardsPanel`); context keys `persephoneBoards.slot.sidebar1.filled`, etc. Pure helpers: `slotsOf(area)`, `findSlotOfBoard(assignments, boardKey)`, and `planPlacement(area, assignments, boardKey)` returning `{ kind: 'already', slot } | { kind: 'free', slot } | { kind: 'full', slots }` (first free slot in table order; a board already in a slot of that area is revealed, not duplicated; a board in a sidebar slot may also be put in a panel slot, they are different areas... see Concerns 4).

`package.json` declares the same ids statically; a test (Tests) fails when the two drift.

### Choice store (`src/slots/slotChoices.ts`)

`workspaceState` key `persephoneBoards.viewSlots`: `{ [slotId]: { boardKey, boardId } }`. Same pattern as `BoardEditorChoices` (takes `Pick<Memento, 'get' | 'update'>`, so tests use `FakeMemento`). Stores both key and id and resolves like `BoardHost.restore`: by key, falling back to a unique entry with that id. Unknown shapes and unknown slot ids are ignored on read. `workspaceState` is per workspace (and per empty window); nothing here goes to `setKeysForSync`.

### One shared session instead of a copy of `BoardPanel` (`src/host/boardWebviewSession.ts`, new)

Extract the webview-agnostic half of `BoardPanel` into `BoardWebviewSession`: it owns `webview`, `entry`, `context: BoardPanelContext`, the host-context kind, `nextMode`, `loadedOnce`, `disposed`, the `hooks.attach` disposable and the `livePanels.register` registration.

```
new BoardWebviewSession({ webview, entry, context, host: (mode) => BoardHostContext, attachTarget, initialMode })
  reload(mode?): Promise<void>   // waiting page on first load, loadBoardHtml, assign html unless disposed
  dispose(): void                // attach + live registration disposed (kills processes/watchers); idempotent
  onDidDispose
```

`BoardPanel` keeps title / icon / `reveal` / `create` / `adopt` and delegates `reload` / `dispose` to a session it owns (public surface unchanged: `panel`, `entry`, `reload`, `reveal`, `dispose`, `onDidDispose`), so `BoardHost` and its tests do not change. The slot controller builds a session for a view. `BoardEditorProvider` keeps its own `loadInto` (differences: no waiting page, document host); moving it is a possible follow-up, not part of this task (Concerns 9).

`attach` gets the object with a `webview`: change `BoardPanelHooks.attach`'s first parameter from `vscode.WebviewPanel` to `{ readonly webview: vscode.Webview }` (a `WebviewPanel` and a `WebviewView` both satisfy it; `attachBoardBridge` already takes `Pick<vscode.WebviewPanel, 'webview'>`).

### Host kind `view`

- `BoardHostContext` gains `{ kind: 'view'; slot: string; mode?: EnsureMode }`; export `type BoardHostKind = BoardHostContext['kind']` (must stay exported: US-018 uses it for `boardFeatures(kind, grant, entry)`; this task keeps the two-argument signature).
- `bootContext.ts`: `featuresForHost` / `boardFeatures` take `BoardHostKind`; `'view'` (and `'tab'`) return the base set, only `'editor'` adds `document`. Boot meta and `hello` still call the same function, so they cannot drift (existing rule).
- `boardBridgeAttach.ts`: `if (host.kind !== 'editor')` gets the tab-style bridge without `document` methods or sync. `document.*` calls from a view board return the existing `unknown-method` error (same as a tab).

### Slot controller (`src/slots/boardSlot.ts` and `slotViewProvider.ts`)

One `BoardSlot` per slot definition, also the `WebviewViewProvider` for its view id. State: `choice` (from the store), `view: WebviewView | undefined` (the currently resolved view), `session: BoardWebviewSession | undefined`, `pendingMode: EnsureMode | undefined`.

- `resolveWebviewView(view)`: remember `view`; `view.onDidDispose` -> dispose the session, drop `view` (keep `choice`; the user hid it via the context menu and may show it again); then `render()`.
- `render()` (called on resolve, on assign, on registry change): dispose the old session; if there is no `view` or no choice, do nothing. Look up the entry (`registry.get(key)`, else unique id match; refresh the registry first if it is empty, as `BoardHost.restore` does). If it is missing, invalid or has no `index.html`: set `view.title = 'Board unavailable'`, `webview.html = errorPage('Board unavailable', ...)` whose text names the missing board (name or id) and says to use "Remove Board from View" in this view's title menu to clear the slot, keep the choice (see Concerns 3). Otherwise: `view.webview.options = boardWebviewOptions(entry, extensionUri)`, `view.title = entry.name`, create a session with `{ kind: 'view', slot: id }` and `await session.reload(mode)`.
- Mode: `pendingMode` set by a user command (`ask-again`), consumed once; otherwise `vscode.window.state.focused ? 'ask' : 'toast'` (a restored view resolves lazily and must not raise a modal in an unfocused window, same rule as `BoardEditorProvider`).
- `assign(entry)`: store the choice, set the context key, set `pendingMode = 'ask-again'`, then `render()` if a view is resolved. If the view is not resolved yet (hidden container), `reveal()` triggers the resolve.
- `clear()`: delete the choice, set the context key false, dispose the session (kills processes and watchers), blank the page (`webview.html = ''` in a try/catch: the view may be disposed). Do not rely on `onDidDispose` for this (Verified-not-in-typings 2).
- `reveal()`: `view.show(false)` when resolved, else `executeCommand(`${viewId}.focus`)` (to verify).
- Registry change (subscribed once by the controller): for each filled slot, if the board is found and the slot showed the "unavailable" page, `render()`; else if the name changed, update `view.title`. A running page is not reloaded (as for tabs).
- `dispose()`: dispose sessions and subscriptions; push the controller into `context.subscriptions`.

Registration: `vscode.window.registerWebviewViewProvider(slot.viewId, slot, { webviewOptions: { retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN } })`, behind a `registerProviders = true` flag like `BoardHost`'s `registerSerializer`, so tests that run beside the live extension do not register a second provider for the same id.

### Context keys (`src/slots/slotContext.ts`)

`setContext` through `vscode.commands.executeCommand('setContext', key, bool)`, injected as a function so tests can fake it. `syncAll()` at activation after the choices are read, then per assign / clear. A slot's key is true whenever it has a choice (including an unavailable board), false when empty.

### Commands (`src/slots/slotCommands.ts`)

- `persephoneBoards.showBoardInSidebar` / `persephoneBoards.showBoardInPanel`: argument is a board key, a tree node (`{ key }`) or nothing (board quick pick: reuse the extracted picker). `planPlacement`: `already` -> reveal that slot; `free` -> assign and reveal; `full` -> a quick pick listing the slots ("Sidebar 2: <board name>") to replace, then assign and reveal. A board that is not `ok` + `hasEntryHtml` gets the same error message as `BoardHost.open`.
- `persephoneBoards.removeBoardFromView`: palette entry, quick pick of filled slots (one filled slot: remove without asking).
- Per-slot title commands: `persephoneBoards.removeFromSidebarSlot1` ... `removeFromPanelSlot2` (five), titled "Remove Board from View", hidden from the palette (`when: false`), each placed in `view/title` with `when: view == <viewId>` (`group: navigation`, `$(close)`). Needed because a `view/title` menu cannot pass the slot id (Verified-not-in-typings 5); the same pattern lets US-019 add per-slot "Board Settings" entries.
- Menus: `view/item/context` entries for both show commands with `when: view == persephoneBoards.boards && viewItem =~ /^board\.ok/` (group `view@1`, `view@2`); palette entries stay (default). Group nodes and non-ok boards do not get them.

### package.json

- `viewsContainers.panel`: `{ id: "persephoneBoardsPanel", title: "Persephone Boards", icon: "media/boards-activity.svg" }` (icon is required; reuse the activity-bar icon or add `media/boards-panel.svg`, step 7).
- `views.persephoneBoards`: three `{ "type": "webview", "id": "persephoneBoards.sidebarSlotN", "name": "Board", "when": "persephoneBoards.slot.sidebarN.filled" }` after the existing tree; `views.persephoneBoardsPanel`: two for the panel. The static `name` ("Board") is only what shows before the view resolves; after that `view.title` is the board name.
- Commands (3 + 5 per-slot), menus, `commandPalette` hides for the five per-slot ones.
- `activationEvents`: add `onStartupFinished` (see Concerns 1).

### Restore after reload

VS Code restores the container and the view's visibility itself and calls `resolveWebviewView` when the view becomes visible; the extension must already be active with the context key true by then. `activate` reads the choices and calls `syncAll()` early, before `await registry.refresh()` finishes (keys do not depend on the registry). The controller loads the board when the view resolves (registry refresh first if empty), so a collapsed or background view does no work until shown. Nothing else is persisted: the page-level `setState` that `bootstrap.ts` does is harmless but unused for views.

### Same board in a tab and a view

Allowed. State store is per board id with a per-board serialized queue (same as two editor panels of one board today, last write wins per key); grants and trust are per board, shared; each page has its own bridge, `BoardFs` and `ExecuteSession`; a permission change reloads all of them through `LivePanelRegistry`. `BoardHost` keeps its one-tab-per-board rule (views are not in its map). Within the view slots a board occupies at most one slot per area (`planPlacement` returns `already`).

### Restricted Mode

No new code: `permissions.effective(entry)` already returns `restricted` for workspace boards when the workspace is untrusted, and `ensure` does not prompt then. Views go through the same `hooks`. Workspace boards in views get no privileged feature and no prompt (epic exit check 7). Slot choices in an untrusted workspace are just stored; showing a workspace board is not privileged.

## Decisions (reviewer, 2026-11-27)

- Add `onStartupFinished` to `activationEvents` (Concerns 1).
- Missing board: slot stays visible with an "unavailable" page naming the board and the removal command (Concerns 3).
- Same board in a sidebar and a panel slot is allowed, not twice in one area (Concerns 4).
- `BoardEditorProvider` is not moved onto the session class: follow-up only if wanted (Concerns 9).
- `boardFeatures` keeps `(kind, grant)` here; US-018 adds the `entry` argument. `BoardHostKind` is exported for it.

## Implementation plan

### 1. Generalize the host (`src/host/`, `src/bridge/`)

- [x] `src/host/boardPanelHooks.ts`: add `{ kind: 'view'; slot: string; mode?: EnsureMode }` to `BoardHostContext`; export `BoardHostKind`; change `attach`'s first parameter to `{ readonly webview: vscode.Webview }`.
- [x] `src/bridge/bootContext.ts`: `featuresForHost` / `boardFeatures` take `BoardHostKind`; only `'editor'` adds `document`.
- [x] `src/host/boardBridgeAttach.ts`: branch on `host.kind === 'editor'` for the document methods / sync; `tab` and `view` share the plain bridge. Update the function's doc comment.
- [x] `src/host/boardWebviewSession.ts` (new): the session described in Design; move `nextMode`, `loadedOnce`, waiting page and `loadBoardHtml` from `BoardPanel.reload` into it.
- [x] `src/host/boardPanel.ts`: delegate to the session; keep the public surface and the existing behaviour (`ask-again` on create, `toast` on adopt, first-load waiting page).
- [x] `src/host/livePanelRegistry.ts`: comment only ("live board pages: tabs, editors, views").

### 2. Slots (`src/slots/`, new; `vscode` imported only in `boardSlot.ts`, `slotViewProvider.ts`, `slotCommands.ts`, `slotContext.ts`)

- [x] `slotTable.ts`: definitions, `slotsOf`, `findSlotOfBoard`, `planPlacement` (pure).
- [x] `slotChoices.ts`: `workspaceState` read / write with validation (`Pick<Memento, 'get' | 'update'>`).
- [x] `slotContext.ts`: context-key sync with an injected setter.
- [x] `boardSlot.ts`: the controller / `WebviewViewProvider` described above.
- [x] `slotViewProvider.ts`: `registerSlotViews(...)` creating five `BoardSlot`s, registering the providers (flag), reading the choices, running `syncAll()`, subscribing to `registry.onDidChange`; returns a `Disposable` plus the slot manager API (`assign`, `clear`, `list`, `reveal`) the commands use.
- [x] `slotCommands.ts`: the show / remove commands and the five per-slot remove commands.

### 3. Shared board picker

- [x] `src/host/boardPicker.ts` (new): `pickBoardEntry(registry, placeHolder)` (the filter and items now in `openBoardCommand.ts`); `openBoardCommand.ts` and the slot commands both use it (no behaviour change for Open Board; its "No boards available" message stays).

### 4. Wiring (`src/extension.ts`, wiring only)

- [x] Create `registerSlotViews(...)` with the same `registry`, `context.extensionUri`, `hooks`, `livePanels`, `log` and `context.workspaceState`; register the commands; push the disposables. Do not touch the tab `BoardHost` path.
- [x] The slot choices and keys are applied before `await registry.refresh()` (move only the slot registration, not the refresh).

### 5. package.json

- [x] Panel container, five webview views with `when`, commands, `view/title` and `view/item/context` menus, palette hides, `onStartupFinished`.

### 6. Media

- [x] `media/boards-panel.svg` only if the activity-bar icon looks wrong in the panel tab bar (decide in the test instance; default: reuse `media/boards-activity.svg`).

### 7. Tests: see the Tests section

### 8. Docs

- [x] `README.md` (user-facing: views, commands, the five slots) and the roadmap's Phase 3 bullet ("`WebviewView` hosting") only after verification, at completion (not before the user's test).

### 9. Supervisor verification in the isolated test instance (checklist; results go in a "Supervisor verification" section of this document)

- [ ] Show a sample board in the sidebar: it appears in the Persephone Boards container below the tree, title is the board name; reload the window: still there.
- [ ] Show a board in the panel: the "Persephone Boards" panel tab appears; reload: still there. Empty both panel slots: the panel container leaves the panel tab bar (Verified-not-in-typings 1). Both questions on the hidden-slot behaviour (2, 3).
- [ ] Fill all three sidebar slots, then show a fourth board: the replace quick pick appears.
- [ ] A board with `execute` shown in a view prompts once, runs a script, and its process is gone after "Remove Board from View".
- [ ] Remove, then show another board in the same slot: title and content switch (the retained or re-resolved view path).
- [ ] Rename a board in its manifest: the view title updates; delete its folder: the slot shows the unavailable page; restore it: the board loads again.
- [ ] Grant change for a board shown in a tab and a view: both reload.
- [ ] Untrusted workspace (Restricted Mode): a workspace board in a view gets no privileged feature and no prompt.
- [ ] No CSP violations or extension-host errors in the log; `npm test`, `npm run lint`, `npm run typecheck` pass.

## Tests

Unit tests under `src/test/slots/` (pure or with fakes; run in the existing `main` launch, no workspace needed), plus changes to existing tests. The `vscode-test` glob is `out/test/!(fsworkspace)/**/*.test.js`, so a new folder is picked up.

- `slotTable.test.ts`: `planPlacement` returns `free` with the first free slot, `already` for a board in a slot, `full` with all slots of the area; areas do not interfere; table ids and view ids are unique; `findSlotOfBoard`.
- `slotChoices.test.ts` (with `FakeMemento`): round trip; unknown slot ids and wrong shapes ignored; set / clear one slot leaves the others; serializes concurrent writes (the fake's 2 ms async update, like `boardEditorChoices.test.ts`).
- `packageSlots.test.ts`: reads `package.json` and asserts every slot has a `type: "webview"` view in the right container with a `when` equal to its context key, a per-slot remove command, a `view/title` menu entry with `when: view == <viewId>`, the remove commands are hidden from the palette, the show commands are in `view/item/context` for `board.ok` items, and `activationEvents` contains `onStartupFinished` (the drift guard promised in Design).
- `boardWebviewSession.test.ts` (fake `Webview`, fake hooks, `LivePanelRegistry`): first `reload` assigns the waiting page before the board html and keeps it while `beforeLoad` is pending; the default mode is the initial mode once, then `ask`; `host(mode)` is passed to `beforeLoad` and `headFragments`; a reload after dispose does not assign html; `dispose` disposes the attach result and the live registration, is idempotent, and `reloadWhere` no longer reaches it; `kind: 'view'` reaches `attach`.
- `boardSlot.test.ts` (fake `WebviewView` with controllable `onDidDispose`, fake registry, fake context-key setter): assign before resolve loads on resolve; assign after resolve loads at once with title = entry name and options with `localResourceRoots` of the board; `pendingMode` is `ask-again` once, then `ask` / `toast` by window focus; clear disposes the session, blanks the page, drops the key; view dispose keeps the choice and a second resolve (new view) loads again; missing board shows the unavailable page and keeps the key true; the board appearing in the registry later loads it; a rename updates the title without reloading; the same board is not placed twice in one area; two slots do not share sessions.
- `bootContext.test.ts` (existing): add `boardFeatures('view', none)` equals the base set and `boardFeatures('view', board)` adds `fs` but never `document`.
- `boardBridgeAttach` view test (extend `src/test/bridge/boardBridge.integration.test.ts` or `execute.integration.test.ts`, whichever builds `attachBoardBridge` with a fake webview): with `{ kind: 'view', slot: 'sidebar1' }`, `hello` features equal `featuresForHost('view')`, a `document.*` request fails with `unknown-method`, the `fs` / `execute` methods work with a grant, and disposing the returned `Disposable` kills a running run and drops the watchers (the same assertions as the tab case).
- `boardHost.integration.test.ts` and the existing panel tests must pass unchanged (proof that the `BoardPanel` refactor did not change behaviour).
- No `registerWebviewViewProvider` integration test in the shared host (the live extension already registers the ids); `registerSlotViews` takes the `registerProviders` flag for that reason, and the real registration is covered by the supervisor checklist.

## Concerns / Open questions

1. **Activation with a false `when` (DECIDED by reviewer 2026-11-27: add `onStartupFinished`).** After a restart the context keys are unset until the extension runs; a view whose key is false is not shown and so cannot trigger its implicit `onView` activation, so a filled panel slot would never come back. Decision: add `onStartupFinished` to `activationEvents`. Cost: the extension (and its first registry scan) activates on every window start. The inverted-key alternative (views visible while unset) was rejected: five empty views for everyone until activation.
2. **Panel container when empty (supervisor-verification item only).** The container should vanish when both panel slots are hidden; unverified (Verified-not-in-typings 1). Decided fallback if it does not: accept the empty "Persephone Boards" panel tab and note it in the README. No code is planned for this.
3. **Missing board (DECIDED by reviewer 2026-11-27).** The slot stays visible with an "unavailable" page, so a board on a temporarily missing folder comes back by itself. Consequence for the epic wording ("leaves its slot empty with a short message"): the slot is not hidden; the main session updates the epic. The page must say in plain words which board is missing (name or id) and how to clear the slot: "Remove Board from View" in this view's title menu.
4. **Same board in a sidebar and a panel slot (DECIDED by reviewer 2026-11-27: allowed).** Not twice in one area (`planPlacement` returns `already`). Each page keeps the per-board serialized state; no cross-page change events exist for `state`.
5. **Slot view hidden by the user (right-click > Hide).** VS Code disposes the `WebviewView` (typings, line 10204); the plan keeps the choice and disposes the session (processes are killed). Re-showing the view from the container menu resolves it again and the board reloads (fresh page, state from `BoardStateStore`). In-memory page state is lost; `retainContextWhenHidden` only covers collapse / tab switch.
6. **Retain context vs memory.** `retainContextWhenHidden: true` for five slots plus tabs is the same trade-off already accepted for panels (US-005), and the epic says it "follows the panel setting".
7. **Trust prompt at startup.** A restored view that resolves while the window is focused would raise the modal ("ask"); for an unfocused window it toasts. A modal at startup for several views is serialized by `PermissionService` (one at a time, coalesced per board), so the worst case is one prompt per distinct ungranted board; a board already granted never prompts.
8. **Title before the view resolves.** The static `name` in `package.json` ("Board") shows until the view first resolves; VS Code offers no way to set a view title earlier. Cosmetic; recorded so nobody tries to "fix" it with a second provider.
9. **Scope of the `BoardPanel` refactor.** `BoardEditorProvider.loadInto` repeats a smaller part of the same load / dispose logic. Moving it onto `BoardWebviewSession` would remove the duplicate but touches the restore path of file editors with only integration coverage; deferred: follow-up only if wanted; no task is created. `BoardPanel` is changed because the view needs exactly its logic.
10. **Identity key.** The slot store keeps `boardKey` and `boardId` like webview restore state does, so a moved board folder is found by id; a workspace board's id is attacker-controlled, but resolving only decides which discovered board is shown, never what it may do (grants are keyed by `id|key`, US-012).
11. **Tree context-menu argument.** The tree passes the `BoardTreeNode` object; the commands accept a string key or an object with `key`, like `openBoardCommand.ts`, so the menu works without a custom argument adapter.
12. **Drag to another container.** The epic lets the user drag a slot anywhere; VS Code stores that per view id, which survives because ids are stable. Moving a slot to the secondary side bar or editor area changes nothing for the controller (still one `WebviewView`).
13. **Extension size.** Five commands plus five view ids are static manifest cost; a sixth slot costs one entry in each of four places, protected by the drift test.

## Acceptance criteria

- [ ] `npm test`, `npm run lint`, `npm run typecheck` pass; the new unit tests exist and pass; existing panel / editor tests pass unchanged.
- [ ] The five slots exist in `package.json` (3 sidebar, 2 panel) as `webview` views hidden by a `when` context key; an empty slot is not shown.
- [ ] "Show Board in Sidebar" / "Show Board in Panel" work from the tree context menu (ok boards only) and from the palette with a board picker; they use the first free slot, reveal an already shown board, and ask which board to replace when the area is full.
- [ ] "Remove Board from View" (title menu of each slot, and the palette command) empties the slot, hides it and kills the board's running processes and watchers.
- [ ] A filled slot shows the board's name as its title and survives a window reload (choice in `workspaceState`).
- [ ] A board in a view gets the same bridge, permission check, trust prompt (with the waiting page), reload on grant change and Restricted-Mode behaviour as a tab board; `hello` and the boot meta report the base features plus granted ones and never `document`.
- [ ] A missing, invalid or index-less board shows a short "unavailable" page that names the board and says how to clear the slot (per Concerns 3), not an error toast or an exception, and recovers when the board comes back.
- [ ] `src/extension.ts` only wires; slot logic lives in `src/slots/`; the session logic exists once in `src/host/boardWebviewSession.ts`.
- [ ] The supervisor checklist (step 9) passes in the isolated test instance and its results are recorded here.
- [ ] No regressions in tab boards, editor boards or the Boards tree.

## Notes

### 2026-11-27
- Reviewed by main session; decisions applied.

## Supervisor verification (2026-11-27, isolated test instance)

- Show Board in Sidebar (palette): the slot appears under the Boards tree titled with the board name; the
  Dev Tool board showed the waiting page and the trust prompt, then loaded after Allow.
- Show Board in Panel: a "Persephone Boards" panel tab appears with the board; after a window reload it is
  still there. Removing it made the panel container disappear (Concern 2 resolved: no README note needed).
  With one view in the container, VS Code shows the container name ("Persephone Boards") on the panel tab,
  not the board name (VS Code behaviour; the board name is the view title inside).
- Three sidebar slots filled, a fourth board: "All slots are in use. Replace which board?" picker.
- Running `ticker.js` in a view, then "Remove Board from View": log shows `killing 1 run(s) (panel closed)`.
- Board folder removed: after a reload the slot shows "Board unavailable" with the board id and the remove
  hint; folder restored: the board loads again. Board folder removed **while running**: the page kept
  running (defect, fixed by the supervisor: `BoardSlot.onRegistryChanged` now stops the session and shows
  the unavailable page; new unit test). Verified live after the fix.
- Defect fixed by the supervisor: "Remove Board from View" assigned `html = ''`, which logged VS Code's
  "webview without a content security policy" warning; it now assigns a blank page with
  `default-src 'none'`.
- `npm test`: 448 passing (main), 25 passing / 1 pending (fsworkspace); `npm run lint` clean.
- Not checked live: tree context-menu entries (palette used), rename → title (unit-tested), Restricted Mode
  in views (left for the US-021 exit check), drag to another container.
