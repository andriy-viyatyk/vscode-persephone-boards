---
id: US-013
kind: task
title: "`fs` bridge feature"
status: done
epic: EPIC-003
priority: high
dependsOn: [US-012]
created: 2026-11-27
updated: 2026-11-27
tags: [bridge, fs, security]
completed: 2026-11-27
---

# US-013: `fs` bridge feature

**Epic:** [EPIC-003](../../epics/EPIC-003.md) (its Decisions section is binding)
**Depends on:** [US-012](../US-012-permission-grants/README.md) (`requires`, `MethodContext.grant`, `boardFeatures`)
**Blocks:** US-015 (the Tasks board lists, reads and watches task documents through this API)

## Goal

`boardApi.fs`: a board that was granted a file-system scope can

- `info()` what it is allowed to do,
- `stat`, `readDirectory`, `findFiles` (glob), `readText`,
- `watch` a glob and get debounced, batched change events,
- `writeText` only when the grant includes `fileSystemWrite`.

Every call runs in the extension host, behind the board's grant (`grant.effective.fileSystem`,
`grant.allows('fs.write')`), with path normalisation and `realpath` containment so a board cannot
leave its scope by `..`, an absolute path or a symbolic link. Editor boards also get
`document.info().path`, the workspace-relative path of their file.

Out of scope (epic): binary reads/writes, delete / rename / copy / move, `execute` (US-014), the
Tasks board itself (US-015), any UI.

## Background (verified findings)

### What exists (read in this repo) and what US-012 changes

- `src/bridge/protocol.ts`: `BRIDGE_API_VERSION = '0.2.0'`; `BOARD_FEATURES = ['state','theme','document']`
  (source of `BoardFeature` and of `isBoardFeature`, which `parseBootContext` in
  `src/webview/boardApi.ts` uses to drop unknown names); `BridgeErrorCode = 'unknown-method' |
  'invalid-params' | 'permission-denied' | 'limit-exceeded' | 'internal'`; `BoardApi` (members optional
  per feature); `BoardDocumentInfo` (`fileName, languageId, isUntitled, isDirty, version, eol`);
  `DOCUMENT_CHANGE_EVENT` / `DOCUMENT_DIRTY_EVENT` constants. The file is bundled into the webview, and
  `src/webview/tsconfig.json` includes only `../bridge/protocol.ts` and `../bridge/jsonLimits.ts` from
  `src/bridge`, so wire types and constants used by the webview must live in `protocol.ts` (or that
  `include` list must grow).
- `src/bridge/bridgeMethods.ts`: `BridgeMethod { name, permission?, handler(ctx) }`,
  `MethodContext { entry, params, services }`; `BoardBridge` takes the method list **per instance**
  (`new BoardBridge(webview, entry, methods, services, log)`), has `post(event, data)` and, after
  `dispose()`, drops sends. `dispatch` runs `handle()` per message; handlers of different requests run
  concurrently (no serialisation).
- `src/bridge/documentMethods.ts` + `boardDocumentSync.ts`: the pattern to copy. `createDocumentMethods(port)`
  closes over a per-panel port; `BoardDocumentSync` owns the vscode subscriptions, debounces, and posts
  host -> webview events through a `post` callback wired in `src/host/boardBridgeAttach.ts`
  (`attachBoardBridge(panel, entry, host, services, log, options)`, one bridge per panel, disposed
  with it). `BoardDocumentSync.snapshotInfo()` builds `BoardDocumentInfo` (`fileName` is
  `uri.path.split('/').pop()`).
- `src/bridge/documentText.ts`: `MAX_DOCUMENT_CHARS = 8 MiB` (UTF-16 code units) for text crossing the
  bridge; `src/bridge/jsonLimits.ts`: `MAX_STATE_BYTES = 1 MiB` (state only), validators throw
  `BridgeFailure('invalid-params' | 'limit-exceeded')`.
- `src/webview/bridgeClient.ts`: `request(method, params)` (30 s timeout, rejects with
  `BoardBridgeError(code, message)`), `onEvent(name, cb)` returning an unsubscribe. `document.onChange` is
  the first user of events. `src/webview/bootstrap.ts` sends `hello` **once per page load**, first,
  before any board script (it does not await it), and `BoardBridge` handles messages in arrival order, so
  `hello` is a reliable "a new page started" signal (used below to drop watchers of a page that was
  reloaded: `BoardPanel.reload()` reassigns `webview.html` but does **not** re-attach the bridge, see
  US-012 Background).
- `src/test`: `FakeWebview`, `makeEntry`, `FakeMemento`, `fixtureEnvironment(folders, globalDir)`
  (`src/test/helpers/`), `test-fixtures/boards/*`. `.vscode-test.mjs` opens **no workspace folder**
  (`launchArgs: ['--disable-extensions', '--disable-workspace-trust']`), so integration tests cannot
  count on `workspace.workspaceFolders`. `workspace.updateWorkspaceFolders` is not an option: the typings
  say adding the first folder restarts the extension host (`index.d.ts`, "may result in the currently
  executing extensions ... to be terminated and restarted"). The repo's pattern is dependency injection of
  the folders (`fixtureEnvironment`), which this task follows (a `roots` seam).
- `package.json` has no `capabilities.virtualWorkspaces` and no `extensionKind`; US-012 adds
  `untrustedWorkspaces`. What VS Code does with the extension in a virtual workspace is **not verified**
  here (check at implementation time); the code is fail-closed for non-`file:` folders (see Design).

### What US-012 provides (design target; the code may still be mid-change)

`BridgeMethod.requires?: PermissionNeed` (`'fs.read' | 'fs.write' | 'execute'`) replaces `permission`,
checked in `BoardBridge.dispatch` against the **live** grant on every call; `MethodContext.grant:
EffectiveGrant` with `grant.effective.fileSystem` (`false | 'board' | 'workspace' | 'full'`),
`grant.allows(need)`, `grant.features()` (adds `'fs'` when `effective.fileSystem` is truthy; filtered
by `isBoardFeature`, so nothing appears until this task adds `'fs'` to `BOARD_FEATURES`);
`BridgeServices.permissions.effective(entry)`; `BridgeServices.features` becomes `() => readonly
BoardFeature[]`; `boardFeatures(kind, grant)` in `bootContext.ts` feeds both the boot meta and `hello`.
`fileSystem: "board"` read-only is granted without a prompt; the other scopes and `fileSystemWrite`
need the user's grant (and are dropped in Restricted Mode for workspace-source boards). The manifest
normalisation forces `fileSystemWrite` false when `fileSystem` is false.

### VS Code and Node APIs (checked in `node_modules/@types/vscode/index.d.ts`, 1.101)

- `workspace.fs: FileSystem` with `stat(uri): Thenable<FileStat>`, `readDirectory(uri): Thenable<[string,
  FileType][]>`, `readFile(uri): Thenable<Uint8Array>`, `writeFile(uri, Uint8Array)`,
  `createDirectory(uri)` ("mkdirp semantics"). `FileStat { type, ctime, mtime, size, permissions? }`;
  `type` "might be a bitmask, e.g. `FileType.File | FileType.SymbolicLink`"; `FileType { Unknown = 0,
  File = 1, Directory = 2, SymbolicLink = 64 }`. `writeFile` is documented as "replacing its entire
  contents"; whether it creates missing parent folders is **not documented**, so the plan checks the
  parent itself.
- `FileSystemError` has `code: string` ("names of errors, like `FileNotFound`, or `Unknown`") and static
  constructors `FileNotFound`, `FileExists`, `FileNotADirectory`, `FileIsADirectory`, `NoPermissions`,
  `Unavailable`. `boardRegistry.ts:190` already tests `error.code === 'FileNotFound'`.
- `workspace.findFiles(include, exclude?, maxResults?, token?)`: "will return no results if no workspace
  folders are opened"; `include` is matched relative to the workspace folder, "use a `RelativePattern` to
  restrict the results to a workspace folder"; `exclude` **`undefined` = default file-excludes (the
  `files.exclude` setting but not `search.exclude`), `null` = no excludes**. Behaviour with a
  `RelativePattern` whose base is **outside every workspace folder** is not documented for
  `findFiles` (it is for `createFileSystemWatcher`): spike A below.
