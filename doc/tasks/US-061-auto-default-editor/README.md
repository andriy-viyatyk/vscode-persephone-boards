---
id: US-061
kind: task
title: Boards with file masks become the default editor automatically
status: done
priority: high
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [editor, associations, boards]
---

# US-061: Boards with file masks become the default editor automatically

## Goal

A board that declares `fileMasks` (any `editorPriority`) becomes the default editor of those files **without the
user running a command**: when the board appears, when its manifest changes, and for existing boards at activation. The user
keeps the last word: if they change the default with VS Code's own UI ("Reopen Editor With..." then "Configure default editor
for '*.x'...") or remove the mapping, the extension never re-asserts it. "Use Board as Default Editor..." and "Stop Using..."
become troubleshooting tools (the explicit pin).

## Background

All file:line references were re-checked against the current source on 2026-11-29 (one `grep -n` pass per file).

### How it works today

- **One custom editor**, `persephoneBoards.editor`, selector `*`, priority `option` (`package.json` contributes; id constant
  `EDITOR_VIEW_TYPE`, `src/host/boardEditorProvider.ts:16`). `option` means VS Code offers it in "Open With" but never picks it on
  its own; only a `workbench.editorAssociations` entry makes it the default. Roadmap row: `doc/roadmap.md:49`.
- **Two settings are written together** by `addAssociation` (`src/associations/editorAssociationsSettings.ts:120-136`):
  `persephoneBoards.editorAssociations` (`mask -> board id`; declared at `package.json:89-97`, scope `window`) first, then
  `workbench.editorAssociations` (`mask -> "persephoneBoards.editor"`); a failed second write restores the first.
  `removeAssociation` (`:139-148`) deletes our board entry and the workbench entry only when it still names our view type.
- **Targets**: `'user'` = `ConfigurationTarget.Global`, `'workspace'` = `ConfigurationTarget.Workspace`
  (`createVsCodeAssociationStore`, `editorAssociationsSettings.ts:151-162`, the only place that calls `getConfiguration().update`
  for these keys). The command asks for the target when a workspace is open (`src/associations/associationCommands.ts:126`); the
  agent's `boards[..].associate` defaults to `workspace` when a workspace is open (`src/agent/vscode/boardsPort.ts:291`).
- **Commands**: `useAsDefaultEditor` (`associationCommands.ts:99-146`): pick board, pick one mask (only masks accepted by
  `isEditableMask`, `src/board/fileMask.ts:145-150`: no `/ { } [ ] ( ) | + ^ $ \ !` and no `**`), pick target, confirm replacing a
  foreign `workbench.editorAssociations` entry, write. `stopUsingAsDefaultEditor` (`:148-179`) lists `ownedAssociations`
  (`editorAssociationsSettings.ts:95`, everything in `persephoneBoards.editorAssociations`) and removes the chosen ones.
  Candidates need `isOpenable` and an editable mask (`:85-88`).
- **Which board renders a file** (`resolveBoardForFile`, `src/board/boardResolution.ts:55-75`): (1) the
  `persephoneBoards.editorAssociations` map **wins over everything**, longest matching mask first (`fromAssociation`, `:38-53`;
  user values then workspace values, workspace wins per key, `editorAssociationsSettings.ts:82-93`); (2) otherwise boards whose
  `fileMasks` match the basename and whose `folderMasks` allow the folder (`fileMask.ts:125-138`); the highest `editorPriority`
  wins (`boardResolution.ts:68-73`); a tie returns `choose` (`:74`), and `BoardEditorProvider` shows a quick pick and remembers
  the answer per document in `workspaceState` (`boardEditorProvider.ts:68-88`); (3) no board: an error page with "Reopen as
  text" (`boardEditorProvider.ts:92-94`, `:124-130`; `resolveBoardForFile` returns `none` at `boardResolution.ts:66`).
  **Consequence:** step 2 already works with no entry in `persephoneBoards.editorAssociations`, and a board-setting entry would
  turn an automatic, priority-based default into a hard pin (a later higher-priority board or a tie would never be resolved).
- **"default editor" marker** in the Boards tree (US-036): `src/views/boardTreeModel.ts:174-176` computes `defaultFor` = masks
  whose value in the associations map equals the board id (map = `mergedBoardAssociations`, `editorAssociationsSettings.ts:82`),
  used for the "default editor · ..." description (`:181`), the tooltip (`:188`) and `defaultEditor: true` (`:192`). It never
  looks at `workbench.editorAssociations`, so it is stale after a VS Code UI override and blind to workbench-only entries.
  `defaultEditorFor` in `boardsPort.ts:89-91` uses `ownedAssociations` (the same limits). `onAssociationsChanged` fires only for
  `persephoneBoards.editorAssociations` (`src/extension.ts:254-258`).
