---
id: US-057
kind: task
title: Board lists for This Workspace and All Workspaces
status: done
priority: medium
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [boards, ux, settings]
---

# US-057: Board lists for This Workspace and All Workspaces

**Epic:** none (standalone). The folder name `US-057-add-board-all-workspaces` is kept from the first title.

## Goal

Two board lists, both without copying files:

- **All Workspaces**: the existing user-scope `persephoneBoards.boardFolders` (absolute paths).
- **This Workspace** (new): a workspace-level list, so workspace boards can live in any sub-folder of the workspace and not
  only in `.boards/`. It lives in `.vscode/settings.json` (or the `.code-workspace` file) and can be committed with the repo.

When the user opens the `board-manifest.json` of a board that is not installed, VS Code offers to add it to one of the lists.
The same actions are in an editor-title button, the Command Palette and the Boards view context menu.

Decided by the user (not open for redesign):

1. Notification "'<board name>' is a Persephone board. Add it to VS Code?" with **Add to This Workspace** (only when the
   manifest is inside a workspace folder), **Add for All Workspaces** and **Don't Ask Again** (a new setting turns it off).
   Dismissing does nothing and does not nag again for the same folder in the same session.
2. "Not installed" means both: (a) the manifest's folder is not already a board in the Boards view, and (b) no listed board has
   the same identity (`author` + `name`), which catches a copy installed earlier. Only valid manifests count, parsed by the one
   board module in `src/board/`.
3. No copying; no "Copy to Workspace"; nothing copied into global storage.
4. Boards view context menu: **Add to / Remove from This Workspace** and **Add to / Remove from All Workspaces**, depending on
   where the board comes from.
5. Editor-title button and Command Palette entry **"Persephone Boards: Add Board"** (neutral title, decided 2026-11-29),
   shown while the active file is a not-installed `board-manifest.json`; it asks which list through a quick pick.
6. The workspace list: entries are relative to the workspace folder, each a board folder or a container of boards (same rule as
   `boardFolders`); boards from it are workspace boards with the same Restricted Mode behaviour as `.boards/` boards.

### Decisions on the concerns (user, 2026-11-29)

- Concern 2 (Restricted Mode via All Workspaces): option **(a)** everywhere. **Add for All Workspaces** is offered in the
  notification, the quick pick and the menus even in an untrusted workspace. The board then becomes a `folders` board and goes
  through the normal trust prompt before it gets any permission; that is enough.
- Concern 8: invalid and incompatible manifests get no notification and no button.
- Concern 10: the command title is the neutral "Add Board".
- Concern 12: the Settings-page section for the workspace list is a separate task, **US-058**, implemented right after this one.

## Background

Verified against the source on 2026-11-29.

### Discovery and listing

- `src/board/boardSources.ts` `resolveContainers()` returns containers in precedence order: one per workspace folder's
  `.boards/` (`kind: 'workspace'`, `selfMayBeBoard: false`), one per `boardFolders` entry (`kind: 'folders'`,
  `selfMayBeBoard: true`), then `<globalStorage>/boards` (`kind: 'global'`). `BoardContainer` carries `watchBase`/`watchPrefix`
  for the watcher globs (`src/board/boardWatcher.ts`: `RelativePattern(container.watchBase, pattern)`); for workspace the
  base is the workspace folder and the prefix `.boards/`. `folderKey(uri)` is the normalized key (fsPath without trailing
  separators, lowercased on win32/darwin). `expandUserPath` expands `~` / `${userHome}` and refuses non-absolute values.
  `BoardSourceEnvironment` (`workspaceFolders()`, `configuredFolders()`, `globalStorage`, `homeDir`, `onDidChangeSources`) is
  the injectable seam; `createVsCodeEnvironment` fires `onDidChangeSources` on a `boardFolders` change or a workspace-folder change.
- `src/board/boardRegistry.ts` `BoardRegistry.scan()` walks the containers; `candidateFolders()` returns the container itself
  when `selfMayBeBoard` and it holds a manifest, else its direct sub-folders. `list()`, `get(key)`, `onDidChange`, `refresh()`.
