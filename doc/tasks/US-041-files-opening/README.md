---
id: US-041
kind: task
title: "Files, dialogs, remembered grants, opening"
status: done
epic: EPIC-008
priority: high
dependsOn: [US-039]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [bridge, compat, files, dialogs, opening]
---

# US-041: Files, dialogs, remembered grants, opening

**Epic:** [EPIC-008](../../epics/EPIC-008.md). **Contract (binding):** [persephone-subset.md](../../persephone-subset.md) sections 0, 2.3, 3, 4.4, 4.6, 7
and 9 (decision 4: `openContent` editor map `md-view` -> Markdown preview, everything else -> text, never rejects for an unknown editor; decision 6:
protected writes are `.git` only). Builds on US-038 (landed: grant record, `SessionPicks`, `openExternal`, scope `board | full`) and on US-039's layout
(`src/webview/persephone/`, `FRAGMENTS`, `PersephoneDeps`, `persephone.` wire prefix, `boardCode` coded errors).

## Goal

Add to `window.persephone` the file and opening members of contract 2.3, each matching Persephone in name, signature, result shape, error `.code` and message,
and permission gate:

`readFile`, `writeFile`, `trashFile`, `listFolder`, `watch`, `getFileAccess`, `openFileDialog`, `saveFileDialog`, `openFolderDialog`, `rememberFolder`,
`rememberFile`, `openRawLink`, `openContent`, plus the `<a href>` click routing that calls `openRawLink`.

Persephone's path rules (`src/main/board-file-access.ts`) are ported exactly: a relative path resolves against the board root, an absolute path is allowed by
`fileSystem: "full"`, by a dialog pick of this session, or by a remembered folder (read + list) / file (read + write) grant; every target is realpath-resolved
(symlinks followed) before the scope check. The old `window.boardApi.fs` keeps working unchanged until US-044 removes it.

Out of scope: `execute`/`fetch` (US-042), `getFilePath`/`host`/`page` (US-040), `aiVision` (US-043), removing `boardApi`, samples and guides (US-044),
`openTree`, `refreshTree`, `openBoard`, `registerTypeScriptProject`, `content.open` (all absent, contract section 3).

## Background (verified, `file:line`)

### Persephone (`C:\projects\persephone\src`, bridge 1.67.0)

- **Shim** `board-shim/files-api.ts:6-71`: every file member is a thin `mainPort.rpc(name, ...)` call. Page-side logic exists only in `watch` (`:33-54`: non-function
  callback rejects coded `invalid-argument` "persephone.watch() needs a callback function."; a local counter id; the disposer is idempotent, deletes the callback at
  once and sends `unwatch`, failure only `console.warn`; a callback that throws is caught and logged `console.error("persephone.watch callback error:", msg)`,
  `:11-17`; the callback map is dropped after a batch with `ended`, `:16`). `openFileDialog`/`saveFileDialog`/`openFolderDialog` send `params ?? {}` (`:21-29`);
  `listFolder` sends `options ?? {}` (`:30-32`); `readFile` sends only `options?.encoding` (`:58-60`).
- **Opening** `board-shim/bridge-actions-api.ts:9-13` (`openRawLink` swallows its own rejection with `void result.catch(() => {})` and still returns the promise),
  `:20-35` (`openContent`: a non-object rejects plain `Error` `openContent() expects an options object, e.g. { editor: "md-view" }.`, everything else is a frame request;
  a non-string reply rejects plain `Error("Malformed persephone.openContent() response.")`).
- **Link clicks** `board-shim/frame-behaviours.ts:33-46`: window `click` (and `auxclick` with `button === 1`) -> nearest `a[href]`; skipped when `event.defaultPrevented`,
  when `anchor.href` is empty, starts with `board://` or `javascript:`; otherwise `preventDefault()` and `openRawLink(anchor.href)` (resolved absolute URL).
  **The contract cites this as `frame-behaviours.ts:312-323`, which is wrong** (the file has 54 lines); fix the citation in section 2.3 (step 9.3).
