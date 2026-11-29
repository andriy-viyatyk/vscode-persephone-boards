---
id: US-058
kind: task
title: "Settings page: This Workspace board list"
status: done
priority: medium
dependsOn: [US-057]
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [settings, boards, webview]
---

# US-058: Settings page: This Workspace board list

**Epic:** none (standalone). Depends on US-057 (the setting `persephoneBoards.workspaceBoards`, the pure list rules and the
`boardFolderKey` / `findOwnFolderEntry` exports). This plan is written against the US-057 plan, not the files it is editing now.

## Goal

The extension Settings page (gear in the Boards view) manages both board lists:

- **All Workspaces**: the existing "Board folders" section (user-scope `persephoneBoards.boardFolders`), renamed and reworded.
- **This Workspace** (new): `persephoneBoards.workspaceBoards` per workspace folder. Add through a folder picker limited to the
  workspace folder (stored relative), remove an entry, and show entries that discovery ignores greyed with the reason.

## Background

Verified against the source on 2026-11-29.

### How the existing board-folders section works

- **State**: `src/extensionSettings/pageModel.ts` `buildExtensionSettingsState(facts)` copies `facts.folders` to
  `state.boardFolders: string[]` (the plain list; no validity info).
- **Protocol** (`pageProtocol.ts`, DOM-free, compiled by both programs): commands `{ type: 'addBoardFolder' }` (no payload; the
  host opens the picker) and `{ type: 'removeBoardFolder'; value: string }`. `parsePageCommand` is a strict `switch`: unknown
  type, non-record, or a `value` that is not a non-empty string of at most `MAX_VALUE_LENGTH` (4096) returns `undefined`.
  Host messages (`state`, `pageError`) are validated page-side by `parseHostMessage` / `validState`.
- **Controller** (`extensionSettingsController.ts`): `handle()` parses, logs and ignores invalid messages, runs `run(command)`,
  then always re-renders (`render()` posts the full state; only the latest render posts, generations guard races). A thrown
  error posts a generic `pageError`. `addBoardFolder`: `ports.pickFolder()`, then `addBoardFolder(list, picked, home)` (pure;
  `undefined` = refused or duplicate), then `ports.writeBoardFolders(next)`. `removeBoardFolder`: acts only when the exact value is
  in the current list (the page cannot remove something it could not have listed), writes `removeBoardFolder(...)` (empty ->
  `undefined` = default).
- **Ports** (`extensionSettingsPorts.ts`): `readBoardFolders` (`getConfiguration('persephoneBoards').get`, filtered to strings),
  `writeBoardFolders` (`update(..., ConfigurationTarget.Global)`), `pickFolder` (`showOpenDialog`, folders only, `file`
  scheme only, returns `fsPath`), `onDidChangeSettings` filtered by `WATCHED_SETTINGS` (`affectsConfiguration`), which the
  controller turns into `refresh()`. The controller also refreshes on `registry.onDidChange` and `mcp.onDidChangeStatus`.
- **Page** (`src/webview/extensionSettingsPage.ts`): static shell (`pageHtml.ts`, strict nonce CSP, no inline styles, only
  `--vscode-*` through `PAGE_STYLE` in `src/pageShell/pageShell.ts`: `.muted`, `.error`, `.row-head`, `.row-error`,
  `button.secondary`, `button:disabled`); `renderFolders()` builds `<li><div class="row-head">` with `textContent` and
  `removeButton(label, command)`; `renderState` calls the three renderers; the page re-posts `ready` on every show. IDs:
  `folders-section`, `folders-heading`, `folders-empty`, `folders-list`, `btn-add-folder`.
- **Tests** (`src/test/extensionSettings/`): `pageProtocol.test.ts` (commands and host-message validation), `pageModel.test.ts`,
  `extensionSettingsController.test.ts` (fake ports with a `calls` log, a `folders` array, `lastState()`),
  `boardFoldersSettings.test.ts`, `pageHtml.test.ts` (exact CSP string, no inline styles or colors, **exactly 4 `<h2>`**: this
  count changes).