- `BoardEntry` (`src/board/boardEntry.ts`): `key` (folder key, also the grant/state key), `id` (`author/name` via
  `boardStableIdentity`, else the key), `source` (`workspace | folders | global`), `status` (`ok | invalid`), `manifest`.
- `src/board/boardManifest.ts`: `BOARD_MANIFEST_FILE`, `parseBoardManifest(object)` (never throws), `boardStableIdentity`,
  `boardDisplayName`, `boardManifestCompatibility`. The only manifest `JSON.parse` is in `boardRegistry.ts` `readBoard()`; there is
  no "parse manifest text" helper (the plan adds one in the board module).
- Tree: `src/views/boardTreeModel.ts` `buildBoardItem()` sets `contextValue` to `board.ok`, `board.ok.editor`, `board.noEntry`,
  `board.invalid` or `board.incompatible`; `boardsTreeProvider.ts` assigns it. `package.json` `view/item/context` uses
  `viewItem == board.ok.editor` (default-editor items) and `viewItem =~ /^board\.ok/`, `/^board\./` for the rest. Model tests
  assert exact `contextValue` strings (`src/test/views/boardTreeModel.test.ts`, `boardsTreeProvider.test.ts`).

### Same folder reachable from two lists: no duplicates

In `scan()` the first container that reaches a folder wins (`winners.has(key)` skips later ones, silently). So a folder
reachable from `.boards/`, the workspace list and `boardFolders` appears once, with the `source` of the first container in
precedence order: `.boards/` and the workspace list (both `workspace`) before `boardFolders` (`folders`) before global storage.
The `Duplicate board identity` warning is only for two different folders with the same `author/name` (the later one is dropped
and the earlier gets a warning). Consequences:

- Adding a board that is already a workspace board to `boardFolders` changes nothing in this window (it stays `workspace`,
  still limited by Restricted Mode) but makes it `folders` in other windows. Whether a board is "in All Workspaces" is therefore
  decided from the `boardFolders` list itself, never from `entry.source`; likewise "in This Workspace" from the workspace
  list and `.boards/`.
- Order inside the workspace container group: for each workspace folder, `.boards/` first, then that folder's list entries in
  list order.

### Grants and Restricted Mode

- `grantKeyFor(entry)` = `${entry.id}|${entry.key}` (`src/permissions/grantStore.ts`): identity and folder key, not `source`.
  A board moving between lists keeps its key, so a stored grant survives; a board added to the workspace list from
  `boardFolders` or the reverse does not lose its grant.
- `computeEffectiveGrant` (`src/permissions/effectiveGrant.ts`): state `restricted` exactly when `entry.source === 'workspace'`
  and the workspace is untrusted. Boards from the new workspace list get `source: 'workspace'`, so Restricted Mode, the trust
  prompt text (`src/permissions/trustPromptText.ts`, `entry.source === 'workspace'` branch) and
  `PermissionService` (`matches: entry.source === 'workspace'` when trust is granted) apply to them unchanged. **No new
  `BoardSourceKind` is added**: `GROUP_LABELS`, `SOURCE_RANK`, the tree grouping, the trust text and the permission service
  need no change. (A new kind would require touching all of those; not worth it.)
- The only `source` change a user can cause is adding a workspace-inside manifest to `boardFolders` (All Workspaces): it becomes
  `folders` in this window and leaves Restricted Mode gating. Recorded as a concern.

### Workspace-list setting: scope and write targets

- `vscode.ConfigurationTarget` is `Global = 1`, `Workspace = 2`, `WorkspaceFolder = 3` (`@types/vscode`). A setting with
  `"scope": "resource"` can be set in user, workspace and workspace-folder settings and is read per resource with
  `vscode.workspace.getConfiguration(section, folderUri)`; `"window"` would not allow per-folder values; `"machine"` (what
  `boardFolders` uses) is user-only. So the new setting is `resource` (it can be committed in `.vscode/settings.json`).
- Writing: `getConfiguration(section, folderUri).update(key, value, ConfigurationTarget.WorkspaceFolder)` writes
  `<folder>/.vscode/settings.json`; in a multi-root workspace this is the per-folder file, which is what we want because
  entries are relative to that folder. For a single-folder workspace the `Workspace` and `WorkspaceFolder` targets both land in
  `.vscode/settings.json`; the plan uses `WorkspaceFolder` with the folder's URI in both cases (verify in the test instance for
  the single-folder case; fall back to `Workspace` there if the update is rejected).
