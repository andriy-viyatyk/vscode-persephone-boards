---
id: US-012
kind: task
title: Permission grants and trust
status: done
epic: EPIC-003
priority: high
created: 2026-11-27
updated: 2026-11-27
tags: [permissions, trust, bridge]
completed: 2026-11-27
---

# US-012: Permission grants and trust

**Epic:** [EPIC-003](../../epics/EPIC-003.md) (its Decisions section is binding)
**Blocks:** US-013 (`fs`) and US-014 (`execute`): both only declare the permission a method needs and read the grant from the method context.

## Goal

Put the permission layer in the extension host, with no privileged method yet:

1. The manifest `permissions` model of this epic: `fileSystem: false | "board" | "workspace" | "full"` (read only), `fileSystemWrite: true`, `execute: true`.
2. A grant store (`globalState`) keyed by board identity and the requested privileged permissions, and a modal trust prompt that creates grants.
3. Workspace Trust (Restricted Mode) handling for boards that come from the workspace `.boards/` folder.
4. One host-side check every privileged bridge method goes through, and `boardApi.has(feature)` reporting only effective (granted) features.
5. A "Persephone Boards: Reset Board Permissions..." command and granted permissions in the tree tooltip.

Out of scope: any `fs` / `execute` method, path or scope enforcement (US-013 does that with the scope this task exposes), the board settings UI, `network`.

## Background (verified findings)

### What exists today

- `src/board/boardPermissions.ts` (pure): `BoardPermissionFlags` has `execute, service, fileSystem: false|'board'|'full', openExternal, appScripting, network, clipboardRead, camera, microphone, computerAudio, geolocation, notifications, themes`. `normalizePermissions(raw)` returns `{declared, flags}`; only an object grants anything. `BoardPermissionQuery.allows(flag)` is truthy for `true | 'full' | 'board' | 'internet'`. Unknown `fileSystem` values silently become `false` (no manifest warning). `BoardPermissionQuery` is used only by tests.
- `src/board/boardManifest.ts:109` stores `permissions: normalizePermissions(source.permissions)`; line 199 warns "No permissions declared; the board gets none." when absent. Manifest issues are `BoardIssue[]` warnings shown in the tree tooltip.
- `src/board/boardEntry.ts`: `BoardEntry { key, id, folder, source: 'workspace' | 'folders' | 'global', status, name, manifest?, ... }`. `id` is `author/name` when both are set, else the folder key (`boardStableIdentity` in `boardManifest.ts`). `key` is the normalized folder path (`folderKey`, `boardSources.ts`). **`id` comes from the manifest, so it is attacker-controlled for a workspace board** (see Design, grant key).
- `src/board/boardSources.ts` (`resolveContainers`): workspace `.boards/` is `'workspace'`; `persephoneBoards.boardFolders` entries are `'folders'`; `<globalStorage>/boards` is `'global'`. `package.json` declares `boardFolders` with `"scope": "machine"`; the contribution-points docs say `machine` "can be set only in user settings or only in remote settings", so a workspace cannot inject a folder and `restrictedConfigurations` is not needed for it. `persephoneBoards.editorAssociations` is `window` scope (a workspace can set it); it only chooses which discovered board opens a file, not what it may do, so it is not listed as restricted either (Concerns 8).
- `src/bridge/bridgeMethods.ts`: `BridgeMethod { name, permission?: keyof BoardPermissionFlags, handler(ctx) }`, `MethodContext { entry, params, services }`, `BridgeServices { state, themeKind(), features? }`. **No method sets `permission` today** (state.* and document.* set none). `hello` returns `features: [...(services.features ?? BASE_FEATURES)]`.
- `src/bridge/boardBridge.ts` `dispatch`: after the unknown-method check, `if (method.permission && !this.entry.manifest?.manifest.permissions.flags[method.permission]) throw BridgeFailure('permission-denied', ...)`. That is a **manifest-only** check (what the board asks, never what the user granted) and would treat `fileSystem: 'board'` as truthy. It is replaced by the new check. The bridge keeps the entry captured at panel creation, so a registry refresh does not change what an open panel is checked against. `BridgeErrorCode` already contains `'permission-denied'`.
- `src/bridge/protocol.ts`: `BRIDGE_API_VERSION = '0.2.0'`, `BOARD_FEATURES = ['state','theme','document']`, `BASE_FEATURES = ['state','theme']`, `BootContext.features: BoardFeature[]`. `isBoardFeature` filters on `BOARD_FEATURES` (used by `parseBootContext` in `src/webview/boardApi.ts`, which drops unknown names). `createBoardApi` creates a member only for a feature in `boot.features`; `has()` mirrors the list; the object is frozen and defined non-writable on `window` (`bootstrap.ts`). So features are fixed per page load.
- `src/bridge/bootContext.ts`: `featuresForHost(kind)` returns `BASE_FEATURES` (plus `'document'` for `'editor'`); `buildBootMeta({themeKind, features})`. `src/extension.ts` calls both inside `hooks.headFragments(_entry, host)`, i.e. synchronously at HTML build time, today ignoring the entry.
- `src/host/boardBridgeAttach.ts`: builds `panelServices = {...services, features: featuresForHost(host.kind)}` **once at attach**, then one `BoardBridge` per panel (editor panels add `createDocumentMethods`). `attach` runs once per live panel (`BoardPanel` constructor; `BoardEditorProvider.resolveCustomTextEditor`), **not** on `BoardPanel.reload()` (it only reassigns `webview.html`). So a per-attach `features` array would go stale after a reload; the new design computes it lazily.
- `src/host/boardLoader.ts` `loadBoardHtml(webview, entry, context, host)` is the single place the board document is built; called from `BoardPanel.reload()` (tabs: open, restore, `BoardHost.reload`) and `BoardEditorProvider.resolveCustomTextEditor` (editors). `BoardPanelHooks` has `headFragments?` and `attach?` only; `BoardPanelContext` carries `hooks`.
- `BoardHost.restore` (webview panel serializer) adopts panels after a window reload, then `board.reload()`. `BoardEditorProvider` is called by VS Code both for a user opening a file and (expected, **to verify in the test instance**) for editors restored after reload; the two cannot be told apart there. Editor panels are **not tracked** by anything (`BoardHost` tracks tabs only). `BoardPanel` uses one shared `TAB_HOST = { kind: 'tab' }` constant.
- `src/webview/bridgeClient.ts`: `REQUEST_TIMEOUT_MS = 30_000`. A lazy "prompt on first privileged call" design would hit this timeout while a modal waits (and has the `has()` deadlock described below).
- `src/views/boardsTreeProvider.ts` builds the tooltip from `BoardTooltip` (pure model in `boardTreeModel.ts`, `buildBoardItem(entry, options, associations)`); it refreshes on `registry.onDidChange` and an association event. The provider constructor is positional (`registry, pathOptions, associations, onAssociationsChanged`).
- `FakeMemento` (`src/test/helpers/fakeMemento.ts`) implements only `get`/`update` (no `keys()`); `BoardStateStore` takes `Pick<Memento,'get'|'update'>`. The grant store takes the same narrow type, which argues for one record under one key.
- Existing tests that touch this: `boardPermissions.test.ts` (flags, `BoardPermissionQuery`), `boardManifest.test.ts` (lines 48, 64, 87 read `flags.fileSystem/execute/themes`), `boardBridge.test.ts` line 109 (`permission: 'execute'` test), `bootContext.test.ts`, `boardsTreeProvider.test.ts`, `boardTreeModel.test.ts`. Sample boards (`samples/workspace/.boards/*`) declare `"permissions": {}`.

