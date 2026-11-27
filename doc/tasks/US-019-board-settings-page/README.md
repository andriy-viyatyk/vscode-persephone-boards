---
id: US-019
kind: task
title: Board Settings page
status: done
epic: EPIC-004
priority: medium
dependsOn: [US-017, US-018]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [settings, permissions, views, webview]
---

# US-019: Board Settings page

**Epic:** [EPIC-004](../../epics/EPIC-004.md) (its "Board Settings page" decision is binding).
Depends on [US-018](../US-018-board-settings/README.md) (settings service, declarations, the
`settingsPage` hook) and [US-017](../US-017-board-views/README.md) (slot views and their title menus).
Neither is finished when this is written: names marked **(US-017)** / **(US-018)** come from those plans
and must be re-checked against the code at implementation time.

## Goal

One extension-owned page per board, "Settings: <board name>", with three sections:

1. **Details**: name, id, version, author, description, source and folder, file masks, manifest warnings.
2. **Settings**: a form generated from the board's declarations, backed by the US-018 service.
3. **Permissions**: what the board asks for, its current state, and "Revoke" / "Ask again".

Openers: tree context menu "Board Settings...", the title menu of each slot view, the command palette
(board picker), and `boardApi.settings.openPage()` (the US-018 hook). "Reset Board Permissions..." stays
as the bulk command.

Not in this task: new setting types, a per-board "clear stored settings of removed declarations" action,
multi-window sync (US-018 Concerns), editing the manifest from the page.

## Background

### Verified findings (source read 2026-11-27)

**Permissions (existing code).**
- `PermissionService.effective(entry)` returns an `EffectiveGrant` with `state`
  (`none | unprivileged | granted | ungranted | denied | restricted`) and `request`
  (`src/permissions/effectiveGrant.ts`). A stored grant is valid only while its `hash` equals the request
  hash; a board whose request changed after the grant is `ungranted` while the old record stays in the
  store (visible through `permissions.listGrants()` -> `ListedGrant { grantKey, requested, grantedAt,
  boardId, folder }`).
- `PermissionService.reset(entry)` clears the stored grant (`clearKey`), the session deny and the toast
  memory, then `fire({ matches, reloadMode: 'silent' })`. `extension.ts` subscribes with
  `permissions.onDidChange(change => change.reloadMode && livePanels.reloadWhere(change.matches,
  change.reloadMode))`. So **Revoke = `permissions.reset(entry)`**: live panels reload silently (tabs and
  editors today, US-017 views through the same registry), lose the `fs`/`execute` features, and the next
  open asks again.
- `PermissionService.ensure(entry, 'ask-again')` runs the modal even after a session deny. When the user
  answers, `ask()` stores the grant (or records the session deny) and fires `onDidChange` **without
  `reloadMode`**: the open path does not need one because the page is about to load anyway. A
  page-triggered ask has no such load, so after `ensure` the controller must itself call
  `livePanels.reloadWhere(match, 'silent')` when the state became `granted` (what `toastOnce` already does
  after its "Review..." answer).
- Every answered prompt and every reset fires `permissions.onDidChange(PermissionChange)` with
  `matches(entry)`: the page subscribes to refresh. The Workspace Trust grant fires it too
  (`matches: source === 'workspace'`, `reloadMode: 'toast'`).