- Read only the folder's own values (`inspect(key)?.workspaceFolderValue`, plus `workspaceValue` for a single-folder
  workspace) instead of the merged `get`: a `resource`-scoped value in the user's settings must not be reinterpreted as
  "relative to every folder". Decision: read `workspaceFolderValue ?? workspaceValue`, ignore the user value (state this in the
  setting description).
- `package.json` `capabilities.untrustedWorkspaces` is `limited` with a description; extend the description to mention
  "boards listed in the workspace board list". No `restrictedConfigurations` entry (boards are limited by Restricted Mode
  anyway, as `.boards/` ones are).

### Safety: a workspace entry must stay inside its workspace folder

`.vscode/settings.json` is attacker-controlled in a cloned repo. A relative entry such as `../../x` or an absolute one must not
make an outside folder a `workspace` board. Existing helpers: `src/fs/boardPaths.ts` `isInside(real, root, { caseInsensitive })`
and `isCaseInsensitive(platform)`; `src/fs/pathGuard.ts` does lexical then `realpath` containment through an injected
`PathProbe` (`realpath`, `lstat`), pure of `vscode`. The plan:

1. Lexical (pure, in the new rules module): reject empty, absolute (`path.isAbsolute` or a drive prefix), `~`, `${userHome}`
   forms, and any entry whose normalized form escapes (`..` leading segment). Join and normalize against the folder.
2. Link resolution: in `BoardRegistry.scan()` for `file`-scheme workspace-list containers, `realpath` both the folder and the
   entry and require `isInside(realEntry, realFolder, ...)`; otherwise skip with one `log.warn` per entry (like `warnedMissing`).
   `realpath` comes from Node `fs.promises` (the registry has none today; inject through `BoardSourceEnvironment` as an optional
   `realpath` so tests use a fake, as `PathGuard` does with `PathProbe`). Non-`file` schemes (virtual workspaces): lexical check only.
3. The existing `.boards/` container has no such check (a symlinked `.boards/x` could point outside); out of scope, note only.

## Implementation plan

New collaborator folder `src/boardInstall/` (one job per module); `src/extension.ts` only wires.

### A. Workspace list in discovery

- [x] `package.json`: setting `persephoneBoards.workspaceBoards` (array of strings, default `[]`, `"scope": "resource"`;
  description: board folders or folders of boards, relative to the workspace folder, inside it; absolute paths and `..` are
  ignored; shared with the repo). Update the `boardFolders` description to say "All Workspaces" and mention that an entry that is itself
  a board is a single board.
- [x] `src/extensionSettings/workspaceBoardsSettings.ts` (pure, no `vscode` runtime import): `normalizeWorkspaceEntry(entry): string |
  undefined` (lexical rules above; returns a `/`-separated relative path), `addWorkspaceBoard(list, relative)` and
  `removeWorkspaceBoard(list, exactValue)` (same shape as `addBoardFolder`/`removeBoardFolder`; compare by normalized,
  case-folded relative path; `undefined` = refused/duplicate or "write the default"), `relativeToFolder(folderFsPath,
  boardFsPath): string | undefined` (via `isInside`/`relativeUnder` from `src/fs/boardPaths.ts`).
- [x] `src/board/boardSources.ts`: `BoardSourceEnvironment` gains `workspaceBoardEntries(folder: vscode.Uri): readonly string[]` and
  an optional `realpath`; `createVsCodeEnvironment` reads `inspect(...)` per folder as decided above and also fires
  `onDidChangeSources` when `persephoneBoards.workspaceBoards` changes (`event.affectsConfiguration(section, folderUri)` for each
  folder; a plain `affectsConfiguration('persephoneBoards.workspaceBoards')` is enough). `resolveContainers` adds, right after each
  folder's `.boards/` container, one container per valid entry: `kind: 'workspace'`, `selfMayBeBoard: true`, `watchBase` = the
  workspace folder (it exists), `watchPrefix` = `<relative>/`. Invalid entries log one warning (like the `boardFolders` one).
  `src/board/boardRegistry.ts`: apply the realpath containment check (item 2 above) in `scan()` before `candidateFolders`.
  Test seams: `workspaceFoldersOverride` already exists in `createVsCodeEnvironment`.