- **Manifest**: `fileMasks` and `editorPriority` are parsed in `src/board/boardManifest.ts` (`normalizeFileMasks`, `:151`;
  `editorPriority` finite number above 0, else 0, `:169-173`). `ParsedManifest.wantsDefault = editorPriority > 0` (`:207`) exists
  and is **unused** outside tests (`grep wantsDefault src`). The editor template ships `editorPriority: 10`
  (`templates/editor/board-manifest.json`), so every agent-created editor board asks to be the default.
- **Registry**: `BoardRegistry.onDidChange` fires only when the scanned list signature really changed, and the per-entry
  signature includes the manifest text (`src/board/boardRegistry.ts:20-21`, `:129-140`); sources changing also rescan (`:45`).
  `extension.ts:238` runs the first `registry.refresh()` after activation. Boards come from workspace `.boards/` and
  `persephoneBoards.workspaceBoards` (`source: 'workspace'`), `persephoneBoards.boardFolders` (`'folders'`) and the global
  storage folder (`'global'`) (`src/board/boardEntry.ts:15-17`); order = source rank then name (`boardRegistry.ts:15`, `:125`).
- **Agent create path**: `createBoardFromTemplate` (`src/agent/vscode/boardCreator.ts:39-114`) writes the files, calls
  `registry.refresh()` (`:92`) and waits for `registry.onDidChange` (`:93-103`). It writes no association. Agent calls that
  change anything are refused in Restricted Mode (`src/agent/nodes/boardsNode.ts:154`).
- **Trust**: `createVsCodeTrustState()` (`src/permissions/workspaceTrust.ts`) exposes `isTrusted()` and `onDidGrantTrust`; the
  manifest `capabilities.untrustedWorkspaces` is `limited` (`package.json:56-61`). Workspace boards get limited permissions until
  trust (`src/permissions/permissionService.ts:65-68`). No association code checks trust today.

### The editor and the fallback today

- Custom editor contribution (`package.json:511-522`): `viewType` `persephoneBoards.editor`, `displayName` "Persephone Board",
  selector `filenamePattern: "*"`, `priority: "option"`. In VS Code `option` is the priority for an editor that is offered but
  never chosen automatically (`RegisteredEditorPriority.option`, `src/vs/workbench/services/editor/common/editorResolverService.ts:146`;
  `microsoft/vscode` main). That it appears under Explorer "Open With..." and "Reopen Editor With..." for any file is the
  expected behaviour but **not yet verified here**; the user reported being unable to pick the board without first making it
  the default (verification step in Acceptance).
- "Reopen as text" (`src/host/reopenAsTextCommand.ts:15-32`): command `persephoneBoards.reopenAsText <uri string>` finds the
  group holding a board tab for the uri (active group first), runs `vscode.openWith(uri, 'default', group.viewColumn)` and then
  closes the stale board tabs of that uri in that group via `tabGroups.close`. `'default'` is VS Code's text editor id
  (`DEFAULT_EDITOR_ASSOCIATION.id`, `src/vs/workbench/common/editor.ts:39-42`). An explicit editor id in `openWith` is not
  re-resolved through `workbench.editorAssociations`, so this cannot loop back into our editor.
- The error page "No board for this file" with a "Reopen as text" link is shown when `resolveBoardForFile` returns `none` or the
  board quick pick is cancelled (`boardEditorProvider.ts:75-95`, `:124-130`). `none` also covers a board that exists but is not
  openable (invalid, incompatible, no `index.html`): `isFileEditorCandidate` drops it (`boardResolution.ts:26-36`, `:66`).
- Settings tool facts for agents: object settings are replaced, not merged, and `settings.update` defaults to the **workspace**
  target when a folder is open (`src/agent/nodes/settingsNode.ts:52`, `:246`).

### Persephone (the reference)

- Persephone's custom-editor registry maps trusted and bundled boards' `fileMasks` / `editorPriority` to files
  (`C:\projects\persephone\src\renderer\api\boards\custom-editor-registry.ts:61-77`, `:470-492`); the default editor for a file is
  the match with the highest `editorPriority` (`src\renderer\api\boards\board-editor-source.ts:32-39`, `reduce` by `priority`).
  There is no per-user mapping setting: a board with `fileMasks` IS the default for matching files (priority decides among
  boards) and the others stay reachable through the editor switch. Custom Editor fields are "only honored when the board is
  **trusted**" (`C:\projects\persephone-boards\boards\font-viewer\CLAUDE.md:510`). `editorPriority` above 0 means "asks to be the
  default"; our `guides/boards.md` and `src/agent/guides/guidePages.ts:154` say the same. The automatic default is therefore
  Persephone's semantics; the user override is the VS Code-only part.

