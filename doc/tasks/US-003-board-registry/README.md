---
id: US-003
kind: task
title: Board rules + BoardRegistry
status: done
epic: EPIC-001
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-003: Board rules + BoardRegistry

## Context

**Epic:** [EPIC-001](../../epics/EPIC-001.md)

## Goal

One module, `src/board/`, owns every board rule:

1. Parse and normalize `board-manifest.json` in the same format Persephone reads.
2. Express the permission model and its defaults.
3. Match file masks (used in Phase 2, but the rule lives here).
4. A `BoardRegistry` that discovers board folders, exposes the list with a change event, and watches
   the disk for changes.

The parsing half is pure TypeScript with no `vscode` import, so it can later become a package shared
with Persephone's `src/shared/board/`. Only the registry and watcher touch `vscode`.

## Background

All findings below were read from the real code on 2026-11-27: Persephone at commit `7a20ab7d`
(`C:\projects\persephone`), catalogue `C:\projects\persephone-boards`, fixtures
`C:\projects\test-boards`. Paths are relative to `persephone/src/`. Nothing in those repos was modified.

### How Persephone treats boards (shapes the design)

- **There is no folder scanning in Persephone for user boards.** A board is an explicit absolute
  root, listed in a trust registry in main (`renderer/api/boards/board-registry.ts` mirrors the main
  snapshot). Only *bundled* boards are enumerated: direct child folders of `assets/boards`
  (`main/bundled-boards.ts:17-27`, folders only, the caller decides what a missing manifest means).
  So "discover board folders in a container" is new behaviour in this extension; it follows the
  bundled rule (direct children only).
- **A board folder is any folder that contains `board-manifest.json`**
  (`isBoardFolder`, `renderer/api/boards/board-manifest-io.ts:42-44`; error wording
  `renderer/api/boards.ts:97-99`). The board id used for catalogue/bundled boards is the folder name.
- **User boards folder.** Persephone's default *install container* is
  `<userData>/data/boards` (`renderer/api/boards.ts:72-74`,
  `renderer/editors/board-info/BoardInfoEditorModel.ts:568`). On this machine that is
  `C:\Users\<user>\AppData\Roaming\persephone\data\boards` (contains `chess`, `drawio-viewer`,
  `todo`, `theme-editor`, ...). Electron `userData` follows `productName: "persephone"`; named profiles
  live in `%APPDATA%\persephone-profiles\<name>` (`main.ts:24`), so the path is not constant.
  It is only an install location; a board anywhere on disk can be registered.
- **Entry HTML is always `index.html` at the board root.** There is no `entry` manifest field. The
  main view loads `board:///index.html` (`renderer/editors/board/BoardTargetModel.ts:68`,
  `BoardWebview.ts:45`; protocol default `main/board-protocol-service.ts:297`). A secondary view loads
  `board:///<decl.html ?? "index.html">?view=<id>` (`BoardTargetModel.ts:77`,
  `BoardSecondaryView.ts:147`). Persephone does not check `index.html` at registry time; a missing
  file is a 404 logged by the protocol service (`board-protocol-service.ts:197`).
- **Icon:** optional `icon.svg`, `icon.png` or `icon.ico` in the board root, first match wins, SVG
  preferred (`renderer/components/icons/board-icon-cache.ts:7,23`). Not a manifest field.
- **Reading is forgiving and silent.** `readBoardManifest` returns `null` when the file is missing,
  unreadable, not JSON, or not an object (`main/board-manifest-reader.ts:30-36`,
  `board-manifest-io.ts:49-66`). No error text is kept. We diverge here (see "Invalid manifests").
- **Normalization is a whitelist.** `parseBoardManifest` (`shared/board/board-manifest-schema.ts:338-414`)
  builds a new object from known keys only; unknown keys are dropped, not warned about. A higher
  `schemaVersion` is accepted best-effort (`board-manifest-io.ts:62-63`); `schemaVersion` itself is
  copied unvalidated (`:344`, typed `unknown` at `:216`).
- Only non-fatal problems (bad capability / settings / service-interface entries) are collected in
  `issues[]` (`board-manifest-schema.ts:248,370-390`).
- Catalogue-only fields exist: `screenshot` appears in every published manifest but Persephone's
  `parseBoardManifest` ignores it (used by the catalogue UI only). `versions-manifest.json`,
  `WHATS-NEW.md`, `CLAUDE.md`, `ui.log` are board-folder files, not manifest content.

### Manifest fields

"P1" = parsed and typed in this task. "carry" = kept as untyped raw data, not validated. "ignore" =
not interpreted (kept only in `raw`). Source is `shared/board/board-manifest-schema.ts` unless noted.
Usage column counts the 24 manifests in `persephone-boards/boards/`.

