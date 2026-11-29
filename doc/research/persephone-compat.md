# Research: VS Code boards running in Persephone

Status: research, 2026-11-28. Not yet a decision: this reverses "Relation to Persephone boards"
(decided 2026-11-27) in [roadmap.md](../roadmap.md), so it needs the user's go-ahead.

Goal: a board built for this extension opens and works in Persephone unchanged, so moving from
VS Code to Persephone is painless. The reverse (Persephone boards in VS Code) is **not** a goal.

Sources: the two inventories (VS Code contract and Persephone hosting) built from source on
2026-11-28. Persephone citations are relative to `C:\projects\persephone` (bridge 1.67.0); VS Code
citations are relative to this repo (board API 0.4.0).

## Revised direction (user, 2026-11-28): VS Code follows Persephone

Persephone should **not** get a `boardApi` layer. Instead, this extension injects
**`window.persephone`**: a strict subset of Persephone's API with the same names, signatures and
manifest semantics. A board written against that subset runs in both hosts. A Persephone member
VS Code can't provide is simply **absent**, and boards guard it with `persephone.x?.()`, as
Persephone's own guides already advise.

### Which `persephone.*` members VS Code can provide

| Persephone member | VS Code implementation | Fit |
|---|---|---|
| `version`, `view` (`"main"`), `locale`, `i18n.t/has` (`lang/<code>.json`) | boot data; read the board's lang folder | full |
| `storage.get/set/delete/keys` | today's `state` store (same limits) | full |
| `pageState.get/set/remove` | webview state / workspaceState per editor | full |
| `settings.get`, `settings.onChange` | today's settings service; move to Persephone types (`enum`, string `multiselect`) | full |
| `var.get/set/list/keys/delete` | SecretStorage (replaces our `secret: true` settings) | full; `show()` may open our settings page |
| `theme`, `getTheme()`, `tokens`, `onThemeChange` | **inject a `:root { --p-bg: var(--vscode-editor-background); … }` stylesheet** for all `--p-*` colours and metric tokens. `theme.vars` read with `getComputedStyle`; `isDark` from the body class | full (`id` = VS Code theme id) |
| `getFilePath()` | custom-editor document `fsPath` | full |
| `host.getContent/setContent/save/onContentChange/getLanguage` (`editorKind: "content-host"`) | today's document sync (`getText`/`setText`/`save`/`onChange`) | full: VS Code owns dirty, undo and save, as Persephone's host does |
| `page.visible`, `page.onVisibilityChange` | webview `onDidChangeViewState` | full |
| `page.setModified`, `onSaveRequest`, `onDiscardRequest` (simple editor boards) | custom editor dirty and save hooks | partial (CustomTextEditor dirty comes from the TextDocument; may need a CustomEditor for simple boards) |
| `readFile`/`writeFile` (utf8/base64/binary), `listFolder`, `watch`, `trashFile`, `getFileAccess` | `vscode.workspace.fs` behind Persephone's path rules: a relative path resolves to the board root; absolute paths are checked against the grant | full |
| `openFileDialog`/`saveFileDialog`/`openFolderDialog`, `rememberFolder`/`rememberFile` | `showOpenDialog`/`showSaveDialog`; picks become grants, remembered grants persist per board | full |
| `execute(commandLine, opts)`, `executeNode`, `getJobs`; handle `on(stdout/stderr/exit/error)`, `getText`, `getJson`, `write`, `endStdin`, `kill` | today's process registry (a command line is simpler than our argv) | full |
| `fetch(url, init)` → `Response` | today's host fetch; return a real `Response` built from the body (buffered first, streaming later) | full except `tor`/`proxy` |
| `clipboard.writeText` | `vscode.env.clipboard` | full; `writeImage` absent |
| `openRawLink(path, {revealLine})` | open in editor; http(s) URL → `openExternal` (perm `openExternal`) | full |
| `openContent({language, content})` | untitled document | full |
| `notify(message, type)` | `showInformationMessage`/`Warning`/`Error` | full |
| `setWorking`, `setBoardBusy`/`getBoardBusy` | no-op / process-keepalive flag | partial |
| `statusBar.*`, `setStatusText` | a footer drawn inside the board's webview while it has something to show | full (US-059); see `doc/persephone-subset.md` 2.8 |
| `toolbar.*` | a toolbar drawn inside the board's webview while it has something to show | full (US-059); see `doc/persephone-subset.md` 2.8 |
| `alert/confirm/prompt` overrides | not possible (synchronous) | absent |
| `aiVision.expose/createElements` | bundle `ai-vision/remote` into the page; the page posts the shape, and the host mounts it as `boards.pages["pN"].app` in our `call` tree and forwards calls | full (EPIC-008 US-043) |
| `call` (appScripting), `themes.*`, services, capabilities, `content.open`, `host.streamUrl`, `source.*`, `icons`, `openTree`, `navigation`, secondary views, `setWorkingFolder`, `getFolderPath` | Persephone-only | absent |