- The page shows no workspace information except `mcp.workspaceFolders` (strings from `McpServerStatus`).

### What the workspace list needs differently

| | All Workspaces (`boardFolders`) | This Workspace (`workspaceBoards`) |
|---|---|---|
| Scope | machine, user file only | resource, per workspace folder |
| Write | `Global` | `WorkspaceFolder` + folder URI |
| Read | `get` | `inspect().workspaceFolderValue ?? workspaceValue` (US-057 decision) |
| Entry | absolute (or `~`) | relative to the folder, `/`-separated, must stay inside |
| Picker | anywhere | inside the folder, refuse outside |
| Targets | one list | one list per workspace folder |

### Decisions

1. **Multi-root: one sub-list per workspace folder**, not a folder selector. The page is a summary page where nothing else hides
   state behind a selector; folder counts are small and each list is short; a sub-list is always visible with its own
   **Add folder** button, so nothing is edited against a hidden selection. Sub-list heading: the folder name (`h3`) with the
   full path as muted text. A single-folder workspace shows one sub-list the same way. No workspace folder: the section shows
   "Open a folder to keep a board list in the workspace." and no controls.
2. **Folder identity on the wire**: the state carries per folder `id` (the folder URI string), `name`, `path` (display path)
   and `canEdit` (local `file` scheme). Commands carry `folderId`; the host resolves it against its own current
   `workspaceFolders` by exact match and ignores unknown ids. The page never sends a path to write.
3. **Remove** carries `folderId` + `value` (the exact stored string). The host acts only when `value` is in that folder's
   current list, as `removeBoardFolder` does today. It uses `removeWorkspaceBoard` (US-057) and writes `undefined` when empty.
4. **Add**: `{ type: 'addWorkspaceBoard', folderId }`; the host opens `showOpenDialog({ defaultUri: folderUri, ... })`, takes the
   pick and runs `relativeToFolder(folder.fsPath, picked.fsPath)` (US-057). `undefined` (outside, or the folder itself: an
   empty entry is not useful) shows `showWarningMessage('Pick a folder inside <name>. A workspace board list can only point
   inside the workspace folder.')` and writes nothing (a page message would be wiped by the re-render). Otherwise
   `addWorkspaceBoard(list, relative)`; a duplicate gives an information message "Already listed." and no write; else the write
   at `WorkspaceFolder`.