| Field | Type / normalization (Persephone) | Source | Phase 1 | Notes |
|---|---|---|---|---|
| `schemaVersion` | number, copied unvalidated (typed `unknown`); constant `1` | 40, 216, 344, `BOARD_MANIFEST_SCHEMA_VERSION` 11 | P1 (as `unknown` + warn if not 1) | Higher versions are still loaded |
| `name` | string, copied as is; display name = trimmed `name` or folder basename (`main/board-manifest-reader.ts:39-41`) | 43, 353 | P1 | With `author` forms stable identity |
| `description` | string | 45, 353 | P1 | Metadata only |
| `author` | string | 48, 353 | P1 | Stable identity with `name` (`board-stable-identity.ts:130-133`, `author/name`) |
| `repository` | string | 50, 353 | P1 | Metadata |
| `version` | semver string | 55, 353 | P1 | Metadata; catalogue installed-version |
| `minAppVersion` | string | 70, 353 | carry (typed string) | Persephone app version; meaningless for VS Code. `shared/version-utils.ts:58-85` |
| `minBridgeVersion` | string | 71, 353 | carry (typed string) | Persephone bridge version (current `1.63.0`, `shared/board-bridge-version.ts:2`). Object-form `permissions` requires it >= `1.30.0` (`version-utils.ts:73-78`). VS Code bridge needs its own version number (open question) |
| `permissions` | object of flags, or legacy `string[]`, see below | 80, `board-permissions.ts:22-49` | P1 (full) | Core of the permission model |
| `languages` | `{folder?, default?}`; folder defaults `"lang"`, default `"en"`, must be a safe relative path and a valid locale (`shared/i18n/board-pack.ts:15-27`) | 74, 356-359 | carry | i18n is not Phase 1-3 |
| `settings` | array of declarations `{id,type,default,options?,format?,label?,description?}`; types `string|boolean|number|enum`; requires `author` AND `name` or the whole list is dropped with an `identity` issue (`board-settings-declarations.ts:196-218`) | 89, 387-392 | carry | Phase 3 board settings UI |
| `fileMasks` | string[], lowercase, trimmed, deduped, bare extension coerced (see Mask semantics) | 98, 393, `board-masks.ts:3-15` | P1 | Used in Phase 2 |
| `folderMasks` | string[]; optional folder scope narrowing `fileMasks` | 117, 395, `board-masks.ts:39-43` | P1 | Narrowing only; alone it registers nothing |
| `contentMasks` | regex sources, case-insensitive, <= 500 chars, must compile, scan first 64 KiB | 138, 397, `board-masks.ts:104-124,153-159` | P1 | Switch-option only, never decides which editor opens |
| `editorPriority` | number; non-finite or <= 0 becomes 0 | 146, 398, 309-312 | P1 | Persephone ladder: monaco 0 / grid 20 / viewers 100 / category 200. Catalogue boards use 100 or 200 |
| `editorName` | trimmed string; falls back to `name`, then folder name | 157, 400, 320 | P1 | Label for pickers |
| `editorKind` | `"simple"` \| `"content-host"` \| `"stream-host"`; unknown becomes `"simple"` in the association | 167, 207-209, 321-323, 401 | P1 | `content-host`: host owns text/dirty/save (maps to Phase 2 text model); `simple`: board reads the file itself |
| `editorSources` | `"local"` \| `"any"`; anything but `"any"` is `"local"` in the association | 179, 324, 402 | P1 | `any` also accepts archive entries and http(s) URLs; mapping to VS Code URI schemes decided in Phase 2 |
| `standalone` | boolean; default derived: `true` when no `fileMasks`, else `false` (`board-manifest-queries.ts:93-96`) | 61, 360 | P1 | Needed to list "tools" vs "file editors" |
| `secondaryViews` | `[{id, html?, title?}]`; drops entries with empty id, id containing `::`, duplicate ids (first wins) | 186, 403, 424-439 | P1 | Maps to Phase 3 `WebviewView`s |
| `singleInstance`, `singleInstanceMasks` | boolean, masks (normalized like `fileMasks`) | 62-65, 361-364 | carry | Window behaviour |
| `folderEditorMasks`, `folderEditorPriority` | folder-claim masks / priority | 123, 152, 396, 399 | ignore (raw) | Folder editors: not in the roadmap |
| `browserUrlMasks` | whole-URL globs, <= 64 entries, <= 512 chars | 99, 394, `board-masks.ts:162-171` | ignore (raw) | Persephone Browser downloads |
| `service`, `serviceInterfaces`, `uses` | board-relative Node service path (safe path), interface and use declarations | 82-84, 365-378 | ignore (raw) | Persephone-only service model; `permissions.service` pairs with it |
| `contentProviders`, `capabilities` | provider/capability declarations | 86-88, 379-386 | ignore (raw) | Persephone-only (capability bus) |
| `guides` | safe board-relative folder of `.md` guides | 204, 404-407 | ignore (raw) | Mounted into Persephone's guide index |
| `screenshot` | not parsed by Persephone | - (catalogue manifests) | ignore (raw) | Catalogue image, all 24 boards |