### VS Code API (typings `@types/vscode` 1.101 and official docs)

- `workspace.isTrusted: boolean` (index.d.ts:14376) and `workspace.onDidGrantWorkspaceTrust: Event<void>` (:14381) exist in 1.101. There is no "trust revoked" event (the guide lists only the grant event), so only the grant is handled.
- Workspace Trust guide (https://code.visualstudio.com/api/extension-guides/workspace-trust): `capabilities.untrustedWorkspaces` takes `{ "supported": true }`, `{ "supported": false, "description": "..." }` or `{ "supported": "limited", "description": "...", "restrictedConfigurations": [...] }`; `description` is required for `false` and `'limited'`; `isWorkspaceTrusted` is a `when` context key. The guide **does not say** whether webviews / custom editors are affected or when to prompt, so the Restricted Mode behaviour is entirely ours (the extension stays active, boards open).
- `window.showWarningMessage(message, { modal: true, detail }, ...items)` (index.d.ts:11278; `MessageOptions { modal?, detail? }` at :2149; `detail` is shown for modal only). `MessageItem { title, isCloseAffordance? }` (:2125); `isCloseAffordance` is honoured for modal only, so "Deny" can be the Esc/close result. A dismissed modal resolves `undefined` (treated as deny).
- `ExtensionContext.globalState: Memento & { setKeysForSync }` (:8390). Grants must **not** be passed to `setKeysForSync` (a grant is per machine and path).
- `window.showQuickPick` for the reset command; `TreeItem.tooltip: string | MarkdownString` already used.

## Design

### Manifest model (decision: parse in `boardPermissions.ts`; Persephone-only flags stay parsed and unused)

`BoardPermissionFlags` changes: `fileSystem: false | 'board' | 'workspace' | 'full'`, new `fileSystemWrite: boolean`, `execute: boolean`; the other flags are unchanged. Unknown `fileSystem` values still normalise to `false` but now add a manifest warning. `fileSystemWrite: true` with `fileSystem` false is ignored and warns ("needs fileSystem"). Why keep the Persephone-only flags (`service`, `openExternal`, `appScripting`, `network`, `clipboardRead`, `camera`, ...): zero cost, existing tests and `BoardPermissionQuery` use them, `network` and others return in a later epic. They are **never** part of a grant, never in the prompt, never produce a feature. Persephone-style `fileSystem: 'full'` manifests parse as before (now meaning any local path, still read only).

New pure additions in the same file (board rules in one place; no `vscode` import):

```ts
export type FileSystemScope = 'board' | 'workspace' | 'full';
/** The part of the manifest the user grants. */
export interface PrivilegedRequest { fileSystem: false | FileSystemScope; fileSystemWrite: boolean; execute: boolean }
export type PermissionNeed = 'fs.read' | 'fs.write' | 'execute';
export function requestFromFlags(flags: BoardPermissionFlags): PrivilegedRequest;  // write forced false when fileSystem === false
export function isPrivileged(request: PrivilegedRequest): boolean;                 // execute || fileSystemWrite || scope workspace|full
export function unprivilegedPart(request: PrivilegedRequest): PrivilegedRequest;   // 'board' read-only if requested, nothing else
export function requestAllows(request: PrivilegedRequest, need: PermissionNeed): boolean;
export function canonicalRequestKey(request: PrivilegedRequest): string;           // e.g. "fs=workspace;write;exec"
export function describeRequest(request: PrivilegedRequest): string[];             // plain words, one line each
```

Plain-word lines (prompt and tooltip): `Read files inside the board's own folder`; `Read files in the open workspace folders`; `Read files anywhere on this computer`; `Change those files as well (write)`; `Run programs and scripts on this computer, including shell commands`. The `execute` line mentions shell commands now (epic: "shell: true ... is shown in the trust prompt wording") so US-014 does not touch the prompt.

### Grant key and store (`src/permissions/grantStore.ts`)

- One `globalState` record under `persephoneBoards.grants`: `Record<grantKey, { requested: string; hash: string; grantedAt: string }>`. `grantKey = <boardId>|<folderKey>`. `hash` = `sha256(canonicalRequestKey(privileged request))` hex (`node:crypto`, host side only); `requested` keeps the readable canonical string for the tooltip and the reset picker. A grant is valid when `hash` equals the hash of the board's current privileged request. A manifest that asks for more, less or something different changes the hash and asks again (strict equality: simplest to reason about; fewer permissions re-prompting is harmless).
- **The key includes the folder, not only the board id** (the id is still part of the key, so the epic's rule holds). Reason: `id` is `author/name` from the manifest, so a malicious `.boards/` folder in a cloned repo can declare the same `author`/`name` as a board the user already granted and ride its grant. With the folder in the key the grant belongs to a place. Cost: moving or re-cloning a board asks once more.
- Writes are serialized through one promise queue (same pattern as `BoardStateStore`); the store takes `Pick<Memento, 'get' | 'update'>`. API: `get(entry)`, `set(entry, request)`, `clear(entry)`, `clearAll()`, `list()` (for the reset picker). Grants of deleted boards stay until "All boards" reset (tiny).
- Known limit (documented, not solved): the grant is bound to the **manifest**, not to the board's code. A `git pull` that edits `index.html` keeps the grant. Hashing the folder would re-prompt on every edit while developing a board.

### Effective grant and the one check (`src/permissions/permissionService.ts`, `effectiveGrant.ts`)

`PermissionService.effective(entry: BoardEntry): EffectiveGrant` is **synchronous** (globalState reads are sync), so both the boot meta and every dispatch can call it:

```ts
export type GrantState =
  | 'none'          // board asks nothing
  | 'unprivileged'  // asks only fileSystem "board" read-only
  | 'granted'       // stored grant matches
  | 'ungranted'     // privileged request, no valid grant, prompt not answered
  | 'denied'        // denied this session
  | 'restricted';   // workspace-source board in Restricted Mode
export interface EffectiveGrant {
  readonly state: GrantState;
  readonly request: PrivilegedRequest;    // what the manifest asks
  readonly effective: PrivilegedRequest;  // what the board may use now
  allows(need: PermissionNeed): boolean;
  features(): string[];                   // 'fs' when effective.fileSystem, 'execute' when effective.execute
  explainDenial(need: PermissionNeed): string;
}
```

Resolution: no manifest or invalid entry gives nothing. `restricted` when `entry.source === 'workspace' && !trust.isTrusted()`; its effective set is the **unprivileged part only** (`fileSystem:'board'` read-only survives because the webview can already load the board's own files; a `workspace`/`full` request is dropped, not downgraded). Otherwise the unprivileged part plus the stored grant when valid; `denied` when the session deny set holds this key and hash. Only `source === 'workspace'` is restricted: `folders` and `global` boards are the user's own configuration and keep their grants (epic Decision).

**The check.** Replace `BridgeMethod.permission?: keyof BoardPermissionFlags` with `requires?: PermissionNeed`, and add a required `permissions: { effective(entry): EffectiveGrant }` to `BridgeServices` (required so no panel can be built without a check; tests pass a fake). `BoardBridge.dispatch` becomes:

```ts
const grant = this.services.permissions.effective(this.entry);   // live, every call
if (method.requires && !grant.allows(method.requires)) {
  throw new BridgeFailure('permission-denied', `"${request.method}" ${grant.explainDenial(method.requires)}`);
}
return method.handler({ entry: this.entry, params: request.params, services: this.services, grant });
```

`MethodContext` gains `grant: EffectiveGrant`; US-013 handlers read `grant.effective.fileSystem` (scope) and `grant.allows('fs.write')`, US-014 handlers declare `requires: 'execute'`. Denial messages distinguish the causes without leaking paths: `needs "execute", which the manifest does not request`, `... which was not granted`, `... was denied for this session (open the board again from the Boards view to be asked again, or run "Persephone Boards: Reset Board Permissions...")`, `... is unavailable because the workspace is in Restricted Mode`. The check is live, so a Reset or a deny takes effect immediately in an already-open panel.

**Features / `has()`.** One helper in `bootContext.ts`: `boardFeatures(kind, grant)` = `featuresForHost(kind)` plus `grant.features().filter(isBoardFeature)`. Both `headFragments` (boot meta) and `hello` use it, so they cannot drift. Because the filter is `isBoardFeature` and `'fs'`/`'execute'` are **not yet in `BOARD_FEATURES`**, a granted board gets nothing new until US-013/US-014 add the name to `BOARD_FEATURES` together with the `boardApi` member and its methods (this avoids the "has() true, no member" state the protocol forbids). `BridgeServices.features` changes from an array to `() => readonly BoardFeature[]`, evaluated at `hello` time. **The boot meta is authoritative for `has()`; `hello.features` is informational** (the current effective list). After a Reset and before the silent reload finishes, `hello` can report fewer features than the frozen `boardApi`; the existing bootstrap only `console.warn`s on a mismatch, and the live dispatch check is what actually enforces. Capturing the boot-time list for `hello` was rejected as the more complex option: `headFragments(entry, host)` has no panel to store it on. `BRIDGE_API_VERSION` stays `0.2.0` here (no member added); **US-013 bumps it to 0.3.0 with the first feature** (epic decision).

### When the prompt shows (recommendation: before load, on open; non-modal after restore)

**Recommended: before the board loads, once per board and manifest hash.** Reasons:

1. `has(feature)` comes from the boot meta, built at load. A lazy "ask on the first privileged call" design needs `has('execute')` true before the grant (or the board never calls and never prompts: deadlock), or else `has()` stops meaning "granted" (the epic's rule).
2. A lazy modal pops up in the middle of whatever the user is doing, from a board that looks idle, and the call hangs up to the 30 s bridge timeout.
3. The modal names the board before it ever runs.

Mechanism: new optional hook `BoardPanelHooks.beforeLoad?(entry, host): Promise<void>`, awaited at the top of `loadBoardHtml` (single call site covering tabs, restore, reload and editors). It calls `permissions.ensure(entry, mode)`. `headFragments` then uses the synchronous `effective(entry)`.

`ensure(entry, mode)` with `mode: 'ask' | 'ask-again' | 'toast' | 'silent'`:
- State other than `ungranted`: return, never prompt.
- `ungranted` + `'ask'`: modal (below). Allow stores the grant; Deny or dismiss adds the key and hash to the session deny set.
- `denied` + `'ask'`: return without prompting (the session deny holds; this is what stops repeated modals from editors and restores). `denied` + `'ask-again'`: prompt anyway, and on Allow clear the deny and store the grant. `'ask-again'` is passed only by a **user-initiated tab open** (`BoardHost.open` from the tree item or `persephoneBoards.openBoard`) when the board is not already open (an open one is only revealed). Editors resolved by VS Code and restores never use it.
- `ungranted` + `'toast'`: no modal; a non-modal `showInformationMessage('"<board>" asks for extra permissions.', 'Review...')`; the action runs the modal path and, if allowed, reloads the panel. At most one toast per board per session.
- `'silent'`: nothing.
- Prompts are **serialized** (one modal at a time) and **coalesced per grant key and hash** (two panels of one board await one modal), so editors for several files of one board never stack dialogs.

Modes: a user-initiated tab open (`BoardHost.open`, board not already open) uses `'ask-again'`; `BoardEditorProvider` uses `'ask'`; `BoardHost.restore` (window reload) uses `'toast'`; permission-change reloads (trust granted, Reset) use `'silent'`. The mode travels in `BoardHostContext` as an optional field (`{kind:'tab'; mode?}` / `{kind:'editor'; document; mode?}`, default `'ask'`; `BoardHost.open` creates the panel with `mode: 'ask-again'`, and a later `reload()` of that panel reuses `'ask'`); `BoardPanel` stops sharing the `TAB_HOST` constant and holds its own host object.

**Window reload ("modal storm") analysis.** A granted board never prompts again (the grant persists in `globalState`), so a normal reload asks nothing. A reload sees an `ungranted` board only when the user denied it last session (deny is session-only), the manifest changed, or a Reset happened. Restored **tabs** use the toast path, so no modal at startup. Restored **editors** go through `resolveCustomTextEditor`, which cannot be told from a user open, so they use `'ask'`; the exposure is bounded because the modal is coalesced per board (not per file) and the deny is remembered for the session. Whether VS Code resolves background custom-editor tabs eagerly at startup is **unverified**: check in the test instance, **Decision (supervisor, 2026-11-27):** if restored custom editors resolve while the window is not focused, use `'toast'` for editor resolves when `!vscode.window.state.focused` (conditional checklist item in step 4).

While the modal is open the panel stays blank; add a one-line placeholder page only if the wait looks bad in testing (polish, not in the checklist).

### Trust prompt (`src/permissions/trustPromptText.ts`, `trustPrompt.ts`)

A pure text builder `buildTrustPromptText(entry, request, shortenedFolder)` (unit-tested) plus the `vscode` call:

```
message: Allow "<board name>" to use extra permissions?
detail:
  Source: Workspace | Folders | User -- <folder path>
  This board asks to:
   - Read files in the open workspace folders
   - Run programs and scripts on this computer, including shell commands
  You can take this back with "Persephone Boards: Reset Board Permissions...".
buttons: [Allow] [Deny (isCloseAffordance)]
```

Rules: board name and folder come from the manifest and registry and go into `detail` as plain text (modal detail is not markdown), newline-separated; the name is truncated to 80 characters and control characters are stripped, so a hostile name cannot forge extra lines. No flag names. For `workspace`-source boards add "This board comes from the workspace you opened." A modal never appears for a restricted (untrusted) workspace.

### Workspace Trust

- `package.json`: `"capabilities": { "untrustedWorkspaces": { "supported": "limited", "description": "Boards from the workspace .boards folder cannot read files outside their own folder or run programs until the workspace is trusted. Boards from your own board folders are not affected." } }`. No `restrictedConfigurations` (Background). The extension keeps working in Restricted Mode (boards open, tree shows).
- Adapter `src/permissions/workspaceTrust.ts`: `interface TrustState { isTrusted(): boolean; onDidGrantTrust: Event<void> }` with a `vscode.workspace` implementation; tests inject a fake. `isTrusted` is read on every `effective()` call.
- **Trust granted while a board is open**: `onDidGrantTrust` makes the service fire `onDidChange` for the workspace-source boards; `LivePanelRegistry` reloads their open panels with mode `'silent'`; the service then shows the **toast** for any that are now `ungranted` (a never-asked board gets no surprise modal). The reload resets the page's in-memory DOM state (editor boards keep their document, which is VS Code's); acceptable because it happens once per workspace and a frozen `boardApi` cannot gain features in place.
- Restricted Mode UI: tooltip line "Workspace is not trusted: extra permissions are unavailable"; `explainDenial` says so. No notification (VS Code's Restricted Mode banner already tells the user).

### Open panels when a grant changes

The bridge check is live, but `boardApi.has()` is frozen at load, so a change that **adds** features needs a reload. New `src/host/livePanelRegistry.ts` (one job: know the live panels and reload the affected ones): `register(entry, reload: () => Promise<void>): Disposable`, `reloadWhere(predicate)`. `BoardPanel` registers `() => this.reload()`; `BoardEditorProvider` registers a closure that rebuilds that panel's HTML (extract the tail of `resolveCustomTextEditor`: `loadBoardHtml` plus assigning `html`). `extension.ts` wires `permissions.onDidChange` to it: Reset reloads the affected boards `'silent'` (the board comes back degraded, no toast: the user just asked for it); a grant from a toast reloads that board; trust granted as above. A registry refresh (manifest edited on disk) is **not** handled here: an open panel keeps its captured entry and the new manifest applies on the next open.

### Reset command and tooltip

- `src/permissions/resetPermissionsCommand.ts`: `persephoneBoards.resetPermissions` ("Reset Board Permissions...", category "Persephone Boards"). Quick pick: first item "All boards", then one item per stored grant **and per session-denied board** (the service exposes `listDenied()`; label: board name from the registry when found, else the stored id; description: canonical grant, or "denied this session"; detail: folder), so a denied board can be selected and reset too. Clears the grant and the session deny, fires change, logs to the output channel. Accepts a board key argument so a tree menu can bind it later (no tree menu in this task).
- Tooltip: `BoardTooltip.permissions?: string[]`, built by `buildBoardItem(entry, options, associations, permissionLines?)`. `BoardsTreeProvider` gets one more optional positional constructor argument `permissionInfo: { describe(entry): string[]; onDidChange: Event<void> }` (no-op default, so existing tests keep compiling) and refreshes on it. Lines: `Granted: ...`, `Asks for (not granted): ...`, `Denied for this session`, `Restricted Mode: unavailable`, nothing for boards that ask nothing; rendered with `escapeMarkdown` like the other tooltip parts.

## Implementation plan

Order: board model, permissions module, bridge, host, wiring, views/command, tests, docs.

### 1. Manifest model (`src/board/`)
- [x] `src/board/boardPermissions.ts`: `'workspace'` value, `fileSystemWrite`, `PrivilegedRequest`, `PermissionNeed`, `requestFromFlags`, `isPrivileged`, `unprivilegedPart`, `requestAllows`, `canonicalRequestKey`, `describeRequest`, `permissionIssues(raw)`. Keep `BoardPermissionQuery` working (`fileSystemMode()` returns the widened type). Update the header comment (own model; Persephone-only flags kept, unused).
- [x] `src/board/boardManifest.ts`: call `permissionIssues` next to the line-199 warning (unknown `fileSystem` value; `fileSystemWrite` without `fileSystem`).

### 2. Permissions module (`src/permissions/`, new; `vscode` imported only in the files marked)
- [x] `src/permissions/grantStore.ts`: one record, serialized writes, `get/set/clear/clearAll/list`, hash via `node:crypto` (no vscode import).
- [x] `src/permissions/workspaceTrust.ts` (vscode): `TrustState` + `createVsCodeTrustState()`.
- [x] `src/permissions/effectiveGrant.ts`: `EffectiveGrant`, `GrantState`, pure `computeEffectiveGrant(entry, storedGrant, trusted, denied)`, `explainDenial`, `features()`.
- [x] `src/permissions/trustPromptText.ts`: pure sanitising text builder.
- [x] `src/permissions/trustPrompt.ts` (vscode): `showTrustPrompt` over `showWarningMessage`, injectable as a `PromptFn` for tests.
- [x] `src/permissions/permissionService.ts`: `effective`, `ensure(entry, mode)`, serialization and per-key coalescing, session deny set, toast path, `reset(entry | 'all')`, `describe(entry)`, `onDidChange`, subscribes to `TrustState.onDidGrantTrust`, `dispose`.
- [x] `src/permissions/resetPermissionsCommand.ts` (vscode): register `persephoneBoards.resetPermissions`.

### 3. Bridge (`src/bridge/`)
- [x] `src/bridge/bridgeMethods.ts`: `requires?: PermissionNeed` replaces `permission?`; `MethodContext.grant`; `BridgeServices.permissions` (required) and `features?: () => readonly BoardFeature[]`; `hello` calls it.
- [x] `src/bridge/boardBridge.ts`: the new `dispatch` check (above).
- [x] `src/bridge/bootContext.ts`: `boardFeatures(kind, grant)`.
- [x] `src/bridge/protocol.ts`: JSDoc note on `permission-denied` only; no feature names, no version bump.

### 4. Host (`src/host/`)
- [x] `src/host/boardPanelHooks.ts`: `beforeLoad?(entry, host)`; optional `mode` on `BoardHostContext` (type imported from `src/permissions/`).
- [x] `src/host/boardLoader.ts`: `await context.hooks?.beforeLoad?.(entry, host)` at the top of `loadBoardHtml`.
- [x] `src/host/boardPanel.ts`: own host object per panel (`adopt` uses `mode: 'toast'`), registers with `LivePanelRegistry`.
- [x] `src/host/boardHost.ts`: pass the registry through `BoardPanelContext`.
- [x] `src/host/boardEditorProvider.ts`: register with the registry; extract "load into panel".
- [x] `src/host/livePanelRegistry.ts`: new (above).
- [x] **Conditional (decided by the supervisor: implemented unconditionally):** `BoardEditorProvider` passes `mode: 'toast'` when `!vscode.window.state.focused`, else `'ask'`. Done; whether restored editors really resolve while unfocused is still to be observed in the test instance.
- [x] `src/host/boardHost.ts` / `openBoardCommand.ts`: `BoardHost.open` of a not-yet-open board creates its panel with `mode: 'ask-again'` (tree item command and `persephoneBoards.openBoard` both go through it).
- [x] `src/host/boardBridgeAttach.ts`: `features: () => boardFeatures(host.kind, services.permissions.effective(entry))`.

### 5. Wiring (`src/extension.ts`, wiring only)
- [x] Create `GrantStore(context.globalState)`, `PermissionService`, `LivePanelRegistry`; `services.permissions`; `hooks.beforeLoad`; `headFragments` uses `boardFeatures(host.kind, permissions.effective(entry))`; `permissions.onDidChange` to `livePanels.reloadWhere`; register the reset command; pass `permissions` to the tree provider; push disposables.

### 6. Views and manifest (`src/views/`, `package.json`)
- [x] `src/views/boardTreeModel.ts` and `src/views/boardsTreeProvider.ts`: tooltip lines and refresh.
- [x] `package.json`: `capabilities.untrustedWorkspaces`; command `persephoneBoards.resetPermissions` (title "Reset Board Permissions...", category "Persephone Boards"); no `commandPalette` hiding.

### 7. Tests (no `fs`/`execute` methods exist, so unit tests plus a test-only method)
- [x] `src/test/board/boardPermissions.test.ts`: values incl. `'workspace'`, `fileSystemWrite` forced false without scope, `isPrivileged` table, `canonicalRequestKey` stable, `describeRequest`; update existing cases. `boardManifest.test.ts`: the two new warnings.
- [x] `src/test/permissions/grantStore.test.ts` (FakeMemento): set/get, hash mismatch after a changed request, clear, clearAll, serialized concurrent writes, key includes the folder (same id, other folder gives no grant).
- [x] `src/test/permissions/effectiveGrant.test.ts`: every `GrantState`; Restricted Mode (workspace source only; `folders`/`global` keep grants; `'board'` read-only survives; `workspace`/`full` dropped, not downgraded); `allows` per need; `features()`; `explainDenial` per cause.
- [x] `src/test/permissions/permissionService.test.ts` (fake prompt, fake trust, FakeMemento): `ensure('ask')` allow/deny/dismiss; deny is session-only (a new service instance asks again); concurrent `ensure` serialized and coalesced; `'toast'` and `'silent'` never open the modal; trust granted fires `onDidChange` and flips `effective`; `reset` one and all.
- [x] Deny dead-end tests: in `permissionService.test.ts`, `ensure('ask')` after a deny does not prompt, `ensure('ask-again')` after a deny prompts and Allow clears the deny and stores the grant; `listDenied()` returns the denied board and a reset of it clears the deny (so the next `'ask'` prompts). In `boardHost.integration.test.ts` (or the service test with a fake host): a user `open` after a deny re-prompts, an editor resolve does not. The Reset quick pick builder (pure function over `list()` + `listDenied()` + registry) lists denied boards.
- [x] `src/test/permissions/trustPromptText.test.ts`: lists each permission in plain words, no flag names, hostile name/folder (newlines, control characters, 10 kB) sanitised.
- [x] `src/test/bridge/boardBridge.test.ts`: replace the `permission: 'execute'` test with `requires`: not requested / not granted / granted / denied / restricted give the right `permission-denied` message; **live** revocation between two calls; `ctx.grant` reaches the handler. Update `bootContext.test.ts` (`boardFeatures`) and every place that builds `services`.
- [x] `src/test/bridge/boardBridge.integration.test.ts` (real `BoardHost`): a fixture with `permissions: {execute: true}` and a test-registered `requires: 'execute'` method (injected through the one named seam: an optional `extraMethods?: readonly BridgeMethod[]` in `AttachOptions` of `attachBoardBridge` in `src/host/boardBridgeAttach.ts`, appended to the method list; the test builds its own `hooks.attach` calling `attachBoardBridge(..., { extraMethods })`. `extension.ts` never passes it, and nothing reads it from a manifest or a setting, so there is no production backdoor): ungranted is refused; after granting it succeeds; after reset it is refused; `boardApi.has('execute')` stays false (feature name not registered yet); a board without the permission is refused.
- [x] `src/test/views/boardTreeModel.test.ts`, `boardsTreeProvider.test.ts`: tooltip lines, refresh on permission change.
- [x] `src/test/host/livePanelRegistry.test.ts`: reloads only matching panels, unregisters on dispose.
- [x] Verify in the isolated test instance (main session): modal wording (CDP screenshot), Allow / Deny / Esc, window reload (no storm; toast for tabs), Restricted Mode (open the repo untrusted), trust granted with a board open, Reset command, tooltip. (partly; see "Supervisor verification" below)

### 8. Docs
- [x] README and developer docs: permissions section (manifest values, grant prompt, Restricted Mode, reset command). Check with `rg -il permission README.md doc` at implementation time.
- [x] Update the epic task table and the dashboard status when implementation starts and ends.

## Concerns / Open questions

1. **Grant key includes the folder** (the epic says "board id"; the id stays in the key). Confirm. Id-only lets a same-named workspace board inherit a user board's grant. *Accepted by supervisor 2026-11-27.*
2. **Prompt timing: before load, toast after restore.** `has()` semantics force a pre-load decision. Remaining risk: startup modals for restored editors (indistinguishable from a user open); mitigated by per-board coalescing and session deny; eager vs lazy custom-editor resolution after reload is undocumented, verify in the test instance. Fallback: `'toast'` for editors when the window is not focused. *Decision recorded (supervisor 2026-11-27): toast fallback is a conditional checklist item.*
3. **Grant is bound to the manifest, not the code**: a `git pull` of a granted board can change `index.html` and keep its grant. Accepted and documented. *Accepted by supervisor 2026-11-27.*
4. **A grant change reloads the open panel** (page DOM state is lost; documents are safe), because `boardApi` is frozen at load. Reset reloads silently. *Accepted by supervisor 2026-11-27.*
5. **`fileSystem: "board"` read-only needs no prompt, also in Restricted Mode.** US-013 must still enforce `realpath` containment for the board scope (a symlink inside a board folder pointing out).
6. **Strict-hash re-prompt** also fires when a manifest asks for less. Harmless and simpler than subset logic; say if you want subset acceptance. *Accepted by supervisor 2026-11-27.*
7. **Persephone-only flags stay parsed and unused**: they cannot be granted. Say if you prefer dropping them. *Accepted by supervisor 2026-11-27.*
8. **`restrictedConfigurations` omitted**: `boardFolders` is `machine` scope (user-only) and `editorAssociations` only picks among discovered boards. Revisit if a setting starts carrying paths or commands. *Accepted by supervisor 2026-11-27.*
9. **Name spoofing in the prompt**: board name and folder come from an untrusted manifest; they are sanitised and shown beside the source kind and real folder path. The prompt cannot prove authorship (no signing in scope).
10. `BridgeServices.permissions` is required, so every test that builds `services` changes (mechanical).
11. **Registry refresh while a panel is open** (manifest edited to ask for more) is not re-evaluated until the next open; `BoardHost.open` on an open board only reveals it. Out of scope.

## Acceptance criteria

- [x] `fileSystem` accepts `false | "board" | "workspace" | "full"`; `fileSystemWrite` and `execute` parse as specified; invalid values and write-without-scope warn in the tooltip; Persephone-only flags remain parsed, unused and never part of a grant.
- [x] A board that asks only for `fileSystem: "board"` (or nothing) opens with no prompt; any other request shows the modal listing board name, source folder and each permission in plain words before the board loads.
- [x] Allow stores a grant in `globalState` keyed by board id, folder and the privileged-request hash; reopening and a window reload ask nothing; a manifest with a different privileged request asks again.
- [x] Deny and dismiss open the board without the features and are remembered for the session only; a new session asks again.
- [x] Every privileged bridge method goes through the single `requires` check in `BoardBridge.dispatch`; tests prove not-requested, not-granted, denied, restricted and revoked-while-open all return `permission-denied` with distinct messages, and a test-only privileged method proves the path end to end without `fs`/`execute` code.
- [x] Boot meta and `hello` use the same `boardFeatures()` and report only effective features; no `fs`/`execute` name appears before US-013/014 register it.
- [x] `capabilities.untrustedWorkspaces: { supported: "limited", description }` is in `package.json`; in Restricted Mode a workspace-source board gets no privileged permission and no prompt, `folders`/`global` boards keep their grants; granting trust with a board open reloads it and applies the grant (toast, not modal, for never-asked boards).
- [x] After a window reload no modal appears for granted boards; restored tabs of ungranted boards get a toast.
- [x] "Persephone Boards: Reset Board Permissions..." resets one board or all; the next open asks again; open panels lose the features immediately (live check) and reload silently.
- [x] The tree tooltip shows granted / requested-not-granted / denied / restricted permissions and updates on change.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass; no extension-host errors or CSP violations in the isolated test instance.
- [x] README and developer docs updated; dashboard entry kept in sync.

## Supervisor verification (test instance, 2026-11-27)

Checked with a throwaway workspace board asking `fileSystem: "workspace"` + `execute`, `window.dialogStyle: custom` seeded so the modal is in the DOM:
- Modal wording: board name, source and folder, plain-word permission lines, the Reset hint. Allow is the default button.
- Allow stores the grant; reopening and "Developer: Reload Window" ask nothing; the tooltip shows "Granted: ...".
- Deny opens the board without features and is logged as a session deny; closing and reopening from the Boards view asks again (`ask-again`).
- Reset Board Permissions: picker lists the grant (now in plain words), reset is logged, the next open asks.
- Defect found and fixed: closing VS Code while the prompt was open restored the tab as "Board not found" (no webview state). Fixed with the waiting page; re-checked: the restored tab keeps its board, loads without features and shows the "asks for extra permissions" toast; Review... -> Allow reloads it with the grant.
- **Not verified here:** Restricted Mode (the test profile had already trusted the workspace); moved to the EPIC-003 exit check (US-016).