### How VS Code stores and resolves the default (microsoft/vscode `main`, fetched 2026-11-29)

`src/vs/workbench/services/editor/browser/editorResolverService.ts` (line numbers from that fetch):

- "Configure default editor for '*.x'..." ends in `setDefaultEditor` (`:553-571`) then `updateUserAssociationsForSetting`
  (`:584-588`), which builds the whole **merged** object (default + workspace + user values) and calls
  `configurationService.updateValue(settingId, newObject)` **with no target**. Choosing the natural default editor removes the
  entry instead (`:560-566`).
- Resolution merges default, workspace and user values with **workspace winning over user per key**
  (`getAllUserAssociationsForSetting` / `mergeEditorAssociationSettings`, `:477-500`); matching associations are sorted by glob
  length, longest first (`:464-466`). A user association for an editor with priority below `builtin` is still honoured
  (`getDefaultEditorSelection`, `:753-770`), which is why `option` priority plus a setting entry works.

`src/vs/workbench/services/configuration/browser/configurationService.ts` (fetched 2026-11-29): `updateValue(key, value)` with no
target (`:427-444`) calls `deriveConfigurationTargets` (`:1201-1228`), which returns the **first target where the key already has
a value**, in this order: workspace folder, workspace, user remote, user local, application; only when none is defined does it
return USER (`:1228`). So the built-in UI writes to **Workspace settings whenever a workspace value of
`workbench.editorAssociations` exists**, otherwise to User settings.

- Consequence 1 (user override signal): a user change of the default appears as the **`workbench.editorAssociations` entry for
  our mask naming another viewType, or gone**, in whichever scope VS Code wrote it.
- Consequence 2 (user target, decided): with only User-scope entries, the built-in UI also writes to User settings (the first
  defined scope is User, `:1201-1228`), so nothing is ever copied into a repo. The exception: a workspace that already has its
  own `workbench.editorAssociations` value; then the UI writes there and the workspace value wins per key
  (`editorResolverService.ts:477-500`). Rule 3 below reads the effective merged state, so it handles both.


## Design

Decisions marked "Decided (user, 2026-11-29)" were taken by the user; "Main-session judgment" items are for the user to confirm.

### Q1. What and where to write

- **Decided (user, 2026-11-29): always User settings** (`ConfigurationTarget.Global`) for every board source, workspace boards
  included. Nothing is ever written into a repository. The target logic of the earlier proposal is removed; the automatic path
  never calls the workspace target (the manual command keeps its target picker, `associationCommands.ts:126`).
- **The automatic path writes only `workbench.editorAssociations`**: `"<mask>": "persephoneBoards.editor"`;
  `persephoneBoards.editorAssociations` is NOT touched. Which board renders is decided by `resolveBoardForFile` step 2 (priority,
  then the quick pick on a tie, `boardResolution.ts:55-75`), so a later higher-priority board keeps working and cleanup has one
  setting to maintain. Only the manual commands pin a board in `persephoneBoards.editorAssociations` (they keep writing both
  settings as today: the explicit pin, the troubleshooting meaning).
- New functions next to `addAssociation` in `src/associations/editorAssociationsSettings.ts` (still the only module that writes
  these keys): `addWorkbenchAssociation(store, { mask })` (user target, workbench key only, copy of the user object like
  `addAssociation`, throws `AssociationSettingsError` on a non-object value) and `removeWorkbenchAssociation(store, { mask })`
  (removes only when the value is `EDITOR_VIEW_TYPE`, case-insensitive key, writes `undefined` when the object becomes empty).
- **VS Code's own UI after this**: "Configure default editor" writes the merged object with no target, which resolves to User
  unless the workspace already has its own value (`configurationService.ts:1201-1228`), so the repo-copy problem is gone
  (Background, Consequence 2). With the entry only in User scope there is no shadowing.

### Q2. Which boards and masks, and respecting the user's later choice

- **Decided (user, 2026-11-29): any openable board with at least one editable file mask**, regardless of `editorPriority`
  (`wantsDefault` no longer gates; `boardManifest.ts:207` stays for tests). `editorPriority` only orders several boards for the
  same mask (existing resolution; a tie gives the quick pick).
- **Decided (user, 2026-11-29): no deny list.** `*.md`, `*.json`, `*.js` and similar masks are applied like any other mask.
- **Main-session judgment, to mention to the user:** the all-files masks `*` and `*.*` are NOT applied automatically (they would
  take over every file the extension can open; the manual command can still set them). The user did not decide this one.
- A mask must pass `isEditableMask` (`fileMask.ts:145-150`).