- **Path rules** `main/board-file-access.ts`: `validateRequestedPath` (`:269-276`: blank/non-string -> plain `Error "A file path is required"`; after `/` -> `\`: `\\?\` and `\\.\`
  prefixes, a drive designator that is not an absolute drive path, any `:` after the designator -> `BoardGrant.deny("fileSystem")`), `normalizeWindowsComponents`
  (`:257-267`, Windows only), `realpathNative` (`:278-280`), `resolveExistingOrNewTarget` (`:282-304`: reads realpath the target; a write falls back to the nearest existing
  ancestor + the missing names), `resolve` (`:158-168`: relative -> `path.resolve(realpath(boardRoot), p)`), `allowedByScope` (`:195-210`), `verifyFileGrantIdentity` (`:170-184`: a
  remembered file must still be a regular file with the same realpath; for a missing write target the parent realpath + basename must equal the grant),
  `authorizeHostedRead` (`:33-54`), `planRemember` (`:67-97`), `recordPickedPaths` (`:120-131`: realpath each pick, remember `{path, folder}`), `requireDialogPermission`
  (`:113-118`), `onTrustSnapshot` -> picks dropped when the board is untrusted (`:133-142`). Case rules: `comparePathKey = resolvedPathCompareKey(path.resolve(p))`
  (`main/utils.ts:11-17`), case-insensitive on Windows only (`shared/platform.ts:21`).
- **Handlers** `main/board-host/rpc/files.ts`: `getBoardFileAccess` (`:23-41`), `parseFolderOptions` (`:43-63`), `folderMaskMatches` (`:65-72`), `listBoardFolder` (`:74-154`), `fileEncoding`
  (`:156-162`), `rememberFolder`/`rememberFile` (`:166-199`), `readFile` (`:201-214`), `writeFile` (`:215-237`), `trashFile` (`:238-249`). Errors `rpc/errors.ts:3-23` (`fileAccessError`: a
  string `.code` passes through, else `permission-denied:` prefix -> `permission-denied`, else `io-error`; the `ENOENT -> not-found` branch is dead). Bytes `rpc/file-bytes.ts:1-8`.
  Dialogs `rpc/app.ts:156-170` (`permission: "dialog"` -> `rpc/dispatch.ts:32`), `openRawLink` `rpc/app.ts:65-123`, renderer side `renderer/api/boards/board-host-rpc.ts:72-78,195-236`.
- **Watch** `rpc/watch.ts:18-201`: cap 64 (`:18,123-125`), options validation (`:30-44`), target resolution incl. the hosted-document branch (`:53-103`), moves -> `deleted` + `created`
  (`:159-166`), `ended` batches remove the record (`:169`), live re-check on grant change (`:203-232`, `ended: "revoked"`). Batch type `ipc/contracts/path-watch.ts:15-23`.
- **Dialogs** `main/native-dialogs.ts:10-84` (params passed straight to Electron, no host-side validation), `main/dialog-folder-memory.ts` (`resolveDefaultPath`: a `defaultPath` with a directory
  wins, else the remembered directory per kind placed under the bare file name, else `location`, else the raw value; the memory is app-wide). Params `ipc/api-param-types.ts:33-60`.
- **openContent** `renderer/editors/board/board-open-content.ts:51-90` (all host-side messages, 16 MiB char limit `:39`, title max 200 `:42`, default language `plaintext`, default title `untitled`).
- **Remember prompt texts** `shared/i18n/en/board.ts:184-192`.

### This extension (current)

- **Old fs layer** `src/fs/*` + `src/bridge/fsMethods.ts:157-201` serve `boardApi.fs.*` (forward-slash paths, scope `board | workspace | full`, `BoardFs` over `workspace.fs`, `BridgeFailure` code set
  `not-found | wrong-type | io-error`, 8 MiB text cap, 16 watches, `fs.change` event; `fsLimits.ts:3-14`). `PathGuard` realpath-contains through a Node probe (`pathGuard.ts:48-110`), so the extension host
  already does file I/O decisions with `node:fs`. `isInside`/`isCaseInsensitive` (`boardPaths.ts:34-36,138-150`), `PROTECTED_WRITE_SEGMENTS = ['.git']` (`:24-26`, set by US-038), `WatchBatcher`/`mergeKinds`
  (`watchBatcher.ts:14-71`: created/changed/deleted, overflow flag, injected timers) and `FsWatchRegistry` (`fsWatchRegistry.ts:48-81`: `createFileSystemWatcher(RelativePattern)`, live `isAllowed()` backstop on flush).
- **Grant record** `src/permissions/grantStore.ts:10-37,87-115` (`folderGrants`/`fileGrants` canonical paths, `MAX_PATH_GRANTS = 200`, `addFolderGrant`/`addFileGrant` resolve `false` when the place has no record
  or the cap is hit, `removeFolderGrant`/`removeFileGrant`, `set` keeps the lists on re-grant, `clear` drops them). `EffectiveGrant.folderGrants/fileGrants` are populated only when state is `granted`
  (`effectiveGrant.ts:62-72`). `SessionPicks` (`sessionPicks.ts:1-47`: `addFile/addFolder/hasFile/insideFolder/clear`, folds case on win32/darwin, expects **canonical strings**).
  `PermissionService.picks(entry)` (`permissionService.ts:88-96`) is cleared by reset and deny (`:171-175`). `PermissionService` does **not** yet expose the store: US-041 adds `rememberPath`.
- **Bridge plumbing** `bridgeMethods.ts:16` (`BridgeServices.permissions` is only `{ effective }`), `boardBridge.ts:100-115` (`dispatch` runs `requires` with a generic message; **Persephone methods must not
  use `requires`**, they throw the exact message themselves; `toBridgeError` copies `boardCode`), `protocol.ts:31-40` (`PERSEPHONE_METHODS`, extend), `protocol.ts:69-110` (`BridgeFailure(code, message, boardCode?)`
  already landed with US-039), `webview/bridgeClient.ts:41-60` (`request(method, params, { timeoutMs })`, `fire`), `host/boardBridgeAttach.ts:55-116,159-171` (lazy per-panel services, `hooks.onPageStart` =
  the `hello` page-start signal that already drops fs watches and kills runs), `host/boardPanelHooks.ts:9-12` (`BoardHostContext`: `editor` carries the `vscode.TextDocument`).
- **Hosted document:** `host.kind === 'editor'` -> `host.document.uri` (a `file:` uri gives the hosted path; untitled/virtual documents have none, matching decision 9.10).
- **Opening today:** only `BoardFs.openInEditor` (`boardFs.ts:206-226`, `showTextDocument`) and the agent's `editorsPort.ts:179-181,210`. No `env.openExternal`, no markdown preview use.
- **Binary on the wire.** `@types/vscode` (`index.d.ts:9967-9977`, `engines.vscode ^1.106.0`): host -> webview `postMessage` carries `ArrayBuffer` values efficiently since 1.57 but **typed arrays are
  re-serialised inefficiently and arrive as plain objects**; webview -> host is documented as "strings or json serializable objects" (`index.d.ts:9951-9954`) with no ArrayBuffer guarantee, and a board
  cannot probe it (`acquireVsCodeApi` is locked, `src/webview/vscodeApi.ts`, US-039 M7). **Decision: base64 strings both ways** (contract 2.3's own fallback); an `ArrayBuffer` fast path for reads
  is a later optimisation, measurable only from host code in an integration test (step 0, M6).

## Design

### D1. Module layout

A new folder **`src/files/`** (the old `src/fs/` grammar and its agent callers stay untouched), one job per module, pure unless marked:

| File | Job | `vscode`? |
|---|---|---|
| `src/files/pathRules.ts` | `validateRequestedPath`, `normalizeWindowsComponents`, `comparePathKey`, `isPathInside`, `resolveExistingOrNewTarget` over a `PathProbe` (`realpath`), platform-parametrised `path` module. Port of `board-file-access.ts:257-304` | no |
| `src/files/boardFileAccess.ts` | `BoardFileAccess`: `authorize(path, intent)`, `authorizeHostedRead`, `canAccess` (`getFileAccess`), `planRemember`, `recordPicks`. Deps: `boardRoot()`, `grant()` (live `EffectiveGrant`), `picks` (`SessionPicks`), `hostedFilePath()`, `probe`, `platform`. Port of `board-file-access.ts:25-255` | no |
| `src/files/fileErrors.ts` | `coded(code, message)`, `plain(message)` -> `BridgeFailure`; `fileAccessError(error)` (port of `rpc/errors.ts:16-23`); `deniedMessage(flag)` (reuses `permissionDeniedMessage`, `effectiveGrant.ts:42-44`) | no |
| `src/files/fileOps.ts` | `readFile`, `writeFile`, `trashFile`, `getFileAccess` bodies (ports of `rpc/files.ts:23-41,201-249`); trash through an injected `TrashPort` | no |
| `src/files/folderListing.ts` + `src/files/folderCursors.ts` | `parseFolderOptions`, `maskMatches`, the walk, the cursor store (UUID, 5 min TTL, single use; injected clock/id) | no |
| `src/files/pathWatchHub.ts` | one panel's watches: validation, target resolution, cap 64, batching, `ended` | injected `WatcherSource` port; real one in `watcherSource.ts` |
| `src/files/watcherSource.ts` | `vscode.workspace.createFileSystemWatcher` adapter | yes |
| `src/files/commonFolders.ts` | `CommonFolder` -> path (pure over `{ home, tmp, userData, appRoot }`) and `resolveDefaultPath` (port of `dialog-folder-memory.ts:56-105`) | no |
| `src/files/fileDialogs.ts` | `showOpenDialog`/`showSaveDialog` adapters, last-directory memory in `workspaceState` | yes |
| `src/files/rememberPrompt.ts` | modal Allow/Cancel for `rememberFolder`/`rememberFile` | yes |
| `src/opening/rawLink.ts` | `parseOpenRawLink(href, options)`: validation, the exact messages, `file:` -> path, classification (`path`, `file-url`, `png-data`, `external`, `rejected`) | no |
| `src/opening/openContentRequest.ts` | `parseOpenContent(options)`: the exact messages and limits, defaults; `editorTarget(editor)` map (`md-view` -> `markdown`, else `text`) | no |
| `src/opening/linkOpener.ts` | opens a classified target in VS Code (`vscode.open`/`showTextDocument`, `markdown.showPreview`, `env.openExternal`, temp PNG) | yes |
| `src/opening/contentOpener.ts` | creates the untitled document, returns its uri string | yes |
| `src/bridge/persephoneFileMethods.ts` | the wire methods of the file group (thin: validate params, read live grant, call a module) | no |
| `src/bridge/persephoneOpenMethods.ts` | `persephone.openRawLink`, `persephone.openContent` | no |
| `src/webview/persephone/files-api.ts` | the file members page side (fragment) | no (DOM-free) |
| `src/webview/persephone/bytes.ts` | `bytesToBase64` / `base64ToBytes` (chunked `btoa`/`atob`), `toBytes` (port of `rpc/file-bytes.ts`) | no |
| `src/webview/persephone/actions-api.ts` | extended with `openRawLink`, `openContent` | no |
| `src/webview/persephone/linkRouting.ts` | pure `shouldRouteLink(...)`; `linkClickDom.ts` (DOM-bound, excluded from root tsc) installs the listeners | `linkClickDom.ts` is DOM |

Why not `BoardFs`: it is `workspace.fs`-based with its own grammar and error vocabulary (`boardFs.ts:9-362`, `fsErrors.ts:9-39`); Persephone's semantics need Node errno codes
(`ENOENT`, `EISDIR`, ...) and `.code` pass-through, which `node:fs/promises` gives for free in the extension host (the same host `PathGuard` already probes with, `boardBridgeAttach.ts:109-113`).
**Deviation from contract 2.3's "VS Code mapping" paragraph:** I/O uses `node:fs/promises` (read, write, stat, mkdir, readdir, lstat, realpath), not `workspace.fs`, so error codes and messages
are Node's, exactly as in Persephone (no `FileSystemError` mapping table). Only `trashFile` goes through `workspace.fs.delete(uri, { useTrash: true })` (`@types/vscode` `index.d.ts:9800`).
Recorded in the contract at step 9.3.

### D2. Path rules and scope (the heart; exact port)

`BoardFileAccess.authorize(requestedPath, intent: "read" | "write" | "folder" | "list")` returns the canonical path or throws:

1. `validateRequestedPath` (plain `Error "A file path is required"` for blank/non-string; `permission-denied` `permission-denied: "fileSystem" is not enabled in board-manifest.json` for `\\?\`, `\\.\`, a bare
   drive designator, any later `:`). Platform parameter so the Windows rules run in tests anywhere.
2. Resolve: `candidate = resolveExistingOrNewTarget(isAbsolute(p) ? p : resolve(realpath(boardRoot), p), intent)`: reads/lists realpath the target (ENOENT propagates with Node's message); a write walks up to the nearest
   existing ancestor and appends the missing names (`board-file-access.ts:282-304`). The board root is `entry.folder.fsPath`.
3. `verifyFileGrantIdentity` for a remembered file (`:170-184`).
4. `allowedByScope` (`:195-210`) over the live grant: `fileSystem === "full"` -> allowed; **hosted-document read** (see below); `false` -> denied; `"board"` -> inside the realpath of the board folder, or a
   `SessionPicks` folder/file pick, or (read/list/folder) inside a remembered folder, or (read/write) equal to a remembered file. Denial = coded `permission-denied` with the standard message.
5. **Protected write (our one stricter rule, decision 9.6):** for intent `write` (and so `trashFile`), refuse when any segment of the canonical path equals `.git` (case-insensitive), coded `permission-denied`,
   message `Writes inside ".git" are not allowed in VS Code boards.` Applies under `"full"` too. The segment list is `PROTECTED_WRITE_SEGMENTS` from `src/fs/boardPaths.ts:24-26` (reused, not copied).

The grant is read **live** per call from `context.grant` (`MethodContext.grant`, `bridgeMethods.ts:29-34`); remembered lists come from `grant.folderGrants/fileGrants` (empty unless state `granted`). Case rule: `isInside`
with `caseInsensitive = isCaseInsensitive(platform)` (win32 + darwin; Persephone is win32 only; darwin is stricter on matching, never looser: note in Concerns 9).

**Hosted document (decision of contract 2.3):** `hostedFilePath()` = `host.document.uri.fsPath` when the host is an editor over a `file:` document. `readFile` and `watch` (only) first compare `realpath(requested)` with
`realpath(hosted)` using `comparePathKey`; a match is authorised with any `fileSystem`, **including `false` and Restricted Mode** (the board already receives the document text through the document sync, so this
exposes nothing new; Persephone's untrusted boards do not run at all). Every other read and every write follow the scope above. `getFileAccess` does not apply the exception.

`planRemember(kind, path)` (port of `:67-97`): already remembered (absolute, realpath covered by a folder grant / equals a file grant) -> `covered`; `fileSystem === "full"` -> `covered`; the path must be a **pick of
the same kind** this session (`SessionPicks.insideFolder` is not enough: the pick must **equal** a picked folder for `rememberFolder`; `hasFile` for `rememberFile`; `SessionPicks` exposes exact-folder lookup, step 1.3)
or, for a file, the hosted document, else coded `permission-denied` ("Only a folder picked by this board can be remembered." / "Only a file picked or delivered as a source to this board can be remembered.");
`fileSystem !== "board"` -> `declined`; folder no longer a directory -> `not-directory` "The selected folder is no longer a folder."; file that exists but is not regular -> `permission-denied` "Only regular files can be remembered.";
missing file with a non-directory parent -> `not-directory` "The selected file's parent path is not a folder."; else `ask` with the canonical path. A **delivered source** in Persephone (`board-file-access.ts:144-151`) is
the hosted document here.

### D3. Wire protocol (all methods prefixed `persephone.`, none uses `requires`)

| Wire method | Params | Result | Timeout |
|---|---|---|---|
| `persephone.readFile` | `{ path, encoding? }` (raw values; the host validates) | `{ text }` for `utf8`, `{ base64 }` for `base64` and `binary` | none (see below) |
| `persephone.writeFile` | `{ path, encoding?, data?, binaryInvalid? }` (`data` is a string; for `binary` the page sends base64 of the bytes; `binaryInvalid: true` when the page could not make bytes) | `{}` | none |
| `persephone.trashFile` | `{ path }` | `{}` | default |
| `persephone.listFolder` | `{ path, options? }` | `{ entries, nextCursor?, truncated }` | 120 s |
| `persephone.watch` / `persephone.unwatch` | `{ watchId, path, options? }` / `{ watchId }` | `{}` | default |
| `persephone.getFileAccess` | `{ path }` | `{ read, write }` | default |
| `persephone.openFileDialog` / `saveFileDialog` / `openFolderDialog` | `{ params }` | `{ paths }` / `{ path }` / `{ paths }` (`undefined` on cancel) | none |
| `persephone.rememberFolder` / `rememberFile` | `{ path }` | `{ remembered }` | none (modal) |
| `persephone.openRawLink` | `{ href, options? }` | `{}` | default |
| `persephone.openContent` | `{ options }` | `{ pageId }` | default |

Event host -> page: `persephone.watch` with `{ watchId, batch: PathWatchBatch }` (new constant `PERSEPHONE_WATCH_EVENT`, next to `FS_CHANGE_EVENT`, `protocol.ts:23`).

- **"None" timeout** = a constant `NO_TIMEOUT_MS = 2_147_483_647` (the largest `setTimeout` delay; a larger value fires immediately). Dialogs and the modal block on a human; Persephone has no timeout on any of these.
- **Errors:** handlers throw `BridgeFailure(bridgeCodeFor(code), message, code)` for a *coded* Persephone error and `BridgeFailure(code, message)` with no third argument for a *plain* one; the page shim (US-039
  `errors.ts`) turns those into a coded or plain `Error`. `bridgeCodeFor`: `permission-denied` -> `permission-denied`, `not-found`/`ENOENT` -> `not-found`, `invalid-argument` -> `invalid-params`, `too-many-*`,
  `depth-limit` -> `limit-exceeded`, anything else -> `io-error` (only the debug buffer reads this closed union).
- **Wire size.** Base64 inflates by a third; the message limit of VS Code webview messaging is memory, not a documented cap. Persephone has no cap; ours is a **documented 64 MiB per file** on the bridge
  (`MAX_FILE_BYTES`): `readFile` stats first and rejects coded `io-error` `File is larger than the VS Code board bridge limit (67108864 bytes).`; `writeFile` checks the decoded length. Open question 1.

### D4. Errors (exact; contract 7 and the port sources)

| Member | Condition | Code | Message |
|---|---|---|---|
| any path member | blank / non-string path (file handlers, via `fileAccessError`) | `io-error` | `A file path is required` |
| any path member | `\\?\`, `\\.\`, bad drive designator, `:` after designator, outside the scope, `fileSystem: false` | `permission-denied` | `permission-denied: "fileSystem" is not enabled in board-manifest.json` |
| `readFile` | missing file / folder | `ENOENT` / `EISDIR` | Node's: `ENOENT: no such file or directory, lstat '<abs>'`, `EISDIR: illegal operation on a directory, read` |
| `readFile` | other errno | the errno (`EACCES`, `EPERM`, ...) | Node's |
| `readFile` | unknown encoding (checked after authorisation, plain) | none | `Unknown file encoding "<x>" — expected "utf8", "base64" or "binary".` (em dash U+2014) |
| `writeFile` | parent cannot be created and is not a folder | `permission-denied` | `A file grant does not authorize creating its parent folder.` |
| `writeFile` | existing non-regular target | `permission-denied` | `The write target must be a regular file.` |
| `writeFile` | `binary` and data not bytes (after authorisation, mkdir and the regular-file check) | none | `writeFile with encoding "binary" needs a Uint8Array or ArrayBuffer.` |
| `writeFile` | `utf8`/`base64` with `data` neither string nor `null`/`undefined` | `ERR_INVALID_ARG_TYPE` | best effort Node text (`The "string" argument must be of type string ...`); Persephone surfaces Node's `Buffer.from` error here |
| `trashFile` | missing | `not-found` | `The file does not exist.` |
| `trashFile` | folder / non-regular | `permission-denied` | `Only a regular file can be moved to the Recycle Bin.` |
| `getFileAccess` | blank / non-string path | `invalid-argument` | `A file path is required.` |
| `getFileAccess` | scope denial or `ENOENT` | none (that side is `false`) | `permission-denied:`-prefixed errors and `ENOENT` -> `false`; any other error rethrown (coded if it has a string `.code`, else plain) |
| `listFolder` | path not a string | `invalid-argument` | `A folder path is required.` |
| `listFolder` | options not an object / `recursive` / `limit` / `cursor` / `masks` wrong | `invalid-argument` | `Folder listing options must be an object.` / `recursive must be a boolean.` / `limit must be a positive integer.` / `cursor must be a string.` / `masks must contain at most 32 basename masks of at most 256 characters using only * and ? as wildcard operators.` |
| `listFolder` | `limit` > 1000 | `too-many-entries` | `A folder page can contain at most 1000 entries.` |
| `listFolder` | root authorisation fails (not ENOENT) | `permission-denied` | the error's own message (so a blank path gives `A file path is required`, quirk kept) |
| `listFolder` | missing root | `not-found` | `The folder does not exist.` |
| `listFolder` | root is a file | `not-directory` | `The requested path is not a folder.` |
| `listFolder` | depth > 32 | `depth-limit` | `Folder recursion exceeds the depth limit of 32.` |
| `listFolder` | `readdir` failure / other walk failure | `io-error` | `Could not read the folder.` / `Could not list the folder.` or the error's message |
| `listFolder` | unknown / reused / other-load cursor | `invalid-argument` | `The folder cursor is invalid.` |
| `listFolder` | cursor older than 5 min | `cursor-expired` | `The folder cursor has expired.` |
| `listFolder` | cursor root no longer authorised | `permission-denied` | the standard message |
| `watch` | id / path / options invalid | `invalid-argument` | `Watch id must be a positive integer.` / `A non-empty watch path is required.` / `Watch options must be a plain object.` / `Watch recursive must be a boolean.` / `Watch debounceMs must be an integer from 50 to 60000.` / `This watch id is already in use.` |
| `watch` | page-side callback not a function | `invalid-argument` | `persephone.watch() needs a callback function.` |
| `watch` | more than 64 live + pending | `too-many-watches` | `A board can have at most 64 live watches.` |
| `watch` | missing target | `not-found` | `The watch target does not exist.` |
| `watch` | no access / `fileSystem: false` and not the hosted document | `permission-denied` | `The board is not authorized to watch this path.` (hosted-document variants: `Only the exact hosted document can be watched.`, `Only a regular hosted document can be watched.`) |
| `watch` | `recursive` on a file | `invalid-argument` | `Recursive watches require a folder.` |
| dialogs | `fileSystem: false` | `permission-denied` | `permission-denied: "fileSystem" is not enabled in board-manifest.json` (before any dialog) |
| `rememberFolder` / `rememberFile` | non-string | `invalid-argument` | `A folder path is required.` / `A file path is required.` |
| `rememberFolder` / `rememberFile` | not picked by this board | `permission-denied` | see D2 |
| `openRawLink` | blank / non-string | `invalid-argument` | `A non-empty link is required.` |
| `openRawLink` | not an absolute path, `data:image/png;base64,` or a parsable absolute URL | `invalid-argument` | `openRawLink accepts only absolute paths or valid absolute URLs.` |
| `openRawLink` | options not an object, `editor`/`highlightText`/`reuseKey` not strings, `revealLine` not a positive safe integer, `inPlace` not boolean, `inPlace` + `reuseKey` | `invalid-argument` | `openRawLink options must be an object.` / `openRawLink editor must be a string.` / `openRawLink revealLine must be a positive integer.` / `openRawLink highlightText must be a string.` / `openRawLink reuseKey must be a string.` / `openRawLink inPlace must be a boolean.` / `openRawLink inPlace cannot be combined with reuseKey.` |
| `openRawLink` | invalid `file:` URL | `invalid-argument` | Node's `fileURLToPath` message |
| `openRawLink` | scheme not `file`, `http`, `https`, `mailto` (we own none) | none (plain) | `The Board does not own this link scheme.` |
| `openRawLink` | external target and `openExternal` off | `permission-denied` | `permission-denied: "openExternal" is not enabled in board-manifest.json` |
| `openContent` | options not an object (page side) | none | `openContent() expects an options object, e.g. { editor: "md-view" }.` |
| `openContent` | host side (all plain) | none | `openContent() requires an "editor" id, e.g. { editor: "md-view" }.` / `openContent() cannot open another board — pass a built-in editor id.` / `openContent() "content" must be a string.` / `openContent() content is too large (<n> characters, limit 16777216). Write it to a file and use openRawLink() instead.` |

### D5. `openRawLink` and `openContent` mapping

- **Targets:** a `file:` URL becomes a path (`fileURLToPath`); an absolute path (`path.isAbsolute`, host rules) opens as a `file:` document; `data:image/png;base64,...` is decoded (cap 16 MiB decoded)
  into `os.tmpdir()/persephone-boards-open/<uuid>.png` and opened (VS Code's image preview), temp files removed on deactivation; `http`, `https`, `mailto` are **external**.
- **File open:** with `revealLine` and/or `highlightText`: `openTextDocument(uri)` (fall back to plain `vscode.open` when it throws, e.g. a binary file), selection = the first match of `highlightText` on or
  after line `revealLine` (else anywhere in the document), else `Range(revealLine - 1, 0, revealLine - 1, 0)`; `showTextDocument(doc, { selection, preview: false })`. With `editor: "md-view"` and a
  Markdown-language file: `markdown.showPreview(uri)`. Every other `editor`, `reuseKey` and `inPlace` are **validated and ignored** (they name Persephone editors and pages; contract 2.3 Gap).
- **External:** needs `grant.effective.openExternal` (live), then `vscode.env.openExternal(Uri.parse(href))`; off -> coded `permission-denied` (contract 2.3: no internal-browser fallback; alternative in Concerns 3).
  **Opening a file path or `file:` URL in VS Code needs no permission** (Persephone: opening inside the app needs none).
- **`openContent`:** validate (D4), then `uri = Uri.parse('untitled:' + safeTitle)` when `title` is given (title trimmed, max 200, `/` and `\` replaced by `-`, made unique against `workspace.textDocuments`
  by appending ` (2)`, ` (3)`), else `workspace.openTextDocument({ language, content })`; set the language with `languages.setTextDocumentLanguage` (an unknown language id is swallowed, never rejects), insert
  `content`; `showTextDocument`; for `editor: "md-view"` (language forced to `markdown` when none given) then `markdown.showPreview(uri)`. `editor` ids `monaco`/`text`/anything else -> text editor
  (decision 9.4). Resolves `document.uri.toString()`. **Persephone's "unknown editor id / language" errors are not reproduced** (contract 2.3).
- **`<a href>` click routing** (`linkClickDom.ts`): window `click` and `auxclick` (button 1) listeners, same skips as Persephone plus ours: `event.defaultPrevented`, empty `anchor.href`, `javascript:`, **same origin as
  `document.baseURI`** (in-board navigation, the analogue of `board://`), and in-page `#x` anchors (the bootstrap's existing anchor fix, `bootstrap.ts:15-24`); otherwise `preventDefault()` + `openRawLink(anchor.href)`.
  VS Code's own webview link handler must not fire as well (it opens links through its own opener without the `openExternal` gate): see Concerns 4 and measurement M1.

### D6. Dialogs and remembered grants

- Gate: `grant.effective.fileSystem !== false`, else the denial above, before showing anything (`rpc/dispatch.ts:32`, `board-file-access.ts:113-118`). The board log gets one `warn` line with
  `grant.explainDenial('fs.read')` so a Restricted Mode / not-granted cause is diagnosable (the page error text stays Persephone's).
- Params: not validated host-side in Persephone (Electron consumes them). Ours coerces defensively: unknown or wrongly typed fields are ignored (`title` string, `defaultPath` string, `location` one of the 11 names,
  `filters` array of `{ name: string; extensions: string[] }` with leading dots stripped, `multiSelections` boolean). A non-object `params` is `{}`.
- VS Code: `showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany, filters, title, defaultUri })`, `showOpenDialog({ canSelectFolders: true, canSelectFiles: false, ... })` and
  `showSaveDialog({ filters, title, defaultUri })`. `filters` maps to `{ [name]: extensions }`. Cancel -> `undefined`. Only `file:` results are returned; a non-`file:` result rejects `io-error`
  `The selected location is not a local file.` Open dialogs return arrays, save a string.
- `defaultPath`/`location`/last-directory rules ported from `dialog-folder-memory.ts:56-105` (`commonFolders.ts`): a `defaultPath` carrying a directory wins; else the remembered directory per kind placed
  under a bare file name (memory in `workspaceState`, keys `persephoneBoards.dialogDir.open|save|folder`, ignored when the directory vanished); else `location`; else the raw value. `CommonFolder` map:
  `home` `os.homedir()`, `temp` `os.tmpdir()`, `documents`/`desktop`/`pictures`/`music`/`videos`/`downloads` = `<home>/<Documents|Desktop|Pictures|Music|Videos|Downloads>` (redirected Windows known
  folders are not detected: documented deviation), `userData`/`appData` = the VS Code user folder (`dirname(dirname(globalStorageUri.fsPath))`, contract 2.3), `exe` = `vscode.env.appRoot`.
- **Picks become session grants:** each returned path is canonicalised (`resolveUserPicked`: realpath, or nearest-ancestor + missing names for a save target) and recorded in
  `PermissionService.picks(entry)` (`addFolder` for the folder dialog, `addFile` for the other two), exactly as `recordPickedPaths` (`board-file-access.ts:120-131`). Picks die on reset/deny
  (`permissionService.ts:171-175`); Persephone drops them on untrust, equivalent.
- **`rememberFolder`/`rememberFile`:** `planRemember` (D2), then a modal `showWarningMessage({ modal: true, detail }, 'Remember folder' | 'Allow file access')` with Persephone's texts
  (`board.ts:184-192`: title/prompt `{name} wants to remember this folder for read and listing access:` / `{name} wants persistent access to one file.`, detail `<path>\n\nBoard folder: <root>` /
  `The board can read and change this file:\n<path>\n\nBoard folder: <root>`); Cancel/Esc -> `false`; Allow -> `PermissionService.rememberPath(entry, kind, canonicalPath)` -> `GrantStore.addFolderGrant/addFileGrant`
  -> `true`; the store refusing (no record, cap 200) -> coded `permission-denied` `Could not store the grant (the board has no stored permission record or reached the limit).` (Concerns 6).
  Semantics: folder grant = read + list recursively; file grant = read + write that exact file. Reset permissions clears them (`grantStore.ts:119-128`).

### D7. `watch`

`PathWatchHub` (one per panel, created lazily, `dropAll()` on `hello`/`onPageStart` and `dispose()` with the panel; separate from the old `FsWatchRegistry`, whose 16-watch cap and `fs.change` event stay):

1. Validate in Persephone's order (id, path, options, id in use, cap counting live + pending reservations), then resolve the target (`rpc/watch.ts:53-103`): with `fileSystem: false` only the exact hosted
   document (file watch, `Only the exact hosted document can be watched.`); otherwise `authorize(list)` -> a directory is a folder watch, else `authorize(read)` -> a regular file is a file watch.
2. Subscribe: `createFileSystemWatcher(new RelativePattern(Uri.file(<canonical folder>), recursive ? '**' : '*'))` for a folder, the parent folder with `*` and an **exact-path filter** for a file (no glob
   escaping of file names). Event paths are the canonical path of the watched base + the relative part, so batch paths are absolute canonical paths (`path-watch.ts:15-23`).
3. Batch with `WatchBatcher` (`debounceMs`, default 300, 50-60000): kinds `created | changed | deleted` -> `{ path, type }`; `overflow` (more than `MAX_WATCH_BATCH_CHANGES = 1000` distinct paths) -> `rescan: true` with
   the paths kept so far. VS Code's watcher never reports `moved`: a rename arrives as `deleted` + `created` (matches what the board sees in Persephone, `rpc/watch.ts:159-166`). Within one batch a path appears at most
   once with its merged kind (`mergeKinds`, `watchBatcher.ts:17-30`): `deleted` then `created` = `changed`; Persephone may emit both (Concerns 8).
4. **Backstop on every flush:** re-run the same target resolution against the live grant (port of `recheckBoardWatches`, `rpc/watch.ts:203-232`); failure -> post `{ changes: [], ended: "revoked" }` once and drop
   the record. A deleted watched path (a file watch: a `deleted` event for the exact path followed, after the debounce, by `stat` -> `ENOENT`; a folder watch: any `deleted` event then `stat(root)` -> `ENOENT`)
   posts `ended: "removed"`. An atomic save (delete + create) leaves the file present and ends nothing. After `ended` the callback is never called again (page side deletes it, `files-api.ts:16`).
5. Extra trigger: if `BridgeServices.permissions.onDidChange` exists (step 1.4), a change matching the entry runs the same re-check at once; otherwise the next flush does it.

### D8. `listFolder` cursors

`FolderCursorStore` is per panel and cleared on page start (like Persephone's per-connection map; `rpc/files.ts:81-88` messages for "another board/frame" collapse into `The folder cursor is invalid.`).
First call: authorise root (`list`), `stat` -> directory, walk (`readdir({ withFileTypes })`; each child `lstat`; **symlinks and junctions skipped**; directories always included, files filtered by `masks`
(basename, `*` and `?` only, case-insensitive on win32 only: `shared/platform.ts:21`); depth > 32 -> `depth-limit`; 100,000 entries -> `truncated: true`), store `{ root, entries, offset, expires: now + 5 min, truncated }`.
Equivalence kept without a per-child `authorize` (Persephone does one per child, `rpc/files.ts:114,146`): children of an authorised folder are non-links, so `join(canonicalDir, name)` is canonical and inside
the same grant; the root is **re-authorised on every page** (revocation, cursor path) and a failure is `permission-denied`. Page = `entries.slice(offset, offset + limit)` (default 1000, max 1000), new
single-use cursor when more remain. Entry `{ name, path, isDirectory, size, mtime }` (`size` 0 for folders, `mtime` is `mtimeMs`).

## Implementation plan

### Phase 0. Preconditions and measurements (main session, isolated test instance, not delegated)

- [x] 0.1 Confirm in the tree: US-039 layout (`src/webview/persephone/{primitives,errors,composePersephone,installPersephone,actions-api}.ts`, `FRAGMENTS`, `PersephoneDeps`, `BoardBridgeError.boardCode`,
      `BridgeClient.fire`, `PERSEPHONE_METHODS`), US-038 (`SessionPicks`, `GrantStore.addFolderGrant`, `EffectiveGrant.folderGrants`, `openExternal`). Reconcile names; do not start before US-039 is `implemented`.
- [ ] 0.2 Measure and record in the Measurements section (and contract 2.3 / open questions):
  - **M1** VS Code webview link handling: for a board with `<a href="https://example.com">`, `<a href="other.html">` and `<a href="#x">`, does a window `click` listener (bubble, and capture + `stopImmediatePropagation`)
    run before or after VS Code's own handler, and does `preventDefault()` stop VS Code opening the link? Decides the listener phase in `linkClickDom.ts` and whether a board-level `preventDefault` opt-out can work.
  - **M2** `createFileSystemWatcher`: (a) folder **outside** the workspace with `*` (direct children only?) and `**` (deep?), (b) events for create/change/delete/rename and the path spelling reported, (c) what fires when the
    watched folder itself is deleted, (d) a file watched through its parent with `*`, (e) latency, (f) a watched path inside the workspace. Decides D7 step 2 and 4.
  - **M3** `fs.lstat().isSymbolicLink()` for a Windows junction and a symlink: skipped by the walk as Persephone does.
  - **M4** `untitled:<name>` documents: `openTextDocument(Uri.parse('untitled:Report'))`, insert content, `setTextDocumentLanguage('markdown')`, `markdown.showPreview(uri)` on a document that is open in a tab;
    uniqueness when the same name is opened twice; the dirty/close prompt.
  - **M5** `simpleBrowser.show` (built-in extension) present and callable; `commands.getCommands()` check (Concerns 3).
  - **M6** Wire round trip of a 64 MiB base64 string (page -> host and host -> page): latency, memory, any message-size failure; and, from an integration test (host side only), whether `webview.postMessage`
    of an `ArrayBuffer` arrives as `ArrayBuffer` in the page (the optional read fast path).
  - **M7** `showOpenDialog`/`showSaveDialog`: `defaultUri` pointing at a file vs a folder, empty `extensions` arrays, `filters` with a `*` entry, `canSelectMany` with folders; return of non-`file:` uris in a remote window.
- [ ] 0.3 Adjust D5/D7 to the results; note changes in Measurements.

### Phase 1. Pure rules, grants and wiring changes (host)

- [x] 1.1 `src/files/pathRules.ts`: `validateRequestedPath`, `normalizeWindowsComponents`, `comparePathKey`, `isPathInside`, `resolveExistingOrNewTarget(value, intent, probe, platform)`; `PathProbe` reuses the type of
      `src/fs/pathGuard.ts:20-23` plus `stat`.
- [x] 1.2 `src/files/fileErrors.ts`: `coded`, `plain`, `fileAccessError`, `bridgeCodeFor`, `deniedFailure(flag)` over `permissionDeniedMessage` (`src/permissions/effectiveGrant.ts:42-44`).
- [x] 1.3 `src/permissions/sessionPicks.ts`: add `hasFolder(path)` (exact picked folder, folded like the others) for `rememberFolder`'s "must be a pick" rule; unit-tested next to the existing cases.
- [x] 1.4 `src/permissions/permissionService.ts`: `rememberPath(entry, kind: 'folder' | 'file', canonicalPath): Promise<boolean>` over `store.addFolderGrant/addFileGrant` (fires an `onDidChange` with `reloadMode` unset so
      watch hubs re-check); keep `picks()` as is. `src/bridge/bridgeMethods.ts:16`: widen `BridgeServices.permissions` to `{ effective; picks(entry); rememberPath(...); onDidChange? }`; update `extension.ts` wiring
      and every test fake (`rg "permissions:"`).
- [x] 1.5 `src/files/boardFileAccess.ts`: `authorize`, `authorizeHostedRead`, `canAccess`, `planRemember`, `recordPicks`, `.git` rule (D2). Deps are plain functions so tests need no VS Code.
- [x] 1.6 `src/bridge/protocol.ts`: add the 14 `PERSEPHONE_METHODS` names (D3), `PERSEPHONE_WATCH_EVENT = 'persephone.watch'`, `NO_TIMEOUT_MS`.

### Phase 2. File operations and listing (host)

- [x] 2.1 `src/files/fileOps.ts`: `readFile` (hosted exception, `MAX_FILE_BYTES` stat check, `Buffer.toString('utf8'|'base64')`), `writeFile` (Persephone's exact order: authorise, encoding check, authorise parent + `mkdir -p`, swallowed
      failure + parent-is-directory check, re-authorise, `lstat` regular-file check, body, write), `trashFile` (authorise twice as Persephone, `lstat`, `TrashPort`), `getFileAccess`.
- [x] 2.2 `src/files/folderListing.ts` + `src/files/folderCursors.ts` (D8); constants `MAX_FOLDER_PAGE_SIZE = 1000`, `MAX_FOLDER_RESULTS = 100_000`, `FOLDER_CURSOR_TTL_MS = 300_000`, depth 32 in `src/files/fileLimits.ts`.
- [x] 2.3 `src/bridge/persephoneFileMethods.ts`: methods `readFile`, `writeFile`, `trashFile`, `listFolder`, `getFileAccess` (param shapes of D3; raw option values forwarded to the validators; `maskMatches`, etc.).

### Phase 3. Watch (host)

- [x] 3.1 `src/files/pathWatchHub.ts` (D7) over a `WatcherSource` port + `BatchTimers`; reuses `WatchBatcher`, `mergeKinds` from `src/fs/watchBatcher.ts` (add an optional `maxChanges` mapping; no behaviour change for `FsWatchRegistry`).
- [x] 3.2 `src/files/watcherSource.ts` (real `createFileSystemWatcher`); add `watch` / `unwatch` to `persephoneFileMethods.ts`.

### Phase 4. Dialogs and remember (host)

- [x] 4.1 `src/files/commonFolders.ts` (pure; `resolveDefaultPath`, folder map), `src/files/fileDialogs.ts` (VS Code adapters, `workspaceState` memory, coercion of params, `file:`-only results, picks recorded through
      `BoardFileAccess.recordPicks`).
- [x] 4.2 `src/files/rememberPrompt.ts` (texts of D6) and the `rememberFolder`/`rememberFile`/dialog methods in `persephoneFileMethods.ts`.

### Phase 5. Opening (host)

- [x] 5.1 `src/opening/rawLink.ts`, `src/opening/openContentRequest.ts` (pure, exact messages and limits).
- [x] 5.2 `src/opening/linkOpener.ts`, `src/opening/contentOpener.ts` (VS Code); temp PNG cleanup registered in `extension.ts` `context.subscriptions`.
- [x] 5.3 `src/bridge/persephoneOpenMethods.ts` (`openRawLink`: external targets need `grant.effective.openExternal`, read live; `openContent`).

### Phase 6. Attach and wiring

- [x] 6.1 `src/host/boardBridgeAttach.ts`: lazily create `BoardFileAccess`, `FolderCursorStore`, `PathWatchHub` per panel (same `ensureX` pattern as `ensureFs`, `:78-86`), append
      `createPersephoneFileMethods(...)` and `createPersephoneOpenMethods(...)` to `baseMethods` (`:156-161`), `hooks.onPageStart` also calls `pathWatchHub?.dropAll()` and clears the cursor store (`:159-166`),
      dispose with the panel; `hostedFilePath` from `host.kind === 'editor' && host.document.uri.scheme === 'file'`. `AttachOptions.files` test seam: `{ dialogs, remember, trash, opener, watcherSource, platform }`.
- [x] 6.2 `src/extension.ts` wires the real ports (dialog memory over `context.workspaceState`, user folder from `context.globalStorageUri`); the old `boardApi.fs` methods and registry are untouched.

### Phase 7. Page side

- [x] 7.1 `src/webview/persephone/bytes.ts` (`bytesToBase64`, `base64ToBytes`, `toBytes`).
- [x] 7.2 `src/webview/persephone/files-api.ts`: `createFilesApi(deps)` returns the 11 members (D3 shapes). `watch`: local `watchId` counter, callback map, `client.onEvent(PERSEPHONE_WATCH_EVENT)` unbatching, callback errors
      logged `console.error("persephone.watch callback error:", msg)`, map entry removed after `ended`, idempotent disposer (`client.request('persephone.unwatch')` failure -> `console.warn("persephone.watch disposer failed:", msg)`),
      non-function callback -> coded `invalid-argument` rejection. Dialogs/`listFolder` default their params to `{}`. `readFile` decodes `{ text }` / `{ base64 }` (`binary` -> `Uint8Array`). `writeFile` encodes
      (`binary`: `toBytes` or `binaryInvalid: true`). Long calls pass `{ timeoutMs: NO_TIMEOUT_MS }`.
- [x] 7.3 `src/webview/persephone/actions-api.ts`: add `openRawLink` (`void result.catch(() => {})`, returns the promise) and `openContent` (page-side object check, `Malformed persephone.openContent() response.`).
- [x] 7.4 `src/webview/persephone/linkRouting.ts` (pure) and `linkClickDom.ts` (DOM; add to `tsconfig.json` `exclude`, check `eslint.config.mjs` globals), installed from `installPersephone.ts` after composition
      with the composed `openRawLink`. Register `files-api.ts` in `FRAGMENTS` (`composePersephone.ts`).
- [x] 7.5 `npm run typecheck && npm run compile`; note the bundle size delta.

### Phase 8. Tests

Unit (root mocha, DOM-free; real temp folders under `os.tmpdir()` for `node:fs` modules; junction/symlink cases skip on `EPERM`):

- [x] `src/test/files/pathRules.test.ts`: blank/non-string, `\\?\`, `\\.\`, `C:foo`, ADS `:`, Windows trailing dot/space removal (win32 parameter), relative vs absolute, write walks up to the existing ancestor, missing ancestor.
- [x] `src/test/files/boardFileAccess.test.ts`: scope matrix (`false`, `board`, `full`) x intent x {inside board, outside, picked file, picked folder, remembered folder (read/list yes, write no), remembered file (read/write yes, list no), swapped remembered file (identity check)};
      a link out of the board folder judged by its destination; hosted-document read under `false` and under a restricted grant, not under write, not by `getFileAccess`; `.git` write refused (also under `full`, via a
      symlinked name); `planRemember` all branches incl. the exact-pick rule and `declined` under `false`.
- [x] `src/test/files/fileOps.test.ts`: encodings (`utf8` keeps U+FEFF and decodes invalid bytes as U+FFFD, `base64`, `binary`), exact error codes/messages of D4, write order (a binary-invalid write into an unauthorised path reports the permission error first), parent creation, grant-without-parent
      message, non-regular target, size cap, `trashFile` branches with a fake `TrashPort`.
- [x] `src/test/files/folderListing.test.ts` + `folderCursors.test.ts`: option validation messages, default and max page, masks (`*`/`?`, basename, folders always included, case rule), recursion, depth limit, junction skipped, `truncated`, cursor single use / expiry (fake clock) /
      invalid, root re-authorised per page (revoked grant -> `permission-denied`), entry shape.
- [x] `src/test/files/pathWatchHub.test.ts` (fake `WatcherSource` + fake timers): validation messages and order, cap 64 incl. pending, hosted-document watch under `false`, file watch through the parent with the exact filter, `recursive` on a file rejected, batches (`created/changed/deleted`,
      `rescan` on overflow, empty batches not posted), `ended: "removed"` (file deleted vs atomic save), `ended: "revoked"` on a revoked grant, `dropAll`, disposer idempotence, no events after `ended`.
- [x] `src/test/files/commonFolders.test.ts` (precedence, bare name placed in the remembered dir, vanished memory ignored, every `CommonFolder`), `src/test/opening/rawLink.test.ts` (every row of D4, `file:` URL conversion, scheme classes, `data:image/png`),
      `src/test/opening/openContentRequest.test.ts` (messages, 16,777,216 boundary, defaults, title trim/limit, `editorTarget` map incl. `board-editor:`), `src/test/permissions/sessionPicks.test.ts` (`hasFolder`), `permissionService.test.ts` (`rememberPath`, widened services).
- [x] `src/test/bridge/persephoneFileMethods.test.ts`, `persephoneOpenMethods.test.ts`: coded vs plain failures reach the response with/without `boardCode`, **no method declares `requires`**, dialogs denied under `false` before any port call, picks recorded on success only, cancel records nothing, `openExternal` read live.
- [x] `src/test/webview/persephone/filesApi.test.ts` (`BridgeClient` over a recording sink): wire shapes, `readFile` decoding (`binary` is a `Uint8Array`), `writeFile` for string/`Uint8Array`/`ArrayBuffer`/typed-array views/invalid binary, default `{}` params, watch id counter, callback map, batch unbatching,
      throwing callback logged, `ended` removes the entry, idempotent disposer, `unwatch` failure only warns, non-function callback rejection code, long-call timeouts; `bytes.test.ts` (round trip, 1 MiB, empty); `actionsApi.test.ts` extended (`openRawLink` swallows but returns the rejection, `openContent` page check and malformed reply);
      `linkRouting.test.ts` (skips, same-origin, `#x`, `javascript:`, resolved hrefs).

Integration (real VS Code, `src/test/bridge/persephoneFiles.integration.test.ts`, fixture `test-fixtures/boards/persephone-files/` with `permissions.fileSystem: "board"`, `openExternal: false`; the fixture reports through `persephone.storage.set('__report', ...)`):
read/write round trip (utf8, base64, binary bytes), parent creation, `ENOENT`/`EISDIR` codes, a write outside the board folder rejected, `.git` write rejected, `listFolder` paging with a 3-entry limit and a masks case, `watch` sees a `created` batch after the test writes a file, `getFileAccess`, dialogs
through the `AttachOptions.files` seam (picked folder becomes readable and writable; a dialog under a second fixture with `fileSystem: false` rejects `permission-denied`), `rememberFolder` through a fake prompt (allowed -> grant stored and survives a panel reload; cancelled -> `false`),
`openContent` returns a uri string and creates an untitled document with the content, `openRawLink` of a file path opens that document with the line selected, `openRawLink('https://...')` rejects `permission-denied` with `openExternal: false`.
`persephone-files-hosted/`: an editor-hosted board under `fileSystem: false` reads exactly its document, nothing else.

### Phase 9. Verification and documentation (main session, not delegated)

- [ ] 9.1 `npm test` passes (compile, lint, smoke, all suites); `window.boardApi.fs` tests unchanged and green.
- [ ] 9.2 In the test instance (user-approved launch, `doc/dev-instance.md`): the throwaway board exercises every member through `boards.pages["pN"].eval`; **native dialogs cannot be driven by CDP**, so dialog + remember are
      verified manually by the user (list the steps in the task notes) and through the seam test; check `dev:logs` and the page debug buffer are clean, one link click per kind (https, relative, `#x`) opens exactly once (M1).
- [ ] 9.3 Edit `doc/persephone-subset.md`: fix the link-click citation (`frame-behaviours.ts:33-46`), record the Node-`fs` deviation, the 64 MiB cap, the one-entry-per-path watch batching, the hosted-document-in-Restricted-Mode
      decision, the measurements, and open question 6 / decision 9.6 as implemented. Update the epic's task row and dashboard at completion (user-initiated).

## Concerns / Open questions

1. **File size cap on the bridge (64 MiB proposed).** Persephone has no limit; base64 over webview messages triples peak memory (string + bytes + copy). A larger board file fails here with `io-error` where Persephone succeeds. Confirm 64 MiB and the wording,
   or measure (M6) and raise it. The guide (US-044) must list it.
2. **Node `fs` instead of `workspace.fs`** (deviation from contract 2.3's mapping paragraph). Gains exact errno codes/messages; loses VS Code file-system providers (virtual workspaces: `vscode-vfs`, `ssh` via remote hosts work because the extension host runs on the remote machine, but a purely virtual
   folder has no local path and every call rejects as in Persephone, which has no virtual folders). Also writes bypass VS Code's document model: an open editor on the file sees the change through its file watcher, as with the old `fs.writeText`. Confirm.
3. **`openRawLink` of `http(s)` without `openExternal`.** Contract 2.3 says reject `permission-denied`. Persephone does **not** reject: it falls back to an internal Browser tab (`guides/permissions.md:29`). A board written for Persephone that opens a docs link without the flag
   gets a rejection here (an unhandled one if it does not catch). VS Code's built-in Simple Browser (`simpleBrowser.show`, M5) is the closest analogue and is a one-line addition in `linkOpener.ts` guarded by `getCommands()`. **Recommendation:** implement the fallback for `http`/`https` and keep the
   rejection for `mailto` and everything else; this needs the user's call because it changes a contract line. Default in this plan: follow the contract (reject), behind one `useSimpleBrowserFallback` constant.
4. **VS Code's own link handler vs the `openExternal` gate.** The webview host intercepts `<a href>` clicks and opens them through the editor's opener (with its trusted-domain prompt) whether or not the board declares `openExternal`. That is a pre-existing bypass of the new gate for *clicks*; the
   shim cannot remove the host's listener, only race it (M1). If M1 shows `preventDefault` or `stopImmediatePropagation` in a capture listener suppresses it, `linkClickDom.ts` uses that and the board-level opt-out (`event.defaultPrevented`) is documented as **not honoured** (we cannot see it before capture); if not, document the bypass in the guide.
5. **`<a href>` targets that resolve to the webview origin.** A relative link (`other.html`) resolves to the `vscode-resource` origin; Persephone's analogue (`board://`) is left to the frame. Here such clicks are skipped by the shim and handled by VS Code (which cannot navigate a webview) so they do nothing useful. Same
   observable result as a dead link; no work, noted.
6. **Remembered grants need a stored record.** `GrantStore.addFolderGrant` returns `false` without a record (`grantStore.ts:98-101`). Under `"board"` a record always exists (a privileged request); a board whose stored grant was reset mid-session gets the `permission-denied` form above. Also the cap of 200
   per board place (`MAX_PATH_GRANTS`) is ours; Persephone has none.
7. **Remembered folder that was deleted or moved:** the stored string stays; authorisation realpaths the *target*, not the grant, so a recreated folder at that path is covered again (Persephone identical). A remembered *file* is identity-checked (D2 step 3). No cleanup of dead grants in this task (Board Settings page backlog).
8. **Watch batching deltas.** One entry per path per batch with merged kind (`deleted` + `created` -> `changed`) and `rescan` on overflow, where Persephone's service may report both events; VS Code watchers give no `moved`. A board that rescans on any change is unaffected; one that counts events is. Documented
   in the guide.
9. **Case rule on macOS:** `isCaseInsensitive` treats darwin as case-insensitive for containment (stricter to match, so never grants more than Persephone); masks use Windows-only case folding like Persephone.
10. **`persephone.openRawLink` and `fileSystem`.** Opening a file path needs no `fileSystem` flag (as in Persephone) even though it can reveal any path to the user in VS Code; the user sees the editor opening, nothing is returned to the board. Confirm this is acceptable (it is the contract).
11. **`openContent` untitled naming** (`untitled:<title>` made unique with ` (2)`): VS Code shows untitled names without extension handling and a title with a dot or slash can change the language mode; we sanitise slashes only and set the language explicitly. A board that reopens the same title many times accumulates documents, as Persephone accumulates pages.
12. **`rememberFile` for the hosted document** stands in for Persephone's "delivered source file" (`board-file-access.ts:144-151`); other delivered sources (archives, URLs) do not exist here.
13. **Tests that need real native dialogs cannot be automated;** the seam test covers the logic, manual verification covers the dialog (9.2).

## Acceptance criteria

- [ ] `persephone.readFile/writeFile/trashFile/listFolder/watch/getFileAccess/openFileDialog/saveFileDialog/openFolderDialog/rememberFolder/rememberFile/openRawLink/openContent` exist with Persephone's names and signatures; none of the contract section 3 absent members for this group is defined.
- [ ] Path rules: relative -> board root; absolute only by `"full"`, a pick, or a remembered grant; realpath/symlink handling and the `\\?\`/`\\.\`/`:` rejections match `board-file-access.ts`; the `.git` write rule is the only stricter rule.
- [ ] `readFile` returns a string for `utf8`/`base64` and a real `Uint8Array` for `binary`; `writeFile` accepts string / `Uint8Array` / `ArrayBuffer`, creates parents, writes regular files only; missing file -> code `ENOENT`, folder -> `EISDIR`.
- [ ] A board hosted by an editor under `fileSystem: false` reads and watches exactly its document and nothing else; every dialog and `remember*` call rejects `permission-denied` there.
- [ ] `listFolder` pages with `limit` (default and max 1000), `masks`, `recursive`, single-use 5-minute cursors, `truncated`, symlinks skipped; entry shape `{ name, path, isDirectory, size, mtime }`; every error code and message of D4.
- [ ] `watch` delivers `created | changed | deleted` batches with absolute paths, honours `recursive` and `debounceMs`, enforces the 64 cap and the error forms, ends with `ended` (`removed`, `revoked`), and its disposer is idempotent; the old `boardApi.fs.watch` still works.
- [ ] Dialog picks become session grants; `rememberFolder` (read + list) and `rememberFile` (read + write) ask the user, persist in the grant record, survive a reload and are cleared by "Reset Board Permissions"; `"full"` is `true` without a prompt.
- [ ] `openRawLink` validates exactly as Persephone, opens files (line and text selection, Markdown preview for `md-view`), gates external targets on `openExternal` (live), and the click routing opens each link once (M1); `openContent` returns the new document's id and never rejects for an unknown editor.
- [ ] Error `.code` and messages match the table in D4; permission denials are coded `permission-denied` with the standard message.
- [ ] `window.boardApi.fs` and `fs.change` behave as before; `npm test` passes; contract and dashboard updated (completion step).

## Notes

- 2026-11-28: document written from source (contract sections 0, 1, 2.3, 3, 4.4, 4.6, 7, 9; Persephone `board-file-access.ts`, `rpc/files.ts`, `rpc/app.ts`, `rpc/watch.ts`, `rpc/errors.ts`, `rpc/file-bytes.ts`, `board-shim/files-api.ts`,
  `bridge-actions-api.ts`, `frame-behaviours.ts`, `native-dialogs.ts`, `dialog-folder-memory.ts`, `board-open-content.ts`, `board-host-rpc.ts`). Assumes US-039's layout; US-038 is implemented.
- 2026-11-28 (implementation, Sonnet): done as written, with these deltas. (1) `openRawLink` of http(s) without `openExternal` opens Simple Browser (`simpleBrowser.show`, guarded by `getCommands()`; Review decision 1), `mailto` without the flag still rejects `permission-denied`; with `openExternal` it uses `env.openExternal`. (2) `watch`: a `recheck` on every flush reports `removed` (target gone, last changes delivered with the end) before `revoked`; no separate delete-stat step. (3) `listFolder` does not re-authorise each child (D8), only each directory. (4) A remembered file whose parent folder vanished fails the identity check with ENOENT, as in Persephone (the "does not authorize creating its parent folder" text is only reachable when the parent exists but is not a directory). (5) Link routing listens in the bubble phase (M1 not measured: main session). (6) `BridgeServices.permissions` is now `{ effective, picks, rememberPath, onDidChange? }`; `stubPermissions` in `src/test/helpers/fakeGrant.ts` is the test fake. (7) The real-webview integration test and fixtures (`persephoneFiles.integration.test.ts`, `persephone-files*`) are not written; the handler, hub and page layers are unit-tested over fakes and real temp folders. (8) Windows temp paths: test fixtures use `realpathSync.native` (short 8.3 names). Not done here (main session): M1-M7, 9.2, 9.3, dashboard and epic row. `dist/webview/bootstrap.js` is 131,943 bytes, `dist/extension.js` 842,566 bytes after this task.

## Related

- Epic: [EPIC-008](../../epics/EPIC-008.md); contract: [persephone-subset.md](../../persephone-subset.md); depends on [US-039](../US-039-persephone-core/README.md) (layout, wire conventions) and [US-038](../US-038-manifest-permissions/README.md) (grant record, picks, `openExternal`).
- Followed by US-042 (processes, network), US-043 (AI vision), US-044 (migration, removes `boardApi` and the old `fs` layer).

## Review (main session, 2026-11-28)

Approved. Decisions:
1. `openRawLink` of an http(s) URL without `openExternal`: **match Persephone** and fall back to an in-editor browser (VS Code's Simple
   Browser, `simpleBrowser.show`). Persephone falls back to its internal Browser tab (`renderer/content/open-actions/browser.ts:73-76`), and
   the contract text is corrected to match. With `openExternal`, use `vscode.env.openExternal`.
2. Webview link clicks: measure M1 in the test instance after implementation (main session) and record what VS Code does. No extra gate
   beyond what can be enforced.
3. 64 MiB bridge file cap: accepted (a documented VS Code limit). Base64 both ways: accepted. `node:fs` I/O for exact error codes: accepted;
   record it in the contract (step 9.3).
4. Dialogs and `remember*`: unit and integration tests with fake dialog ports; the main session spot-checks in the test instance where possible.
- Implement only after US-039 has landed. Reconcile the names with the landed `src/webview/persephone/` first.