- [x] Keep `BoardSourceKind` as is (no new source); document the decision in `boardEntry.ts` next to the type.

### B. "Is it installed" and the offer

- [x] `src/board/boardManifest.ts`: `parseBoardManifestText(text): ParsedManifest | undefined` (BOM strip, try/catch `JSON.parse`,
  object check, `parseBoardManifest`). Reuse it in `boardRegistry.ts` `readBoard()` only if its specific error messages stay.
- [x] `src/board/boardInstallState.ts` (pure): `isBoardInstalled({ folderKey, identity? }, listed: readonly Pick<BoardEntry, 'key' | 'id' |
  'status'>[]): boolean`: true when some listed entry has the same `key`, or `identity` is defined and a listed `status: 'ok'` entry
  has the same `id`. Also `boardOrigin(entry, ...)` below for the menus.
- [x] `src/boardInstall/boardOrigin.ts` (pure): from `entry.key`/`entry.folder`, the workspace folders and both lists compute
  `{ workspace: 'dotBoards' | 'listed' | 'container' | 'none'; all: 'listed' | 'container' | 'none' }`:
  `dotBoards` = direct child of `<folder>/.boards`; `listed` = the board's own folder equals a list entry (key comparison via
  `boardFolderKey`/`folderKey` normalization after `expandUserPath` / relative join); `container` = a direct child of a list
  entry; global-storage boards: `all: 'container'` (already everywhere). Export `boardFolderKey` from `boardFoldersSettings.ts`
  (today a private `comparable`) and add `findOwnFolderEntry(list, folder, home)` (the exact stored string, for Remove).
- [x] `src/boardInstall/addBoardController.ts` (pure core with injected ports, in the style of `ExtensionSettingsController`).
  Ports: `activeManifest()`, `listed()`, `workspaceFolderOf(uri)`, `readBoardFolders()`, `writeBoardFolders()`,
  `readWorkspaceBoards(folder)`, `writeWorkspaceBoards(folder, value)`, `homeDir()`, `suggest()`, `setSuggest(false)`,
  `setContextKey()`, `notify()`, `pick()` (quick pick), `info()`, `refreshRegistry()`, `log`. Behaviour:
  - `evaluate()`: valid manifest (file scheme, basename exactly `board-manifest.json`, `parseBoardManifestText`, not incompatible);
    `notInstalled = !isBoardInstalled(...)`; set `persephoneBoards.activeManifestNotInstalled`; when true, `suggest()` on and
    the folder key not in the per-session `asked` set, show the notification without awaiting it.
  - Buttons: **Add to This Workspace** only when `workspaceFolderOf(manifestFolder)` exists (the board folder is inside a
    workspace folder); **Add for All Workspaces**; **Don't Ask Again** (`setSuggest(false)`, user scope).
  - Add to This Workspace: `relativeToFolder` then `addWorkspaceBoard`, `writeWorkspaceBoards(folder, next)` with
    `WorkspaceFolder`, refresh, info message. Add for All Workspaces: `addBoardFolder` then `writeBoardFolders`, refresh, info.
    Already listed -> info, no write. Remove variants use `removeWorkspaceBoard` / `removeBoardFolder(list, findOwnFolderEntry(...))`.
  - Re-evaluate on `onDidChangeActiveTextEditor`, at activation (`activeTextEditor`, after `await registry.refresh()`),
    `registry.onDidChange` and `onDidSaveTextDocument` of a manifest. Only the notification is session-limited.
  - Palette/editor-title command `persephoneBoards.addBoard` with no argument: acts on the active manifest; quick pick "This
    Workspace" (offered only when inside a workspace folder) / "All Workspaces". With one choice available it does not ask.
- [x] `src/boardInstall/addBoardVsCode.ts`: the vscode adapters (`vscode.window`, `getConfiguration(..., folderUri).update(...,
  WorkspaceFolder)`, `executeCommand('setContext', ...)` as in `src/slots/slotViewProvider.ts`, `showQuickPick`); command registration.
  The Global write for `boardFolders` reuses the existing port logic (`ConfigurationTarget.Global`, `src/extensionSettings/
  extensionSettingsPorts.ts`): extract the one-line read/write into a shared function rather than duplicating it.