**The "handled" ledger.** New module `src/associations/autoDefaultLedger.ts`, one map in `globalState` (user settings are global,
so one store; never synced; `workspaceState` is not used): key = mask (lower-case), value
`{ by: 'auto' | 'manual', boardId?, source?, workspace? }`. For `auto` entries `boardId`, `source` and `workspace` record the board
that caused the entry and, for `workspace`-source boards, the workspace folder URI string (or `.code-workspace` file) it was
applied from. `manual` = the user or agent acted through a command; the reconciler never touches it.

Rule, per openable board with an editable mask, in registry order, while `persephoneBoards.autoDefaultEditor` is on:

1. Skip `*` and `*.*`. Log once per mask.
2. **Ledger has the key (either value): skip.** A user removal or change is never undone; `Stop Using` and `dissociate` write
   `manual`.
3. **Read the effective `workbench.editorAssociations` for this mask** (case-insensitive key; user and workspace scopes, workspace
   over user per key): if any scope names another viewType, skip and do not record (the user's explicit choice; if they later
   delete it the mask is evaluated again, the normal meaning of removing an override). If it already names our view type and
   there is no ledger key, record `manual` (made by hand or by the old command) and write nothing.
4. **Several boards, same mask: no special case**: the entry is per mask; priority or the quick pick picks the board. Later boards
   find our entry in rule 3.
5. **Apply**: `addWorkbenchAssociation`, then `ledger.set(mask, { by: 'auto', boardId, source, workspace })` (settings first;
   if the ledger write fails, the next pass sees our own entry and records `manual`, which is safe).
6. **Trust**: a `workspace`-source board in an untrusted workspace is **not applied** (an untrusted repo must not write the
   user's global settings); it is applied after `onDidGrantTrust`. `folders` and `global` boards are applied in both.
7. **Cleanup** (`auto` keys only; never `manual`; if the entry no longer names our view type, only the ledger key is dropped).
   Entries are global, so a board that is merely absent because this workspace differs must NOT remove its entry (the fallback
   in Q4 handles that). For mask M with causing board B, remove the entry and the key only when:
   - no openable board in the registry lists M, and
   - either **B is present (`ok`) and no longer lists M** (manifest edited), or **B is absent and known gone for good**:
     for a `folders` or `global` source, B's folder no longer exists on disk while its container (the listed folder, or the
     global storage `boards` folder) still exists (an injected `exists(uri)` check, so an unmounted drive or missing container
     keeps the entry); for a `workspace` source, only when the current workspace equals the recorded `workspace` AND B's folder
     no longer exists; from any other workspace: keep;
   - if some other openable board still lists M: keep, and update `boardId` / `source` / `workspace` to that board;
   - cleanup is skipped for a pass while any board is `invalid` (broken JSON mid-edit) so a half-saved manifest cannot flap it.

`Use Board as Default Editor` and the agent's `associate` keep writing both settings and set `{ by: 'manual' }`; `Stop Using` and
`dissociate` set `manual` for the masks they remove.

### Q3. Triggers

New collaborator `src/associations/autoDefaultEditor.ts` (class `AutoDefaultEditor`; serialized runs like
`BoardRegistry.refresh`, one rerun when a trigger arrives during a run), created in `extension.ts`, disposed through
`context.subscriptions`:

- once after the first scan: `await autoDefault.reconcile()` right after `await registry.refresh()` (`extension.ts:238`) for
  existing boards (including boards created or edited while VS Code was closed);
- `registry.onDidChange` (new board, manifest edit, removed board, changed sources);
- `onDidGrantTrust` (Q2 rule 6);
- `onDidChangeConfiguration` for `persephoneBoards.autoDefaultEditor` (turning it on runs a pass; off does nothing, existing
  mappings stay);
- the pass does not retrigger itself (the registry does not watch settings; `extension.ts:254-258` only fires the tree event).
- **Agent create path**: `boards.create` already waits for the registry change (`boardCreator.ts:92-103`), so the registry event
  triggers the pass. To avoid the race where the agent opens the new file right after `create` returns, inject an optional
  `afterRegistered?: () => Promise<void>` into `BoardCreatorDeps` (wired to `autoDefault.whenIdle()`), and add to the create
  outcome note: "`*.note` now opens with this board (user settings). Files already open in the text editor stay open; reopen
  them." Already-open files are never converted.

### Q4. Fallback: a mapped file whose board is not available here