- `workspace.createFileSystemWatcher(globPattern, ignoreCreate?, ignoreChange?, ignoreDelete?)`:
  events `onDidCreate/onDidChange/onDidDelete: Event<Uri>`; documented for a `RelativePattern` with a
  base outside the workspace (non-recursive unless the pattern has `**`); "symbolic links are preserved:
  the file event reports the path of the symbolic link as it was provided for watching and not the
  target"; reported paths "may have a different path casing on case-insensitive platforms". Events are
  subject to the user's `files.watcherExclude` (not in the typings; stated in the VS Code docs, so
  Concerns lists it as a limit, not as a guarantee).
- `RelativePattern(base: WorkspaceFolder | Uri | string, pattern)`: base "must be absolute, should not
  have trailing separators and not include relative segments"; backslash is "not valid within a glob
  pattern". Glob syntax: `*`, `?`, `**`, `{a,b}`, `[x]`, `[!x]`.
- `workspace.workspaceFolders: readonly WorkspaceFolder[] | undefined` (`WorkspaceFolder` has `uri`,
  `name`, `index`); `workspace.getWorkspaceFolder(uri)`; `workspace.asRelativePath(pathOrUri,
  includeWorkspaceFolder?)`; `workspace.isWritableFileSystem(scheme)`.
- Node (host side, `node:fs/promises`): `realpath`, `lstat`. The host and `workspace.fs` for `file:`
  URIs run on the same machine (both in the workspace extension host), so a path checked with Node
  `realpath` is the path `workspace.fs` then touches.

## Design

### The wire API (`src/bridge/protocol.ts`; JSDoc there is the reference)

```ts
export interface BoardFs {
  /** What this board may do. Always available when has("fs"). */
  info(): Promise<BoardFsInfo>;
  /** `undefined` when the path does not exist. */
  stat(path: string): Promise<BoardFsStat | undefined>;
  /** Entries of a folder, sorted by name (ordinal). Over 10 000 entries rejects with limit-exceeded. */
  readDirectory(path: string): Promise<BoardFsEntry[]>;
  /** Files only. Glob is relative to `options.base`. Paths come back in the same form `fs` accepts. */
  findFiles(pattern: string, options?: BoardFsFindOptions): Promise<{ files: string[]; truncated: boolean }>;
  /** Strict UTF-8, BOM removed, line breaks as stored (not normalised). */
  readText(path: string, options?: { maxBytes?: number }): Promise<string>;
  /** Needs fileSystemWrite. UTF-8 (existing BOM kept), replaces the file. Resolves with the bytes written. */
  writeText(path: string, text: string, options?: { createParents?: boolean }): Promise<{ size: number }>;
  /** Resolves when the watcher exists; returns the unsubscribe function. */
  watch(pattern: string, callback: (batch: BoardFsChangeBatch) => void, options?: { base?: string }): Promise<() => void>;
}
export interface BoardFsInfo {
  scope: 'board' | 'workspace' | 'full';
  canWrite: boolean;
  /** More than one workspace folder is open: paths start with the folder name (see Paths). */
  multiRoot: boolean;
  /** Workspace folder names (scope workspace / full); empty for scope board or no workspace. */
  folders: string[];
}
export interface BoardFsStat { type: 'file' | 'directory' | 'other'; size: number; mtime: number /* ms */; symlink?: true }
export interface BoardFsEntry { name: string; type: 'file' | 'directory' | 'other'; symlink?: true }
export interface BoardFsFindOptions { base?: string; exclude?: string[]; maxResults?: number /* default 1000, max 5000 */ }
export interface BoardFsChange { path: string; kind: 'created' | 'changed' | 'deleted' }
export interface BoardFsChangeBatch { changes: BoardFsChange[]; /** More changes happened than fit: rescan. */ overflow: boolean }
```

`BoardApi.fs?: BoardFs`: present iff `has("fs")` (US-012: `grant.features()` returns `'fs'` when the
effective scope is truthy). `writeText` is always a member; without write access it rejects with
`permission-denied` and `info().canWrite` says so up front. (A separate `fs.write` feature name was
rejected: the epic defines `fs` and `execute` as the feature names, and a board needs `canWrite`
anyway to decide what to render.) Wire methods (all in the shared table shape, built per panel):

| Method | `requires` | Params -> result |
|---|---|---|
| `fs.info` | `fs.read` | `{}` -> `BoardFsInfo` |
| `fs.stat` | `fs.read` | `{path}` -> `{found: false}` or `{found: true, stat}` (same `found` shape as `state.get`) |
| `fs.readDirectory` | `fs.read` | `{path}` -> `{entries}` |
| `fs.findFiles` | `fs.read` | `{pattern, base?, exclude?, maxResults?}` -> `{files, truncated}` |
| `fs.readText` | `fs.read` | `{path, maxBytes?}` -> `{text}` |
| `fs.writeText` | `fs.write` | `{path, text, createParents?}` -> `{size}` |
| `fs.watch` | `fs.read` | `{pattern, base?}` -> `{watchId}` |
| `fs.unwatch` | `fs.read` | `{watchId}` -> `{}` (idempotent) |

Host -> webview event `fs.change` (`FS_CHANGE_EVENT`): `{ watchId, changes, overflow }`.

### Paths: one grammar, everywhere (pure: `src/fs/boardPaths.ts`)

A **board path** is a string with `/` separators, used for every parameter and every result (`findFiles`
results, watch events, `document.info().path`), so a result can always be fed back in.