### What changes in this extension

- **Manifest = Persephone semantics:**
  - flags `fileSystem: false | "board" | "full"`, `execute`, `network`, `openExternal`;
  - `minBridgeVersion`;
  - settings types `enum`/`multiselect`, with secrets in `var`;
  - `editorKind` (`content-host` for document boards).
  - Drop our own `fileSystem: "workspace"`, `fileSystemWrite` and `secret`.
  - A missing `permissions`: VS Code stays stricter (none, with a warning), and templates always
    write an object, so a board never meets Persephone's "legacy unrestricted".
- **Global:** `window.persephone` replaces `window.boardApi`. It isn't published, so no alias is
  needed. Most host bridge methods stay; the webview API layer is rewritten.
- **`version`:** report the Persephone bridge version whose subset we mirror (e.g. `"1.67.0"`),
  and document that missing members are absent. `minBridgeVersion` keeps its Persephone meaning,
  and VS Code refuses a board that asks for more than it mirrors.
- **Theme:** inject the `--p-*` mapping. Boards style with `--p-*` (and can vendor
  Persephone's `board-base.css`).
- **Migrate:** the five samples, the Tasks board, templates, agent guides, README, roadmap and
  design rules.

### The one real friction: "workspace"

Persephone has no workspace scope. A board reads outside its folder only with `"full"`, a dialog
pick, or a remembered folder (`folderGrants`). Today our Tasks board (in `<repo>/.boards/`, reading
`<repo>/doc`) uses `fileSystem: "workspace"`. In the subset it would need `"full"`, or ask once
with `openFolderDialog` + `rememberFolder`.

Optional small Persephone enhancement (generic, not VS Code-specific): treat the folder that
contains `.boards/` as the board's "project folder". Either grant reads on it under `"board"`, or
add a `"project"` scope, and expose it through something like `getProjectFolder()`. The other
Persephone enhancement worth having is listing `<Explorer root>/.boards/*` in its Boards panel.

The sections below are the earlier analysis (Persephone implements `boardApi`). They are kept for
the gap details; the recommendation above supersedes them.

## Verdict (superseded)

Feasible, and almost entirely on the Persephone side. The two hosts are already close:

- **Same shape:** the manifest file and most field names, an HTML entry point, relative resources
  from the board folder, and an almost identical CSP (inline scripts allowed, no remote code, no
  eval, wasm allowed).
- **Same model:** a frozen API global injected in `<head>` before board scripts, async RPC, and a
  per-board JSON store with the same limits (key ≤256, depth ≤32, ≤1 MiB).

What differs is the vocabulary: the global name, the permission defaults, theme variables, file
paths, and how process/fetch results come back. All of it can be bridged by a **`window.boardApi`
adapter in Persephone**, built on members `window.persephone` already has, plus a few small host
additions. No change to how VS Code boards are written is needed, only some portability rules in
our guides.

## Recommended approach

1. **A portable Board API.** Treat this extension's `window.boardApi` (0.4.0, documented in
   `src/agent/guides/guidePages.ts` and README) as a versioned, host-neutral contract. VS Code is
   the reference implementation; Persephone becomes the second.