Entries are global, so a user-scope mapping can reach a workspace where the board does not exist (for example the board lives in
another workspace's `.boards/`).

- In `BoardEditorProvider.resolveCustomTextEditor` (`src/host/boardEditorProvider.ts:53-95`), when `resolveBoardForFile` returns
  `none` **and** the file was opened by default (the effective `workbench.editorAssociations` has an entry that names our view
  type and whose mask matches the basename, tested with `matchesFileMask`, so an explicit "Open With > Persephone Board" on an
  unrelated file still shows the explanatory page), reopen the file as text automatically.
- **API**: reuse the existing `persephoneBoards.reopenAsText` command (`reopenAsTextCommand.ts:15-32`): `vscode.openWith(uri,
  'default', viewColumn)` opens the built-in text editor in the same group and the command closes the stale board tab. Loop
  safety: an explicit editor id is not re-resolved through associations (`'default'` = `DEFAULT_EDITOR_ASSOCIATION.id`), and a
  per-uri guard in the provider (a `Set` of uris reopened in the last few seconds) stops a second attempt. View column: the
  command uses the group of the board tab, as today. Timing: do not close the tab inside `resolveCustomTextEditor`; call the
  command after the resolve returns (`setTimeout(0)` or a promise chain) and keep the panel html minimal until then. Known side
  effect: the new tab appears next to the old one before the old one closes (tab order and preview state may shift).
- **A non-modal information message** says "No board is available for X in this window; opened as text" and, when the registry
  has a board whose masks match but that is not openable, adds its `boardOpenBlocker` text (`src/board/boardOpenability.ts`),
  because `none` also covers invalid or incompatible boards.
- **What remains of the error page "No board for this file"**: a cancelled quick pick (tie between boards), an explicit
  "Open With" of the board on a file that no mask claims, and the case where the reopen command fails. Its "Reopen as text" link
  stays.

### Q5. Commands, setting, opt-out, marker

- Keep `persephoneBoards.useAsDefaultEditor` / `stopUsingAsDefaultEditor` (`package.json:146`, `:151`, menus `:392`, `:397`) and
  retitle/re-describe them as troubleshooting (final wording at review). `Use` still writes both settings, records `manual`, and
  is the only way to set `*` / `*.*`; `Stop Using` also offers ledger `auto` entries (workbench-only, no board-setting entry)
  and records `manual`.
- `persephoneBoards.editorAssociations` stays as the explicit pin; update its `markdownDescription` (`package.json:96`).
- New setting `persephoneBoards.autoDefaultEditor`, boolean, default `true`, scope `application` (as `persephoneBoards.mcp.enabled`
  and `suggestAddingBoards`, `package.json:98-110`): boards with file masks become the default editor automatically; turn off to
  manage associations by hand. Read through an injected getter.
- **One marker helper**: new pure module `src/associations/defaultEditorMarker.ts`, function
  `defaultMasksByBoard({ entries, boardMap, workbench })` returning `Map<boardId, mask[]>`. A board is the default for a mask when
  (a) the board setting maps the mask to it (manual pin) **and** the effective workbench entry for that mask names our view type,
  or (b) the effective workbench entry (workspace over user per key) for one of its masks names our view type, the board lists
  the mask, and it is the unique `editorPriority` winner for that mask among openable boards (ties: no marker). Used by
  `src/views/boardTreeModel.ts:174-176` and `src/agent/vscode/boardsPort.ts:89-91` (`defaultEditorFor`). `onAssociationsChanged`
  (`extension.ts:254-258`) also fires on `workbench.editorAssociations` changes so the marker follows a VS Code UI change.

### Q6. Agent guidance and docs

- **Recipe for an agent asked to change the default editor of a pattern.** Recipes live in `RECIPES` in
  `src/agent/guides/guidePages.ts:70-` (guide `guides["recipes"]`, steps in the fixed `path` + `args` line format); add a section
  "Change the default editor of a file type" there, and a short paragraph in `guides/boards.md`:
  1. path: `settings["workbench.editorAssociations"]` (read the current object and its layers; object settings are replaced, not
     merged: `src/agent/nodes/settingsNode.ts:52`);
  2. path: `settings.update` args: `["workbench.editorAssociations", { "<current entries>": "...", "*.md": "default" }, "user"]`
     (confirmed; pass `"user"` because the default target is the workspace when a folder is open, `settingsNode.ts:52`, `:246`);
     `"default"` is VS Code's text editor (`DEFAULT_EDITOR_ASSOCIATION.id`, `src/vs/workbench/common/editor.ts:39-42`); any
     other value is a viewType, `persephoneBoards.editor` for the board;
  3. add: the board's automatic mapping is then never re-applied (the entry names another editor, or the ledger key exists), and
     the user path is "Reopen Editor With..." then "Configure default editor for '*.x'...". If the workspace has its own
     `workbench.editorAssociations` value, it wins per key: read the layers in step 1.
- Docs that must change (priority 0 is no longer "Open With only"; every board with `fileMasks` becomes the default for them;
  priority only orders boards): `guides/boards.md:121-123` and `:131-132`; `README.md:17`; `src/agent/guides/guidePages.ts:154-157`
  (the `editorPriority` text says "above 0 asks to be the default editor"; `associate` becomes optional);
  `src/agent/nodes/boardsNode.ts:144,150,165`; `package.json:96`; `doc/persephone-subset.md:1138` (`editorPriority` row: parsed as
  today, no longer gates the VS Code default; priority orders boards); `doc/roadmap.md:124-126`. Persephone uses the priority as
  the default selector too, so this change brings the VS Code behaviour closer to it. `src/test/agent/guides.test.ts` checks
  `guides["..."]` references; keep them valid and cover the new recipe.

## Implementation plan

- [x] `src/associations/autoDefaultLedger.ts`: `AutoDefaultLedger` over an injected memento (`globalState`): `get/set/delete`,
  `list()`, value `{ by, boardId?, source?, workspace?, folder? }` (`folder` added: cleanup needs the folder of an absent board). No `vscode` import.
- [x] `src/associations/editorAssociationsSettings.ts`: `addWorkbenchAssociation` / `removeWorkbenchAssociation` (user target,
  workbench key only; remove only when the value is `EDITOR_VIEW_TYPE`) and `effectiveWorkbenchAssociation(store, mask)` (merged,
  workspace over user, with the scope). `addAssociation` / `removeAssociation` unchanged.
- [x] `src/associations/autoDefaultPlanner.ts`: pure `planAutoDefaults({ entries, workbench, ledger, trusted, workspaceKey,
  exists, enabled })` returning `{ apply, cleanup, record, log }` for Q2 rules 1-7; `isAllFilesMask` (`*`, `*.*`). No
  `wantsDefault`.
- [x] `src/associations/autoDefaultEditor.ts`: `AutoDefaultEditor` (serialized `reconcile`, `whenIdle`, `dispose`), executes the
  plan with the two new functions; per-mask catch and log (`AssociationSettingsError`: skip, warn once); `exists` via
  `vscode.workspace.fs.stat`; setting and trust through injected ports.
- [x] `src/host/boardEditorProvider.ts`: fallback of Q4 (`none` and opened-by-default, per-uri guard, deferred
  `persephoneBoards.reopenAsText`, information message with `boardOpenBlocker`); inject the effective-association reader and a
  `reopenAsText` function through `BoardEditorProviderOptions` so tests need no VS Code; keep `showNoBoard` for the remaining
  cases.
- [x] `src/associations/defaultEditorMarker.ts`: `defaultMasksByBoard`; switch `src/views/boardTreeModel.ts:174-176` and
  `src/agent/vscode/boardsPort.ts:89-91` to it; extend `onAssociationsChanged` (`src/extension.ts:254-258`) to
  `workbench.editorAssociations`.
- [x] `src/associations/associationCommands.ts` and `src/agent/vscode/boardsPort.ts:288-318`: write the ledger `manual` on
  associate and on stop / dissociate; `Stop Using` also lists `auto` entries; retitle the commands in `package.json`.
- [x] `src/extension.ts`: create the ledger and `AutoDefaultEditor`; `reconcile()` after `await registry.refresh()` (`:238`);
  subscribe to `registry.onDidChange`, trust grant and the setting; pass `whenIdle` to the create path.
- [x] `src/agent/vscode/boardCreator.ts` (and `createVsCodeBoardsPort`): optional `afterRegistered` hook; `boardsNode.ts`: create
  outcome note and help text (`:144,:150,:165`).
- [x] `package.json`: setting `persephoneBoards.autoDefaultEditor`; `persephoneBoards.editorAssociations` description; command
  titles.
- [x] Docs and the agent recipe per Q6 (`guides/boards.md`, `README.md`, `guidePages.ts` including `RECIPES`,
  `doc/persephone-subset.md`, `doc/roadmap.md`).
- [x] Tests under `src/test/associations/` (plus the tree, host, node and guide tests named):
  - `autoDefaultPlanner.test.ts` (pure): applies an editor board with `editorPriority` 0 and with 10; applies `*.md` and
    `*.json`; skips `*` and `*.*`; skips a ledger key (user removed it); skips an entry naming another editor in user or workspace
    scope; records `manual` for our own entry without a ledger key; two boards with the same mask give one workbench write and
    no board-setting write. Cleanup: removes when the causing board is present and no longer lists the mask; keeps while another
    board lists it (cause updated); keeps when the board is absent but the workspace differs from the recorded one; keeps a
    `workspace`-source entry from another workspace; removes a `workspace` entry only from the same workspace with the folder
    gone; removes a `folders` entry only when the folder is gone and its container exists, keeps it when the container is
    missing; never cleans `manual`; no cleanup while a board is `invalid`. Untrusted workspace skips workspace boards and applies
    folders/global ones; setting off writes nothing; every write is User target (a workspace-scope write is never produced).
  - `editorAssociationsSettings.test.ts`: `addWorkbenchAssociation` / `removeWorkbenchAssociation` (own-object copy, non-object
    throws, foreign value kept, empty object becomes `undefined`, board setting never written);
    `effectiveWorkbenchAssociation`.
  - `autoDefaultEditor.test.ts` with `FakeStore` (`fakeAssociationStore.ts`) and a fake ledger: idempotent reconcile, serialized
    reruns, write failure logged and not thrown, `whenIdle`.
  - `src/test/host/boardEditorProvider.integration.test.ts` (or a pure unit test with the injected functions): `none` plus
    opened-by-default calls reopen-as-text once and shows the message; `none` on an explicit Open With of an unmapped file shows
    the error page; a second resolve inside the guard window does not reopen again; a cancelled tie pick shows the error page;
    an invalid board adds its blocker text to the message.
  - `associationCommands.test.ts`: ledger `manual` on use / stop; stop lists `auto` entries.
  - `defaultEditorMarker.test.ts` (pure) and `boardTreeModel.test.ts`: pin with workbench entry ours / elsewhere, workbench-only
    entry with a unique priority winner, tie (no marker), workspace over user, no entry.
  - extend `editorAssociations.integration.test.ts`: real settings, a board with a unique mask, wait, assert only the user
    `workbench.editorAssociations` entry exists (no `persephoneBoards.editorAssociations`, no workspace value); change it to
    another viewType through `workspace.getConfiguration().update`, trigger a registry change, assert it is NOT restored.
  - `guides.test.ts`: the new recipe resolves; `boardsNode.test.ts` / `fakeBoardPorts.ts`: the create outcome carries the note.

## Concerns / Open questions

1. **Decided (user, 2026-11-29): target** is always User settings; see Q1 and Q4 (the fallback replaces the "board absent in
   another workspace" error page). Residual risk: a user-settings entry can sync (Settings Sync) to a machine where the board is
   absent; the fallback opens text there, and cleanup only removes the entry when its board is known gone for good (Q2 rule 7).
2. **Decided (user, 2026-11-29): any board with a file mask**, regardless of `editorPriority`. Side effect for release notes: a
   third-party board whose author used priority 0 to mean "Open With only" now becomes the default for its masks; the user can
   change it with VS Code's UI or turn off `persephoneBoards.autoDefaultEditor`.
3. **Decided (user, 2026-11-29): no deny list for broad masks.** **Main-session judgment (confirm with the user):** `*` and `*.*`
   are still excluded from automatic application; the manual command can set them.
4. **Verified from source, to confirm in the isolated test instance:** the built-in "Configure default editor" writes to User
   settings when only User has a value (`configurationService.ts:1201-1228`); after the UI action `inspect()` of
   `workbench.editorAssociations` should show the new value at `globalValue` with our entry replaced, not duplicated.
5. **Fallback side effects** (Q4): tab order and preview state can shift; the per-uri guard and the "opened by default" condition
   keep an explicit "Open With > Persephone Board" from being overridden. `workbench.action.reopenTextEditor` was considered as an
   alternative (it acts on the active editor only) and is not planned; not verified.
6. **Cleanup rule 7** relies on a disk check for `folders` / `global` boards; an unmounted drive keeps the entry (safe). A board
   folder renamed inside its container counts as gone and the entry is removed, then re-applied as a new event when the renamed
   board lists the mask (its ledger key is dropped on removal).
7. **Normalization**: masks are lower-cased and `Makefile` becomes `*.makefile` (`fileMask.ts:17-34`); keys stay lower-case.
8. **Open files** stay in the text editor; the create note says so.
9. Optional: a one-time "X is now the default editor for *.todo. [Undo] [Keep]" message after an automatic apply: include or
   leave out (not required for acceptance).

## Acceptance criteria

- [x] With the setting on (default), creating an editor board with `*.todo` via `boards.create` (priority 0 or 10) makes `*.todo`
  open with that board right after the call returns, with no command run; same after a manifest edit adds the mask, and for
  existing boards at the next activation.
- [x] The automatic path writes only the **User** `workbench.editorAssociations`: never `persephoneBoards.editorAssociations`,
  never a workspace value, never a file in the repo (including for workspace-source boards).
- [x] `*.md`, `*.json` and similar masks are applied like any other; `*` and `*.*` are not applied automatically but the manual
  command can set them.
- [x] With two boards on the same mask the higher `editorPriority` opens (a tie shows the existing quick pick); a later,
  higher-priority board needs no new write.
- [x] After "Reopen Editor With..." then "Configure default editor for '*.todo'..." to another editor (and after deleting the entry
  by hand, and after the agent recipe changes it), the extension never re-adds it, across a reload, a manifest change and a
  registry rescan.
- [x] A mask whose `workbench.editorAssociations` entry names another editor is never overwritten.
- [x] Cleanup: the automatic entry is removed when its causing board still exists and no longer lists the mask, or the board is
  known gone for good (rule 7); it is NOT removed when the board is merely absent from the current workspace; manual entries and
  foreign editors' entries are never removed; an invalid manifest removes nothing.
- [x] **Fallback**: in a workspace without the board, opening a file whose mask maps to our editor reopens it in the text editor
  in the same view column, with no error page, no loop, and an information message; an explicit "Open With > Persephone Board"
  on an unmapped file still shows the explanatory page.
- [x] In an untrusted workspace workspace-source boards are not applied (no global settings write) and are applied after trust is
  granted; folders and global boards are applied in both.
- [x] `persephoneBoards.autoDefaultEditor` = false stops all automatic writes and keeps existing mappings.
- [x] The Boards-tree "default editor" marker and `defaultEditorFor` come from `defaultMasksByBoard` (workbench-aware; no marker
  after a VS Code UI override; marker for workbench-only automatic entries).
- [x] "Use / Stop Using Board as Default Editor" still work (manual pin writes both settings), record `manual`, and Stop prevents
  re-application.
- [x] **"Persephone Board" appears under Explorer "Open With..." and "Reopen Editor With..." for any file** (custom editor
  `priority: option`, selector `*`, `package.json:511-522`), including a file of a type with no board and with no default set.
  Verification step in the isolated test instance: with the board NOT set as default for the file type, right-click a file in
  Explorer, choose Open With..., and use "Reopen Editor With..." on an open text file; record whether "Persephone Board" is
  listed. This confirms or refutes the user's report that the board could not be picked without first making it the default; if
  refuted (not listed), investigate the contribution before shipping.
- [x] The agent recipe "Change the default editor of a file type" is in `guides["recipes"]` (and `guides/boards.md`), uses
  `settings["workbench.editorAssociations"]` then `settings.update(..., "user")`, and the guide test passes.
- [x] Guides, README and `doc/persephone-subset.md` no longer say priority 0 means "Open With only"; they say every board with
  `fileMasks` becomes the default and priority only orders boards.
- [x] `npm run typecheck`, `npm run lint` and `npm test` pass; the tests listed above exist.
- [x] Verified in the isolated VS Code test instance: create a board by agent, click a matching file, the board opens; change the
  default with the built-in UI, reload, still respected (also settles Concerns 4).

## Related

- Related tasks: US-036 (default editor marker), US-054, US-057, US-058
- Related docs: [Roadmap](../../roadmap.md), [Persephone subset](../../persephone-subset.md), `guides/boards.md`

## Verification (main session, 2026-11-29, isolated test instance)

- On start, `*.todo` (Todo Board) and `active-work.md` (Tasks Board) were written to **User** `workbench.editorAssociations` with no
  command; nothing was written to the workspace `.vscode/settings.json`. `test.todo` opened with the Todo board; the Boards tree
  showed "default editor" on both boards.
- "Reopen Editor With..." on an unclaimed file (`sample.probe`) lists "Text Editor", **"Persephone Board"** and "Configure default
  editor": the board is selectable without being the default (the user's report is refuted for this build).
- "Configure default editor for '*.todo'..." -> Text Editor removed the User entry (VS Code removes it for the built-in default);
  after "Developer: Reload Window" the extension did not re-add it.
- Fallback: `zz-fallback/active-work.md` (outside `doc/`, so no board claims it) opened in the text editor, one tab, with the
  notice "No board is available for active-work.md in this window; opened as text."
- Main-session change after review: the fallback notice is shown once per mask per window, not on every file
  (`boardEditorProvider.ts` `notifiedMasks`; asserted in `boardEditorProvider.integration.test.ts`).
- Not verified in a window: untrusted-workspace behaviour, the agent `boards.create` path end to end, cleanup after deleting a
  board (all covered by unit/integration tests).
- Found while the user tested (2026-11-29): a board whose files an agent writes one by one (manifest first) stayed "no
  index.html" in the tree, because `BoardWatcher` watched only `board-manifest.json` and folder events, so the creation of
  `index.html` never rescanned. Fixed: `src/board/boardWatcher.ts` also watches `*/index.html` (and `index.html` for a folder
  that is itself a board); test "index.html written after the manifest is picked up" in `boardRegistry.integration.test.ts`.
