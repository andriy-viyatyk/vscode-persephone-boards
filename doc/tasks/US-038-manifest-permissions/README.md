---
id: US-038
kind: task
title: Manifest and permissions on Persephone semantics
status: done
epic: EPIC-008
priority: high
dependsOn: [US-037]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [manifest, permissions, settings, csp, compat]
---

# US-038: Manifest and permissions on Persephone semantics

**Epic:** [EPIC-008](../../epics/EPIC-008.md). **Contract:** [persephone-subset.md](../../persephone-subset.md) sections 0, 1, 4, 6, 7
and 9 (the decisions are binding). Host side only: the page-side `window.persephone` starts in US-039.

Citation prefixes: `V:` is this repo's `src/`; Persephone paths are under `C:\projects\persephone\src` (as in the contract).
"Contract 4.x" means a section of the contract document. Line numbers were read on 2026-11-28.

## Goal

Make the extension read `board-manifest.json` and decide permissions the way Persephone does, so a manifest valid here is valid there,
and a board that Persephone would refuse is refused here with the same reason:

1. Manifest parsing follows Persephone (field table, Act / Parse / Ignore, warnings) and the `minBridgeVersion` gate, driven by one
   constant `PERSEPHONE_BRIDGE_VERSION = "1.67.0"`. An incompatible board stays listed with an **error** issue and does not open.
2. `editorKind` (`simple`, `content-host`; `stream-host` is not offered) and `editorSources` are honoured when a file picks its board.
3. Permissions become the four flags `fileSystem` (`false | "board" | "full"`), `execute`, `network` (`false | "internet" | "full"`),
   `openExternal`. `"workspace"` and `fileSystemWrite` are gone. `"board"` (now read and write) and `openExternal` are privileged and
   go through our trust prompt, with Persephone's approved wording. The grant record also stores remembered folder / file grants, and
   the service holds per-session dialog picks (the API US-041 uses).
4. Settings follow Persephone's declaration rules (`enum`, string `multiselect`, `format`, identity precondition); `secret` and
   `options` on string / number are dropped with warnings. The Board Settings page renders the new types.
5. The CSP no longer widens by network mode (contract 6, decision 8); `worker-src blob:` stays (decision 7).
6. The protected-write list shrinks to `.git` (decision 6).
7. The old `window.boardApi` code keeps running until US-044, adapted with minimal changes.
8. The agent `boards` node reports the new manifest summary and permission wording.

## Background

### What exists today (verified)

Manifest (`V:board/boardManifest.ts`):
- `parseBoardManifest` is pure and never throws (:96-213). Strings copied only when `typeof === "string"`, else a warning
  (:128-135). `schemaVersion` warning when not 1 (:121-126). `editorKind` is already parsed with the three Persephone values
  (:14, :186-190) and `editorSources` `local | any` (:191-195), but **nothing reads either**: `rg editorKind|editorSources` outside
  the parser finds only tests. `minBridgeVersion` is only copied (:128). `languages` is carried untyped (:136-138).
- `secondaryViews`, `folderEditorMasks` and the other Persephone-only declarations: only `secondaryViews` is parsed (:196-203); the
  rest are silently untouched in `raw`. No warning names a Persephone-only feature.
- `BoardIssue` has `level: 'warning'` only (`V:board/boardEntry.ts:4-8`). Every producer writes `'warning'`
  (`boardRegistry.ts:107,213`, `boardManifest.ts:99`).

Permissions (`V:board/boardPermissions.ts`):
- `FileSystemScope = 'board' | 'workspace' | 'full'` (:8), flags include `fileSystemWrite` (:10-26); `normalizePermissions` accepts
  `workspace` (:51, :59-85); absent / array / non-object = deny all with `declared: false` (:59-61), matching our one stricter rule
  (contract 4.4). `permissionIssues` warns about unknown `fileSystem` values and `fileSystemWrite` without a scope (:115-130).
- `PrivilegedRequest = { fileSystem, fileSystemWrite, execute, network }` (:137-142); `isPrivileged` treats `"board"` read-only as
  unprivileged (:156-158); `unprivilegedPart` hands that read-only board access to everyone (:161-163); `requestAllows('fs.write')`
  needs the separate flag (:165-176); `canonicalRequestKey` (e.g. `fs=workspace;write;exec`) is the input of the grant hash
  (:179-194); `describeRequest` is the prompt wording (:197-218).

Grants (`V:permissions/*`):
- `effectiveGrant.ts:49-65` computes state `none | unprivileged | granted | ungranted | denied | restricted`; `unprivileged` is
  `fileSystem: "board"` only (:17, :54). `requestHash` = sha256 of the canonical key (`grantStore.ts:33`); `StoredGrant` has only
  `requested`, `hash`, `grantedAt`, `boardId`, `folder` (:10-18); `set` overwrites the whole record (:51-64); `read` rebuilds the record
  field by field (:91-110). `PermissionService.ask` stores the grant on Allow (:175-196); `reset` clears store and session denies
  (:98-115). Prompt text is `trustPromptText.ts:25-41`; the reset picker re-parses the canonical key into words
  (`resetPermissionsCommand.ts:18-24`).
- Restricted Mode: a **workspace-source** board with a privileged request gets state `restricted` and the unprivileged part only
  (`effectiveGrant.ts:55-56`).

Resolution and opening:
- `resolveBoardForFile` (`V:board/boardResolution.ts:43-62`) filters entries by `isUsable` (:22-24: `ok`, has `index.html`, has a
  manifest), then association, then masks / priority. It has no notion of document scheme, `editorKind` or compatibility.
  `BoardEditorProvider` calls it (`V:host/boardEditorProvider.ts:67-72`); so does the agent port (`V:agent/vscode/boardsPort.ts:201`).
- "Can this board open" is checked in **eight** places with the same `status === 'ok' && hasEntryHtml` test and its own message:
  `host/boardHost.ts:52-56,112`, `slots/slotCommands.ts:23-26`, `slots/boardSlot.ts:31-33`, `host/boardPicker.ts:9`,
  `associations/associationCommands.ts:86-87`, `agent/nodes/boardsNode.ts:399-405`, `agent/vscode/pageReloader.ts:41`, plus
  `boardResolution.ts:23`.