- `describeRequest(request)` (`src/board/boardPermissions.ts`) returns plain-word lines from a
  `PrivilegedRequest` (`fileSystem`, `fileSystemWrite`, `execute`). US-020 adds `network` to the request
  and to `describeRequest` ([US-020](../US-020-network/README.md): "the network lines appear there for
  free"), so the page needs no change for it.
- `restricted` is computed only for privileged requests of `workspace`-source boards while untrusted.

**Boards and registry.**
- `BoardEntry` (`src/board/boardEntry.ts`): `key`, `id`, `folder: Uri`, `source`
  (`workspace|folders|global`), `status` (`ok|invalid`), `name`, `manifest?: ParsedManifest`, `error?`,
  `issues: { level, field?, message }[]`, `hasEntryHtml`, `iconUri?`. `manifest.manifest` has `version`,
  `author`, `description`, `repository`, `fileMasks` (`boardManifest.ts`); `settings` is typed by US-018.
- `BoardRegistry` has `list()`, `get(key)` and `onDidChange` (fires only when an entry's signature really
  changed, `boardRegistry.ts:139`) and produces a **new** entry object on change, so the controller must
  re-read `registry.get(key)` on every render and never hold an entry.
- Tree contextValues: `board.ok`, `board.ok.editor`, `board.noEntry`, `board.invalid`, groups
  `boardGroup` (`boardTreeModel.ts`); a tree context command receives the `BoardTreeNode` (has `key`).
  `boardKeyOf(argument)` and `pickBoardEntry(registry, placeHolder)` are in `src/host/boardPicker.ts`
  **(US-017; already in the working tree)**; `pickBoardEntry` lists only `ok` boards with `index.html`.
- `GROUP_LABELS` (`Workspace | Folders | User`) is exported from `boardTreeModel.ts`;
  `sanitizeForPrompt(text, max)` is exported from `src/permissions/trustPromptText.ts` (reuse for the
  panel title: manifest names are untrusted).

**Slots (US-017 plan, files already in the working tree).** `SLOTS: SlotDefinition[]` (`id`, `area`,
`viewId`, `label`) and `removeCommandOf(slot)` in `src/slots/slotTable.ts`; `SlotManager.assignments()`
(slot id -> board key), `filled()`, `slot(id)`; `registerSlotViews(...)` returns the manager. The
per-slot title commands exist because a `view/title` command receives no slot argument; the plan says
"the same pattern lets US-019 add per-slot 'Board Settings' entries" (US-017, Commands).

**Settings service (US-018 plan).** `BoardSettingsService`: `list(entry): SettingItem[]`
(`{ declaration, value, isDefault, secretIsSet? }`; a secret's `value` is `''`), `set(entry, id, value,
origin?)`, `reset(entry, id | undefined, origin?)`, `onDidChange: Event<{ boardId, changes, origin? }>`.
Validation errors are thrown as `BridgeFailure` (class in `src/bridge/protocol.ts`: `code`, `message`) and
"the page shows `error.message`". `set` equal to the effective value is a no-op (no event).
`BridgeServices.settingsPage?.open(entry)` is the hook `settings.openPage` calls; until it exists the
board gets a `not-found` error. The page passes **no origin**, so every live panel of the board hears its
changes.

**Webview conventions (existing code).**
- `src/host/boardHtml.ts`: `escapeHtml`, `errorPage`, `waitingPage(state, nonce)` (strict CSP with a
  nonce, only `--vscode-*` colors). The board CSP has no nonce on purpose (US-005 finding 2); the
  settings page is our own HTML and can use one.
- Page scripts are TypeScript bundled by esbuild: `esbuild.js` builds `src/webview/bootstrap.ts` to
  `dist/webview/bootstrap.js` (browser, iife, es2022). `src/webview/tsconfig.json` (lib DOM; `include`
  `./**/*.ts`, `../bridge/protocol.ts`, `../bridge/jsonLimits.ts`) type-checks them (`npm run typecheck`
  = `tsc --noEmit && tsc --noEmit -p src/webview`); the root `tsconfig.json` **excludes** the DOM-only
  files `bootstrap.ts`, `vscodeApi.ts`, `themeWatcher.ts`. CLAUDE.md: webview code goes in
  `src/webview/`. Webview tests run in the extension host (Node, no DOM): only pure logic is unit-tested
  (`src/test/webview/boardApi.test.ts`).
- `WebviewPanel` (`index.d.ts`): `webview.onDidReceiveMessage`, `postMessage` ("only delivered to a live
  webview", ~9934), `onDidDispose`, `reveal`, `title`, `iconPath`;
  `createWebviewPanel(viewType, title, showOptions, WebviewPanelOptions & WebviewOptions)` (~11484). A
  `WebviewPanelSerializer` extends state across restarts (~10147); without one a panel is not restored.
- `revealFileInOS` and `workbench.trust.manage` are VS Code built-in command ids that are **not** in the
  typings: unverified, to check in the isolated instance (Concerns 5).

## Design

### Module layout (one job each)

| File | Job | `vscode`? |
|---|---|---|
| `src/settingsPage/pageProtocol.ts` | message types host/page, `parsePageCommand(raw)` (host-side validation), `parseHostMessage(raw)` (page-side validation) | no (also compiled by the webview tsconfig) |
| `src/settingsPage/pageModel.ts` | `buildPageState(...)`: plain-data view model (details, settings rows, permissions block with button enablement) | no |
| `src/settingsPage/pageHtml.ts` | `buildSettingsPageHtml({ cspSource, nonce, scriptSrc })` and `newNonce()`: static shell with strict CSP | no |
| `src/settingsPage/settingsPageController.ts` | `SettingsPageController`: one panel per board key, handlers, subscriptions, refresh | yes |
| `src/settingsPage/settingsPageCommands.ts` | the commands (tree, palette, per slot) | yes |
| `src/webview/settingsPage.ts` | the page script (DOM only; imports `pageProtocol.ts`) | browser |

Page script: **bundled TypeScript** (a third esbuild entry), not a plain file in `media/`. It follows the
existing pattern (`dist/webview/`, the board `localResourceRoots` already name that folder), is type
checked, and shares the message types with the host so the protocol cannot drift. `extension.ts` only
wires.

### Panel lifecycle

- `viewType = 'persephoneBoards.settings'`. `Map<boardKey, PanelRecord>`. `open(entry, { beside? })`
  reveals an existing panel (`panel.reveal(undefined, false)`), else `createWebviewPanel(viewType, title,
  column, { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: [dist/webview] })`.
  Column: `ViewColumn.Active` from menus and palette, `Beside` from the `settingsPage` hook (the board
  stays visible and shows `onChange` live). One panel per **place key** (`entry.key`), not per id, so two
  clones with the same id get two pages.
- Title: `Settings: ${sanitizeForPrompt(entry.name, 80)}`; icon `boardIconFor`
  (`src/host/boardLoader.ts`). A rename in the manifest updates the title on the registry change.
- `retainContextWhenHidden: false`: the page is cheap. On every (re)show the script posts `ready` and the
  host replies with a full state, so a hidden page is never stale (messages posted while hidden are
  dropped; the handshake makes that harmless). Edits commit on `change`, so little can be lost.
- **No serializer (decision).** The page is trivially reopened from the tree or a title menu; a
  serializer needs an `onWebviewPanel` activation event and a revive path for a convenience page.
  Consequence: the tab does not come back after a window reload. Verify VS Code leaves no empty tab
  (Concerns 4); the fallback is a minimal serializer that revives by `{ boardKey }` from `setState`.
- Subscriptions (disposed with the controller): `registry.onDidChange` -> refresh every open panel;
  `settings.onDidChange` **(US-018)** -> panels with `event.boardId === entry.id`;
  `permissions.onDidChange` -> panels where `change.matches(entry)`.
- **Refresh** = `render(record)`: `registry.get(key)`, build the state, `postMessage({ type: 'state',
  state })`. It is async (`settings.list`), so a per-panel generation counter lets only the latest render
  post. Never throws: failures are logged and shown as a page-level message.
- Board gone (`registry.get(key)` undefined): the page shows "This board is no longer available. It
  appears again if the folder comes back." with no actions; the panel stays open (same idea as US-017's
  "unavailable" slot) and the title is kept.

### Page state and sections (`pageModel.ts`)

`PageState` is plain JSON: no secrets, no HTML.

```ts
type PageState =
  | { kind: 'missing' }
  | { kind: 'board'; details: Details; settings: SettingsSection; permissions: PermissionsSection };
```

- **Details**: `name`, `id`, `version?`, `author?`, `description?`, `repository?` (text, not a link),
  `source` (`GROUP_LABELS`), `folder` (`entry.folder.fsPath`), `fileMasks: string[]`, `status`, `error?`,
  `issues: string[]` ("field: message"). Buttons "Reveal folder" and "Open manifest" (fixed host actions).
  Name and description come from the untrusted manifest: the script writes them with `textContent` only.
- **Invalid or no-entry boards.** The page opens for every board that has an entry (`board.invalid` and
  `board.noEntry` tree items get the menu). Details, error and warnings are shown; Settings and
  Permissions are replaced by "Fix the manifest to see settings and permissions." (an invalid board has
  no declarations and no request). Details and warnings are the most useful thing for a broken board.
  The palette picker lists only `ok` boards, so broken boards are reached from the tree.
- **Settings**: rows from `settings.list(entry)`; none declared -> "This board declares no settings."
  A row has `id`, `label`, `description?`, `type`, `options?`, `secret?`, `value`, `isDefault`,
  `secretIsSet?`, `defaultText?` (hint; never for secrets). Controls:
  - boolean: checkbox, commits on `change`;
  - string: text input, commits on `change` (blur or Enter); with `options`: `<select>`;
  - number: `<input type="number">`, commits on `change`; an empty or non-finite entry shows "Enter a
    number" locally (nothing sent); with `options`: `<select>` (values sent as numbers);
  - secret string: `<input type="password" autocomplete="new-password">`, **never prefilled**; "Set"
    (disabled while empty; sends the value, then clears the field) and "Clear" (disabled when not set;
    sends `resetSetting`); the text "Set" / "Not set" beside the label;
  - every row: "Reset" (disabled when `isDefault` and not a set secret) -> `resetSetting`; a section-level
    "Reset all settings" (host asks `showWarningMessage({ modal: true })` and the text says secrets are cleared) -> `resetAllSettings`.
  - Validation errors: the host catches the service's `BridgeFailure` and posts `{ type: 'settingError',
    id, message }`; the row shows it in a `role="alert"` line under the control and keeps the draft. The
    next input, or a state in which the value changed, clears it.
- **Permissions**: `requested: string[]` (`describeRequest(grant.request)`, no flag names), `state`,
  `stateText`, `grantedAt?` (from `permissions.listGrants()` matching `grantKeyFor(entry)`), `stale` (a
  stored grant exists but `state !== 'granted'`: "The board's request changed since you granted it"),
  `canRevoke`, `canAskAgain`.

  | State | Text | Revoke | Ask again |
  |---|---|---|---|
  | `none` | "This board asks for no permissions." | off | off |
  | `unprivileged` | "Read-only access to its own folder. Needs no approval." | off | off |
  | `granted` | "Granted on <date>." | on | off |
  | `ungranted` | "Asks for the permissions above. Not granted yet." (stale text when a record exists) | on only when `stale` | on |
  | `denied` | "Denied for this session." | off | on |
  | `restricted` | "This workspace is not trusted (Restricted Mode): extra permissions are unavailable." plus a "Manage Workspace Trust" button | off | off |

  **Revoke** -> `permissions.reset(entry)`: removes the stored grant, forgets a session deny and the toast
  memory; every live panel of the board reloads silently (fs/execute gone); no prompt now, the next open
  asks again. **Ask again** -> `permissions.ensure(entry, 'ask-again')` (modal, even after a session
  deny); if `effective(entry).state === 'granted'` afterwards, `livePanels.reloadWhere(matches,
  'silent')` so open panels gain the features. A declined prompt leaves the session deny (existing
  behavior). Both are re-validated in the host against the current state: a stale click does nothing
  harmful (Revoke without a grant just resets; Ask again on a granted board finds nothing askable).
- Restricted Mode also shows in Details for workspace boards ("Source: Workspace (this workspace is not
  trusted)"). Settings stay editable in Restricted Mode (US-018 decision).

### Message protocol (`pageProtocol.ts`)

Page -> host `PageCommand`, discriminated by `type`:

| `type` | Fields | Host action |
|---|---|---|
| `ready` | none | post full state |
| `setSetting` | `id: string` (<= 64), `value: boolean \| string \| number` (finite) | `settings.set(entry, id, value)` |
| `resetSetting` | `id` | `settings.reset(entry, id)` (a secret: forgets it) |
| `resetAllSettings` | none | modal confirm (names secrets), then `settings.reset(entry, undefined)` |
| `revokePermissions` | none | `permissions.reset(entry)` |
| `askAgain` | none | `ensure(..., 'ask-again')` + reload as above |
| `revealFolder` | none | `executeCommand('revealFileInOS', entry.folder)` |
| `openManifest` | none | `showTextDocument(joinPath(entry.folder, 'board-manifest.json'))` |
| `manageTrust` | none | `executeCommand('workbench.trust.manage')` |

Host -> page: `{ type: 'state', state }`, `{ type: 'settingError', id, message }`.

The page is our code but is treated as untrusted input anyway. `parsePageCommand(raw: unknown)` returns
`PageCommand | undefined`; unknown shapes or types, oversize strings (parser cap 70 KiB so the service
reports its real 64 KiB / 8 KiB limits) and non-finite numbers are dropped with `log.warn`. **No path,
URL, command id or board id comes from the page**: identity is the panel's key, actions are fixed per
`type`, and the entry is re-read from the registry for every command (a command for a vanished board is
ignored). After every command the host re-renders (a no-op `set` still clears the page's pending state).
Errors other than `BridgeFailure` are logged and shown as a generic message, never a stack.
`pageProtocol.ts` must not import `vscode` (the webview tsconfig compiles it).

### HTML shell and CSP (`pageHtml.ts`)

`default-src 'none'; style-src ${cspSource} 'nonce-N'; script-src 'nonce-N'` (no remote content, no
`img-src`/`connect-src`; no inline `style=` attributes anywhere: classes in one `<style nonce>` block;
`<script nonce src>` with the webview URI of `dist/webview/settingsPage.js`). Nonce: 16 random bytes
base64url per panel (`crypto.randomBytes`). Shell: `<html lang="en">`, a `<main>` with three
`<section aria-labelledby>` and `<h2>` headings. Colors only `--vscode-*` (foreground, editor-background,
input-*, button-*, focusBorder, errorForeground, descriptionForeground, textLink-foreground,
inputValidation-errorBorder); fonts `--vscode-font-family` / `--vscode-font-size`. The shell contains no
board data: everything arrives by message and is written with `textContent`, so a malicious manifest
cannot inject markup (unlike `errorPage`, there is no HTML interpolation of data at all).

### Page script (`src/webview/settingsPage.ts`)

`acquireVsCodeApi()` once; on load post `ready`; the `message` handler validates with
`parseHostMessage`. Rows are keyed by setting `id` and updated in place: a refresh does not replace the
control being edited (the value of a focused input with a different draft is left alone, so a board's own
`set` does not wipe typing). Accessibility: every control has a `<label for>`; the description is linked
with `aria-describedby`; errors use `role="alert"`; secret status is text, not color; all actions are
`<button type="button">` (Tab, Enter/Space), disabled with `disabled` and the reason in nearby text;
native checkbox/select; after Revoke / Ask again / Reset, focus stays on the used button or moves to its
section heading when it became disabled; heading order `h1` (board name) then `h2`.

### Openers (`settingsPageCommands.ts`, `package.json`)

- `persephoneBoards.openBoardSettings` "Board Settings..." (category Persephone Boards): argument is a
  tree node (`boardKeyOf`), a key, or nothing (`pickBoardEntry`). Menu `view/item/context`: `when: view ==
  persephoneBoards.boards && viewItem =~ /^board\./`, group `settings@1` (matches `board.ok`,
  `board.ok.editor`, `board.noEntry`, `board.invalid`; not `boardGroup`). An unknown key shows `Board not
  found: <key>` (as `slotCommands.resolveEntry` does).
- Per-slot commands `persephoneBoards.openSettingsOfSidebarSlot1` ... `...PanelSlot2`, title "Board
  Settings...", icon `$(gear)`, hidden from the palette (`when: false`), each in `view/title` with
  `when: view == <viewId>`, group `navigation@1` (US-017's remove entry sits after it). Names come from a
  helper `settingsCommandOf(slot)` **in `settingsPageCommands.ts`** (not in US-017's `slotTable.ts`, so
  this task does not edit it). The handler maps `manager.assignments()[slot.id]` -> `registry.get(key)`;
  an empty or missing slot shows an information message. Registered after `registerSlotViews` returns the
  manager.
- The hook: `services.settingsPage = { open: (entry) => pages.open(entry, { beside: true }) }`
  **(US-018)**; `open` returns `Promise<void>`. A board may call it in a loop: on an existing page it
  only reveals (no new panel, no extra render).
- `extension.ts` wiring only: create the controller before `services` (needs `registry`, `settings`,
  `permissions`, `livePanels`, `log`), add `settingsPage` to `services`, register the commands, push the
  disposables.

### Build and config touches

- `esbuild.js`: third entry `src/webview/settingsPage.ts` -> `dist/webview/settingsPage.js` (same options
  as the bootstrap build).
- Root `tsconfig.json` `exclude` += `src/webview/settingsPage.ts` (DOM-only script);
  `src/webview/tsconfig.json` `include` += `../settingsPage/pageProtocol.ts` (pure and DOM-free, so it also
  stays in the root program).
- `package.json`: 6 commands (1 + 5), one `view/item/context` entry, 5 `view/title` entries, palette hides
  for the 5 per-slot commands. No new activation event (US-017 makes the extension activate on startup).

## Decisions (reviewer, 2026-11-27)

- `reset(entry, undefined)` (US-018) deletes secrets too. "Reset all settings" asks for confirmation with a
  VS Code modal from the host (not a page dialog) and the text says secrets are cleared.
- No serializer: the settings tab is not restored after a window reload.
- `revealFileInOS` and `workbench.trust.manage` are checked by the supervisor in the test instance; a
  missing command means the action is dropped, with no fallback code.
- After "Ask again" grants, the controller itself reloads live panels silently (the service fires without
  `reloadMode`; verified).
- US-017/US-018 API names are re-checked against the code first (first checklist item).

## Implementation plan

Do not start before US-017 is implemented and US-018 is merged; re-read both implementations first and
fix the **(US-017/US-018)** names. Paths from the repo root.

### 0. Re-check
- [x] First: re-read the US-017 and US-018 implementations and fix every name marked **(US-017/US-018)**
  here (`SettingItem`, service methods, `settingsPage.open` signature, `SlotManager`) before coding.

### 1. Protocol and model (pure)
- [x] `src/settingsPage/pageProtocol.ts`: `PageCommand`, `HostMessage`, `PageState` and parts,
  `parsePageCommand`, `parseHostMessage`, size caps.
- [x] `src/settingsPage/pageModel.ts`: `buildPageState({ entry, settings: SettingItem[], grant:
  EffectiveGrant, record?: ListedGrant })`; the permission table (button enablement, `stale`, texts);
  `describeRequest` lines; issue strings; `GROUP_LABELS`.
- [x] `src/settingsPage/pageHtml.ts`: `buildSettingsPageHtml`, `newNonce`.

### 2. Controller and commands
- [x] `src/settingsPage/settingsPageController.ts`: panel map, `open`, handshake, handlers (table above),
  `settingError` mapping from `BridgeFailure`, refresh with generation counter, subscriptions (registry,
  settings, permissions), board-gone state, title update, dispose. Injected ports for tests
  (`createPanel`, `executeCommand`, `confirm`, `showTextDocument`); `vscode` only in the real defaults.
- [x] `src/settingsPage/settingsPageCommands.ts`: `OPEN_BOARD_SETTINGS_COMMAND`, `settingsCommandOf(slot)`,
  `registerSettingsPageCommands(controller, registry, manager)`.
- [x] `src/extension.ts`: wiring (above).

### 3. Page script and build
- [x] `src/webview/settingsPage.ts`: render details, settings rows, permissions; send commands; handle
  `state` / `settingError`; in-place row updates; accessibility rules.
- [x] `esbuild.js`, `tsconfig.json`, `src/webview/tsconfig.json`; `npm run typecheck` clean.

### 4. package.json
- [x] Commands, menus, palette hides.

### 5. Docs
- [x] `README.md`: a short "Board Settings" paragraph (what the page shows, how to open it) after
  verification; `doc/roadmap.md` Phase 3 bullet ("board settings UI") at completion; dashboard and epic
  table per the dashboard rules.

## Tests

Pure unit tests (extension test host):
- `src/test/settingsPage/pageProtocol.test.ts`: every `PageCommand` accepted with valid fields; rejected:
  unknown `type`, missing or wrong-typed `id`, non-finite number, object/array value, oversize string,
  prototype keys (`__proto__`) as ids; `parseHostMessage` rejects malformed state.
- `src/test/settingsPage/pageModel.test.ts`: the permission table for each state (including `stale` and
  `restricted`), plain-word lines with no flag names; settings rows (a secret has no `value` and carries
  `secretIsSet`; `isDefault`; options); an invalid board gives details + error and no sections; HTML in a
  label or description stays plain text in the model.
- `src/test/settingsPage/pageHtml.test.ts`: CSP string exact (nonce on script and style, no
  `unsafe-inline`, no `http`), nonce differs per call, script `src` and nonce attribute, no data
  interpolation, no hardcoded colors (no `#rgb` / `rgb(` in the shell).
- `src/test/settingsPage/settingsPageController.test.ts` (fake panel recording `postMessage` with a
  controllable `onDidReceiveMessage`; fake registry; `FakeMemento` stores; real `PermissionService` with a
  fake prompt; fake settings service): one panel per key and `reveal` on the second open; title uses the
  sanitized name and follows a rename; `ready` yields state; `setSetting` calls `set` and re-renders; a
  `BridgeFailure` becomes `settingError` with its message; `resetSetting` / `resetAllSettings` (confirm
  cancelled = nothing); **Revoke** clears the grant and the session deny and triggers a silent reload of a
  fake live panel; **Ask again** prompts after a session deny, yes stores the grant and reloads the fake
  live panel, no keeps the deny and does not reload; restricted: both disabled and the commands do
  nothing; a settings change refreshes; a permission change for another board does not; a registry change
  with new declarations refreshes; board removed -> `missing`, and back on restore; garbage message
  ignored; dispose clears subscriptions; a stale generation does not overwrite a newer state.
- `src/test/settingsPage/packageSettingsPage.test.ts`: `package.json` has `openBoardSettings` in
  `view/item/context` with the `/^board\./` regex; every `SLOTS` entry has a `settingsCommandOf` command,
  a `view/title` entry `when: view == <viewId>` and a palette hide (drift guard like US-017's
  `packageSlots.test.ts`).

Not unit-testable here (DOM): the page script. The main session verifies in the isolated test instance
(CDP): open from the tree and from a slot view title; screenshots in light and dark themes; each control
type; a keyboard-only walk; a validation error; the secret never in the DOM (password input value stays
empty, no secret in any message); Revoke then Ask again on a board with `execute` (the running board
reloads and loses/gains `boardApi.has('execute')`); a page edit reaching the board's `onChange` and the
board's own `set` appearing on the page; Restricted Mode; manifest edit and folder removal; no CSP
violations or extension-host errors.

## Concerns / Open questions

1. **US-017 / US-018 are not finished.** Everything marked **(US-017/US-018)** (`SettingItem`,
   `BoardSettingsService` names, the `settingsPage.open` return type, the `SlotManager` API) must be
   checked against the code first.
2. **(Decided, see Decisions.)** "Reset all settings" also clears secrets.
3. **Revoke leaves "Not granted yet", not "denied".** The board asks at its next open (a silent reload
   does not prompt); this matches EPIC-004 exit check 5. An immediate prompt is "Ask again": two clicks on
   purpose (a revoke should not instantly re-prompt).
4. **No serializer (decided, see Decisions).** The supervisor still confirms VS Code leaves no empty tab.
5. **Built-in command ids** `revealFileInOS` and `workbench.trust.manage` are not in the typings:
   supervisor-verification items. If one is missing or ignores its argument in 1.101, that button is
   dropped; no fallback code.
6. **Edit while typing.** In-place updates skip a focused, dirty field; a board changing the same setting
   meanwhile is last-writer-wins, as with any two panels.
7. **Same-id boards.** One page per `entry.key`: two clones of one `author/name` have separate pages,
   share plain setting values (US-018 decision) and have separate grants and secrets (place-bound); the
   Details folder tells them apart.
8. **Multi-window.** Changes from another window do not reach an open page until it refreshes (US-018
   Concerns 1); re-showing the page (`ready`) re-reads.
9. **Palette picker** lists only openable boards (`ok` + `index.html`); invalid boards are reached from
   the tree.
10. **Static manifest cost.** Five more per-slot commands and `view/title` entries (US-017 Concerns 13
    applies); the drift test guards them.

## Acceptance criteria

- [ ] "Board Settings..." in the tree context menu opens "Settings: <board name>" for `ok`, `noEntry` and
      `invalid` boards (not groups); a second open reveals the same panel; two boards give two panels.
- [ ] Each slot view's title menu has "Board Settings..." for the board in that slot; the palette command
      asks which board; `boardApi.settings.openPage()` opens (or reveals) the page beside the board and no
      longer rejects.
- [ ] Details shows name, id, version, author, description, source, folder, file masks and manifest
      warnings; invalid/no-entry boards show the error and warnings instead of settings and permissions.
- [ ] The form renders every declared type (checkbox, text, number, dropdown for `options`,
      password-style for `secret`); edits persist through the US-018 service; invalid input shows the
      service's message inline and keeps the draft; per-setting Reset and Reset all work.
- [ ] A secret's stored value is never in the page DOM or any message; the page shows "Set" / "Not set"
      with Set and Clear.
- [ ] A change made on the page reaches the running board's `onChange`; a change made by the board or
      another panel appears on the page without a reload; a manifest edit (declarations, name) updates
      the page; removing the board folder shows "no longer available".
- [ ] Permissions shows the requested lines (plain words), the state and the grant date. **Revoke**
      removes the grant and the session deny and reloads live panels silently (the board loses
      `fs`/`execute`, the next open asks again). **Ask again** prompts even after a session deny and, when
      granted, reloads live panels so they gain the features. Restricted Mode shows its explanation and
      disables both. `network` appears after US-020 with no change here.
- [ ] The page HTML has the strict nonce CSP, no remote content, no inline style attributes and only
      `--vscode-*` colors; board-sourced text is written with `textContent`; page messages are validated
      in the host and no path, URL, command id or board id is taken from the page.
- [ ] Keyboard-only use works; labels, descriptions, errors and states reach assistive tech.
- [ ] `npm test` passes; `npm run lint` and `npm run typecheck` are clean; `npm run compile` builds the
      page script; no CSP violations or host errors in the isolated instance.
- [x] README and roadmap updated at completion; dashboard and epic table updated per the rules.

## Notes

### 2026-11-27
- Document written by a Sonnet investigation; claims about existing code verified in source; US-017 /
  US-018 / US-020 behavior cited from their task documents.
- Reviewed by main session; decisions applied.

### 2026-11-27 (implementation)
- Re-check done: names in US-017/US-018 code match the plan (`SettingItem`, `BoardSettingsService.list/set/reset/onDidChange`,
  `BridgeServices.settingsPage.open(entry): void | Promise<void>`, `SlotManager.assignments()`, `SlotDefinition` also has `contextKey`).
- Additions to the plan: a fifth module `settingsPagePorts.ts` (real VS Code panel, modal, manifest opener; keeps the controller
  `vscode`-free at runtime); host message `pageError` (generic failure text); `PermissionsSection.canManageTrust`; `workspaceTrusted`
  input to `buildPageState` (controller port `isTrusted`); source labels duplicated in `pageModel.ts` (the tree model imports `vscode`).
- "Clear" and per-row "Reset" both send `resetSetting` (a secret is cleared by deleting it). Revoke is ignored in Restricted Mode.
- Tests added under `src/test/settingsPage/` (protocol, model, html, controller, package drift). Docs item 5 left for completion.

## Supervisor verification (2026-11-27, isolated test instance)

- `boardApi.settings.openPage()` from the probe board (tab and sidebar view both call it on load) opened one
  "Settings: Settings Check" page beside the board (reveal, not a second page).
- Details show name, id, version, author, source, folder and the manifest warning for the dropped `enum`
  setting. The form shows a text field, an options dropdown, a checkbox and the secret as "Set" (value never
  shown). Ticking "Loud" and "Clear Token" reached both running panels as `onChange loud = true` /
  `onChange token = ""`; the secret then reads "Not set".
- "Board Settings..." in a slot view's title menu opened the Dev Tool board's page: execute shown as
  "Granted on 2026-11-27." **Revoke** reloaded the board in its view without `execute` ("no permission");
  **Ask again** raised the trust prompt and, after Allow, the board reloaded with `execute` and the page shows
  it granted again.
- After a window reload no empty settings tab is left (no serializer, as decided).
- Fixed by the supervisor: "Reset all settings" was shown (disabled) for a board with no settings; it is now
  hidden in that case (`src/webview/settingsPage.ts`).
- `npm test`: 522 passing (main), 25 passing / 1 pending (fsworkspace); lint clean.
- Not checked live: "Reveal folder" (`revealFileInOS`, opens an OS window) and the Restricted Mode
  "Manage Workspace Trust" button (US-021 exit check), "Reset all" modal, tree context menu entry.