Usage in the catalogue (24 boards): all use `screenshot`, `schemaVersion`, `name`, `description`, `author:
"Persephone"`, `version`, `permissions` (object form); `fileMasks` on 15, `secondaryViews` on 3, `capabilities` on 6,
`folderMasks`/`contentMasks`/`browserUrlMasks`/`contentProviders` on one each, `editorSources` on 4,
`singleInstance*` on 2. No catalogue board omits `permissions` or sets `standalone` (checked with grep across all 24).

### Permissions model

`NormalizedBoardPermissions` is a tagged union (`board-permissions.ts:17-19`):

- **`{kind: "flags", flags}`** when `permissions` is an object. 13 flags (`:1-15`): `execute`,
  `service`, `openExternal`, `appScripting`, `clipboardRead`, `camera`, `microphone`, `computerAudio`,
  `geolocation`, `notifications`, `themes` (booleans, `=== true` else false) plus
  `fileSystem: false | "board" | "full"` and `network: false | "internet" | "full"`; any other value
  becomes `false` (`:28-47`). **Every flag defaults to false** (deny).
- **`{kind: "legacy", service}`** when `permissions` is an array, absent, or not an object
  (`:23-26`). `service` is true only if the array contains the string `"service"`.
- **Legacy grants are the opposite of deny**: `BoardGrant.allows` for legacy is true for everything
  except `computerAudio` and (unless declared) `service`; `fileSystemMode()` and `networkMode()` are
  `"full"`; `clipboardRead` true (`shared/board/board-grant.ts:78-103,116-120`). A board with no
  `permissions` key is therefore *unrestricted* in Persephone (kept for historical boards, and
  `isLegacy()` is flagged "UI-only deprecation", `board-grant.ts:178-181`). New boards are scaffolded
  with all flags explicitly false (`board-manifest-io.ts:16-38`).
- Declared (object) permissions require `minBridgeVersion >= 1.30.0`
  (`board-manifest-queries.ts:57-63`, `version-utils.ts:73-78`).
- Grant diff/widen/reduce logic (`board-grant.ts:122-171`) exists for Persephone's trust re-prompt.
  Out of scope here; Phase 3.