5. **Invalid rows**: the model builds per folder `entries: { value, valid, reason? }[]`. A new pure module
   `src/extensionSettings/workspaceBoardsView.ts` (`describeWorkspaceEntries(list)`) classifies each stored string with the
   US-057 `normalizeWorkspaceEntry` (one rule set): `undefined` means invalid, and the reason comes from cheap lexical checks on
   the raw value: empty ("Empty entry."); absolute, drive, `~` or `${userHome}` ("Absolute paths are not allowed here. Use a
   path relative to the workspace folder."); leading or net `..` ("The path leaves the workspace folder."); otherwise ("Not a
   valid relative path."). Valid rows show the stored text. Invalid rows are dimmed (`--vscode-disabledForeground`) with the
   reason as muted text, and **keep their Remove button**. A symlink leaving the folder is only caught by the registry's
   `realpath` check at scan time; the page does no file system work (concern 4).
6. **Restricted Mode**: VS Code allows editing `.vscode/settings.json` in an untrusted workspace, and the list only makes boards
   discoverable; they stay `restricted` like `.boards/` boards (US-057). So the page still allows add and remove and shows a
   muted note while `vscode.workspace.isTrusted` is false: "This workspace is not trusted: boards from this list are restricted
   until you trust it." (state `trusted: boolean`; `onDidGrantWorkspaceTrust` refreshes).
7. **Naming and order**: headings become "All Workspaces" (was "Board folders"; intro: "Board folders for every VS Code window,
   stored in your user settings. Use absolute paths.") and "This Workspace" (intro: "Board folders for this workspace, stored in
   `.vscode/settings.json` and shared with the repo. Paths are relative to the workspace folder and stay inside it."). Order:
   MCP, This Workspace, All Workspaces, Editor associations, More. Existing ids `folders-*`, `btn-add-folder` and the
   `boardFolders` state and commands are kept (no rename churn); new ids are `workspace-boards-*`.

## Implementation plan

Prerequisite: US-057 merged (`persephoneBoards.workspaceBoards`, `workspaceBoardsSettings.ts`, `boardFolderKey`,
`findOwnFolderEntry`, `BoardSourceEnvironment.workspaceBoardEntries`).

### A. Pure model and protocol

- [x] `src/extensionSettings/workspaceBoardsView.ts` (new, pure, no `vscode`): `describeWorkspaceEntries(list)` as in decision 5;
  reuses `normalizeWorkspaceEntry` from `workspaceBoardsSettings.ts`.
- [x] `src/extensionSettings/pageProtocol.ts`:
  - `PageCommand` gains `{ type: 'addWorkspaceBoard'; folderId: string }` and `{ type: 'removeWorkspaceBoard'; folderId: string;
    value: string }`; `parsePageCommand` validates both with `boundedString`.
  - Types `WorkspaceEntryRow { value; valid; reason? }`, `WorkspaceFolderSection { id; name; path; canEdit; entries }`,
    `WorkspaceBoardsSection { trusted: boolean; folders: WorkspaceFolderSection[] }`; `ExtensionSettingsState.workspaceBoards`.
  - `validState` gains `validWorkspaceBoards` (folder records, `entries` records with boolean `valid`, optional string `reason`).
- [x] `src/extensionSettings/pageModel.ts`: `ExtensionSettingsFacts` gains `workspaceFolders: readonly { id; name; path; canEdit;
  entries: readonly string[] }[]` and `workspaceTrusted: boolean`; `buildExtensionSettingsState` maps them through
  `describeWorkspaceEntries`.

### B. Controller and ports

- [x] `extensionSettingsController.ts`: `ExtensionSettingsPorts` gains `workspaceFolders(): readonly { id; name; path; canEdit }[]`,
  `readWorkspaceBoards(folderId): string[]`, `writeWorkspaceBoards(folderId, value | undefined)`,
  `pickWorkspaceFolder(folderId): PromiseLike<string | undefined>` (the picked `fsPath`), `isWorkspaceTrusted()`, `warn(message)`
  and `info(message)` (user messages; the controller stays `vscode`-free). `render()` builds the folder facts. `run()`:
  - `addWorkspaceBoard`: unknown `folderId` or `!canEdit` is ignored (one log warning); pick; `relativeToFolder(folder.path,
    picked)`; undefined -> `ports.warn(...)`; `addWorkspaceBoard(list, relative)`; undefined -> `ports.info('Already listed.')`;
    else `writeWorkspaceBoards`.
  - `removeWorkspaceBoard`: unknown folder, or `value` not in that folder's list -> ignore; else write
    `removeWorkspaceBoard(list, value)`.
  The existing `addBoardFolder` / `removeBoardFolder` handling stays unchanged.
- [x] `extensionSettingsPorts.ts`: implement with `vscode.workspace.workspaceFolders` (find by `uri.toString()`);
  read `getConfiguration(CONFIG_SECTION, folder.uri).inspect<string[]>('workspaceBoards')` as
  `workspaceFolderValue ?? workspaceValue`, reusing the reader US-057 puts in `createVsCodeEnvironment` (export it from
  `src/board/boardSources.ts` if it is private; do not duplicate); `update(key, value, ConfigurationTarget.WorkspaceFolder)` with
  the same single-folder fallback outcome as US-057 (concern 6 there); `showOpenDialog({ defaultUri: folder.uri,
  canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Add to This Workspace', title: 'Select a
  board folder inside <name>' })`; `isWorkspaceTrusted` from `vscode.workspace.isTrusted`. `WATCHED_SETTINGS` gains
  `persephoneBoards.workspaceBoards`; `onDidChangeSettings` also fires on `workspace.onDidChangeWorkspaceFolders` and
  `workspace.onDidGrantWorkspaceTrust`.
  A non-`file` folder (virtual workspace) gets `canEdit: false`: existing entries still list, with the muted "Editing is
  available for local folders only." and no Add button. A remote window works (the picker browses the remote, URIs are `file`
  on that host, as for the boardFolders picker).

### C. Page

- [x] `src/extensionSettings/pageHtml.ts`: new `<section id="workspace-boards-section" aria-labelledby="workspace-boards-heading">`
  (h2 "This Workspace", intro, `#workspace-boards-note` for the trust note, `#workspace-boards-none` hint,
  `#workspace-boards-folders` container) placed before the folders section; rename the folders heading to "All Workspaces" with
  the intro from decision 7 (ids kept).
- [x] `src/webview/extensionSettingsPage.ts`: `renderWorkspaceBoards(section)`: per folder a block with `h3` (name), muted path,
  an empty hint, a `<ul>` of rows (`textContent` only; invalid rows get class `invalid` and a muted reason line; Remove always
  present, `aria-label` "Remove <value> from <name>") and an **Add folder** button (hidden when `!canEdit`) sending
  `addWorkspaceBoard` with that folder's id. No `id` attributes inside the generated blocks (classes only). Called from
  `renderState`.
- [x] `src/pageShell/pageShell.ts` `PAGE_STYLE`: only if needed, an `li.invalid` rule using `--vscode-disabledForeground` and
  an `h3` rule; no hardcoded colors.

### D. Tests (`src/test/extensionSettings/`)

- [x] `workspaceBoardsView.test.ts`: each reason (empty, absolute posix and drive, `~`, `${userHome}`, `..`, `a/../../b`), valid
  entries (`./x/`, backslashes as US-057 normalizes them), order preserved.
- [x] `pageProtocol.test.ts`: both new commands valid and invalid (missing, empty, oversize, non-string `folderId` / `value`);
  `parseHostMessage` accepts the new state and rejects a malformed `workspaceBoards`; update the sample state.
- [x] `pageModel.test.ts`: no folders; single; multi-root; invalid rows carry reasons; `trusted`; the state still has no token.
- [x] `extensionSettingsController.test.ts` (extend the fake ports): add in folder B writes to B only (the recorded write has
  the folder id); a pick outside or the folder itself -> `warn`, no write; duplicate -> `info`, no write; remove the exact
  value; remove of an unlisted value, unknown folderId or `!canEdit` is ignored; an empty list writes `undefined`; a settings
  event re-renders; invalid entries are flagged and removable; the `boardFolders` tests stay green.
- [x] `pageHtml.test.ts`: 5 headed sections; still no inline style or colors.
- [ ] Manual in the isolated test instance (CDP): single folder, multi-root (independent lists), no folder, `../x` and an
  absolute entry greyed with the reason, add inside and outside the folder, remove to empty (the key disappears from
  `.vscode/settings.json`), hand-edit the JSON and watch the page refresh, untrusted note, light and dark screenshots.

### E. Docs

- [x] `guides/boards.md`: in the US-057 section on the two lists add: "Both lists can be edited on the Persephone Boards
  Settings page (gear in the Boards view): **This Workspace** per workspace folder, **All Workspaces** for your user settings."
- [x] README Features bullet only if US-057 added one for the lists; `doc/persephone-subset.md` unchanged (no board API change).

## Decisions for implementation (main session, 2026-11-29)

The user asked for US-058 to be implemented right after US-057; the open points use the main session's recommendations
(the user may still redirect them):

- Concern 2: editing is **allowed** in Restricted Mode, with the muted note "Boards from this list stay limited until you
  trust the workspace."
- Concern 7: headings and order are MCP, **This Workspace**, **All Workspaces** (setting key and message names unchanged).
- Concern 9: group the new members as one `workspaceBoards` port object.
- US-057 verified that the `WorkspaceFolder` write works in a single-folder workspace (concern 1 closed).

## Concerns / Open questions

1. **Single-folder write target** (US-057 concern 6): `WorkspaceFolder` vs `Workspace`; this task uses the same helper and outcome;
   verify once in the test instance.
2. **Restricted Mode (decision 6)**: allow editing and show a note (VS Code allows it, boards stay restricted). Alternative:
   disable Add while untrusted. Proposal: allow. Needs the user's confirmation.
3. **Sub-lists vs a selector (decision 1)**: sub-lists chosen; a workspace with many folders makes the page long. Accepted.
4. **Symlink escape and missing folders are not flagged**: the page does lexical checks only (no file system work in the
   settings controller); discovery ignores and logs them, but the row looks valid. Optional follow-up: an injected `exists` /
   `realpath` port.
5. **Untrusted page, trusted host**: `folderId` is resolved against the host's own folders, `value` must match a current entry,
   the picked path is checked by `relativeToFolder` in the host; a hostile `.vscode/settings.json` can only put strings in the
   list, which are rendered with `textContent`.
6. **User-scope value of the `resource` setting** is ignored (US-057 decision): not shown or edited here; the intro says the
   list lives in the workspace settings.
7. **Heading rename** to "All Workspaces": the setting key and message names stay; confirm the wording and the section order
   (This Workspace first).
8. **Virtual workspaces**: editing is disabled per folder; acceptable since discovery there is lexical-only.
9. **`ExtensionSettingsPorts` growth**: seven new members; if it feels heavy, group them as one `workspaceBoards` port object
   (same behavior).

## Acceptance criteria

- [ ] The Settings page shows "This Workspace" and "All Workspaces" sections; the latter behaves exactly as the old "Board folders".
- [ ] No workspace folder: hint, no controls. One folder: one list. Multi-root: one list per folder, edited independently.
- [ ] **Add folder** opens the picker at the workspace folder; a folder inside it is stored as a relative `/` path in that
  folder's `.vscode/settings.json`; a pick outside (or the folder itself) writes nothing and shows a message; duplicates are not
  added.
- [ ] **Remove** deletes exactly that entry; the last removal clears the setting key.
- [ ] Absolute, `..`, empty and other invalid entries are shown dimmed with the reason and can be removed.
- [ ] Hand edits to the setting, workspace-folder changes, add/remove and trust changes refresh the page; the Boards view agrees
  with the list.
- [ ] Every new command is strictly validated in the host; unknown folders and unlisted values are ignored; the page uses
  `textContent` and `--vscode-*` variables only.
- [ ] Untrusted workspace: a muted note; editing still works; boards stay restricted (US-057).
- [ ] `guides/boards.md` mentions the Settings page; tests per section D; `npm run typecheck`, `npm run lint`, `npm test` pass.

## Related

- Depends on: [US-057](../US-057-add-board-all-workspaces/README.md) (section E and "Decisions on the concerns")
- Roadmap: [doc/roadmap.md](../../roadmap.md)
- Code: `src/extensionSettings/`, `src/webview/extensionSettingsPage.ts`, `src/pageShell/pageShell.ts`

## Verification (main session, 2026-11-29)

In the user's VS Code (single-folder workspace): the page shows MCP, **This Workspace** (the folder name and path, "No boards
listed for this folder.", **Add folder**) and **All Workspaces**. Entries written to `.vscode/settings.json` appeared without a
reload; `../outside` was dimmed with "The path leaves the workspace folder." and its **Remove** removed only that entry.
Not checked live: the native folder picker (not visible over CDP), the Restricted Mode note, multi-root sub-lists (covered by
tests).