fs and CSP:
- Scope flows `grant.effective.fileSystem` -> `FsAccess { scope, canWrite }` (`V:bridge/fsMethods.ts:7-10,42-48`); `canWrite` is
  `grant.allows('fs.write')`. `BoardFs.doWrite` refuses with "writing needs fileSystemWrite" (`V:fs/boardFs.ts:309`).
  `PathGuard.resolve` takes `FsScope = 'board' | 'workspace' | 'full'` (`V:fs/boardPaths.ts:8`) and is **also used by the agent**
  (`V:agent/vscode/targetResolver.ts:109`, `scope: 'workspace'`, read mode): the `workspace` scope must **stay in the fs layer**; only the
  manifest can no longer request it. Relative paths under `full` resolve through the workspace roots (`boardPaths.ts:186-208`: only
  `scope === 'board'` anchors at the board folder), so the old `boardApi.fs` keeps working with `"full"`.
- Protected write names: `.git .vscode .claude .boards` and file `board-manifest.json` (`V:fs/boardPaths.ts:25-26`), applied in
  `PathGuard.resolve` (:64-66, :83-88, :106-111). Only `boardFs.doWrite` uses `mode: 'write'`.
- CSP: `buildBoardCsp(cspSource, network)` widens `img-src`, `font-src`, `media-src` (`https:` / `https: http:`) and `connect-src`
  (`https: http: wss: ws:` for `"full"`) (`V:host/boardHtml.ts:3-24`). The mode reaches it through `BoardDocumentOptions.network`
  (:58-59, :67), `loadBoardHtml` (`V:host/boardLoader.ts:65`), `BoardPanelHooks.networkAccess` (`V:host/boardPanelHooks.ts:21`) and
  `extension.ts:88`.

Settings (`V:board/boardSettings.ts`, `V:settings/*`, `V:settingsPage/*`, `V:webview/settingsPage.ts`):
- Types `boolean | string | number` (`SETTING_TYPES`, `boardSettings.ts:39`); `options` on string / number (`normalizeOptions`
  :53-89, used :153-170); `secret` on strings (:144-151, default forced to `""` :163-166). Identity is **not** a precondition: a board
  without author / name still gets settings, stored by `entry.id` (the folder key) (`V:settings/boardSettingsStore.ts`,
  `RECORD_PREFIX + entry.id`).
- Secrets live in SecretStorage (`boardSettingsStore.ts:11,35-39,91-123`), `BoardSettingsService.list/getAll/get/set/reset` have
  secret branches (`boardSettingsService.ts:73-76,89-91,98-100,112-118,161-164`), the page protocol has `secret` / `secretIsSet`
  (`settingsPage/pageProtocol.ts:45,49,151,154`), the page model (`pageModel.ts:58-70`) and the webview (`webview/settingsPage.ts:89,
  129,136,206-217,263`) render a password field.
- Limits to keep (contract 4.5): id pattern, 50 settings, 100 options, label 200, description 1000, default 4096, stored string 64 KiB
  (`boardSettings.ts:28-37`).

### Persephone rules this task implements (every one has a source)

- Manifest field table, Act / Parse / Ignore: contract 4.2 (from `shared/board/board-manifest-schema.ts:339-440`).
- Gate: contract 4.3. Verified in source: `shared/board/board-manifest-queries.ts:9-14` passes `requiresMinBridgeVersion: isDeclared()`
  and the host bridge version; `shared/version-utils.ts:32-36` (`normalizeVersionRequirement`: trim, `/^v?\d+(?:\.\d+)*$/`),
  `:62-88` (`getBoardCompatibility`): rule 1 (object permissions need a usable `minBridgeVersion >= 1.30.0`, checked **before** rule 2),
  reason `Object-form board permissions require minBridgeVersion 1.30.0 or newer.`; rule 2 reason
  `Requires bridge <min> or newer (current <bridge>).` where `compareVersions(current, latest)` is `1` when `latest > current`
  (`version-utils.ts:6-27`). `minAppVersion` plays no part for local boards.
- Normaliser: `shared/board/board-permissions.ts:22-49` (array -> legacy, absent / non-object -> legacy, flags only `=== true`,
  `fileSystem` `"board" | "full"` else `false`, `network` `"internet" | "full"` else `false`). Denial message
  `permission-denied: "<flag>" is not enabled in board-manifest.json` is `shared/board/board-grant.ts:39-44` (used by US-039+, but
  `explainDenial` text in `effectiveGrant.ts` is aligned here, see plan).
- Prompt lines: `assets/guides/agents/boards/permissions.md:24-33` (read; the six lines are quoted verbatim in the plan).
- Settings: contract 4.5 (`shared/board/board-settings-declarations.ts:47-214`, `guides/settings.md`). Persephone's guide documents
  `multiline` (1.42.0) and `multiselect` (1.43.0) version floors but **no source enforces them** (rg `1.42.0|1.43.0` in `src`: no hit).
- CSP: contract 6 (`main/board-protocol-service.ts:66-85`).

### Findings that shape the plan

1. **Every manifest in the repo would become incompatible.** Rule 1 refuses an object `permissions` without
   `minBridgeVersion >= 1.30.0`. All of these have an object `permissions` and no `minBridgeVersion`: the five samples
   (`samples/workspace/.boards/*/board-manifest.json`), `.boards/tasks-board/board-manifest.json`, the three templates
   (`templates/{basic,editor,view}/board-manifest.json`) and the 15 `test-fixtures/boards/*/board-manifest.json`. US-038 adds
   `"minBridgeVersion": "1.30.0"` to each (mechanical); US-044 does the real migration.
2. **`fileSystem: "workspace"` boards lose their scope.** `fs-probe`, `tasks-board` and fixture `fs` use it. After this task it parses
   to `false`. The old `boardApi.fs` still needs workspace-relative paths, so those three move to `"full"` as an **interim** (relative
   paths still resolve through the workspace roots, see above); US-044 replaces it with a folder pick + `rememberFolder`.
3. **Old grants must be invalidated.** `canonicalRequestKey` for `fs=full` is the same string before and after, but the meaning
   changes from read-only to read-write; a stored read-only grant would silently widen. Contract decision 9.2 says invalidate once, so
   the hash input gets a version prefix (see plan, Phase 3).
4. **`unprivileged` state dies.** It existed only for read-only `"board"` (`effectiveGrant.ts:17,54`). With `"board"` privileged, a board
   asking only `fileSystem: "board"` is `ungranted` until the user answers. A side effect is listed under Concerns (Restricted Mode).
5. **The protected-write list is shared with the agent only for reads**, so shrinking it affects boards only.

## Implementation plan