- [x] `src/extension.ts`: wiring only.

### C. Boards view menus

- [x] `src/views/boardTreeModel.ts` + `src/views/boardsTreeProvider.ts`: `buildBoardItem` takes the computed origin (like
  `describePermissions`) and appends two tokens to `contextValue`: ` ws.<dotBoards|listed|container|none>` and
  ` all.<listed|container|none>` (a space-separated suffix; the base state token is unchanged). Update the rules in
  `package.json` that use `==` to anchored regexes (`viewItem =~ /^board\.ok\.editor( |$)/`) and the model tests.
- [x] Menu items (group `lists@1..4`, only for `board.ok`, `board.ok.editor`, `board.noEntry` boards, not invalid/incompatible):

  | Command | `when` (viewItem tokens) | Shown for |
  |---|---|---|
  | Add to This Workspace (`persephoneBoards.addToThisWorkspace`) | `ws.none` and the board is inside a workspace folder (token ` ws.none` only set then) | board outside the workspace list and `.boards/`, inside the workspace (e.g. added globally from a repo-root folder) |
  | Remove from This Workspace (`persephoneBoards.removeFromThisWorkspace`) | `ws.listed` | board whose own folder is a workspace-list entry |
  | Add to All Workspaces (`persephoneBoards.addToAllWorkspaces`) | `all.none` | any board not covered by `boardFolders` (including `.boards/` boards) |
  | Remove from All Workspaces (`persephoneBoards.removeFromAllWorkspaces`) | `all.listed` | board whose own folder is a `boardFolders` entry |

  Hidden, not disabled (a menu cannot show a disabled item): `ws.dotBoards` boards (already workspace boards; nothing removable
  here, the folder itself is the board) and `ws.container` boards (no per-board entry; the Settings JSON owns it); `all.container`
  (including global-storage boards). A board in `.boards/` therefore shows only "Add to All Workspaces". Tree commands are
  `when: false` in `commandPalette`; the argument is the `BoardTreeItem`, resolved through `registry.get(item.key)`.
- [x] Remove writes `undefined` when the list becomes empty (back to the default), like `removeBoardFolder`.

### D. Package contributions