2. **Persephone injects a `boardApi` adapter** for boards that declare they use it. The adapter is
   a second fragment next to the shim (`P/src/board-shim.ts:105-124`, after `composeApi`). It maps
   each `boardApi` member onto existing `persephone.*` members. `boardApi.host` reports
   `'persephone'`.
3. **A manifest marker** says "this board uses the portable API", for example
   `"boardApi": "0.4"` (name to be decided). Our templates and agent `boards.create` write it.
   Persephone uses it to:
   - inject the adapter;
   - treat a missing `permissions` as none, not "legacy unrestricted";
   - waive the `minBridgeVersion ≥ 1.30.0` rule, which would otherwise flag our object-form
     permissions as incompatible (`P/src/shared/version-utils.ts:70-79`);
   - accept our manifest dialects (below).
4. **Persephone picks up `<project>/.boards/*`** in its Boards panel, offering "Trust" as it does
   for any local board. The trust prompt stays.
5. **A conformance check:** our sample boards (hello, todo, fs-probe, dev-tool, network) and the
   Tasks board become Persephone's acceptance tests for the adapter.

Alternative considered: we change the VS Code side to speak `window.persephone`. Rejected because
Persephone's API is much larger (toolbar, services, capabilities, pipes) and VS Code can't
implement most of it. That is the reason compatibility was ruled out on 2026-11-27. The portable
API is the subset both hosts can honour.

## Gap map

### 1. Discovery and identity

| Item | VS Code | Persephone today | Needed |
|---|---|---|---|
| Finding boards | scans `<workspace>/.boards/*`, configured folders, user storage | no scan; trusted list, bundled, catalog installs. `.boards` is never referenced; `openBoard(root)` plus trust works | **P:** list `<Explorer root>/.boards/*` in the Boards panel as "untrusted, Trust to enable" |
| Board id | `author/name`, else the folder path | stable identity is also `author/name`, else the path (`board-stable-identity.ts:69-99`) | none (same rule). Guide: always set `author` and `name` |
| Icon | `icon.svg/png/ico` | same list and order | none |
| File-type binding | active once the board is listed | active only when trusted | none (trust is the gate) |

### 2. Manifest