Work in this order; each phase leaves `npm run typecheck` and the tests of the touched modules green. The working tree already has
uncommitted edits in `src/extension.ts`, `src/views/boardTreeModel.ts`, `src/views/boardsTreeProvider.ts`,
`src/agent/guides/guidePages.ts`, `src/test/views/boardTreeModel.test.ts` and new `src/views/boardDecoration.ts`: build on top of
them, do not revert.

### Phase 1: version constant and gate

- [x] `src/bridge/persephoneVersion.ts` (new, **pure, no `vscode`, no Node import**, so the host and `esbuild` webview builds can both
      import it; `src/bridge/protocol.ts` is already imported by both): `PERSEPHONE_BRIDGE_VERSION = '1.67.0'`,
      `OBJECT_PERMISSION_BRIDGE_VERSION = '1.30.0'`, `parseVersion`, `compareVersions(current, latest)`, `normalizeVersionRequirement`
      (ports of `version-utils.ts:6-36`, same signatures and the `1 / -1 / 0` result). Comment: the pin may only move after the contract
      review of contract section 1.
- [x] `src/board/boardCompatibility.ts` (new, pure): `getBoardCompatibility({ minBridgeVersion, requiresMinBridgeVersion })` returning
      `{ compatible: true } | { compatible: false, reason }`, Persephone's two rules in Persephone's order with the exact reason
      strings above. `requiresMinBridgeVersion` = the manifest's `permissions` is an **object** (`permissions.declared`). No
      `minAppVersion` check. A malformed `minBridgeVersion` without object permissions is ignored (rule 2 only sees a usable one).
- [x] `src/board/boardManifest.ts`: store `minBridgeVersion` as the **trimmed string when usable, else undefined**, and warn
      `"minBridgeVersion" is not a usable version (expected like "1.30.0"); ignored.` when present but unusable. Add
      `boardManifestCompatibility(manifest)` (the one place that combines the two).
- [x] `src/board/boardEntry.ts`: `BoardIssue.level: 'warning' | 'error'`; `BoardEntry.incompatible?: string` (the reason, set by
      the registry). New `src/board/boardOpenability.ts` (pure): `boardOpenBlocker(entry): string | undefined` returning, in order,
      the invalid manifest error, the incompatibility reason, `index.html is missing`; plus `isOpenable(entry)`.
- [x] `src/board/boardRegistry.ts` (`readBoard`, :209-228): compute compatibility after parsing; when incompatible set
      `entry.incompatible` and push `{ level: 'error', field: 'minBridgeVersion' | 'permissions', message: reason }`; keep it in the
      change signature (it already includes the manifest text; the constant never changes at runtime). `logChanges` (:146-148) logs
      errors with `warn`. Identity de-duplication (:102) is unchanged (an incompatible board still holds its identity).
- [x] Replace all eight copies of the open test with `boardOpenBlocker` / `isOpenable` and let each caller show the returned reason:
      `host/boardHost.ts:52-56,112`, `slots/slotCommands.ts:23-26`, `slots/boardSlot.ts:31-33`, `host/boardPicker.ts:9`,
      `associations/associationCommands.ts:86-87`, `board/boardResolution.ts:22-24`, `agent/vscode/pageReloader.ts:41`,
      `agent/nodes/boardsNode.ts:399-405` (plus its `BoardRecord`, below). **Backstop** in `host/boardLoader.ts` `loadBoardHtml`: if
      `boardOpenBlocker(entry)` is set, return `errorPage('Cannot open board', reason)` before reading `index.html` (covers a restored
      tab whose manifest changed while closed).