- Trust (the user's grant) is **never read from the manifest**; main owns a trust store
  (`main/board-trust-store.ts`). The manifest only *requests* permissions.

### Mask semantics (verified in `shared/board/board-masks.ts`)

- **`fileMasks`**: matched against the BASENAME, case-insensitive, whole-name. `*` becomes `.*`, `?`
  becomes `.`; all other characters literal (`:19-30`). Normalization (`:3-15`): trim, lowercase;
  if the mask has no `*`/`?`: starts with `.` becomes `*.ext` (`.drawio`), has no `.` becomes
  `*.name` (`drawio` becomes `*.drawio`); a mask with a dot and no wildcard stays exact
  (`DASHBOARD.md` becomes `dashboard.md`). Quirk: an extensionless file name such as `Makefile` is
  coerced to `*.makefile`. We port as is and document it.
- **`folderMasks`** (`:39-43,56-79`): normalized to lowercase, `/` separators, no leading `./` or
  slashes, no trailing slash. Matched against the file's parent folder, case-insensitive, anchored at
  the END of the path (a suffix): `(?:^|/)<body>$`. `*` and `?` stop at `/`; `**` crosses it. When the
  caller only knows a file name (no path), the folder gate is SKIPPED, not failed (`:173-183`,
  `matchesBoardMaskParts`; the explanatory comment at `:90-102` is orphaned in the source and refers
  to a `matchesBoardMasks` that no longer exists there).
- **`contentMasks`**: regex sources tested against the first 64 KiB, `i` flag; uncompilable or >500
  char entries dropped at normalization; cache of compiled regexes (`:104-159`).
- **Claim rule** (`matchesBoardMaskParts`, `:174-183`): the board claims a file iff some `fileMask`
  matches the basename AND (no folder masks OR no folder known OR some `folderMask` matches).
- `untitledFileNameForMasks` (`:127-133`) derives `untitled.<ext>` from the first literal suffix mask;
  useful for Phase 2 "new file" but not needed now.
- **`editorPriority` / default binding**: board is the default editor only when its priority exceeds
  the best built-in claimant for that file; 0 or omitted means "switch option only"
  (`board-manifest-schema.ts:140-146`). In VS Code the equivalent default is
  `workbench.editorAssociations` (roadmap Phase 2); the number's meaning is decided there. Here we
  only parse it and expose `wantsDefault = editorPriority > 0`.

### Real examples worth testing against

- `persephone-boards/boards/drawio-viewer`: `fileMasks ["*.drawio"]`, `editorPriority 100`,
  `editorKind content-host`, `fileSystem: "board"`, `languages`.
- `.../todo`: `fileMasks ["*.todo.json"]`, `editorPriority 200`, `secondaryViews[{id:"lists",...}]`.
- `.../sqlite-viewer`: four masks, `execute: true`, `secondaryViews[{id,html:"tables.html",title}]`.
- `.../chess`: no masks (a tool): `standalone` defaults true.
- `.../claude-agent`: `service`, `serviceInterfaces`, `uses`, `settings`, `appScripting`: Persephone-only
  fields that must be carried, not rejected.
- `.../theme-editor`: `capabilities`, `permissions.themes`.
- `.../notebook`: manifest keys in a different order (no issue); has `node_modules/` and `src/` inside
  the board folder (a watcher must not recurse into board contents).
- `test-boards/dashboard-mask-test`: `folderMasks ["*/tasks"]`, empty `author`/`repository` strings.
- Layout of every board: `board-manifest.json` + `index.html` (+ `icon.svg`, `app.js`, `lang/`, ...).

### VS Code API facts for the watcher (verified by the integration test, see plan)

- `vscode.workspace.createFileSystemWatcher(globPattern)` accepts `GlobPattern = string |
  RelativePattern`. `RelativePattern`'s base may be a `Uri` (supported since VS Code 1.64), which is the
  documented way to watch a folder outside the workspace. A bare string pattern only covers workspace
  folders.
- Outside the workspace the recursion depends on the pattern: `**` recurses, a single `*` is shallow.
  Event reliability when a whole folder is removed (are child `board-manifest.json` delete events
  emitted?) differs by platform. **Verified empirically by the integration test** (no separate spike). If the
  per-file events are unreliable, watch the container with `*` plus `*/board-manifest.json` and rescan.
- Virtual / remote workspaces: use `vscode.workspace.fs` (Uri based) for all reads, not `node:fs`, so
  boards in `.boards/` work over Remote-SSH/WSL. The extension host then runs remotely; the user
  boards folder (globalStorage) lives on the remote host.

## Decisions (accepted 2026-11-27: D1-D5, including: Persephone folder opt-in not default; faithful permissions parser with policy in Phase 3; any `schemaVersion` accepted, warn if not 1; pure files data-only, `BoardEntry`/`BoardIssue` in `boardEntry.ts`)

### Direction change (2026-11-27, supersedes parts of D1-D5 above)

This extension does NOT aim for Persephone board compatibility: the manifest shape and field names are borrowed, the rules are ours.
- **Permissions: no legacy kind.** `permissions` absent, an array or not an object means all flags false (deny all). Object parsing (flag names, value rules) is unchanged. `NormalizedBoardPermissions` is `{declared, flags}`; a missing/non-object value adds the issue "No permissions declared; the board gets none."
- **No `persephoneOnly[]`.** Unknown and Persephone-only keys stay untouched in `raw`, no issues, no list.
- **File headers** say "adapted from Persephone `src/shared/board/<file>` @ 7a20ab7d; may diverge", not "keep in sync" (the "shared package" idea in the Goal is dropped).

### D1. Board sources

Three sources, in this precedence for duplicates (first wins, loser logged):

1. **Workspace `.boards/`**: for every workspace folder, each direct child folder of
   `<workspaceFolder>/.boards/` that contains `board-manifest.json`. (Direct children only, same as
   Persephone's bundled enumeration `bundled-boards.ts:17`.)
2. **`persephoneBoards.boardFolders`** (`string[]`, default `[]`, machine-scoped, supports `~` and
   `${userHome}`): each entry is a *container* folder (direct children are boards). If the entry
   itself contains `board-manifest.json` it is treated as a single board. Outside-workspace folders
   are watched with a `RelativePattern` on a `Uri` base.
3. **User boards folder = VS Code `globalStorageUri/boards`**: extension-owned. A missing folder is a
   silent empty source (no error, no log noise); it is created lazily only when something writes
   (Phase 5 "create board from template"), never on activation.

**Recommendation: do NOT default to Persephone's boards folder.** Reasoning:

- The Persephone folder is not constant: profile directories (`persephone-profiles/<name>`), portable
  installs, and per-OS `userData` differ, and the extension cannot know where Persephone is installed.
- Boards there are installed for Persephone's bridge (`minBridgeVersion` up to 1.63, `service`,
  `capabilities`); most will not run in VS Code until Phase 3, and listing them all by default would
  show a Boards panel full of boards that cannot open.
- Persephone has its own trust state per board root; VS Code needs its own trust model (Phase 3), and
  writing into another app's data directory (Phase 5 create/install) is rude and risky.
- Sharing is still one setting away: the user adds
  `%APPDATA%\persephone\data\boards` to `persephoneBoards.boardFolders`; the README documents the
  path per OS (Windows `%APPDATA%\persephone\data\boards`, macOS
  `~/Library/Application Support/persephone/data/boards`, Linux `~/.config/persephone/data/boards`;
  mac/Linux paths are inferred from Electron `userData` conventions and not verified here).
  A `persephoneBoards.includePersephoneBoards` boolean convenience can come later if wanted.

Dedup key: normalized folder path (`Uri.fsPath`, lowercased on win32/darwin, trailing separators
stripped), mirroring `BoardRoot.key` (`shared/board/board-root.ts:197-273`). Board *identity* for later
phases (state storage, `editorAssociations`): `author/name` when both are non-empty (Persephone's
rule, `board-stable-identity.ts:130-139`), else the folder key. Two folders with the same stable
identity: first source wins, the other is listed as a duplicate warning.

### D2. Which fields Phase 1 parses, and unknown fields

- **Parse and type (P1 in the table)**: identity (`name`, `description`, `author`, `repository`,
  `version`, `schemaVersion`), `standalone`, `permissions` (full tagged union, faithful port),
  `fileMasks`, `folderMasks`, `contentMasks`, `editorPriority`, `editorName`, `editorKind`,
  `editorSources`, `secondaryViews`.
- **Carry as typed strings or untyped**: `minAppVersion`, `minBridgeVersion`, `languages`, `settings`,
  `singleInstance*` (kept raw, validated when their phase needs them).
- **Everything else (Persephone-only and unknown)**: kept verbatim in `manifest.raw` (the parsed JSON
  object, never mutated), not validated, not an error. Additionally the parser reports
  `persephoneOnly: string[]`, the list of present keys among `service`, `serviceInterfaces`, `uses`,
  `contentProviders`, `capabilities`, `browserUrlMasks`, `folderEditorMasks`, `guides`,
  `permissions.appScripting`, `permissions.service`, `permissions.computerAudio`. This lets Phase 3
  feature detection say "this board needs capabilities VS Code does not provide" without re-reading
  JSON.
- **No warning for unknown keys** (the format is forward compatible: Persephone itself drops them
  silently and ships catalogue-only fields like `screenshot`). Warnings only for wrong types of
  fields we *do* interpret (e.g. `fileMasks` not an array).
- Differences from Persephone that are intentional: we keep `raw` and `persephoneOnly` (Persephone
  discards), and collect human-readable `issues` for dropped entries (Persephone drops silently).
  Interpreted-field normalization is byte-for-byte the same rules, to keep the later shared package a
  move, not a rewrite.

### D3. Invalid manifests

Three outcomes per candidate folder:

| Case | Result |
|---|---|
| No `board-manifest.json` | Not a board: skipped silently |
| Manifest unreadable, not JSON, or not a JSON object | `BoardEntry` with `status: "invalid"`, `error: string`; shown by US-004 as an error item (icon, folder name, tooltip with the reason), cannot be opened; also logged |
| Valid object with normalization problems (dropped mask, wrong-typed field, `schemaVersion` != 1, missing `index.html`) | `status: "ok"` with `issues: BoardIssue[]` (`{level: "warning", field?, message}`); logged to the OutputChannel; US-004 may show them in a tooltip |

The registry reuses the single "Persephone Boards" log channel that US-001 creates in `extension.ts`
(`createOutputChannel(name, { log: true })`), passed in as a `BoardLogger` (`{ info, warn }`); no second
channel is created, and `src/board/` stays testable. Missing `index.html` is a
warning at registry time (cheap `stat`) because we, unlike Persephone, can say it earlier.

### D4. File split (no barrels)

Pure, no `vscode` import (candidates for the future shared package):

- `src/board/boardManifest.ts`: types + `parseBoardManifest(raw: unknown): ParsedManifest`
  (never throws) + `boardDisplayName`, `boardStableIdentity`, `isBoardStandalone`.
- `src/board/boardPermissions.ts`: `normalizePermissions` and the `BoardPermissionFlags` /
  tagged-union types, plus a small read-only `BoardGrant`-style query surface (`allows`,
  `fileSystemMode`, `networkMode`, `isDeclared`). No diff/widen logic yet.
- `src/board/fileMask.ts`: `normalizeFileMasks`, `normalizeFolderMasks`, `normalizeContentMasks`,
  `matchesFileMask`, `matchesFolderMask`, `matchesContentMasks`, `matchesBoardMaskParts` (claim rule).
- `src/board/stringList.ts`: `normalizeStringList` (port of `normalize-string-list.ts`).
- `src/board/boardEntry.ts`: `BoardEntry`, `BoardIssue`, `BoardLogger` (the data the registry emits). May
  `import type * as vscode`; it is NOT part of the pure set.

Uses `vscode`:

- `src/board/boardRegistry.ts`: `BoardRegistry` (discovery, cache, `onDidChange`, `dispose`).
- `src/board/boardSources.ts`: resolves the three sources from workspace folders and configuration
  (expands `~`, validates absolute paths, returns `{container: Uri, kind}[]`).
- `src/board/boardWatcher.ts`: builds and disposes the file system watchers; debounces events.

Header comment in each ported file: "Ported from persephone `src/shared/board/<file>` @ `7a20ab7d`,
keep rules in sync" (roadmap: copy the minimum and note the divergence).

### D5. Registry API (what US-004/005 consume)

```ts
interface BoardEntry {
  key: string;            // normalized folder key (dedupe, state)
  id: string;             // stable identity or key
  folder: vscode.Uri;
  source: "workspace" | "folders" | "global";
  status: "ok" | "invalid";
  name: string;           // display name (never empty)
  manifest?: ParsedManifest;   // present when status === "ok"
  error?: string;         // present when status === "invalid"
  issues: BoardIssue[];
  hasEntryHtml: boolean;
  iconUri?: vscode.Uri;   // icon.svg | icon.png | icon.ico, first match
}
class BoardRegistry implements vscode.Disposable {
  list(): readonly BoardEntry[];             // sorted: source order, then name
  get(key: string): BoardEntry | undefined;
  refresh(): Promise<void>;                  // full rescan, awaited
  readonly onDidChange: vscode.Event<void>;  // fired only if the list actually changed
}
```

Change events carry no diff in Phase 1 (the tree just re-reads `list()`); the registry compares a
cheap signature (key + manifest mtime/size + status) before firing, like Persephone's reader signature
(`main/board-manifest-reader.ts:11-28`). Add a diff later if a consumer needs it.

## Implementation plan

Checklist (all paths relative to the repo root; scaffold US-001 provides `package.json`, esbuild,
`src/extension.ts`, test setup):

- [x] `src/board/stringList.ts`: port `normalizeStringList`.
- [x] `src/board/fileMask.ts`: port the three normalizers and the matchers; keep the `Makefile` quirk
  and note it.
- [x] `src/board/boardPermissions.ts`: port `normalizePermissions` (tagged union) and the query
  surface.
- [x] `src/board/boardManifest.ts`: types, `parseBoardManifest(raw)` returning
  `{ manifest, issues }`, `raw`, `persephoneOnly`; plus `boardDisplayName`, `boardStableIdentity`,
  `isBoardStandalone`.
- [x] `src/board/boardEntry.ts`: `BoardEntry`, `BoardIssue`, `BoardLogger` (`import type * as vscode` allowed).
- [x] `src/board/boardSources.ts`: workspace `.boards/` + `persephoneBoards.boardFolders` +
  `globalStorageUri/boards`; path expansion and validation.
- [x] `src/board/boardRegistry.ts`: scan (`vscode.workspace.fs.readDirectory` of each container, one
  level; per child: read + JSON.parse manifest, stat `index.html`, probe icon), dedupe by key with
  precedence, signature compare, `onDidChange`, `refresh()`, `dispose()`. `refresh()` is serialized: one scan
  in flight; a request during a scan sets a "rerun" flag and the scan repeats once; every caller awaiting
  during that time gets the latest result. Debounced watcher events call the same `refresh()`. A missing
  `globalStorageUri/boards` is a silent empty source.
- [x] `src/board/boardWatcher.ts`: one watcher per container (workspace containers via
  `RelativePattern(workspaceFolder, ".boards/*/board-manifest.json")` plus the `.boards/*` folder
  event; external containers via `Uri` base), debounce 200 ms, then call `registry.refresh()`. Also
  `onDidChangeConfiguration("persephoneBoards.boardFolders")` and `onDidChangeWorkspaceFolders`
  rebuild the watcher set. Never watch inside a board folder (boards can contain `node_modules`).
- [x] `package.json` (coordinate with US-001): `contributes.configuration` for
  `persephoneBoards.boardFolders` (`type: array`, `items: string`, `default: []`, `scope: machine`,
  markdownDescription with the Persephone path hint).
- [x] `src/extension.ts`: construct `BoardRegistry` with US-001's log channel as `BoardLogger`, `await
  refresh()`, push to `context.subscriptions`. US-001 registers `persephoneBoards.refresh` as a placeholder;
  here it calls `registry.refresh()` and logs the board count, so it is verifiable before the tree exists.
  (Minimal wiring only; the tree is US-004.)
- [x] Test runner: the single `@vscode/test-cli` setup from US-001 (mocha, tdd ui, `out/test/**/*.test.js`
  compiled by `tsc` from `src/test/`). No separate plain-Node runner.
- [x] Unit tests in `src/test/board/`: `fileMask.test.ts`, `boardPermissions.test.ts`,
  `boardManifest.test.ts` (run inside VS Code but import only the pure files).
- [x] Fixtures: copy manifests (JSON only) into `test-fixtures/manifests/*.json` at the repo root
  (drawio-viewer, todo, sqlite-viewer, chess, claude-agent, theme-editor, dashboard-mask-test), loaded via
  a path relative to the repo root (tsc does not copy JSON). Tests must NOT read
  `C:\projects\persephone-boards` (machine-specific). Add `test-fixtures/**` to `.vscodeignore`.
- [x] Integration test `src/test/board/boardRegistry.integration.test.ts`: temp workspace with
  `.boards/good`, `.boards/bad` (malformed JSON), `.boards/nomanifest`; assert the list (`ok`, `invalid`,
  skipped); change a manifest and assert `onDidChange`. It also creates a temp folder OUTSIDE the workspace,
  adds it via `persephoneBoards.boardFolders`, and asserts create / change / delete of a manifest and
  deleting a whole board folder each fire `onDidChange`. If per-file events prove unreliable, implement the
  fallback (container-level `*` watch, then rescan) and record in Notes which one was needed. The
  implementer does not launch the dev instance.
- [x] Update the dashboard and the EPIC-001 task table per the repo workflow (coordinator owns this; not edited by the implementer). (supervisor)

## Concerns / Open questions

Decided (see Decisions header): D1 default folder, legacy permissions policy, `BoardEntry` placement, `schemaVersion` policy. Remaining items are numbered as before where kept.

3. **`minBridgeVersion` / `minAppVersion` are Persephone numbers.** Catalogue boards require bridge
   1.36 to 1.51; a VS Code bridge cannot claim those numbers honestly. Options for Phase 3: separate
   `minVscodeBridgeVersion`, or the roadmap's `hosts: ["persephone", "vscode"]` field. Carried
   untouched for now; nothing is gated in Phase 1.
Watcher reliability outside the workspace and on folder delete is unverified until the integration test runs. The
   fallback is rescan on any container event plus a manual `refresh()` command (US-004 can expose it).
6. **Boards with heavy contents** (notebook has `node_modules/`): discovery reads only the container's
   direct children, the manifest, `index.html` and icon candidates; the watcher globs never use `**`
   below a board folder.
7. **Remote / virtual workspaces.** All reads through `vscode.workspace.fs`; `fsPath`-based dedupe keys
   assume a local-like scheme. Acceptable for Phase 1 (document the limitation); `Uri.toString()` as
   the key is the fallback if remote testing shows `fsPath` collisions.
8. **Workspace Trust.** Reading a manifest from an untrusted workspace is harmless (no code runs), so
   discovery stays on. *Opening* a board from an untrusted `.boards/` is the Phase 3 trust prompt.
   Note it in the tree item tooltip later. Do not execute anything from a board in this task.
9. **Duplicate stable identities / same board in two sources.** First source wins, rest are `issues`
   on the winner and a log line. Fine for Phase 1.
11. **Extension identity** (publisher/id from EPIC-001) affects the `globalStorageUri` path and the
    configuration prefix `persephoneBoards.*`; a placeholder is fine, the setting prefix is the part
    that is hard to rename later.
12. **Mac/Linux Persephone paths** quoted in D1 are inferred, not verified (only Windows was checked).
13. **Sync with Persephone.** The ported files are copies at commit `7a20ab7d`. Persephone's working
    tree was dirty during this investigation (unrelated test file); the copy is from committed code.
    Divergence is recorded in each file header; the shared package is "Later" in the roadmap.

## Acceptance criteria

- [x] `src/board/` has no barrel file; the pure files (`stringList`, `fileMask`, `boardPermissions`,
  `boardManifest`) do not import `vscode` (a unit test greps their source for the import).
- [x] `parseBoardManifest` accepts every manifest in `test-fixtures/manifests/` without throwing;
  Persephone-only fields stay untouched in `raw`, never as errors or issues. One-time manual check that
  all 24 catalogue manifests parse is recorded in Notes (not an automated test).
- [x] Unit tests reproduce the Persephone mask rules: `drawio`, `.DRAWIO` and `*.drawio` all become
  `*.drawio`; `DASHBOARD.md` stays exact (lowercased); `*/tasks` folder mask matches `.../dev/tasks`
  and not `.../tasks/x` (note: Persephone semantics also match a bare `/tasks`); folder gate skipped when only a file name is known; `contentMasks` drop
  uncompilable regexes; `editorPriority` of `-1`, `NaN`, `"x"` yields 0.
- [x] Permission tests: absent / array / non-object is undeclared and denies everything; object with all-false flags is declared; `fileSystem: "weird"` becomes `false`.
- [x] Registry finds boards in workspace `.boards/*`, in `persephoneBoards.boardFolders` containers
  (including one outside the workspace), and in `globalStorageUri/boards`.
- [x] A malformed manifest yields an `invalid` entry with a message; a folder without a manifest is
  skipped; a missing `index.html` yields a warning; all are logged to the "Persephone Boards"
  OutputChannel.
- [x] Editing, adding, deleting a manifest or board folder, and changing the setting, all fire
  `onDidChange` within about 1 second, and not for no-op saves.
- [x] Duplicate boards (same folder via two sources) are listed once, with the precedence of D1.
- [x] Unit and integration tests pass under `@vscode/test-cli`; `persephoneBoards.refresh` logs the board count.
- [x] Which watcher strategy was needed (per-file events or container-level fallback) is recorded in Notes.
- [ ] README (setting + Persephone path hint) and developer docs updated. — not verified at completion: README documents `persephoneBoards.boardFolders` but no Persephone path hint was found

## Notes

### 2026-11-27
- Investigation only. No code written. Watcher behaviour outside the workspace is to be established by the integration test.
- Task-document claims were verified by reading the cited source lines; mac/Linux Persephone paths and
  the VS Code `RelativePattern`-with-`Uri` watching behaviour are from convention/memory and are marked
  as to-verify.

### 2026-11-27 - implementation
- Implemented `src/board/` (stringList, fileMask, boardPermissions, boardManifest, boardEntry, boardSources, boardWatcher, boardRegistry), `persephoneBoards.boardFolders` setting, `.vscodeignore` entry, `extension.ts` wiring (`persephoneBoards.refresh` rescans and logs the board count), fixtures in `test-fixtures/manifests/` (7 manifests), unit tests and `boardRegistry.integration.test.ts`. `npm run typecheck`, `lint`, `compile`, `test` pass (43 tests).
- Direction change applied (see Decisions): no legacy permissions, no `persephoneOnly`, headers say "adapted ... may diverge".
- **Watcher result (Windows, VS Code 1.101.0, container outside the workspace via `RelativePattern(Uri, ...)`):** per-file events (`*/board-manifest.json`) were sufficient for create / edit / delete of a manifest (~350-400 ms incl. 200 ms debounce), but NOT for deleting a whole board folder: that did not fire (the parcel watcher also logs "Failed to read changes" then). The container-level fallback was needed and is implemented: each container also watches `*` (folder events); either event triggers a debounced `refresh()`. Watchers are only recreated when the container set changes (recreating them on every scan loses events). Events right after watcher creation can be missed, so the test waits ~1.5 s after changing the setting. A 'workspace' container is tested via an injected workspace folder outside the real workspace (the test host has no workspace); the glob logic is identical for real workspace folders.
- No-op saves do not fire `onDidChange`: the change signature includes the manifest text, not mtime.
- Quirk confirmed: folder mask `*/tasks` also matches a bare `/tasks` (`*` can be empty); same as Persephone.
- **One-time manual check:** all 24 manifests in `C:\projects\persephone-boardsoards\*oard-manifest.json` parsed with `parseBoardManifest`: 24 parsed, 0 exceptions, 0 issues.
- Not done: dashboard / EPIC-001 table edits (coordinator), README user docs for the setting (task README bullet "README (setting + Persephone path hint)" left to completion).

## Related

- Epic: [EPIC-001](../../epics/EPIC-001.md)
- Next consumers: US-004 (Boards TreeView), US-005 (BoardHost)
- Roadmap: [roadmap.md](../../roadmap.md)
- Persephone sources: `src/shared/board/*`, `src/main/board-manifest-reader.ts`,
  `src/renderer/api/boards/board-manifest-io.ts`