| Field | VS Code | Persephone | Needed |
|---|---|---|---|
| `permissions` absent | **none** | legacy, **unrestricted** (`board-permissions.ts:26`, `board-grant.ts:78-90`) | **P:** none for marked boards. **VS:** templates always write `permissions: {}` |
| `permissions` object without `minBridgeVersion` | fine | board flagged incompatible | **P:** waive for marked boards |
| `fileSystem: "workspace"` | the workspace folders | only `false`/`"board"`/`"full"`; `"workspace"` silently becomes `false` (`board-permissions.ts:36`) | **P:** a `workspace` scope (see 4) |
| `fileSystemWrite` | separate flag; without it fs is read-only | no such flag; a scope implies write | **P:** host-side read-only scopes. The adapter is in-page and can't enforce this |
| `execute`, `network: internet/full` | same names and meaning | same | none |
| `settings` `options` on string/number | supported | `options` only for `enum` and string `multiselect` | **P:** accept `options` on string/number (or treat as `enum`) |
| `settings` `secret: true` | SecretStorage | no secret settings (secrets live in `persephone.var`) | **P:** a `secret` setting kind, or the adapter stores it in `var` |
| `fileMasks`, `folderMasks`, `editorName` | same normalisation in practice | same | check edge case: a mask with no dot and no wildcard |
| `editorPriority` | >0 = wants default | scale where built-ins use 0/20/100/200 | **P:** decide the priority marked boards get (our Tasks board uses 10, below Persephone's Markdown viewers) |
| `contentMasks`, `editorKind`, `secondaryViews`, … | parsed, unused | used | none: ours never set them |

### 3. Runtime API (`boardApi` → `persephone`)

Ratings: **direct** = the adapter alone; **adapter** = the adapter works around a small mismatch;
**P-add** = Persephone needs a new host member.

| `boardApi` member | Persephone base | Rating | Notes |
|---|---|---|---|
| `version`, `host`, `features`, `has()` | computed from the grant plus boot | direct | the feature list must reflect the real grant; boot needs the effective grant and declared settings |
| `theme.kind`, `theme.onChange` (replays) | `getTheme().isDark`, `onThemeChange` (replays) | direct | only `light`/`dark`; no high-contrast |
| `state.get/set/delete/keys` | `storage.*` | direct | same limits |
| `settings.get`, `settings.onChange` | `settings.get/onChange` | direct | |
| `settings.getAll` | loop over declared ids | adapter | needs the declared ids in boot |
| `settings.set` | none | P-add | |
| `settings.openPage` | none for the page | P-add | open Persephone's Board Settings page |
| `document.getText/setText/save` | `host.getContent/setContent/save` (content-host) | adapter | marked editor boards run as **content-host**. The adapter normalises `\n`, remembers the EOL, writes CRLF back, and returns `{changed, version}` from its own counter |
| `document.onChange` (external edits only) | `host.onContentChange` (external only) | direct | |
| `document.onDirtyChange`, `info().isDirty` | none (`page.setModified` is write-only) | P-add | a modified-state event |
| `document.info()` `fileName`, `languageId`, `path` | `getFilePath()`, `host.getLanguage()` | adapter | `path` relative to the workspace root (see 4) |
| `fs.readText` | `readFile(abs, {encoding:'utf8'})` | adapter | path translation, `not-text` detection, 8 MiB cap |
| `fs.writeText` | `writeFile` | adapter | blocked-path list (`.git`, `.vscode`, `.claude`, `.boards`, `board-manifest.json`) should be **host-side** |
| `fs.readDirectory` | `listFolder(path)` | adapter | shape mapping |
| `fs.findFiles(glob, {base, exclude, maxResults})` | `listFolder({recursive, masks})` | adapter | glob filter in the adapter; slow on big trees. **P-add** optional: a host-side glob search |
| `fs.stat` | none | P-add | small RPC (or `listFolder` on the parent as a stopgap) |
| `fs.watch(glob, cb, {base})` | `watch(path, cb, {recursive})` | adapter | filter by glob, map change kinds |
| `fs.openInEditor` | `openRawLink(absPath)` | direct | `beside`/`preview` ignored |
| `fs.info` | computed | direct | |
| `execute.run(command, args, opts)` | `execute(commandLine, opts)` | adapter / **P-add** | Persephone takes one command line, so the adapter would quote argv, which is a Windows quoting hazard. Better: **P-add** argv support |
| `execute` `onOutput`, `done`, `cancel`, `timeoutMs`, `input`, `collect` | handle `on('stdout'/'exit')`, `kill`, `write`/`endStdin` | adapter | decode bytes, build the result object, run timeouts in the adapter, cap output |
| `execute.runNode` | `executeNode` | direct | |
| `execute` `root: 'workspace'` default cwd | cwd defaults to the board root | adapter | needs the workspace root (see 4) |
| `network.fetch` (buffered, sync `text()`/`json()`) | `persephone.fetch` (streamed `Response`) | adapter | buffer the body, apply limits, map errors |
| error `.code` | `.code` with partly different names | adapter | e.g. `invalid-argument` → `invalid-params` |

### 4. The "workspace" notion

VS Code boards resolve paths against the workspace folder. Persephone has no workspace. It has the
Explorer root and per-board folder grants (`folderGrants` in `trustedBoards.json`).

Proposal: for a board at `<root>/.boards/<name>`, the workspace is `<root>`. Otherwise it is the
Explorer root at open time. `fileSystem: "workspace"` becomes a folder grant on that root, shown
plainly in the trust dialog. This gives the adapter one root for path translation, `execute`'s
default cwd and `document.info().path`.

### 5. Hosting and look

| Item | VS Code | Persephone | Needed |
|---|---|---|---|
| Theme variables | `--vscode-*` | only `--p-*` (`P/src/renderer/theme/p-vars.ts:23-67`) | **P:** a mapping stylesheet injected with the adapter (`--vscode-editor-background: var(--p-bg)`, `--vscode-button-background: var(--p-accent)`, …) covering the variables our guide allows |
| Theme classes | `body.vscode-dark` / `vscode-light` | no class | **P:** the adapter sets the class from `isDark` and updates it on change |
| Fonts | `--vscode-font-family/size`, `--vscode-editor-font-*` | not pushed to boards | **P:** include them in the mapping |
| CSP workers | `worker-src blob:` only | `worker-src 'self'` only (`board-protocol-service.ts:66-85`) | **P:** add `blob:`; otherwise a blob worker that works in VS Code fails |
| Remote images | allowed (`https:`) when network is granted | never | **P:** mirror the rule for marked boards, or **VS:** forbid in the guide |
| Page `fetch` with `network: "full"` | allowed | never (`connect-src 'self'`) | **VS:** guide says always use `boardApi.network.fetch` (works on both) |
| Relative URLs | via `<base>` | origin root = board folder | none for relative URLs. **VS:** guide forbids root-absolute `/x` |
| `acquireVsCodeApi` | blocked | absent | none |
| `alert`/`confirm` | not supported by webviews | host dialogs | none |

## Work split

### Persephone epic (proposed: "Portable Board API")

1. **Manifest:** marker field; for marked boards, missing permissions = none, waive
   `minBridgeVersion`, accept `fileSystem: "workspace"`, `fileSystemWrite`, and settings
   `options`/`secret` (`P/src/shared/board/board-manifest-schema.ts`, `board-permissions.ts`,
   `board-grant.ts`, `board-settings-declarations.ts`).
2. **Workspace scope and read-only enforcement** in `P/src/main/board-file-access.ts` and the trust
   dialog. Also the host-side write blocklist.
3. **Host additions:**
   - `settings.set`, an "open settings page" request;
   - a modified-state event for content-host;
   - `stat`;
   - argv for `execute`;
   - optionally a host-side glob search.
4. **`boardApi` adapter** (`P/src/board-shim/boardapi-adapter.ts`, wired in `board-shim.ts`): the
   section 3 table, plus error-code mapping and the feature list from boot.
5. **Theme bridge:** the `--vscode-*` → `--p-*` stylesheet, body classes and font variables.
6. **CSP:** `worker-src blob:`, and remote images when network is granted, both for marked boards.
7. **`.boards` discovery** in the Boards panel (`BoardsPanelEditorModel.ts:78-87`).
8. **Conformance:** run our five sample boards and the Tasks board. Add a bridge version line to
   `assets/guides/agents/boards/bridge-versions.md`.

### This extension (small)

1. **Freeze and document the contract:** a "Board API 0.4" reference page (feature names,
   signatures, error codes) that both hosts follow. Version bumps from then on are deliberate.
2. **Templates and `boards.create`:** write the marker, `author`, and `permissions: {}`.
3. **Portability rules** in the agent guide and README:
   - relative URLs only;
   - network only through `boardApi.network.fetch`;
   - no remote images;
   - theme only through the listed `--vscode-*` variables, each with a fallback;
   - feature-detect with `boardApi.has()`.
4. **Optional:** a portability check in the agent board inspect (warn on unlisted `--vscode-*`
   variables, page `fetch`, root-absolute URLs).
5. **Update** the roadmap section "Relation to Persephone boards" and the design rules.

## Open questions (yours to decide)

1. **Reverse the 2026-11-27 decision?** The new rule would be "VS Code boards run in Persephone;
   not the reverse".
2. **Marker field name and value:** `"boardApi": "0.4"`, `"runtime": "boardApi"`, or something
   else?
3. **Native Persephone boards:** should they also be allowed to use `boardApi`? That makes it a
   portable subset for anyone, not only a compatibility layer.
4. **Workspace meaning in Persephone:** is the parent of `.boards`, else the Explorer root, right?
5. **Editor priority** of marked boards relative to Persephone's built-in editors.
6. **Secrets:** a real `secret` setting kind in Persephone, or map onto `persephone.var`?