- [x] Tree (`views/boardTreeModel.ts` `buildBoardItem` :124-170): a new state `incompatible` (error codicon, description
      `needs bridge <min>` or `incompatible`, tooltip `error` = the reason, `contextValue: 'board.incompatible'`; no Open / editor
      actions: check `package.json` `menus` `when` clauses that key on `board.ok`). Issues render with an `Error:` prefix when
      `level === 'error'` (`boardsTreeProvider.ts:54-56` and the model's `issues` strings).

### Phase 2: manifest parsing per contract 4.2

- [x] `src/board/boardManifest.ts` field handling (the "Act / Parse / Ignore" column of contract 4.2):
      - **Ignore + warning** that names the Persephone feature and says it has no effect here: `service`, `serviceInterfaces`, `uses`,
        `contentProviders`, `capabilities`, `browserUrlMasks`, `folderEditorMasks`, `folderEditorPriority`, `secondaryViews`, `guides`
        (replace the current `secondaryViews` normalisation and `SecondaryViewDecl`; drop `manifest.secondaryViews`: `rg secondaryViews`
        shows no other reader than tests). Warn **once per field**, only when the key is present.
      - **Parse, keep, no behaviour**: `singleInstance`, `singleInstanceMasks`, `minAppVersion` (shown, not enforced: contract 4.2).
      - `editorKind`: keep the Persephone value set (`simple | content-host | stream-host`, other values read as `simple` with the
        existing warning). Add for `stream-host` the warning `stream-host boards are not supported in VS Code; this board is not offered as
        a file editor.` (level warning: the board still opens as a plain tab).
      - `editorSources`: unchanged parse (`local | any`, else `local`).
      - Unknown keys stay untouched in `raw`.
- [x] `src/board/boardResolution.ts`: `ResolveInput` gets `isLocalFile: boolean` (document scheme is `file`). `isUsable` becomes
      `isOpenable(entry)`. New `isFileEditorCandidate(entry, input)` applied to **both** the association path (`fromAssociation`
      :26-41) and the mask path: false when `editorKind === 'stream-host'`; false when `editorSources !== 'any'` and
      `!input.isLocalFile`. A board refused this way simply does not match (`kind: 'none'` / next candidate).
- [x] Callers: `host/boardEditorProvider.ts:66-72` passes `isLocalFile: document.uri.scheme === 'file'`; `agent/vscode/boardsPort.ts:201`
      passes `true` (its `file` argument is a local path; check `resolveForOpen` in `agent/vscode/targetResolver.ts` returns a `file:` uri
      and pass its scheme instead if it can be another).
- [x] Note for US-040 (record in Notes): `featuresForHost('editor')` still gives every editor board the `document` feature
      (`bridge/bootContext.ts:40-42`); gating `host.*` on `editorKind === 'content-host'` is US-040.

### Phase 3: permissions model, trust prompt, grant record

- [x] `src/board/boardPermissions.ts`:
      - `FileSystemScope = 'board' | 'full'`; remove `fileSystemWrite` from `BoardPermissionFlags`, `PrivilegedRequest`, `NO_REQUEST`,
        `requestFromFlags`; add `openExternal: boolean` to `PrivilegedRequest`. Keep `service`, `appScripting`, `clipboardRead`, `camera`,
        `microphone`, `computerAudio`, `geolocation`, `notifications`, `themes` in the flags (parsed and ignored, contract 4.4).
      - `normalizePermissions`: `fileSystem` `"board" | "full"` else `false` (`"workspace"` -> `false`); array / non-object / absent
        stays `declared: false` + deny-all (our one stricter rule, contract 4.4). `BoardPermissionQuery.allows` loses the `workspace`
        value (`boardPermissions.ts:100-103`).
      - `permissionIssues`: `fileSystem: "workspace"` -> `"workspace" no longer exists; treated as false. Use openFolderDialog +
        rememberFolder, or "full".`; any other unknown value -> `Unknown value; use false, "board" or "full". Treated as false.`;
        `fileSystemWrite` present (any value) -> `"fileSystemWrite" has no effect; fileSystem "board" includes write.`; `network` unknown
        value warning (`use false, "internet" or "full"`); for each ignored flag set to `true` (`service`, `appScripting`,
        `clipboardRead`, `camera`, `microphone`, `computerAudio`, `geolocation`, `notifications`, `themes`) one warning
        `"<flag>" has no effect in VS Code.` (our addition: the contract says "parsed and ignored" and names no warning).
      - `isPrivileged` = `execute || network !== false || openExternal || fileSystem !== false` (so `"board"` is privileged).
        **Remove** `unprivilegedPart`. `PermissionNeed` gains `'openExternal'`; `requestAllows('fs.write')` = `fileSystem !== false`
        (write is implied; no read-only level, contract 4.4).
      - `canonicalRequestKey`: `v2|fs=board;exec;net=internet;ext` form (`ext` = `openExternal`, no `write` token), the `v2|` prefix is
        what **invalidates every stored grant once** (finding 3; decision 9.2). `none` stays `none` (never stored).
      - `describeRequest`: Persephone's approved lines, verbatim, in this order (fs, execute, network, openExternal):
        `Read and write files in this board's folder (including its own code) and files you pick in its dialogs.` (board);
        `Read and write any file you can access.` (full); `Run programs and scripts on this computer.`;
        `Connect to public internet services; local and private network addresses are blocked.` (internet);
        `Connect to the internet, this computer, and your local network.` (full); `Open links or files in your browser or another app.`
- [x] `src/permissions/effectiveGrant.ts`: remove state `unprivileged` (:17, :52-54): a request with nothing privileged is `none`;
      effective for every non-`granted` state is `NO_REQUEST`. `features()` unchanged (`fs`, `execute`, `network`) plus nothing for
      `openExternal` yet (no bridge feature uses it before US-041; US-041 adds the member). `explainDenial` (:85-97) keeps its shape;
      add a `permissionDeniedMessage(flag)` helper returning Persephone's exact
      `permission-denied: "<flag>" is not enabled in board-manifest.json` for US-039+ (the old bridge keeps `explainDenial`). Add to
      `EffectiveGrant`: `folderGrants: readonly string[]`, `fileGrants: readonly string[]` (stored, only populated when state is
      `granted`).
- [x] `src/permissions/grantStore.ts`: `StoredGrant` gains `folderGrants: string[]` and `fileGrants: string[]` (canonical absolute
      path strings, de-duplicated, capped at 200 each); `read()` (:91-110) defaults both to `[]` (records written before this task have
      none, and their `hash` is already invalid because of the `v2|` prefix). `set(entry, request)` **preserves** the existing path
      grants of the same place when the request is re-granted (they are the user's own picks, not part of the manifest request);
      `clear` / `clearKey` / `clearAll` drop them with the record. New methods, all through the existing `enqueue`: `addFolderGrant(entry,
      path)`, `addFileGrant(entry, path)`, `removeFolderGrant`, `removeFileGrant`, `pathGrants(entry)` (synchronous). A grant can only be
      added to an **existing** record (a board with `fileSystem: "board"` always has one, "board" being privileged); otherwise the call
      returns `false` and stores nothing.
- [x] `src/permissions/permissionService.ts`: session picks. New `SessionPicks` (small class in `src/permissions/sessionPicks.ts`, pure):
      `addFile(path)`, `addFolder(path)`, `hasFile(path)`, `insideFolder(path)` over canonical path strings with `isInside` from
      `fs/boardPaths.ts` (case-insensitive on win32 / darwin), and `clear()`. `PermissionService.picks(entry): SessionPicks` keeps one per
      `grantKeyFor(entry)` in memory; `reset(...)` (:98-115) and `ask` on **Deny** (:190-194) clear them (Persephone: dropped on untrust,
      contract 2.3). Pure path logic only: **canonicalisation (realpath) is US-041's job**, this API takes already canonical strings.
      Document in the class comment that US-041 calls `grantStore` / `picks` and that remembered folder grants are read + list only,
      file grants read + write that exact file (contract 2.3, `rememberFolder`).
- [x] `src/permissions/trustPromptText.ts` (:25-41): the intro keeps its sanitising; the lines come from the new `describeRequest`; add
      `Full access` emphasis only if the wording stays Persephone's (do **not** append text to Persephone's lines). Title unchanged.
- [x] `src/permissions/resetPermissionsCommand.ts` `describeGrant` (:18-24): parse the new canonical key (`v2|` prefix, `ext`, no `write`)
      or, simpler and safer, store the request's `describeRequest` words in `StoredGrant.requested`'s sibling field `words` at `set` time and
      show those (no re-parsing). Pick one and delete the parser; recommended: store `words`.
- [x] `src/permissions/permissionService.ts` `describe(entry)` (:120-135, tooltip lines): drop the `unprivileged` case; no other change.

### Phase 4: adapt the old bridge (minimal), fs layer

The old `boardApi` webview code stays until US-044. Changes to host code:

- [x] `V:bridge/fsMethods.ts` `accessOf` (:42-48): `canWrite = context.grant.allows('fs.write')` stays and now means "scope is not false"; the
      `FsAccess.scope` type stays `FsScope` (a superset of `'board' | 'full'`). **So under `"board"` the old `fs.writeText` now works inside
      the board folder; under `"full"` it works anywhere (the old `fileSystemWrite` gate is gone).** `fs.info()` keeps returning
      `scope` and `canWrite` (`bridge/protocol.ts:298`, `BoardFsInfo`), `scope` never `workspace` for boards any more. Do not touch
      the `BoardFs` interface docs in `protocol.ts:222-298` beyond fixing the text that says writes need `fileSystemWrite`
      (`protocol.ts:270`) and `"workspace"` (`:298`); the whole file is deleted in US-044.
- [x] `V:fs/boardFs.ts:309`: message `writing needs fileSystem "board" or "full"` (the branch is now only reachable if a caller bypasses the
      bridge check).
- [x] `V:fs/boardPaths.ts:25-26`: `PROTECTED_WRITE_SEGMENTS = ['.git']`, `PROTECTED_WRITE_FILES = []` (decision 6). `FsScope` keeps
      `'workspace'` (agent use, finding in Background). Update the doc comment (it cites US-013).
- [x] `V:host/boardBridgeAttach.ts:86` `isAllowed: ... allows('fs.read')`: unchanged (read implied by any scope).
- [x] `execute` and `network` bridge methods: no change in this task (they read `allows('execute')` / `allows('network')`,
      `boardBridgeAttach.ts:119,148`); their Persephone behaviour is US-042.
- [x] `V:bridge/bootContext.ts` `boardFeatures`: unchanged (`grant.features()` already returns `fs` for any scope).

### Phase 5: CSP (contract 6, decision 8)

- [x] `V:host/boardHtml.ts`: `buildBoardCsp(cspSource)` takes no network argument and returns the fixed policy: `img-src <src> data: blob:`,
      `font-src <src> data:`, `media-src <src> blob:`, `connect-src <src>`, `worker-src blob:` (kept, decision 7), the rest unchanged.
      Delete `NetworkAccess` (:3), `BoardDocumentOptions.network` (:58-59,67), `loadBoardHtml`'s `network` argument
      (`boardLoader.ts:65`), `BoardPanelHooks.networkAccess` (`boardPanelHooks.ts:21`) and `extension.ts:88`.
- [x] Do **not** add `frame-src` here (contract decision 14: measured in US-039).
- [x] Comment in `buildBoardCsp`: our CSP may be no looser than Persephone's (`main/board-protocol-service.ts:66-85`) except
      `worker-src blob:`.
- [x] Check the five samples and the Tasks board for remote `img` / `fetch` / `WebSocket`: `network-board` already uses
      `network.fetch` (`index.html:208,303`); its direct `fetch('https://api.github.com/zen')` (:315) is a deliberate probe that is
      **expected to be blocked** under both modes now (wording of that probe's label may need a one-line fix, otherwise US-044).

### Phase 6: settings declarations (contract 4.5) and the settings page

- [x] `src/board/boardSettings.ts`:
      - `BoardSettingType = 'boolean' | 'string' | 'number' | 'enum'`. `BoardSettingDeclaration` gains `format?: string` and
        `options?: readonly { value: string; label?: string }[]` (one shape for `enum` and `multiselect`; enum options carry no label);
        remove `secret`, `MAX_SECRET_VALUE_BYTES`, the `string | number` option arrays and `normalizeOptions`.
      - Identity precondition in `normalizeBoardSettings(raw, identity)`: the caller passes `{ author, name }`; when `settings` is present
        and either is empty after trimming, return **zero** declarations and one issue
        `Board settings require a stable board identity; missing author and name.` (or `missing author` / `missing name`;
        `shared/board/board-settings-declarations.ts:187-198,216-218`), field `settings`. `parseBoardManifest` passes them.
      - `enum`: `options` required (non-empty array of strings, trimmed, empty dropped, duplicates removed, our cap 100); `default` must
        be a string equal to an option, else the entry is dropped with an issue.
      - `string` + `format: "multiselect"`: `options` required, each a string or `{ value, label? }` (trim, value non-empty and unique,
        label non-empty when present); every non-empty comma token of `default` must be an option value, else dropped. `multiselect` on
        another type: the entry is dropped (Persephone). Effective value is the **comma-joined string** (no spaces; `""` = none).
      - `format` kept as a trimmed string for any type; page-known values `folderPath` (string), `multiline` (string), `multiselect`
        (string). Warn `"format" multiselect/multiline needs minBridgeVersion 1.43.0/1.42.0 to stay portable` when `minBridgeVersion` is
        below the floor (our addition: Persephone documents it but does not enforce; it helps agents write a board that a pre-1.43 Persephone
        excludes instead of showing a text box).
      - `string`, `number`, `boolean` with `options`: ignore `options`, warn `"options" only applies to enum and multiselect settings; use
        type "enum".` (contract 4.5). `secret: true`: **drop the whole entry** (no declaration, nothing stored), warn `"secret" settings are not
        supported; use persephone.var for secrets. This setting is ignored.` (review decision, Concerns 3: never store a secret as plain text).
      - Keep: id pattern, `MAX_SETTINGS`, label / description caps, default length, duplicate id = first wins, `label` falls back to id.
      - `usableStoredValue` / `effectiveValue` / `validateSettingValue`: enum value must be one of the options; multiselect value must be
        a string whose tokens are all option values (unknown tokens are rejected on write; a stored value with unknown tokens falls back
        to the default on read, as Persephone's "no longer matches" rule); `enum` type check is `string`.
- [x] `src/settings/boardSettingsStore.ts`: delete the secret methods and `SECRET_PREFIX` (:11,35-39,91-123) and `SecretsPort` use.
      `src/settings/boardSettingsService.ts`: delete the secret branches (:17,21,73-76,89-91,98-100,112-118,161-164) and the
      `secrets` constructor parameter (:60); `extension.ts:66` constructs it with the memento only. **What happens to existing secret
      storage:** keys `persephoneBoards.secret.<place>.<id>` stay in SecretStorage unreachable (SecretStorage cannot be listed). The
      extension is unpublished, so no migration; US-039's `boardVars` uses a different key (`persephoneBoards.vars.<namespace>`).
- [x] Settings page, host side: `settingsPage/pageProtocol.ts` `SettingRow` (:39-54): `type` adds `'enum'`; `options` becomes
      `{ value: string; label?: string }[]`; add `format?: string`; remove `secret`, `secretIsSet` and their checks (:151,154). Page
      messages keep `setSetting` with a scalar (a multiselect value is its comma string; `MAX_PAGE_STRING` unchanged).
      `settingsPage/pageModel.ts:52-75` builds the new row (no secret special-casing; `defaultText` for every row);
      `pageModel.ts:90` and `pageProtocol.ts:56,158` drop `unprivileged` from the permission states, and `pageModel.ts:77-114` state texts
      are updated (`ungranted` text unchanged). For an incompatible board `buildPageState` returns the details with
      `status: 'invalid'` and `error` = the incompatibility reason, no sections (reuse the invalid path, :118-120).
- [x] Settings page, webview (`src/webview/settingsPage.ts`): `signatureOf` (:75) includes `format` and the options; `buildRow`
      (:78-190): `enum` -> `<select>` (existing select code, options are the values with their label-less text); `string` +
      `format: multiselect` -> a checkbox list (one `<input type=checkbox>` per option with its label, a `fieldset` / `legend` for the
      row label; change sends the comma string in **manifest option order**, then unknown stored tokens last, contract 4.5);
      `format: folderPath` -> text input plus a **Browse** button that posts a new page command `pickFolder { id }`; the host answers
      with `vscode.window.showOpenDialog({ canSelectFolders: true })` and applies `setSetting` for that id (add `pickFolder` to
      `PageCommand` / `parsePageCommand`, the controller `settingsPageController.ts` and `settingsPagePorts.ts`; `file:` result only, else
      ignored); `format: multiline` -> `<textarea>` (change on blur sends the value). Delete the password branch (:89,129,136,206-217,263).
      `renderSettings` reset-all enabling (:263) drops the secret clause. All styling with `--vscode-*` variables, keyboard
      reachable, labels bound to controls (existing pattern).
- [x] `settingsPage/pageHtml.ts`: no change expected (rows are built by the webview); verify the CSS for `fieldset` and `textarea` uses theme
      variables (the existing stylesheet is in `pageHtml.ts`).

### Phase 7: agent surface and guide text

- [x] `agent/vscode/boardsPort.ts` `recordOf` (:53-87): `manifest` summary gains `minBridgeVersion?`, `editorKind`, `editorSources`;
      `permissions` carries `requested` / `granted` as the **new `describeRequest` words** and, additionally, the flag form
      (`requestedFlags`, `grantedFlags`: `{ fileSystem, execute, network, openExternal }`) so an agent can write a manifest from it;
      `incompatible?: string`; `issues` carry `level`. `agent/nodes/boardsNode.ts`: `BoardRecord` (:25-50) gets those fields;
      `statusOf` (:152-155) returns `'incompatible'` for such a board; `PERMISSION_NOTES` (:~190-195) drops `unprivileged` and the text at
      :139 (`permissions.state: none | granted | ungranted | denied | restricted`); the line describing the one-board record (:138) is
      updated for the new `manifest` fields; `open()` (:399-405) throws `Board "x" is incompatible and cannot be opened: <reason>` from
      `boardOpenBlocker`. The `boards.list()` item (`issues: number`, :177) stays a count; add `incompatible: true` when set.
- [x] `agent/guides/guidePages.ts:143-158` (the manifest reference agents read through `guides`): minimal truthful update only: permissions
      are `fileSystem false | "board" | "full"` (board = read and write), `execute`, `network`, `openExternal`; **`minBridgeVersion` is
      required and must be `>= 1.30.0` whenever `permissions` is an object**; settings types now include `enum` and
      `format: "multiselect"`; no `secret` / `options` on string and number; remove `fileSystemWrite`. The full guide rewrite is US-044.
      Keep the page within its test (`test/agent/guides.test.ts`).
- [x] Templates (`templates/*/board-manifest.json`), `boards.create` output (`agent/vscode/boardCreator.ts`): add
      `"minBridgeVersion": "1.30.0"` (templates use no member newer than the floor). Nothing else in the templates changes.

### Phase 8: mechanical manifest updates (so nothing in the repo is refused)

- [x] Add `"minBridgeVersion": "1.30.0"` to: `samples/workspace/.boards/{dev-tool-board,fs-probe,hello-board,network-board,todo-board}`,
      `.boards/tasks-board`, `templates/{basic,editor,view}`, every `test-fixtures/boards/*/board-manifest.json` (15 files).
- [x] `fs-probe`, `tasks-board` (`fileSystem: "workspace"`) and fixture `fs` (`"workspace"` + `fileSystemWrite`) -> `"fileSystem": "full"`
      (interim, finding 2). Drop `fileSystemWrite` from the fixture. Note in each manifest nothing (JSON has no comments); the
      interim is recorded in this task and in US-044's scope.
- [x] `dev-tool-board` (number settings with `options`, a string with `options`) and `network-board` (`secret`): leave the declarations; they
      now produce warnings and render as plain inputs until US-044 rewrites them (`enum` strings need the board's code to parse numbers).
      Update the assertions in `sampleBoards.test.ts` accordingly (below).

## Tests

All under `src/test/` (the existing layout). Update the failing ones, add the listed new ones.

New:
- [x] `test/bridge/persephoneVersion.test.ts`: constant is `1.67.0`; `compareVersions` (`v` prefix, missing parts, non-numeric = 0, result
      signs as Persephone); `normalizeVersionRequirement` (trim, `v1.2`, `1.2.x` -> undefined, non-string).
- [x] `test/board/boardCompatibility.test.ts`: rule 1 (object permissions, `minBridgeVersion` absent / malformed / `1.29.9` / `1.30.0` /
      `v1.30`), rule 2 (`1.67.0` ok, `1.67.1` and `2` refused with `Requires bridge 1.67.1 or newer (current 1.67.0).`), rule order
      (rule 1 reason wins), malformed requirement without object permissions ignored, `permissions` absent / array = no rule 1.
- [x] `test/board/boardOpenability.test.ts`: invalid, incompatible, no index.html, ok, order of reasons.
- [x] `test/permissions/sessionPicks.test.ts`: add / check file and folder, folder containment on a separator boundary (`/ws2` is not in
      `/ws`), case-insensitive on win32, `clear`.
- [x] `test/board/boardResolution.test.ts` (extend): `editorSources: local` is not offered for a non-file document, `any` is;
      `stream-host` never offered (association and masks); incompatible board never offered; `content-host` and `simple` offered.

Update (each currently asserts the old model; verified by `rg 'fileSystemWrite|workspace|secret|unprivileged'` in `src/test`):
- [x] `test/board/boardManifest.test.ts`: Ignore warnings per field, `minBridgeVersion` normalisation + warning, stream-host warning,
      `permissions` warnings, settings now go through the identity precondition.
- [x] `test/board/boardPermissions.test.ts`: new flag set, `"workspace"` -> `false` + warning, `fileSystemWrite` warning, array / absent =
      none, `isPrivileged` for `"board"` and `openExternal`, canonical key with `v2|` prefix, the six prompt lines verbatim.
- [x] `test/board/boardSettings.test.ts`: enum, multiselect (default tokens, comma value, unknown token), `format`, identity precondition
      (three message forms), `options` on string / number warns, `secret` warns, kept limits.
- [x] `test/board/boardRegistry.integration.test.ts`: an incompatible fixture is listed with an `error` issue and `incompatible`; add a
      fixture `test-fixtures/boards/incompatible` (object permissions, `minBridgeVersion: "9.0.0"`) and one with object permissions and no
      `minBridgeVersion`.
- [x] `test/board/sampleBoards.test.ts` (:36-60, :72-82): permissions flags unchanged for dev-tool / network; the `options`
      assertions become "options dropped with a warning" until US-044; every sample parses compatible.
- [x] `test/agent/boardTemplates.test.ts:54-62`: templates parse with `minBridgeVersion` and compatible.
- [x] `test/board/tasksBoardModel.test.ts`: check only if it reads the manifest (it is in the working tree's modified list).
- [x] `test/permissions/effectiveGrant.test.ts`, `grantStore.test.ts` (path grants persist, preserved by `set`, cleared by `clear*`, `v2`
      hash mismatch for an old record), `permissionService.test.ts` (`ask` stores request; Deny clears picks; `reset` clears), 
      `trustPromptText.test.ts` (new lines).
- [x] `test/helpers/fakeGrant.ts` and `test/helpers/testPermissions.ts`: the `fakeGrant(fileSystem, write, execute, network)` signature
      drops `write` (becomes `fakeGrant(fileSystem, execute, network, openExternal)`); update every caller (`rg fakeGrant|MutableGrant`).
- [x] `test/bridge/fsMethods.test.ts`, `test/bridge/boardBridge.test.ts`, `test/bridge/bootContext.test.ts`: write allowed under `board`.
- [x] `test/fs/boardPaths.test.ts:153-158`, `test/fs/pathGuard.test.ts:148`: protected = `.git` only (other names writable);
      `workspace` scope tests stay (agent).
- [x] `test/fsworkspace/boardFs.integration.test.ts:273` ("protected paths and a missing write grant"): writes into `.vscode` /
      `board-manifest.json` now succeed under `board`/`full`, `.git` still refused; scope tests that used the `workspace` grant use `full`.
- [x] `test/host/boardFs.host.integration.test.ts`, `test/agent/boardsNode.test.ts`, `boardsNode.integration.test.ts`,
      `fakeBoardPorts.ts`: new record fields, `incompatible` status, wording.
- [x] `test/host/boardHtml.test.ts:15-60`: CSP is the single fixed string; `buildBoardCsp('S')` equals the expected policy; delete the
      `internet` / `full` widening tests; keep `worker-src blob:`. `test/host/boardLoader.test.ts`: no `network` argument; incompatible
      board yields the error page.
- [x] `test/settings/boardSettingsService.test.ts`, `boardSettingsStore.test.ts`, `test/helpers/fakeSettings.ts`: secret cases removed;
      enum / multiselect values; constructor without secrets.
- [x] `test/settingsPage/pageModel.test.ts`, `pageProtocol.test.ts`, `settingsPageController.test.ts`: new row shape, `pickFolder`
      command, no `unprivileged`, no secret rows; add a case for an incompatible board's page state.
- [x] `test/views/boardTreeModel.test.ts` (already modified in the working tree): `incompatible` item and error-prefixed issues.
- [x] `test/associations/associationCommands.test.ts`, `test/slots/boardSlot.test.ts`: incompatible boards are not candidates.
- [x] `test/agent/guides.test.ts`: guide text assertions follow the minimal wording update.
- [x] `npm test` (compiles, lints, runs the smoke test in VS Code 1.106.3) passes. No VS Code launch is needed to write this task; the
      implementation's integration tests run inside `npm test`.

## Concerns / Open questions

1. **Interim `fileSystem: "full"` for the Tasks board, `fs-probe` and fixture `fs`.** They only needed read (and fixture write) of the
   workspace; "full" is read + write anywhere, so the trust prompt now asks for more than the board uses until US-044 / US-041 replace it with
   `openFolderDialog` + `rememberFolder`. Accepting this keeps the old API working without inventing a scope Persephone does not have.
   Alternative: keep a hidden `workspace` scope for boards: rejected (a manifest valid here must be valid in Persephone, contract 4.4).
2. **Restricted Mode now blocks a workspace board's own-folder access.** `"board"` was unprivileged (readable in an untrusted workspace);
   being privileged, a workspace-source board with `fileSystem: "board"` is `restricted` and gets no fs at all until the workspace is trusted
   (`effectiveGrant.ts:55-56`). That follows from decision 9.2 (write is implied). The hosted-document read at `fileSystem: false` (contract
   2.3) is US-041/US-040. Confirm this is acceptable; no other choice keeps "board" privileged.
3. **`secret: true` becomes an ordinary setting.** Following contract 4.5 ("ignore with a warning") the value is stored in `globalState`
   as plain text (Persephone itself ignores the field, so the same manifest shows a plain field there). The Network Board's `githubToken`
   is the only user in the repo; until US-039/US-044 move it to `persephone.var` it would store the token in plain text. Recommendation:
   keep the contract rule, and have US-044 (or US-039, when `var` exists) change the sample; for now the warning says so. Alternative: drop
   a `secret: true` setting entirely (safer, but the sample's board code would hit `settings.getAll()` without the key). **Decision needed
   from the user if the plain-text interim is not acceptable.**
4. **`SessionPicks` canonicalisation and lifetime.** This task stores and compares canonical strings only; realpath, case folding of
   the stored value and revocation of a remembered folder that no longer exists belong to US-041. Session picks die on reset and deny, not
   when the panel closes (Persephone: when the board is untrusted). Close enough for the contract; stated here so US-041 does not assume more.
5. **Hash prefix `v2|` invalidates every stored grant once** (also grants that did not change in meaning, e.g. `exec`). Accepted by decision
   9.2 (unpublished extension). Alternative: invalidate only grants with a `fs=` token; rejected as more code for no user.
6. **Incompatible = `error` issue, status stays `ok`.** `BoardEntry.status` is `ok | invalid` in many places (`settingsPage/pageProtocol.ts`
   `status`, tree states, agent records). A third status would touch all of them; the plan keeps `status: 'ok'` plus `incompatible` and one
   helper (`boardOpenBlocker`). The agent record reports the `incompatible` status string.
7. **New `src/bridge/persephoneVersion.ts` placement.** The layout rule says webview code lives in `src/webview/` and one job per module;
   the constant must be importable by both builds, and `src/bridge/protocol.ts` is already the shared pure module of that kind (imported by
   `webview/boardApi.ts`). A new `src/shared/` folder is the alternative; I kept it in `bridge/` to avoid adding a layout concept. Say so if
   you prefer `src/shared/`.
8. **Our additions beyond the contract** (kept small, each is a warning only): ignored-flag warnings (`clipboardRead`, `camera`, ...),
   the `multiselect` / `multiline` version-floor warning, and the `network` unknown-value warning. Remove any you consider noise.
9. **`PrivilegedRequest.openExternal` has no member to gate yet.** It is part of the prompt, hash and effective grant from now on;
   `openRawLink` (US-041) is the first consumer. A board that asks only `openExternal` gets a prompt that grants nothing usable until then.
10. **Old settings stored by identity-less boards.** The identity precondition makes settings of a board without `author` / `name`
    disappear (zero declarations + issue). Stored values stay in `globalState` under `persephoneBoards.settings.<id>` (harmless, unreachable).
    The five samples and templates all carry author and name; the fixtures carry `author` and `name`.
11. **Working tree overlap** (see the note above Phase 1): `views/boardTreeModel.ts` and `agent/guides/guidePages.ts` have uncommitted user
    edits; the implementer must read the current file, not `HEAD`.

## Acceptance criteria

- [ ] `PERSEPHONE_BRIDGE_VERSION` exists once (`src/bridge/persephoneVersion.ts`), is importable from a webview build, and is `"1.67.0"`.
- [ ] An object-`permissions` manifest without `minBridgeVersion >= 1.30.0`, and a manifest with `minBridgeVersion` above 1.67.0, are listed
      with an `error` issue carrying Persephone's exact reason text and cannot be opened from the tree, the commands, the slots, the file
      resolution or `boards["x"].open`; a restored tab shows the reason.
- [ ] `permissions` absent, an array or a non-object grants nothing and still warns; `fileSystem: "workspace"` and `fileSystemWrite`
      produce the warnings above and no access.
- [ ] `editorSources: "local"` boards are not offered for non-`file:` documents; `stream-host` boards are never offered as editors;
      `content-host` and `simple` are.
- [ ] `"board"` and `openExternal` show the trust prompt with Persephone's six lines verbatim; changing any of the four flags re-prompts;
      every grant stored before this task is invalid once.
- [ ] A remembered folder / file grant can be stored and read back on the grant record and survives re-granting; session picks can be added
      and checked and are cleared by reset and deny. (Used by US-041.)
- [ ] Settings accept `enum` and string `multiselect` (+ `format`) exactly as in contract 4.5; a manifest with `settings` and no author /
      name yields zero settings and the identity issue; `secret` and `options` on string / number warn. The Board Settings page renders
      enum, multiselect, `folderPath` (with a folder picker) and `multiline`; no password field remains.
- [ ] `buildBoardCsp` has no network widening; `worker-src blob:` remains.
- [ ] Protected writes: only `.git` is refused; the old `boardApi.fs.writeText` works under `"board"` inside the board folder and under `"full"`.
- [ ] The `boards` node reports `minBridgeVersion`, `editorKind`, `editorSources`, requested / granted permissions (words and flags) and the
      `incompatible` status; the agent `guides` manifest page is truthful for the new rules.
- [ ] Samples, templates, the Tasks board and all fixtures parse compatible (`minBridgeVersion: "1.30.0"`); `fs-probe`, `tasks-board`
      and fixture `fs` use `"full"` as the recorded interim.
- [ ] Tests listed above are updated or added; `npm run typecheck`, `npm run lint` and `npm test` pass.
- [ ] README / developer docs touched by the change are updated at completion (the manifest and permission sections), not before.

## Review (main session, 2026-11-28)

Approved with one correction:
- Concern 3: a `secret: true` setting entry is **dropped** (not stored as plain text). The Network Board loses its token setting until
  US-044 moves it to `persephone.var`; its code must tolerate the missing key (check it, and fix it minimally if it throws).
- Concerns 1, 2, 4–11: accepted as written (Restricted Mode follows decision 9.2; `src/bridge/persephoneVersion.ts` is fine; the extra warnings stay).

## Notes

### 2026-11-28
- Task document written from a source read of `src/board/*`, `src/permissions/*`, `src/settings/*`, `src/settingsPage/*`,
  `src/webview/settingsPage.ts`, `src/host/*`, `src/fs/*`, `src/bridge/fsMethods.ts`, `src/agent/nodes/boardsNode.ts`,
  `src/agent/vscode/boardsPort.ts` and the matching tests, plus Persephone `shared/version-utils.ts`,
  `shared/board/board-manifest-queries.ts`, `board-permissions.ts`, `board-grant.ts` and the `permissions.md` / `settings.md` guides.
- Open for US-040: `featuresForHost('editor')` gives every editor board the `document` feature; `host.*` is gated on `content-host` there.
- Open for US-041: canonicalisation of picks; `openRawLink` consumes `openExternal`; replacing the interim `"full"` manifests.

### 2026-11-28 (implementation)
- Implemented as planned; typecheck, lint and `npm test` pass. Deviations: (1) `test/helpers/fakeGrant.ts` still accepts the fs layer's `workspace` scope (cast) so the BoardFs scope tests keep covering it (the agent uses it); other tests use `full`. (2) Reset picker uses the stored `words` field (no key re-parser), as recommended. (3) `fixtures` added: `test-fixtures/boards/incompatible` and `no-min-bridge`. (4) The Network Board's direct page `fetch` probe label was not touched (US-044).
- Acceptance criteria stay unchecked until the user verifies.

## Related

- Epic: [EPIC-008](../../epics/EPIC-008.md); contract [persephone-subset.md](../../persephone-subset.md)
- Next: US-039 (core and theme) builds on `PERSEPHONE_BRIDGE_VERSION`, the new settings model and `permissionDeniedMessage`.
- [Roadmap](../../roadmap.md)