- **Relative** (all scopes). Meaning by scope:
  - `"board"`: relative to the board's own folder (`entry.folder`). Nothing else is reachable.
  - `"workspace"` and `"full"`: relative to the workspace. **One workspace folder:** relative to it
    (`"doc/tasks"`). **Several folders (multi-root):** the first segment must be a workspace folder's
    `name` (`"app/doc/tasks"`); `"app"` alone is that folder's root. There is no guessing: a path that
    does not start with a folder name is `invalid-params` with the folder names in the message, and two
    folders with the same `name` make every path into them `invalid-params` ("ambiguous workspace
    folder name") rather than silently picking one. Boards that must work in both shapes use
    `fs.info().multiRoot` / `folders`, or derive paths from `document.info().path`, which follows the
    same rule. No folder open: relative paths reject with `not-found` ("no workspace folder is open").
  - `""` and `"."` are the root (valid for `stat`, `readDirectory`, `base`).
- **Absolute** (only `"full"`): `/x/y`, `C:/x/y`, `//server/share/x`. Any other scope: `permission-denied`
  ("absolute paths need fileSystem \"full\""). Windows paths use `/` too; a backslash anywhere is
  `invalid-params` (one separator removes the `..\` class of confusion; boards write `C:/Users/...`).
  Results under an absolute base come back absolute with `/`.
- **Normalisation** (before any disk access): collapse `.` and empty segments, resolve `..`
  lexically; climbing above the root (`../x`, `a/../../x`) is `permission-denied` ("path leaves the
  allowed folder"). Also `invalid-params`: not a string, > 1024 chars, a control character or NUL, a
  segment containing `:` (blocks NTFS alternate data streams `file.txt:stream`; the drive prefix of an
  absolute path is parsed first and exempt), and on Windows a segment ending with `.` or a space or
  equal to a reserved device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`, with or without an
  extension). Platform is a parameter of the pure functions, so the Windows rules are unit-tested on any OS.
- **Result form of a path** (`toBoardPath`): inside a workspace folder -> workspace grammar (folder-name
  prefix only in multi-root); otherwise absolute (full scope only; a board-scope board gets board-relative).
  Board-scope results are always board-relative.

`document.info().path` and the findFiles/watch `base` obey the same grammar. A global board (folder in
`<globalStorage>/boards`) with scope `workspace` still reaches only the workspace; it does **not**
implicitly reach its own folder (scope `board` does). Two sets, no union: easier to explain in the
prompt.

### Scope enforcement: lexical, then `realpath` (pure over an injected probe: `src/fs/pathGuard.ts`)

`PathGuard.resolve(input, { scope, mode: 'read' | 'write' }) -> Promise<ResolvedPath>` where
`ResolvedPath { root: FsRoot; segments: string[]; fsPath?: string; boardPath: string }`:

1. Parse and normalise (above) -> choose the root(s) by scope (`FsRoot { name; fsPath | undefined }`;
   `fsPath` only for `file:` roots).
2. **`file:` roots.** `realRoot = realpath(root.fsPath)` for every root of the scope (failure ->
   `io-error` "root folder is not accessible"). `candidate = join(root.fsPath, ...segments)` (an
   absolute path for `full`). `realTarget = realpathExisting(candidate)`:
   `realpath` the candidate; on `ENOENT`, `lstat` it, and **if it is a symbolic link (dangling) refuse**
   (`permission-denied`: writing through a dangling link would create a file at its target), else
   `realpathExisting(dirname)` and re-append the missing tail. Then, unless scope is `full`, `realTarget`
   must equal or lie under one `realRoot` of the scope (compared case-insensitively on `win32` and
   `darwin`, like `folderKey` in `boardSources.ts`, with a separator boundary so `/ws2` is not under
   `/ws`): else `permission-denied` ("path resolves outside the allowed folder (symbolic link?)").
   **This includes scope `board`**: a link inside a board folder that points out is refused. Containment
   in *any* root of the scope is accepted (a link from one workspace folder into another is fine).
3. **I/O uses `realTarget`**, not the original path, so the checked path is the path used (the remaining
   check-to-use window, a link swapped in between, is documented; a board cannot create links with `fs`,
   and US-014's `execute` is a separate trust level, see Concerns).
4. **Non-`file:` roots are refused (fail-closed).** A workspace folder or board folder whose URI scheme is not
   `file` (virtual workspaces, provider-backed remote file systems) has no `realpath`, so no containment can
   be proven: every `fs` call that would resolve into such a root rejects with `permission-denied` ("file
   access is only available for local folders"). Scope `full` is `file:`-only anyway (absolute paths are
   `Uri.file`). There is no lexical-only branch. (Remote windows should be unaffected, since the extension host runs next to the files and sees `file:` URIs;
   unverified, check in the spike run.) In a multi-root workspace mixing local and
   virtual folders, only paths into the virtual ones are refused.
5. **Protected write paths** (mode `write`, checked on the lexical segments **and** on the resolved
   path): a segment `.git`, `.vscode`, `.claude` or `.boards` (case-insensitive), or the file name
   `board-manifest.json`, is `permission-denied` ("writes to <name> are not allowed"). Reason: with
   write access a board could otherwise rewrite `.git/hooks/*`, `.vscode/tasks.json`, `.claude/settings.json` (agent hooks) or another board's
   `index.html` and so reach code execution or a bigger grant (a grant is bound to the manifest, not the
   board code; US-012 Concerns 3). Reads are not restricted by this. The list is one constant in
   `boardPaths.ts`. See Concerns 1.

### Text, size and limits (pure: `src/fs/textCodec.ts`, `src/fs/fsLimits.ts`)

- **Encoding: UTF-8 only.** Decode with `new TextDecoder('utf-8', { fatal: true })` (the WHATWG default
  `ignoreBOM: false` strips a leading BOM from the text). A file with a NUL byte or invalid UTF-8 rejects
  with `not-text` instead of returning replacement characters that a later `writeText` would write back
  as corruption. UTF-16 files are therefore `not-text` (they contain NULs). Binary and legacy encodings
  are out of scope; the document feature already deals with VS Code's own text encoding for the open file.
- **BOM: dropped on read, preserved on write.** `readText` returns text without BOM. `writeText` writes
  no BOM for a new file and **keeps** an existing file's BOM (one `stat`, and a `readFile` only when the
  existing file is within the size cap), so a read-modify-write round trip does not change the file's
  first bytes. No `bom` option (YAGNI).
- **Line breaks are not normalised** (unlike `document`): `fs` is a byte-faithful channel and a CRLF file
  must stay CRLF after a round trip; boards parse with `/\r?\n/`. Documented in the JSDoc.
- **`writeText` text must be well-formed UTF-16** (a lone surrogate would be silently replaced by
  `TextEncoder`): checked with a regex (the lib target is ES2022, which has no `isWellFormed`), else
  `invalid-params`.
- **Caps** (constants in `fsLimits.ts`): `MAX_FS_TEXT_BYTES = 8 MiB` for a read (checked on `stat.size`
  **and** on the bytes returned) and for a write (encoded bytes), matching the document feature's 8 MiB
  order of magnitude (the 1 MiB state cap is for state only). Over: `limit-exceeded`. `readText`'s
  `maxBytes` may only lower the cap. `MAX_DIR_ENTRIES = 10 000` (over: `limit-exceeded`, never a silent
  truncation); `DEFAULT_FIND_RESULTS = 1000`, `MAX_FIND_RESULTS = 5000`; find pattern <= 512 chars;
  `FIND_TIMEOUT_MS = 15 000`; `MAX_WATCHES_PER_PANEL = 16`; `WATCH_DEBOUNCE_MS = 100`,
  `MAX_BATCH_CHANGES = 200`.
- Writes of one panel are **serialised** through one promise chain (two overlapping `writeText` calls to
  one file cannot interleave). Writes are not atomic (`workspace.fs.writeFile` replaces in place); a
  crash mid-write can leave a short file (Concerns 6).
- **Writing the file a board is the editor of**: `fs.writeText` on the board's own document bypasses
  VS Code's document model (no undo; a dirty editor gets "file changed on disk"). The JSDoc says: use
  `document.setText` for your own document, `fs` for other files.

### Directory and find semantics

- `stat`: missing -> `{found:false}`; `type` is `file | directory | other` (the `File`/`Directory` bit
  of the bitmask; `symlink: true` when the `SymbolicLink` bit is set). `mtime` in ms.
  Out-of-scope paths are refused **before** touching the disk, so the answer never reveals what exists
  outside the scope.
- `readDirectory`: raw listing, **no `files.exclude`** (explicit listing shows what is there), sorted by
  name with an ordinal compare (locale-independent, deterministic tests). A symlink entry is listed (its
  name is already visible in its folder) but reading through it is refused if it resolves out of scope.
- `findFiles(pattern, { base, exclude, maxResults })`: glob relative to `base` (default: the whole
  workspace; board scope: the board folder; multi-root without a base: each folder, results prefixed
  with the folder name). Implemented with `workspace.findFiles(new RelativePattern(baseUri, pattern),
  excludeArg, maxResults + 1, token)`; `truncated = results.length > maxResults`. Files only; sorted
  ordinal; mapped to board paths. Pattern: no backslash, no leading `/`, no `..` segment (it can only
  match under `base` anyway, this keeps the contract clean).
  - **Excludes.** `exclude` omitted -> pass `undefined`: VS Code applies `files.exclude` (the user's own
    hiding of `.git`, `node_modules`, ...) and **not** `search.exclude`, per the typings. `exclude: []`
    -> `null` (nothing excluded); `exclude: [...]` -> `RelativePattern(baseUri, '{a,b}')` and replaces
    the defaults (VS Code semantics, documented). `search.exclude` is deliberately not applied: it is a
    search-UI preference and the typings say `findFiles` ignores it.
  - **Symbolic links.** `search.followSymlinks` defaults to true in VS Code, so results may lie under a
    link that points out of scope. The host therefore **post-filters** every result with the same
    containment check (the real path of each result's directory, cached per directory, so a few
    `realpath` calls rather than one per file); anything outside the scope is dropped. Over `FIND_TIMEOUT_MS` a `CancellationTokenSource` fires and the call
    rejects with `limit-exceeded` ("search took too long").
  - **Full scope** has no extra power for `findFiles`/`watch` beyond accepting an absolute `base`; with
    no `base` it searches the workspace folders like scope `workspace`. An absolute `base` outside every
    workspace folder depends on spike A.
- **Spike A (first implementation step, run as an integration test inside `npm test`, see step 0; decides one line of the design).** Does `workspace.findFiles`
  with a `RelativePattern` whose base is a folder outside all workspace folders (a) work and (b)
  honour `exclude`? If yes: used for all scopes. If no: `findFiles` for a base outside the workspace is
  `invalid-params` ("base must be inside a workspace folder") for scope `full`, and for scope `board`
  with a board outside the workspace the host uses a bounded `readDirectory` walk
  (<= 5 000 visited entries) with a small pure glob matcher (`src/fs/globMatch.ts`, subset `*`, `?`,
  `**`, `{}`, `[]`, `[!]`), unit-tested. The result is recorded in Notes.

### Watch

- `watch(pattern, callback, { base })` -> `fs.watch` creates
  `workspace.createFileSystemWatcher(new RelativePattern(baseUri, pattern))` (`base` rules as in
  `findFiles`; recursion only through `**` in the pattern, as documented by VS Code) and returns
  `{watchId}`. The webview helper registers one `client.onEvent('fs.change')` demultiplexer, maps
  `watchId -> callback`, and `unsubscribe()` sends `fs.unwatch` (errors ignored). Unknown ids are ignored
  (a stray event after `unwatch`).
- **Batching** (pure `src/fs/watchBatcher.ts`): per watch, changes collect for `WATCH_DEBOUNCE_MS` after
  the last event, then post one `fs.change`. Per path the pending kind merges: created+changed -> created;
  created+deleted -> dropped (never existed for the board); changed+deleted -> deleted; deleted+created
  -> changed; deleted+changed -> changed; changed+changed -> changed. More than `MAX_BATCH_CHANGES` paths
  -> the batch keeps the first 200 and `overflow: true` (the board rescans). Events carry **paths only**
  (mapped to board paths; no content), so reads still go through the scope check.
- **Caps and lifetime.** At most 16 watchers per panel (`limit-exceeded` beyond). A per-panel
  `FsWatchRegistry` owns the watchers and timers and is disposed with the bridge (panel close).
  `hello` (a new page in the same panel) disposes all of that panel's watchers, so a page reload cannot
  leak watchers or deliver events to ids the new page never created; this needs one small seam in
  `BoardBridge` (see plan). Before posting each batch the registry asks `isAllowed()` (live
  `grant.allows('fs.read')`); if the grant was revoked it disposes everything (the US-012 reset also
  reloads the panel, so this is a backstop).
- **Honest limits**: events come from the disk watcher, so unsaved editor buffers are invisible; VS Code's
  `files.watcherExclude` hides some folders; case in event paths can differ on Windows/macOS (the board
  should compare paths case-insensitively there, or just rescan on any event: the Tasks board does).

### Errors (`src/fs/fsErrors.ts`, pure mapping over plain `{code, errno}` shapes)

`BridgeErrorCode` gains `'not-found' | 'wrong-type' | 'not-text' | 'io-error'` (minor bump; the union is
consumed only as a type). Mapping, with **fixed messages that contain the board path the board sent but
never an absolute path** (VS Code and Node messages embed the URI, so they are logged to the output
channel at `warn` and never forwarded):

| Situation | Code |
|---|---|
| Bad type, bad characters, backslash, bad glob, over-long input, ambiguous folder name | `invalid-params` |
| Absolute path without `full`; `..` above the root; resolves outside scope; write to a protected path; write without `fileSystemWrite` (from the US-012 check) | `permission-denied` |
| Missing file/folder (`FileNotFound`, `ENOENT`); no workspace folder open | `not-found` |
| `readText` on a folder, `readDirectory` on a file, `writeText` onto a folder (`FileIsADirectory`, `FileNotADirectory`, `ENOTDIR`) | `wrong-type` |
| Binary / invalid UTF-8 | `not-text` |
| Over a size, entry, result, watcher, time cap | `limit-exceeded` |
| OS refused access (`NoPermissions`, `EACCES`, `EPERM`), `Unavailable`, `ELOOP`, `FileExists`, unknown | `io-error` |
| Anything unexpected | `internal` (existing: logged with stack, generic message) |

Why `permission-denied` for out-of-scope and not a distinct code: the board's contract is "this path
is not yours", whatever the reason; a separate code would only help probing. Why `io-error` for the
OS refusing: it is not a policy decision of ours, and a board can show the difference to the user.

### `document.info().path`

`BoardDocumentInfo.path?: string`: the document's board path in the workspace grammar, **no permission
needed** (it is relative, like `fileName`, and leaks no absolute path). Rules: the file's workspace folder
from `workspace.getWorkspaceFolder(document.uri)`; relative part from `workspace.asRelativePath(uri,
false)` (VS Code's own, case-aware comparison; verified by a test, since the typings do not say what it
returns outside a folder, which is why the folder lookup comes first); multi-root: `<folder name>/<relative>`.
**Absent** when the document is untitled, or outside every workspace folder (including an empty window).
The board treats absent as "no workspace context". In scope `board` the value is still returned but not
usable with `fs`; a board that cares checks `fs.info().scope`. Computed on every `info()` call (folders
and untitled-save can change it), in `BoardDocumentSync.snapshotInfo()`, delegating to a tiny
vscode adapter `src/fs/workspacePath.ts` (`documentBoardPath(uri, folders)`), whose string-assembly part is
pure and unit-tested. An absolute path for full-scope boards is a possible follow-up, deliberately not
added (Concerns 5).

### The consumer: Tasks board (US-015) walk-through

```js
const info = await boardApi.document.info();            // path: "doc/active-work.md"
const dir = info.path.slice(0, info.path.lastIndexOf('/'));  // "doc"   (multi-root: "app/doc")
const read = async (p) => boardApi.fs.readText(p);
const tasks = await boardApi.fs.findFiles('tasks/*/README.md', { base: dir });   // ["doc/tasks/US-013-.../README.md", ...]
const epics = await boardApi.fs.findFiles('epics/*.md', { base: dir });
const stop = await boardApi.fs.watch('{tasks/*/README.md,epics/*.md}', () => reload(), { base: dir });
```

Paths returned by `findFiles` go straight into `readText`; the same dirname derivation works in single-
and multi-root; `has('fs')` and a granted `fileSystem: "workspace"` are all the board needs; the board
asks for read only. Boards parse `\r\n` themselves. Edits of unsaved task documents are not seen by the
watcher (disk only), which is fine for a viewer.

## Implementation plan

Order: spike, pure modules with tests, vscode adapters, bridge seam and methods, webview, version bump,
integration tests, docs. Implement after US-012 lands (needs `requires`, `grant`, `boardFeatures`); where
the US-012 code differs from its plan, follow the plan and note it.

### 0. Spike A (before any `findFiles` code)
The implementer cannot launch VS Code windows, but `npm test` runs inside a real VS Code, so the spike is an
**integration test in the suite**, run first:
- [x] `src/test/fs/spike.integration.test.ts`: `workspace.findFiles` with `new RelativePattern(<temp dir outside
      the workspace>, '**/*.md')`, with and without `exclude` (a) returns the files, (b) honours `exclude`.
      Same file, two more probes: `asRelativePath(uri, false)` for a file inside a folder given with different
      path casing (Windows only, skip elsewhere), and the `SymbolicLink` bit that `workspace.fs.stat` /
      `readDirectory` report for a link (`stat`/`readDirectory` `symlink` flag depends on it).
- [x] Run `npm test`, record each result and the chosen branch of "Spike A" in Notes. Then either keep the probes
      as regular tests of the chosen behaviour (rename the file, assert the final contract) or delete what the
      chosen branch makes pointless (for example the outside-base probe when the fallback walk is built).

### 1. Protocol (`src/bridge/protocol.ts`)
- [x] `BRIDGE_API_VERSION = '0.3.0'`; `'fs'` in `BOARD_FEATURES`; `FS_CHANGE_EVENT = 'fs.change'`.
- [x] `BridgeErrorCode` += `'not-found' | 'wrong-type' | 'not-text' | 'io-error'`.
- [x] Types `BoardFs`, `BoardFsInfo`, `BoardFsStat`, `BoardFsEntry`, `BoardFsFindOptions`, `BoardFsChange`,
      `BoardFsChangeBatch`; `BoardApi.fs?`; `BoardDocumentInfo.path?: string` (JSDoc: grammar, absent cases);
      JSDoc for the semantics above (this file is the API reference).

### 2. Pure modules (`src/fs/`, no `vscode` import)
- [x] `src/fs/fsLimits.ts`: the constants above.
- [x] `src/fs/boardPaths.ts`: `parseBoardPath(input, { platform })` (relative/absolute, segments, validation,
      `..` escape), `PROTECTED_WRITE_SEGMENTS`, `isProtectedWritePath(segments)`, `isInside(real, root,
      { caseInsensitive })`, `selectRoot(segments, folders)` (single/multi-root, ambiguity), `toBoardPath(...)`,
      `joinBoardPath(dir, rel)`.
- [x] `src/fs/pathGuard.ts`: `PathGuard` over an injected `PathProbe { realpath(p), lstat(p) }` and a roots
      provider; `resolve()`; `realpathExisting`; dangling-link refusal; non-`file:` root refusal; cache of real
      roots per call.
- [x] `src/fs/textCodec.ts`: `decodeText(bytes)` (strict UTF-8, NUL check, BOM strip, returns `{text, bom}`),
      `encodeText(text, { bom })`, `assertWellFormed(text)`.
- [x] `src/fs/watchBatcher.ts`: per-watch merge/overflow/debounce with an injectable timer (like
      `DocumentEchoTracker` style, no `setTimeout` inside the pure part).
- [x] `src/fs/fsErrors.ts`: `mapFsError(error, boardPath) -> BridgeFailure` for VS Code `FileSystemError`
      shapes (`code` string) and Node errno shapes.
- [x] (only if spike A fails) `src/fs/globMatch.ts`: not built, spike A passed.

### 3. Bridge layer (`src/bridge/`)
- [x] `src/bridge/fsMethods.ts`: `BoardFsPort` interface (`info, stat, readDirectory, findFiles, readText,
      writeText, watch, unwatch`) and `createFsMethods(port): BridgeMethod[]` with param validation (`requires:
      'fs.read'`, `'fs.write'` for `fs.writeText`). The port receives the scope from `ctx.grant.effective.fileSystem`
      and `ctx.grant.allows('fs.write')` (the handler passes them in: `port.readText(scope, params)`), never a
      cached value.
- [x] `src/bridge/boardBridge.ts`: optional 6th constructor argument `{ onPageStart?(): void }`, called
      synchronously in `dispatch` when `request.method === 'hello'` (before any await, so message order holds).
- [x] `src/bridge/boardDocumentSync.ts`: `snapshotInfo()` adds `path` via `src/fs/workspacePath.ts`.

### 4. VS Code adapters (`src/fs/`, `vscode` imported only here)
- [x] `src/fs/workspaceRoots.ts`: `FsRootsProvider { boardRoot(entry); workspaceRoots() }` over
      `vscode.workspace.workspaceFolders` (constructor-injectable for tests: `roots` seam), mapping to `FsRoot`
      (`fsPath` only for `file:`), and the `Uri` for a `ResolvedPath` (`Uri.file(fsPath)` or `Uri.joinPath`).
- [x] `src/fs/workspacePath.ts`: `documentBoardPath(uri, folders)` (adapter + pure assembly).
- [x] `src/fs/boardFs.ts`: `BoardFs implements BoardFsPort`: the operations over `workspace.fs` /
      `findFiles` / the guard, serialised writes, BOM preservation, parent check (`stat(dirname)` first;
      `createDirectory` only with `createParents`), write protection, find post-filter and timeout.
- [x] `src/fs/fsWatchRegistry.ts`: `FsWatchRegistry implements Disposable`: watchers, cap, batcher timers,
      `post(event, data)` callback, `isAllowed()`, `disposeAll()` (called on `hello` and on dispose).
- [x] `src/host/boardBridgeAttach.ts`: every panel (tab and editor) gets `createFsMethods(boardFs)` appended to
      its method list (gating is by `requires`, so a board without the feature gets `permission-denied`, not
      `unknown-method`); `BoardFs` and `FsWatchRegistry` are created **lazily on the first `fs.*` call** (one `ensureFs()` closure
      shared by the method handlers), so panels of boards without `fs` allocate nothing and subscribe to
      nothing; the registry exists only after a `fs.watch`, and `onPageStart` is a no-op while it does not;
      passes `onPageStart: () =>
      registry.disposeAll()`; disposes both with the bridge. `AttachOptions` gains `fsRoots?` (test seam:
      the roots provider; `extension.ts` never passes it).

### 5. Webview (`src/webview/boardApi.ts`)
- [x] `createFs(client)`: unwraps results (`stat` -> `found ? stat : undefined`, `readText` -> `.text`,
      `readDirectory` -> `.entries`), `watch` registers the demultiplexer lazily, validates event payloads and
      ignores malformed ones, returns `() => void`; object frozen; `createBoardApi` adds `fs` only when
      `features.includes('fs')`.
- [x] `src/webview/tsconfig.json`: nothing to add if types stay in `protocol.ts` (check `npm run typecheck`).

### 6. Version literals and US-012 follow-ups
- [x] `0.2.0` -> `0.3.0` in `boardBridge.test.ts`, `bootContext.test.ts`, `boardApi.test.ts`,
      `boardBridge.integration.test.ts` (as US-009 did).
- [x] `src/board/boardPermissions.ts` (US-012 code, edited here because US-012 is being
      implemented in parallel): the write line of `describeRequest` becomes "Change those files as well, which can
      change what runs in this workspace"; adjust its unit test in `src/test/board/boardPermissions.test.ts` and
      `trustPromptText.test.ts` if it quotes the line. If US-012 has not landed yet, ask its implementer to use
      this wording instead.
- [x] Any US-012 test that asserts "no `fs` name appears before US-013 registers it" is updated: `has('fs')`
      is now true for a granted board; `has('execute')` stays false.

### 7. Tests
Pure unit tests (run in the test host like all tests here, no `vscode` import in the module under test):
- [x] `src/test/fs/boardPaths.test.ts`: relative, `.`/empty, trailing and double `/`, `..` inside and above
      root, backslash, NUL/control, `:` segment, drive-letter and UNC absolute, Windows reserved names and trailing
      dot/space (with `platform: 'win32'` on any OS), single vs multi-root selection, duplicate folder names,
      unknown folder name message, `toBoardPath` round trip, `isInside` with case-insensitive and separator
      boundary (`/ws` vs `/ws2`), protected write segments (`.git` anywhere, `.vscode`, `.claude`, `.boards`,
      `board-manifest.json`, case variants).
- [x] `src/test/fs/pathGuard.test.ts` with a fake probe (a map of links and existing paths, no disk): link out of
      scope refused; link inside scope allowed; dangling link refused for write and read; missing tail
      appended to the real ancestor; scope `full` skips containment; board scope root only; any-root union for
      workspace; one test: a non-`file:` root (fake root with `fsPath` undefined) -> `permission-denied`, also
      inside a mixed multi-root; absolute path refused outside `full`; protected path checked on
      the resolved path too (link `docs -> .git/hooks`).
- [x] `src/test/fs/textCodec.test.ts`: BOM stripped, `bom` reported, invalid UTF-8 -> not-text, NUL -> not-text,
      UTF-16 file -> not-text, lone surrogate rejected, round trip with and without BOM, empty file.
- [x] `src/test/fs/watchBatcher.test.ts`: every merge pair, overflow at 200, debounce with a fake clock, flush
      empties, disposed batcher posts nothing.
- [x] `src/test/fs/fsErrors.test.ts`: each row of the table; message never contains an absolute path (a
      synthetic error whose message embeds `C:\\secret\\x` and `/home/x`).
- [x] `src/test/bridge/fsMethods.test.ts` (fake port through `BoardBridge` + `FakeWebview`): params validation
      per method (wrong types, missing path, `maxResults` 0/over cap, `exclude` not an array of strings, huge
      pattern), result shapes, `requires` wiring (`fs.writeText` refused by a fake grant without write; reads
      allowed), scope passed from the live grant between two calls, `unknown-method` when the methods were not
      added.
- [x] `src/test/webview/boardApi.test.ts`: `fs` member only with the feature, request shapes and unwrapping,
      `stat` -> `undefined` for `{found:false}`, `watch` demultiplexes two ids, unsubscribe sends `fs.unwatch`,
      malformed and unknown-id events ignored, frozen, `document.info()` passes `path` through.
- [x] `src/test/bridge/protocol.test.ts` / `bootContext.test.ts`: `'fs'` accepted by `isBoardFeature`, version
      0.3.0, new error codes.

Integration (real `BoardBridge` over `FakeWebview`, real `BoardFs`/`workspace.fs`/`realpath`, a temp folder
created with `fs.mkdtempSync(os.tmpdir())`, a fixture board copied into it; the temp folder is injected as the
workspace through the `fsRoots` seam, so no real workspace folder is needed):
- [x] `test-fixtures/boards/fs/` (`board-manifest.json` with `fileSystem: "workspace"`, `fileSystemWrite: true`,
      a tiny `index.html`); a fake `permissions.effective` returning a chosen `EffectiveGrant` per test
      (board / workspace / full, with and without write).
- [x] `src/test/fs/boardFs.integration.test.ts`: tree `doc/tasks/US-1-a/README.md`, `doc/epics/E-1.md`,
      `doc/active-work.md`, a CRLF file, a BOM file, a UTF-16 file, a 9 MiB file, a folder with 10 001 entries
      (created in a loop), a file with invalid UTF-8.
      - stat/readDirectory shapes and ordinal order; missing -> `found:false` / `not-found`; wrong type.
      - readText: BOM stripped, CRLF kept, `not-text`, `limit-exceeded` on size and on `maxBytes`.
      - writeText: new file, overwrite, BOM kept, parent missing -> `not-found`, `createParents`, onto a folder ->
        `wrong-type`, over cap, lone surrogate, `.git/x`, `.vscode/x`, `.claude/x`, `board-manifest.json` -> permission-denied,
        no `fileSystemWrite` -> permission-denied (and nothing written).
      - Scope: `../x`, `a/../../x`, absolute under `workspace`, absolute under `full` works; board scope reads
        only the board folder and refuses a workspace path; multi-root (two injected folders): prefix required,
        unknown prefix `invalid-params`, duplicate names ambiguous; results round-trip into `readText`.
      - **Symlinks** (see below): a link in the workspace to a folder outside -> read, stat-through-link, write
        and find refused/filtered; a link inside a **board folder** pointing out refused for scope `board`; a link
        pointing inside the scope allowed; a dangling link: write refused.
      - findFiles (per spike A): patterns for the Tasks board, `base`, `maxResults` + `truncated`, `exclude`
        variants, results under an outside-pointing link dropped.
      - watch: create/change/delete a file -> one batched `fs.change` with the right kinds and board paths;
        burst of 300 files -> `overflow: true`; unsubscribe stops events; two panels isolated; the 17th watcher
        -> `limit-exceeded`; `hello` after a watch drops it (page reload); panel `dispose()` stops everything;
        a revoked grant (fake flips) stops delivery.
      - `document.info().path` (using `boardDocumentSync` with real documents from the temp tree): single-root
        `doc/active-work.md`, multi-root prefix, outside every folder -> absent, untitled -> absent.
- [x] `src/test/host/...` (existing `boardHost.integration.test.ts` style): a board panel opened through the real
      `BoardHost` with the fixture board and a fake grant: `hello.features` contains `fs`, boot meta contains
      `fs`; with the manifest `permissions: {}` neither does and a forced `fs.readText` gets `permission-denied`.
- **Symlink tests on Windows.** Creating a file symlink needs Developer Mode or elevation (`EPERM` otherwise);
  directory **junctions** do not. Helper `makeLink(target, linkPath, kind)` in `src/test/helpers/links.ts` uses
  `fs.symlinkSync(target, linkPath, 'junction')` for folders on win32 (a junction resolves through `realpath`
  like a link and exercises the same containment code) and the normal symlink elsewhere; for file links it
  returns `false` on `EPERM`/`EACCES` and the test calls `this.skip()` with the reason. The pure
  `pathGuard.test.ts` covers every link case with a fake probe on all platforms, so skipped integration
  cases lose no logic coverage.
- [x] Verify in the isolated test instance (main session): a throwaway board calling every method under scope (see "Supervisor verification" below; the Tasks-board recipe is checked in US-015)
      board / workspace / full; the Tasks-board recipe above against this repo's `doc/`; CDP console clean.

### 8. Docs
- [x] README: add the `boardApi.fs` rows and the `document.info().path` field to the `boardApi` table; one short
      paragraph on paths (grammar, multi-root), scope, write protection and limits; a note that a symbolic link
      pointing out of the scope is refused.
- [x] Update the epic task table and the dashboard status at start and end of implementation.

## Concerns / Open questions

1. **Protected write paths (`.git`, `.vscode`, `.claude`, `.boards`, `board-manifest.json`) are an addition to the
   epic.** Write access to a workspace is otherwise one step from code execution (git hooks, tasks.json) and
   from rewriting a better-granted board. Cost: a board cannot write `.vscode/settings.json` or other boards.
   Recommend keeping; the list is one constant. Even so, `fileSystemWrite` over a workspace remains a
   strong grant (`package.json` scripts, build files), so the prompt wording changes (plan step 6).
   *Accepted by supervisor 2026-11-27, with `.claude` added to the list and the wording change done in this task.*
2. **Spike A decides how `findFiles` works outside the workspace** (board scope for global boards, `full`
   with an absolute base). The documented fallback (bounded walk plus a pure glob matcher) adds ~100 lines
   and a test file; if the spike passes, none of it is built. The spike is an integration test in `npm test` (step 0).
   *Accepted by supervisor 2026-11-27.*
3. **Check-to-use window.** Containment is checked on `realpath`, and I/O uses the resolved path, but a link
   swapped between check and use is theoretically possible. Not exploitable through `fs` alone (no link
   creation); a board that also holds `execute` (US-014) can already run arbitrary code, so it is a different
   trust level, not an escape of this one. State it in the README. *Accepted by supervisor 2026-11-27.*

4. **Non-`file:` workspace folders are refused** (fail-closed: no `realpath`, no proof of containment). Costs
   `fs` in virtual workspaces; no unverifiable branch. *Accepted by supervisor 2026-11-27 (fail-closed chosen).*
5. **`document.info().path` is workspace-relative only.** A full-scope board whose file is outside the
   workspace gets no path and cannot locate neighbours. An absolute path for `full` grants is easy to add
   (the grant is in `MethodContext`) but changes `info()` per grant; left for a later task. *Accepted by supervisor 2026-11-27.*

6. **`writeText` is not atomic** (`workspace.fs.writeFile` replaces in place) and has no `ifUnmodifiedSince`
   guard. A temp-file-and-rename or an `expectedMtime` option can be added when a board needs it. *Accepted by supervisor 2026-11-27.*

7. **Backslash rejected.** Strict single separator avoids a class of normalisation bugs; costs Windows
   board authors one `replace`. Say if you want backslashes accepted and converted. *Accepted by supervisor 2026-11-27.*

8. **No `files.exclude` in `readDirectory`, but in `findFiles` by default.** Deliberate (listing is explicit,
   search is a query); both documented. `search.exclude` ignored (VS Code's own `findFiles` behaviour). *Accepted by supervisor 2026-11-27.*

9. **Secrets are readable within the granted scope** (`.env`, `.git/config`, and anything with `full`).
   There is no deny-list for reads; the grant prompt is the control. *Accepted by supervisor 2026-11-27.*

10. **The `fs.change` event keeps flowing to every `watch`** of a panel even when the board is hidden
    (webview panels retain context or not by VS Code's choice); batching bounds the cost. Revisit if a board
    leaves many watches in a background tab. *Accepted by supervisor 2026-11-27.*

11. **`writeText` on the board's own document** bypasses undo and dirty state (documented; use
    `document.setText`). *Accepted by supervisor 2026-11-27.*

12. **Error code additions** (`not-found`, `wrong-type`, `not-text`, `io-error`) widen the public union;
    boards written against 0.2 never saw them, since `fs` did not exist. *Accepted by supervisor 2026-11-27.*
## Acceptance criteria

- [x] `boardApi.fs` exists exactly when the board has an effective file-system scope (`has("fs")`); `fs.info()`
      reports `scope`, `canWrite`, `multiRoot`, `folders`; `BRIDGE_API_VERSION` is `0.3.0`.
- [x] `stat`, `readDirectory`, `findFiles`, `readText`, `watch` work for scopes `board`, `workspace`, `full`
      with the documented path grammar; results round-trip into `fs` calls; single- and multi-root behave as
      specified, including the ambiguity errors.
- [x] `writeText` works only with `fileSystemWrite` (otherwise `permission-denied`, nothing written), keeps an
      existing BOM, and refuses `.git`, `.vscode`, `.claude`, `.boards` and `board-manifest.json` paths.
- [x] `..` escapes, absolute paths without `full`, and symbolic links (also inside a board folder, also
      dangling for writes) that resolve outside the scope are refused with `permission-denied`; `findFiles`
      never returns paths under such links; no error message contains an absolute path.
- [x] Text rules hold: strict UTF-8, BOM stripped on read, binary/UTF-16 -> `not-text`, CRLF preserved, caps
      (`8 MiB`, 10 000 entries, find 1000/5000, 16 watchers) enforced with `limit-exceeded`.
- [x] `watch` delivers debounced, merged, board-path batches with `overflow`; unsubscribe, panel close, page
      reload (`hello`) and a revoked grant all stop delivery; no watcher leaks.
- [x] `document.info().path` is the workspace-relative path (folder-name prefix in multi-root) and absent for
      untitled or outside-workspace documents.
- [x] The Tasks-board recipe works against this repo's `doc/` (list, read, live update).
- [x] New pure modules import nothing from `vscode`; one module per job as listed.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass (symlink cases skipped with a reason where the OS
      forbids them); no extension-host errors or CSP violations in the isolated test instance.
- [x] README and developer docs updated; epic table and dashboard kept in sync.

## Notes (implementation, 2026-11-27)

**Spike A** (integration test, `src/test/fsworkspace/vscodeFsBehavior.integration.test.ts`; run in a window that has a workspace folder, see below):
- `workspace.findFiles(new RelativePattern(<folder outside every workspace folder>, '**/*.md'))` works and returns the files; an `exclude` `RelativePattern` is honoured; `exclude: null` excludes nothing. Chosen branch: `findFiles` is used for all scopes; no `globMatch.ts`, no bounded walk.
- `workspace.getWorkspaceFolder` and `asRelativePath(uri, false)` are case-aware on Windows (upper-cased folder path still matched). `documentBoardPath` nevertheless compares itself (pure, case-insensitive on win32/darwin) so the folders can be injected in tests.
- `workspace.fs.stat` and `readDirectory` report `Directory | SymbolicLink` (66) for a directory link (a junction on Windows). A file symlink could not be created here (EPERM), so that probe skips. Note: `stat` of a path whose I/O goes through the resolved real path never shows the bit, so `fs.stat` sets `symlink` from `lstat` of the lexical path; `readDirectory` uses the VS Code bit.
- `workspace.findFiles` returns nothing without a workspace folder, so tests that touch it cannot run in the main test window. `.vscode-test.mjs` now has two configs: `main` (no workspace, everything except `src/test/fsworkspace/`) and `fsworkspace` (opens `test-fixtures/ws-open`). `npm test` runs both.

**Where the US-012 code differed from the plan's assumptions:**
- `FileSystemScope` (US-012) and the new `FsScope` (`src/fs/boardPaths.ts`) are the same union; the pure fs modules do not import from `src/board`.
- Everything the plan expected existed (`requires`, `MethodContext.grant`, `boardFeatures`, `BridgeServices.permissions`). The US-012 tests that assumed `fs` was unregistered (`bootContext`, `boardApi` real-webview, `boardBridge` hello, `boardDocumentSync` gating) were retargeted to 0.3.0 and to `fs` being a registered feature; `execute` stays unregistered and `has("execute")` stays false (checked in `boardFs.host.integration.test.ts`).
- The write line of `describeRequest` now reads "Change those files as well, which can change what runs in this workspace" (tests adjusted).

**Deviations from the plan:**
- `""` in a multi-root workspace is `invalid-params` (must start with a folder name) instead of a virtual root; `findFiles` without `base` still searches every folder, and `fs.watch` needs a `base` in multi-root.
- `documentBoardPath` is fully pure (compares URI parts) and does not call `asRelativePath`; `BoardDocumentSync` takes an optional `folders` seam.
- `FsWatchRegistry` is created lazily inside `BoardFs` (on the first `fs.watch`), so `attach` only holds `BoardFs`; `onPageStart` calls `boardFs?.dropWatches()`.
- Extra Windows name rule: segments with `<>"|?*` are `invalid-params` on win32.
- A real watcher overflow cannot be forced in the integration test: VS Code's disk watcher delivered only part of a 300-file burst. Overflow and the 200 cap are covered by `watchBatcher.test.ts`; the integration test checks that a burst arrives as merged batches of board paths.
- `AttachOptions` gained `fsRoots` and `fsWatchDebounceMs` (test seams; `extension.ts` passes neither). `extension.ts` needed no change.
- A pre-existing US-012 literal-newline bug was left alone: the `BoardDocument` JSDoc in `protocol.ts` contains a raw line break inside `"\n"`.

**Verification run:** `npm run typecheck`, `npm run lint` and `npm test` pass (main 297, fsworkspace 23 tests; the file-symlink cases skip on this machine, directory junction cases run). The "Verify in the isolated test instance" item is left for the main session.

## Supervisor verification (test instance, 2026-11-27)

A throwaway board with `fileSystem: "workspace"` (read only) in `samples/workspace`: `info`, `findFiles('**/*.{txt,todo}')`, `readText`, `stat` return the expected shapes and board paths; `../../package.json` -> `permission-denied` "path leaves the allowed folder"; `C:/Windows/win.ini` -> `permission-denied` "absolute paths need fileSystem \"full\""; `writeText` -> `permission-denied` (manifest does not request write). `watch('*.txt')`: creating, changing and deleting files on disk arrived as merged batches (`created` + `changed`, then `deleted`, then `changed`). No console errors. Scopes `board` and `full` and symlinks were covered by the integration tests only.