- [x] Setting `persephoneBoards.suggestAddingBoards` (boolean, default `true`, `"scope": "application"`).
- [x] Commands (category "Persephone Boards"): `persephoneBoards.addBoard` ("Add Board", palette title "Add Board for
  All Workspaces or This Workspace" or two palette entries; settle at implementation), and the four tree commands above.
  `menus.editor/title`: `persephoneBoards.addBoard`, `when: "resourceFilename == board-manifest.json &&
  persephoneBoards.activeManifestNotInstalled"`, `group: "navigation"` (give it an icon such as `$(add)`; verify whether
  `shortTitle` shows text in 1.106.3). `menus.commandPalette`: same `when`.
- [x] `capabilities.untrustedWorkspaces.description`: mention the workspace board list.

### E. Extension Settings page: follow-up, not in this task

`src/extensionSettings/` (controller, `pageModel.ts`, `pageProtocol.ts`, `src/webview/extensionSettingsPage.ts`) manages only the
machine-level `boardFolders`: a two-way protocol (add/remove with a folder picker), strict message validation and tests. The
workspace list is per workspace folder (multi-root needs a folder selector and a different write target), which would roughly
double that page's model, protocol, script and tests. Decision: record it as a follow-up task ("Settings page: This Workspace
list"); this task manages the workspace list from the notification, the editor-title/palette command, the Boards view menu and
the Settings JSON (the setting is documented). The `boardFolders` Settings page keeps working untouched.

### F. Tests (`src/test/`)

- [x] `src/test/board/boardInstallState.test.ts`: key match, identity match with another folder, undefined identity, invalid entry's key
  counts, case folding.
- [x] `src/test/board/boardManifest.test.ts`: `parseBoardManifestText` (BOM, bad JSON, array, valid).
- [x] `src/test/extensionSettings/workspaceBoardsSettings.test.ts`: `normalizeWorkspaceEntry` (absolute, drive, `..`, `./`, trailing
  slash, backslashes, empty), add/remove/duplicates, `relativeToFolder`.
- [x] `src/test/extensionSettings/boardFoldersSettings.test.ts`: `findOwnFolderEntry` incl. `~` entries.
- [x] `src/test/board/boardRegistry.integration.test.ts` (existing style): a workspace-list entry as a board and as a container;
  `source` is `workspace`; the same folder in `.boards/` + list + `boardFolders` appears once; an escaping entry (and a symlink
  escape where the platform allows) is ignored with a warning; changing the setting rescans.
- [x] `src/test/permissions/`: a board from the workspace list is `restricted` in an untrusted workspace (reuses `source: 'workspace'`).
- [x] `src/test/boardInstall/boardOrigin.test.ts`, `addBoardController.test.ts` (fake ports: notification once per folder per
  session; buttons depend on being inside a workspace folder; Don't Ask Again; add/remove writes with the right target and value;
  quick pick; context key set/cleared); tree model tests for the tokens and `package.json` menu rules via the model.

### G. Docs

- [x] `guides/boards.md`: new section "Board lists: This Workspace and All Workspaces" (the two settings, relative-path rule and
  the "inside the workspace" restriction, the notification, Add Board button, Boards view menu, no copying, Restricted Mode
  note, `persephoneBoards.suggestAddingBoards`); adjust "Your first board" to mention the workspace list.
- [x] `guides/permissions.md`: workspace-list boards count as workspace boards; README Features bullet if it fits;
  `package.json` setting descriptions (done in A/D); `doc/persephone-subset.md` unchanged (no board API change).
- [ ] Verify in the isolated test instance (CDP): manifest outside the workspace (All Workspaces only), manifest inside a
  sub-folder (both buttons), multi-root, Restricted Mode; menus per origin; committed `.vscode/settings.json` content.

## Concerns / Open questions

1. **Containment is security-critical.** The workspace list is repo-controlled: lexical rejection plus `realpath` containment
   (new in the registry via an injectable `realpath`) are required, and tested. `.boards/` symlinks have no such check today
   (noted, out of scope).
2. **Restricted Mode via "All Workspaces".** A manifest inside the current workspace added to `boardFolders` becomes
   `source: 'folders'` and leaves Restricted Mode gating in this window. Options: (a) accept (explicit click, normal permission
   prompt); (b) for a manifest inside a workspace folder in an untrusted workspace, hide **Add for All Workspaces** and offer only
   This Workspace. Proposal: (b) for the notification, (a) for the explicit menus. Needs the user's call.
3. **A workspace-list board in `.boards/` and `boardFolders`** appears once as `workspace`; Add to All Workspaces is then invisible
   here but real elsewhere; the menu switches to "Remove from All Workspaces" (decided from the list).
4. **Grants** keep working across lists (grant key is `id|folderKey`) and survive Remove.
5. **User-scope value of the `resource` setting** is ignored on purpose (only folder/workspace values count), which differs from
   VS Code's merged view; documented in the setting description.
6. **Single-folder workspace write target**: `WorkspaceFolder` vs `Workspace`, verify; `.code-workspace` multi-root files hold
   workspace-level values, but the plan writes the per-folder file, so relative paths always resolve against that folder.
7. **Remote / WSL / Dev Containers**: `boardFolders` writes land in the remote machine's user settings; the workspace list is
   relative, so it travels with the repo. Non-`file` URIs: workspace list works lexically only; `boardFolders` offer is skipped.
8. **Incompatible or invalid manifests** are not offered (and the button is hidden); confirm.
9. **Startup race**: decide only after the first registry scan; context key starts `false`.
10. **Palette/title wording**: the user asked for "Add Board for All Workspaces" before the workspace list existed; with two lists
    the command asks via quick pick, so its palette title should be neutral ("Add Board"). Confirm.
11. **Context values** are a cross-cutting change (existing `==` rules and exact-string tests move to token-aware regexes).
12. **Settings page** for the workspace list is a follow-up (section E); confirm that scope split.
13. Precedence: a workspace-list board that duplicates the identity of a `.boards/` board of another folder is dropped with the
    existing duplicate warning; no new rule.

## Acceptance criteria

- [ ] `persephoneBoards.workspaceBoards` (resource scope) entries relative to a workspace folder make boards appear under
  "Workspace" in the Boards view, for a board folder and for a container; multi-root reads per folder; changes rescan.
- [ ] Absolute entries, `..` escapes and symlinks leaving the folder are ignored with a logged warning.
- [ ] Workspace-list boards are `restricted` in an untrusted workspace exactly like `.boards/` boards; grants keyed as before.
- [ ] A folder reachable from several lists is listed once; the precedence is `.boards/`/workspace list, `boardFolders`, global storage.
- [ ] Opening a valid, not-installed manifest shows the notification; **Add to This Workspace** appears only for a manifest inside a
  workspace folder and writes the relative path with `WorkspaceFolder`; **Add for All Workspaces** appends the absolute path to
  the user `boardFolders`; no files are copied; the board appears without a reload and the offer stops.
- [ ] **Don't Ask Again** sets `persephoneBoards.suggestAddingBoards` to `false` (user); dismissing does not re-offer that folder
  in the session.
- [ ] No notification or button for known folders, identity matches, invalid or incompatible manifests.
- [ ] Editor-title **Add Board** and the palette entry show only for a not-installed active `board-manifest.json`, ask which list
  through a quick pick (no question when only All Workspaces applies), and disappear after the add.
- [ ] Boards view menus follow the origin table (a `.boards/` board shows only Add to All Workspaces; container-derived and
  global-storage boards show no Remove item); Remove writes only the matching exact entry (an empty list becomes the default).
- [ ] No manifest parsing outside `src/board/`; list rules reused, not copied; `src/extension.ts` only wires.
- [ ] Unit/integration tests per section F, `npm run typecheck`, `npm run lint`, `npm test` pass.
- [ ] `guides/boards.md`, `guides/permissions.md`, `package.json` descriptions updated; dashboard entry updated; the Settings-page
  follow-up is recorded.

## Verification (main session, 2026-11-29)

In the user's VS Code (single-folder workspace, a board under `.persephone/boards/` outside `.boards/`):

- Opening its `board-manifest.json` showed the notification with **Add to This Workspace**, **Add for All Workspaces** and
  **Don't Ask Again**, and the editor-title **Add Board** button.
- **Add Board** asked "Which list?" (This Workspace / All Workspaces). This Workspace wrote
  `"persephoneBoards.workspaceBoards": [".persephone/boards/Time"]` to `.vscode/settings.json` (the `WorkspaceFolder` write works
  for a single-folder workspace); the board appeared under Workspace and the button disappeared.
- Boards view menu: **Remove from This Workspace** + **Add to All Workspaces**; after Add to All Workspaces the user
  `boardFolders` got the absolute path and the menu switched to **Remove from All Workspaces**. Both removes restored the
  defaults and the **Add Board** button came back.
- Not checked live (covered by tests): multi-root, Restricted Mode for workspace-list boards, symlink escapes, Don't Ask Again.
- Nit: the stored absolute path has a lower-case drive letter (`c:\...`, from `Uri.fsPath`); it works.

### Follow-ups from the user's test (2026-11-29)

- The session limit now means "do not ask twice while it stays uninstalled": a folder that becomes listed is forgotten, so
  after it is removed from a list the notification comes again (`AddBoardController.forgetInstalled`, test "a folder that was
  installed and then removed is offered again"). Verified in VS Code: Add to This Workspace, then Remove from This Workspace
  with the manifest active, showed the offer again.
- The editor-title **Add Board** button has its own icon, a "+" with the Persephone flower (`media/add-board-dark.svg`,
  `media/add-board-light.svg`), instead of `$(add)`; it still shows only for a not-installed `board-manifest.json`.
- The `folders` source is labelled **All Workspaces** (was "Folders") in the Boards tree group, the Board Settings page source
  line and the trust prompt, matching the list names.

## Related

- Roadmap: [doc/roadmap.md](../../roadmap.md)
- Code: `src/board/boardSources.ts`, `src/board/boardRegistry.ts`, `src/extensionSettings/boardFoldersSettings.ts`, `src/fs/pathGuard.ts`
