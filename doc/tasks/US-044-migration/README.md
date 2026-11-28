---
id: US-044
kind: task
title: "Migration: samples, Tasks board, templates, guides; remove boardApi"
status: done
epic: EPIC-008
priority: high
dependsOn: [US-040, US-041, US-042, US-043]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [migration, samples, templates, guides, docs]
---

# US-044: Migration: samples, Tasks board, templates, guides; remove boardApi

**Epic:** [EPIC-008](../../epics/EPIC-008.md). Contract: [persephone-subset.md](../../persephone-subset.md).

## Goal

After US-038 to US-043 the extension provides `window.persephone` next to the old `window.boardApi`. This task makes
`persephone` the only board API:

1. Rewrite the five sample boards and the Tasks board to `window.persephone` and `--p-*` styling, so each runs
   unchanged in Persephone (the epic's exit check, run in US-045).
2. Make the three templates and `boards.create` write Persephone boards.
3. Delete `window.boardApi` and everything that only served it (webview code, wire methods, events, boot meta, feature
   detection, the legacy fs layer, their tests and fixtures).
4. Rewrite the agent guides, README, CLAUDE.md design rules and the roadmap text: the persephone subset, the absent list,
   VS Code differences and limits, portability rules.
5. Hand US-045 a cross-host check list.

No new bridge member is added here. If a board needs something the subset lacks, the board changes, not the host.

## Background (verified 2026-11-28, `file:line` in this repo)

### Where `boardApi` lives today

| Area | Files |
|---|---|
| Page API | `src/webview/boardApi.ts` (571 lines: `createBoardApi`, `parseBootContext`, `FALLBACK_BOOT`, `BOARD_API_GLOBAL`, `ThemeSource` type used by `src/webview/themeWatcher.ts:2`) |
| Page start | `src/webview/bootstrap.ts:3,39-50` (`installBridge`), `:53-66` (`announcePage` sends `hello`), `:106-112` (`main`) |
| Boot meta | `src/bridge/bootContext.ts:29-37` (`buildBootMeta` writes `<meta name="board-boot">`), `:40-42` `featuresForHost`, `:49-57` `boardFeatures`; wired at `src/extension.ts:96` and `src/host/boardBridgeAttach.ts:110` |
| Features | `src/bridge/protocol.ts:4-5` (`BRIDGE_API_VERSION` `0.4.0`), `:13-17` (`BOARD_FEATURES`, `BASE_FEATURES`), `:156-162` (`BootContext`), `:201-203` (`isBoardFeature`), `:205-585` (`BoardApi` and member interfaces) |
| Wire methods | `src/bridge/bridgeMethods.ts:60-67` (`hello` returns version, features, themeKind), `:70-90` (`state.*`), `documentMethods.ts` (`document.*`), `settingsMethods.ts` (`settings.getAll/get/set/openPage`), `fsMethods.ts` (`fs.*`), `executeMethods.ts` (`execute.*`), `networkMethods.ts` (`network.*`) |
| Wire events | `src/bridge/protocol.ts:20-28`: `document.change`, `document.dirty`, `fs.change`, `execute.output`, `execute.exit`, `settings.change` |
| Host wiring | `src/host/boardBridgeAttach.ts:110` (features), `:117-136` (`BoardFs`, `fsPort`), `:138-166` (execute), `:166-178` (network), `:266-274` (`settingsPort`), `:296-306` (`baseMethods`), `:324-341` (`BoardDocumentSync` for every editor host, with the comment "US-044 removes that and creates it only for a content host") |
| Debug text | `src/debug/livePage.ts:122` (`boardApi <method>: <code>: <message>`), `src/agent/nodes/pagesNode.ts:139`, `src/agent/nodes/boardsNode.ts:454` |
| Guard text | `src/webview/acquireGuard.ts:13` (`boards use window.boardApi; ...`) |

### What the `persephone` shim already uses (must survive)

- Wire methods `state.get/set/delete/keys`: `src/webview/persephone/storage-api.ts:52,59` calls them, so
  `src/bridge/bridgeMethods.ts:70-90` and `BoardStateStore` stay.
- Event `settings.change`: `src/webview/persephone/settings-api.ts:3,18` and `src/host/boardBridgeAttach.ts:281`. The
  host handler `persephone.settings.get` is separate (`src/bridge/persephoneSettingsMethods.ts`), so the legacy
  `settings.*` methods can go but `SETTINGS_CHANGE_EVENT` and the subscription stay.
- `hello`: `src/bridge/boardBridge.ts:93-95` calls `hooks.onPageStart` when `hello` arrives (kills the old page's
  watchers and processes, `boardBridgeAttach.ts:283-290`). US-039 concern 9 says US-044 must not delete it with
  `boardApi`. `announcePage` (`bootstrap.ts:53-66`) is the only sender.
- `themeKind` service and `themeKindName`: `src/extension.ts:87,91,94` feed the persephone boot fragment and the page
  theme style (`src/host/boardHtml.ts`), so they stay.
- The debug channel and page commands (`src/webview/debugPage.ts`, `pageCommands.ts`, `src/debug/*`).
- The path stack the agent and the files layer share: `src/fs/boardPaths.ts`, `pathGuard.ts`, `workspaceRoots.ts`,
  `workspacePath.ts` (`src/agent/vscode/targetResolver.ts:6-9`), `textCodec.ts` (`src/agent/nodes/editorsNode.ts:8`),
  `fsErrors.ts` (`pathGuard.ts`, `executePaths.ts`), `watchBatcher.ts` (`src/files/pathWatchHub.ts`, `watcherSource.ts`),
  `fsLimits.ts` (`src/agent/nodes/workspaceNode.ts:7`: only `FIND_TIMEOUT_MS`, `MAX_FIND_PATTERN_LENGTH` are used outside the
  legacy layer).

### Deferred items other tasks left for US-044 (every `US-044` hit in `doc/` and `src/`)

| Source | Item | Where handled below |
|---|---|---|
| US-038 concerns 1, 3; review | Interim `fileSystem: "full"` for `fs-probe` and the Tasks board; the Network Board lost its `githubToken` setting and must tolerate/replace it with `persephone.var`; `dev-tool-board` settings `options` on number/string are dropped with a warning (`enum` strings, board code parses numbers); every sample `minBridgeVersion: "1.30.0"` is mechanical | Boards 2-6, D3, D4, D5 |
| US-038 note | Network Board's direct page `fetch` probe label | Board 6 |
| US-039 concerns 5, 9; M5, concern 8 | `boardApi.state` parity edits go away with `boardApi`; keep `hello`; nested frames carry no shim (unsupported); CSP widening removal needs `persephone.fetch` in samples | Phase 5, guide |
| US-039 concern 6, 3, 4 | VS Code differences for the guide: `notify` flood cap (20 per 10 s per page), `persistent` ignored, 1 MiB combined language-pack cap, `var` 1 MiB per namespace and 60 s timeout | Guide D8 |
| US-040 steps/notes 9, 11; concerns 5, 8; D3.7 | Drop the `document` feature and `featuresForHost`'s editor branch; create `BoardDocumentSync` only for a content host; guide: read `getContent()` once instead of relying on the first callback, EOL rule, mixed line endings collapse, no `setModified` (persist on change) | Phase 5, guide |
| US-041 concerns 1, 3, 4, 8 | 64 MiB file cap; `http(s)` link without `openExternal` opens Simple Browser; VS Code's own link handler vs the gate (document the result of measurement M1); watch batching merges per path | Guide |
| US-042 notes; concerns 1, 2, 5, 6, 7, 8 | Fetch/execute difference list (whitelist, refused headers, no URL credentials, request <= 1 MiB, response <= 16 MiB, `maxRedirects` <= 5, `timeout` <= 120 s total, `User-Agent` `PersephoneBoards/<version>`, `Authorization` dropped across origins, `set-cookie` never visible, 6 concurrent per panel, no `tor`/`proxy`/`rejectUnauthorized: false`), 8 jobs per panel and 32 total, 64 MiB per stream, `executeNode` on VS Code's Node (`process.versions.node`), `node:sqlite` boards are Persephone-first, empty-command fix | Guide |
| US-043 concerns 2, 4, 5, 9; step 4.4 | "board models" paragraph; expose data as properties (no remote read-only methods); notifications are pull-only, 5 per minute per page; shape caps 256 KiB / 2000 nodes / depth 16 / 1 MiB answers; `createElements` highlight colours | Guide |
| US-043 line 29 | "Tasks board exposing a model (follow-up, US-044 may do it)" | Open question 8 (recommended: not in this task) |
| Contract section 3 | "Guides (US-044) carry this table" (the absent list) | Guide |
| Contract decision 8 | Samples move remote data to `persephone.fetch` | Board 6 |
| Contract decision 15 | Tasks board: folder pick + `rememberFolder` (or `"full"`) | D3 |
| `src/test/board/sampleBoards.test.ts:16,54,89`, `tasksBoardModel.test.ts:353` | Tests that name the interim state | Tests |

## Design decisions

**D1. Styling: `--p-*` only, plus Persephone's `board-base.css`.** Every board stylesheet uses `var(--p-*)` colours and
`--p-space-*` / `--p-radius-*` / `--p-font-*` metrics (contract section 5). `--vscode-*` is not used in any board. Persephone's
own scaffold copies `assets/board-base.css` into every board and links it first
(`C:\projects\persephone\src\renderer\api\boards\board-scaffold.ts:16,33`; the file sets `body` background, text, font stack,
box-sizing, themed scrollbars and checkboxes, and an opt-in `.p-toolbar`/`.p-btn`/`.p-input` layer). We do the same:

- one master `templates/_shared/board-base.css`, a byte copy of Persephone's file (keep it byte-identical, no added header; record the
  Persephone commit it was copied from in this task's Notes);
- `boards.create` writes it into the new board (a `SHARED_FILES` constant next to `TEMPLATES` in
  `src/agent/boardTemplates.ts`);
- each sample and the Tasks board carry their own copy (a board folder must be self-contained);
- a unit test asserts every copy equals the master (so drift is caught);
- board-owned CSS (`index.html` `<style>`, `style.css`) has no hex or `rgb()` colours (the current guards keep applying);
  `board-base.css` is exempt from the hex guard because Persephone's copy carries hex fallbacks.

Consequence (accepted): boards inherit Persephone's monospace body font and 14px base in both hosts, i.e. they look like Persephone
boards, not like VS Code webviews. That is the epic's direction (contract 5.5: "boards look like Persephone's chrome in both hosts").

**D2. No feature detection for what the subset always provides.** `storage`, `getTheme`, `onThemeChange`, `settings`,
`var`, `notify`, `clipboard.writeText`, `readFile`, `openRawLink`, ... exist in every page (US-039/US-041). Boards call them
directly. Detect only what can be absent or gated: `persephone.x?.()` for members on the contract's absent list (section 3) a board
chooses to use, and `try/catch` around `host.getContent()` (rejects on a non-content-host page). The permission gate is not a
feature flag any more: a denied call rejects (files, `fetch`) or fires the handle's `error` event (`execute`); boards show the
denial text, not a "needs permission" panel decided up front.

**D3. Tasks board folder access: `fileSystem: "board"` + one folder pick + `rememberFolder`, not `"full"`.**

- The board needs read, list and watch on `<repo>/doc` (siblings of the hosted `doc/active-work.md`). The hosted-document
  exception only covers the one file (`persephone-subset.md` 2.3).
- `"full"` says "Read and write any file you can access" in the trust prompt (contract 4.4) for a board that only reads.
  `"board"` says "Read and write files in this board's folder ... and files you pick in its dialogs", and a remembered folder
  grant is read + list only (`persephone-subset.md` 2.3 `rememberFolder`), so the board can never write to the repository.
- Flow: (1) candidate folder = dirname of `await persephone.getFilePath()` when the board is the editor of
  `active-work.md`, else the path saved in `persephone.storage` under `docFolder`; (2) `getFileAccess(candidate)`
  (non-prompting): `read: true` -> use it; (3) otherwise show a "Select the doc folder" panel; its button calls
  `openFolderDialog({ title, defaultPath: candidate })`, then `rememberFolder(picked)`; on `true` save `docFolder` in
  `storage` and scan. The remembered grant persists in the grant record (survives reload; Persephone: with the trust record);
  the user is asked once per board and machine.
- Cost: one dialog on first use (in VS Code today a single-root workspace needs none, `app.js:1006-1009`). Accepted; the epic's
  Persephone follow-up 1 (project folder) removes it later. Do not invent `getProjectFolder`; no code is written against it.
- Fallback if the user prefers zero friction: `"full"` in the manifest and skip the pick (Open question 1).

**D4. Network Board token: an in-board field backed by `persephone.var`.** `var.show` is absent here (decision 11), so the board
cannot rely on Persephone's env editor. The board has a password field with Save and Clear buttons calling
`persephone.var.set('githubToken', value)` / `var.delete('githubToken')`, reads it with `var.get`, and offers a "Variables..."
button only when `persephone.var.show` is a function (Persephone). The token is never written to `storage`, the DOM
(beyond the password field), the console or an error message; it goes only into the `Authorization` header of requests to
`api.github.com`. `var.*` rejections (`board-vars-declined`, `board-vars-unavailable`, `cancelled`) are caught: the board runs
unauthenticated and says why in one line. `githubToken` is removed from `settings` (it was already dropped with a warning,
US-038 review).

**D5. Dev Tool Board settings become `enum`.** `lines` (`["6","12","24"]`, default `"12"`), `delayMs` (`["200","500","1000"]`,
default `"500"`), `mode` (`["normal","fail"]`, default `"normal"`). `settings.get(id)` returns strings; the board parses numbers with
`Number()` and falls back to the default when `NaN`. `settings.onChange` receives `{ id, value }` per change.

**D6. `hello` stays as page-start, reduced.** The method name and the `hooks.onPageStart` call (`boardBridge.ts:93-95`) stay.
The handler returns `{}` (no version, features or theme kind); `BridgeServices.features` and `.settingsPage` go
(`bridgeMethods.ts:15,27-28`); `bootstrap.ts` keeps a trimmed `announcePage` that sends `hello` with no comparison. The boot
meta `board-boot` is not written any more; `board-key`/`board-id` metas (`bootstrap.ts` `readMeta`) are untouched.

**D7. Boards never touch `acquireVsCodeApi`, the debug channel or `window.__persephoneBoot`.** The acquire guard stays
(message reworded: "acquireVsCodeApi is reserved by the host; use window.persephone").

**D8. Guide structure.** `guides["boards"]` stays the entry page (workflow, manifest, permissions, portability, debug loop) and a
new `guides["boards-api"]` page holds the member reference, errors, absent list and VS Code differences (so neither page
becomes a wall of text). `guides["vision"]` is unchanged. Keys are added to `GUIDE_PAGES` (`src/agent/guides/guidePages.ts`, the
`guides` node lists keys by itself, `src/agent/nodes/guidesNode.ts:12-15`).

## Per-board rewrite (what each call becomes)

General mapping (also the table the guide carries):

| boardApi | persephone |
|---|---|
| `boardApi.has(x)`, `.features`, `.version`, `.host` | none; `persephone.version` (string `1.67.0`), `persephone.x?.()` for absent members |
| `state.get/set/delete/keys` | `storage.get/set/delete/keys` (same shapes; `keys()` sorted; errors are plain `Error`) |
| `theme.kind`, `theme.onChange(cb)` | `getTheme()` (`isDark`, `id`, `vars`, `graph`), `onThemeChange(cb)` (replays); styling through `--p-*` |
| `settings.getAll()` | `Promise.all(ids.map((id) => persephone.settings.get(id)))` (ids are the board's own manifest ids) |
| `settings.get/onChange`, `set`, `openPage` | `settings.get(id)`, `settings.onChange(cb)` per `{id,value}`; `set` and `openPage` have no equivalent (the user edits on the Board Settings page; the board says so in text) |
| `document.info()` | `await getFilePath()` (basename for the title; `undefined` when not a `file:` document); language from `await host.getLanguage()` |
| `document.getText/setText/save` | `await host.getContent()`, `host.setContent(text)` (sync), `host.save()` |
| `document.onChange(cb)`, `onDirtyChange` | `host.onContentChange((content, language) => ...)` (not called for the board's own writes); dirty state has no equivalent (drop the marker; VS Code shows its own) |
| `fs.readText(path)` | `readFile(path)` (utf8 string, BOM kept, CRLF kept); missing file is `error.code === "ENOENT"`, a folder `EISDIR`, denial `permission-denied` |
| `fs.writeText` | `writeFile(path, text)` (creates parents) |
| `fs.stat`, `readDirectory`, `findFiles(glob)` | `listFolder(path, { recursive?, masks?, limit?, cursor? })` -> `{ entries: [{name,path,isDirectory,size,mtime}], nextCursor?, truncated }`; glob filtering is done in the board; no `stat` |
| `fs.watch(glob, cb, {base})` | `await watch(path, (batch) => ..., { recursive })` -> disposer; batch `{ changes: [{path,type}], rescan?, ended? }` |
| `fs.openInEditor(path)` | `openRawLink(absolutePath)` |
| `fs.info()` | none (use `getFileAccess(path)` -> `{read, write}`) |
| `execute.run(program, args, {onOutput})` | `execute(commandLine, { cwd?, env?, shell?, name? })` -> handle: `on("stdout"/"stderr", (chunk: Uint8Array) => ...)`, `on("exit", ({code, signal}) => ...)`, `on("error", ({message}) => ...)`, `getText()`, `kill()` |
| `execute.runNode(script, args, {root:"board"})` | `executeNode(script, args)` (script relative to the board folder) |
| `execute.info()`, `run.cancel()`, `done` result | none / `handle.kill()` / the board builds `{exitCode, durationMs, cancelled}` from `exit` |
| `network.fetch(url, {timeoutMs, signal})` | `await fetch(url, { timeout, signal })` -> a real `Response` (`ok`, `status`, `headers.get(name)`, `await json()/text()/blob()`); denial is a plain `Error` whose message starts `permission-denied: "network"`; no `.code` |
| `network.info().mode` | none (the board knows its own manifest) |
| page `fetch`, remote `<img src>` | blocked by CSP in both hosts; fetch bytes with `persephone.fetch` and show them through a `blob:` URL (`img-src` allows `blob:`) |
| `error.code` of `BridgeError` (`not-found`, `invalid-params`, ...) | per call: `ENOENT`/`EISDIR` (readFile), `not-found`/`not-directory`/`permission-denied`/`invalid-argument` (listFolder, watch, ...), none (page APIs, `fetch`) |

### Board 1: `hello-board` (`samples/workspace/.boards/hello-board/index.html`)

Current: `boardApi.version/features` meta line, `theme.onChange`, `state` counter and notes, `has("state")` guard
(`index.html:51-84`).
- [x] Link `board-base.css`; replace every `--vscode-*` (style block lines 8-23, swatches 41-43) with `--p-*`
  (`--p-bg`, `--p-accent`/`--p-accent-text`, `--p-accent-hover` for the focus swatch, `--p-border`, `--p-text-muted`,
  `--p-error`, `--p-panel` for inputs); swatches use inline `style="background: var(--p-...)"`.
- [x] Meta line: `"persephone " + persephone.version + " | view " + persephone.view + " | locale " + persephone.locale.code`.
- [x] Theme section: `persephone.onThemeChange((theme) => kind.textContent = theme.isDark ? "dark" : "light"; id = theme.id)`.
- [x] Counter and notes over `persephone.storage`; drop the "missing state" branch and `#missing`.
- [x] Manifest: `minBridgeVersion` `1.30.0`, `permissions: {}` stay; description "persisted counter and notes, theme".

### Board 2: `todo-board` (`.../todo-board/`)

Current: `document.info/getText/setText/save/onChange/onDirtyChange` (`index.html:47-134`), `fileMasks ["*.todo"]`.
- [x] Manifest: add `"editorKind": "content-host"`; `minBridgeVersion` `1.30.0`; `permissions: {}`.
- [x] Title from `basename(await persephone.getFilePath())` (guard `undefined`; keep "Todo").
- [x] Not-an-editor detection: `try { text = await persephone.host.getContent() } catch { show #notEditor }`
  (`host.getContent` rejects `persephone.host is available only for content-host boards` on a plain tab).
- [x] Parse with `text.split(/\r?\n/)` (raw text keeps CRLF, contract 2.2 delta 1); write back with `\n` joins.
- [x] `commit()` -> `persephone.host.setContent(serialize())` (synchronous, no `await`/`try`); `Save` -> `persephone.host.save()`.
- [x] `host.onContentChange((content) => { lines = parse(content); render(); })`; read once with `getContent()` first (do not
  rely on the first callback, US-040 concern 5).
- [x] Remove the dirty marker (`#dirty`, `onDirtyChange`); no `setModified`.
- [x] Styles: `--p-*`; `li.done span` uses `--p-text-muted`.

### Board 3: `fs-probe` (`.../fs-probe/`)

Current: `fs.info/findFiles/readText/writeText` against the workspace scope with `fileSystem: "full"` (`index.html:37-93`), a
junction `link-out` under `samples/workspace` (ignored in `.gitignore`: `samples/workspace/link-out`).
- [x] Rewrite as a probe of the persephone file API with `"permissions": { "fileSystem": "board" }`, `minBridgeVersion`
  `1.41.0` (it uses `trashFile`, paged `listFolder`, `getFileAccess`, `watch`).
- [x] Rows (call, observed, expected, pass/fail chip), all relative to the board folder:
  `getFileAccess('board-manifest.json')` -> `{read:true,write:true}`; `listFolder('.')` ok; `readFile('board-manifest.json')`
  ok; `readFile('missing.txt')` -> `ENOENT`; `readFile('.')` -> `EISDIR`; `readFile('../../hello.txt')` ->
  `permission-denied`; `readFile(<system file>)` -> `permission-denied` (`C:/Windows/win.ini` when the user agent says
  Windows, `/etc/hostname` otherwise); `writeFile('probe-write.tmp','x')` ok then `trashFile` ok;
  `writeFile('../probe-outside.txt','x')` -> `permission-denied`; `readFile('link-out/win.ini')` ->
  `permission-denied` (`ENOENT` shows "link not created, see the note"); `getFileAccess(<system file>)` -> `{read:false,write:false}`;
  `watch('.', ...)` receives a `created` batch after the probe writes and its disposer works.
- [x] A manual group (buttons, not part of the automatic run): `openFolderDialog` shows the picked path, `rememberFolder` shows the
  answer, then `listFolder(picked)` works; `openRawLink('<picked>/<file>')` opens it. US-045 runs this group.
- [x] Move the junction to `samples/workspace/.boards/fs-probe/link-out` (it is judged by the realpath of its target) and update
  `.gitignore` (`samples/workspace/.boards/fs-probe/link-out`, `.../fs-probe/probe-write.tmp`); the note text says so.
- [x] Styles: `--p-*`; chips with `--p-success` / `--p-error` borders.

### Board 4: `dev-tool-board` (`.../dev-tool-board/`)

Current: `execute.info/run/runNode/cancel`, `settings.getAll/onChange/openPage`, buttons Run script / Run failing / git /
Cancel / Clear / Settings (`index.html:59-202`), `scripts/ticker.js`.
- [x] Manifest: settings as D5; `permissions: { "execute": true }`; `minBridgeVersion` `1.30.0`.
- [x] Settings: `loadConfig()` = `Promise.all(["lines","delayMs","mode"].map(settings.get))` with `Number()` for the two numbers;
  `settings.onChange(({id,value}) => ...)`; remove the Settings button and `openPage` (the summary line says "Change these on the
  Board Settings page").
- [x] Remove `execute.info()` (platform/shell line): show `navigator.userAgent` platform or nothing.
- [x] Run script: `const handle = persephone.executeNode("scripts/ticker.js", args)`; failing: same with `--fail`; git:
  `persephone.execute("git --version", { name: "git version" })`.
- [x] A shared `runHandle(label, handle)`: `handle.on("stdout"/"stderr", (chunk) => addLines(decoder.decode(chunk, {stream:true}), cls))`;
  `on("exit", ({code, signal}) => result)` (state `finished`/`failed`/`cancelled` from a `cancelled` flag set by Cancel;
  duration measured with `performance.now()`); `on("error", ({message}) => ...)` shows the message (this is where
  `permission-denied: "execute" ...` and a missing node script appear); Cancel -> `handle.kill()`.
- [x] Output is untrusted: keep `textContent`. Keep the 2000-line cap.
- [x] No "needs execute permission" panel up front: when the grant is missing the first run shows the `error` event text.
- [x] Styles: `--p-*`; output block `--p-bg-dark` background.

### Board 5: `network-board` (`.../network-board/index.html`)

Current: `network.fetch/info`, `settings.getAll/openPage`, secret `githubToken`, remote avatar through `<img src>`, probe with a page
`fetch` row whose expectation depends on `mode` (`index.html:94-351`).
- [x] Manifest: settings keep only `repo`; `permissions: { "network": "internet" }`; `minBridgeVersion` `1.67.0` (the Clear button
  uses `var.delete`, bridge 1.67.0; contract 4.3).
- [x] Load: `persephone.fetch(base, { headers, signal, timeout: 15000 })`; `response.ok`, `await response.json()`;
  rate-limit footer from `response.headers.get("x-ratelimit-remaining" / "x-ratelimit-limit")`; `error.name === "AbortError"` on
  abort.
- [x] Token (D4): password input, Save (`var.set`), Clear (`var.delete`), status text, optional `var.show` button guarded
  by `typeof persephone.var.show === "function"`; reload data after a change.
- [x] Avatar: `persephone.fetch(avatarUrl)` (https only) -> `await response.blob()` -> `URL.createObjectURL`; revoke the previous URL;
  failure shows "image unavailable".
- [x] Probe rows: (1) `persephone.fetch api.github.com/zen` ok; (2) page `fetch` -> always `blocked (CSP connect-src)` (both hosts;
  keep the `securitypolicyviolation` capture); (3-5) `127.0.0.1:9`, `localhost:9`, `169.254.169.254` -> rejected with a plain `Error`
  whose message starts `permission-denied: "network"`. Remove `mode` and every `full` branch. The label text no longer says "host fetch".
- [x] Remove the Settings button; the text says "Change the repository on the Board Settings page".
- [x] Styles: `--p-*`; chips `--p-success`, `--p-error`.

### Board 6: Tasks board (`.boards/tasks-board/`)

Files: `board-manifest.json`, `index.html` (style block lines 6-141, markup 143-216), `app.js` (1057 lines), `tasks-model.js`
(677 lines, no host API; its only change is the comment at line 2).
- [x] Manifest: `"fileSystem": "board"`, `"editorKind": "content-host"`, `"standalone": true` (so the tab mode is a first-class mode
  in both hosts), `minBridgeVersion` `1.39.0` (`watch`), keep `fileMasks ["active-work.md"]`, `folderMasks ["doc"]`,
  `editorPriority 10`, `editorName`.
- [x] `index.html`: link `board-base.css`; replace all `--vscode-*` (lines 9-16 chip colours, 19-141): chip colours
  `--p-graph-node-default` (implementing, active), `--p-graph-node-special` (implemented), `--p-warning` (ready),
  `--p-warning` with a different border style or `--p-graph-node-selected` for planned, `--p-success` (done), `--p-text-muted`
  (abandoned), `--p-error` (unknown); selection `--p-tree-selection` with `--p-text`; hover `--p-hover`; borders `--p-border`;
  links `--p-link`; focus `--p-accent`; dialog `--p-panel` + `--p-border`, backdrop `--p-overlay`; progress bar `--p-accent`;
  blockquote/code blocks `--p-bg-dark`; menu `--p-panel`, `--p-selection-bg`/`--p-selection-text`. Remove the `#dashDirty`
  element (`index.html:208`).
- [x] `app.js` start-up (`:1017-1057`): `resolveDocFolder()` implementing D3 (getFilePath / saved `docFolder` / `getFileAccess` /
  select panel with `openFolderDialog` + `rememberFolder`); `view` persistence over `persephone.storage` (`loadView`/`saveViewSoon`,
  `:206`/`:229`: drop `api.has('state')`).
- [x] Scanning (`scanOnce` `:283`): replace `findFiles` with `listFolder(join(doc,'tasks'), { recursive: true, masks: ['README.md'] })` and
  `listFolder(join(doc,'epics'), { masks: ['*.md'] })`, following `nextCursor` until it is undefined (cursors are single use);
  `truncated` -> the existing banner; keep the entries' absolute `path` for reads and normalise `\` to `/` only for the model's
  relative paths (`M.isDocumentPath`); `readFile` with the existing 6-way pool; `not-found` -> the "No tasks folder found" message.
- [x] Details and links (`:51-62,69-98,574-587,736-742,788-800`): `openPath`/`openDocument` -> `persephone.openRawLink(absolutePath)`;
  the "Open in new tab" button shows when `typeof persephone.openRawLink === "function"`; relative markdown links resolve against
  the document's folder with a small `joinPath(dir, rel)` that keeps the platform separator; error text helper `errorText`
  keeps working (`.code` is `ENOENT`, `permission-denied`, ...).
- [x] Live update (`:1048`): `persephone.watch(docFolder, (batch) => { if (batch.ended) show liveNote; else if relevant scan() },
  { recursive: true })`; relevant = a changed path ending `README.md` under `tasks` or `.md` under `epics`; keep the disposer.
- [x] Dashboard tab (`:960-986`): `host.getContent()` in a `try` (no dashboard text when it rejects), `host.onContentChange`
  re-renders; no dirty marker; hint text unchanged.
- [x] Tab mode: no hosted file, so the folder comes from the saved pick (the select panel on first run); the dashboard tab is
  disabled with its existing explanation.
- [x] Optional model exposure is NOT part of this task (Open question 8).

## Implementation plan (ordered checklist)

### Phase 0: preflight

- [x] 0.1 Confirm US-040, US-041, US-042 and US-043 are implemented in the tree (`git status`/`git log`); if US-042 or US-043 is not,
  do Phases 1-4 first (boards need `execute`/`fetch` to be verified in the test instance only at the end) and Phase 5 last.
- [ ] 0.2 Baseline: `npm run typecheck`, `npm run lint`, `npm test` (record failures that exist before this task).
- [x] 0.3 Read `src/webview/persephone/composePersephone.ts` `FRAGMENTS` and `src/bridge/persephone*.ts` as landed; if a name in this
  document differs, adapt names, not structure.

### Phase 1: shared assets and guards

- [x] 1.1 `templates/_shared/board-base.css`: byte copy of `C:\projects\persephone\assets\board-base.css`; note the Persephone commit
  in this task's Notes.
- [x] 1.2 `src/agent/boardTemplates.ts`: `export const SHARED_FILES = ['board-base.css'] as const;` and the shared directory name;
  `src/agent/vscode/boardCreator.ts` (reads at `:67-71`, writes at `:76`) also reads `templates/_shared/<file>` and writes it
  unrendered (no token substitution on the CSS).
- [x] 1.3 New test `src/test/board/portableBoards.test.ts` (see Tests): the portability guard over samples, Tasks board and
  templates; the `board-base.css` copies equal the master.

### Phase 2: sample boards (one commit-sized step each; typecheck/test after each)

- [x] 2.1 Board 1 `hello-board`.
- [x] 2.2 Board 2 `todo-board`.
- [x] 2.3 Board 3 `fs-probe` (+ `.gitignore`).
- [x] 2.4 Board 4 `dev-tool-board` (`scripts/ticker.js` unchanged unless the stdin/arg handling needs it).
- [x] 2.5 Board 5 `network-board`.
- [x] 2.6 Copy `board-base.css` into each board folder; every `index.html` links it first: `<link rel="stylesheet" href="board-base.css">`
  (relative URL).
- [x] 2.7 Update `src/test/board/sampleBoards.test.ts` (`EXPECTED_ISSUE_FIELDS` becomes empty; no `has("settings")` assertions; assert
  `minBridgeVersion` per board, `editorKind` of `todo-board`, enum settings of `dev-tool-board`, no `githubToken`) and
  `sampleBoard.test.ts`.

### Phase 3: Tasks board

- [x] 3.1 Manifest, `index.html` styles, `app.js` per Board 6 (each bullet is one edit; keep the source guard: no `innerHTML`,
  `eval`, `new Function`).
- [x] 3.2 `.boards/tasks-board/board-base.css` copy; link it.
- [x] 3.3 `src/test/board/tasksBoardModel.test.ts:353-367` (manifest: `fileSystem === 'board'`, `editorKind === 'content-host'`,
  `minBridgeVersion === '1.39.0'`, `standalone === true`; rename the title: no "interim") and `:381` colour guard (only `--p-*`
  colours; `board-base.css` exempt; no `--vscode-`).
- [x] 3.4 Add model tests only if `tasks-model.js` changes (it should not, apart from the header comment).

### Phase 4: templates and `boards.create`

- [x] 4.1 `templates/basic`: `app.js` uses `persephone.storage` for the counter and `getTheme()/onThemeChange` for the theme line;
  `index.html` links `board-base.css`, `--p-*` styles, no `#missing`. Manifest: `permissions: {}`, `minBridgeVersion: "1.30.0"`,
  `author: "local"` unchanged.
- [x] 4.2 `templates/editor`: content-host: manifest adds `"editorKind": "content-host"`; `app.js` is `getContent`/`setContent`/
  `onContentChange`/`save` (a textarea; guard the board's own echo as Persephone does not call it for own writes); `#nodoc` shown
  when `getContent()` rejects; no dirty badge (VS Code shows it).
- [x] 4.3 `templates/view`: `persephone.storage` for the checklist (it stored a JSON text under `items`; keep the key and shape).
- [x] 4.4 `src/agent/boardTemplates.ts:16,21`: summaries mention `persephone.storage` / `persephone.host`; `TEMPLATES[...].files` unchanged
  (the CSS is written through `SHARED_FILES`); `src/agent/nodes/boardsNode.ts:142-143` text ("Writes board-manifest.json,
  index.html, app.js, board-base.css"; `boards.templates` lists `files` including the shared one) and `:381` caution text
  ("three files" -> four).
- [x] 4.5 `src/test/agent/boardTemplates.test.ts`: the directory check allows `_shared`; no `--vscode-`; every html uses `var(--p-`
  and links `board-base.css`; no `boardApi`; manifests parse with no issues and `minBridgeVersion >= 1.30.0`.
- [ ] 4.6 Run `boards.create` for each template in the test instance (agent path) and open it: no `errors`.

### Phase 5: remove `boardApi`

Order: tests that import the removed modules are deleted or rewritten in the same step as the module, so `npm run typecheck`
passes after each step. Before deleting any module run `grep -rn "<module name>" src` and delete only when no non-test importer
remains.

- [x] 5.1 Webview: delete `src/webview/boardApi.ts`; move `ThemeSource` out first (it is imported by `themeWatcher.ts:2`): delete
  `src/webview/themeWatcher.ts` if nothing else imports it (the persephone theme code uses `src/webview/persephone/themeDom.ts`),
  else inline the type. `src/webview/bootstrap.ts`: remove `installBridge`, `readMeta('board-boot')`, the `BootContext` import and
  `createBodyThemeSource`; `announcePage(client)` sends `hello` without comparison; `main()` becomes debug -> pageState/meta -> anchors ->
  client -> `announcePage` -> `installPersephone`. `src/webview/acquireGuard.ts:13`: new message.
- [x] 5.2 Boot meta: `src/bridge/bootContext.ts`: delete `buildBootMeta`, `featuresForHost`, `boardFeatures`; keep `themeKindName`
  (consider renaming the file to `themeKindName.ts`, one function); `src/extension.ts:96` `headFragments` returns only
  `[await persephoneBoot(entry)]`; drop the three imports (`:23`).
- [x] 5.3 Protocol: `src/bridge/protocol.ts`: delete `BRIDGE_API_VERSION`, `BOARD_FEATURES`, `BoardFeature`, `BASE_FEATURES`,
  `isBoardFeature`, `BootContext`, `DOCUMENT_*_EVENT`, `FS_CHANGE_EVENT`, `EXECUTE_*_EVENT`, and the `BoardApi` interface block
  (`:205-585`: `BoardApi`, `BoardTheme`, `BoardState`, `BoardSettings`, `BoardDocument`, `BoardFs`, `BoardExecute`, `BoardNetwork`
  and their option/result types). Keep `BRIDGE_CHANNEL`, `BRIDGE_PROTOCOL_VERSION`, `PERSEPHONE_METHODS`, the persephone
  events and types, `PathWatchBatch`, `JsonValue`, `BridgeError*`, `BridgeFailure`, `isRequest/isResponse/isEvent`, `ThemeKind`,
  `THEME_KINDS`, `isThemeKind` (used by `persephoneBoot.ts:5`), `SETTINGS_CHANGE_EVENT`, `MAX_FILE_BYTES`, `NO_TIMEOUT_MS`. Update the
  header comment ("the API reference is this file's JSDoc" is no longer true; point to `doc/persephone-subset.md`).
- [x] 5.4 Methods: `src/bridge/bridgeMethods.ts`: `hello` returns `{}`; remove `features`, `settingsPage` and the unused imports from
  `BridgeServices` (and `themeKind` stays); delete `documentMethods.ts`, `settingsMethods.ts`, `fsMethods.ts`; `executeMethods.ts` and
  `networkMethods.ts` after US-042 has landed (their persephone replacements are `persephoneExecuteMethods.ts` and the fetch methods).
- [x] 5.5 Host wiring `src/host/boardBridgeAttach.ts`: remove `BoardFs`/`fsPort`/`ensureFs`, `settingsPort`, `createSettingsMethods`,
  `createFsMethods`, `createExecuteMethods`/`executePort`/`ExecuteSession`, `createNetworkMethods`/`networkPort`,
  `createDocumentMethods`, `panelServices.features`, the `fsRoots`/`fsWatchDebounceMs`/`documentDebounceMs`
  options that only served them, and `boardFs?.dropWatches()`/`boardFs?.dispose()` in `hooks`/`fsDisposable`. Keep `fileMethods`,
  `openMethods`, the persephone settings/vars/notify/host methods, `onPageStart` (watch hub, cursors, jobs, fetch), visibility.
  The editor branch creates `BoardDocumentSync` only `if (contentHost)`; a simple editor board gets
  `createPersephoneHostMethods({ contentHost: undefined, ... })` and no sync (US-040 note 9). Keep the `settings.change`
  subscription.
- [x] 5.6 `src/bridge/boardDocumentSync.ts`: drop `document.info`'s path/`folders` option (`documentBoardPath`, the `fs/workspacePath`
  import at `:4,169`), `DOCUMENT_CHANGE_EVENT`/`DOCUMENT_DIRTY_EVENT` posts (`:210,231`), and the dirty tracking that only fed them;
  keep `readContent`, `setText`, `save`, `onContent`, echo tracking (`documentEchoTracker.ts`) and `documentText.ts`. Its constructor
  options shrink to `debounceMs`, `onContent`, `log`.
- [x] 5.7 Settings services: `BoardSettingsService.set(entry, id, value, origin)` is still used by the Board Settings page; keep it. Remove
  only what `settingsMethods.ts` alone used (check `readStored`, `get`, `getAll` importers).
- [x] 5.8 Legacy fs layer: delete `src/fs/boardFs.ts` and `src/fs/fsWatchRegistry.ts`; trim `src/fs/fsLimits.ts` to the constants still
  imported (`FIND_TIMEOUT_MS`, `MAX_FIND_PATTERN_LENGTH` in `workspaceNode.ts:7`, plus `boardPaths.ts` imports); keep
  `boardPaths.ts`, `pathGuard.ts`, `workspaceRoots.ts`, `workspacePath.ts` (only `documentBoardPath` still used: `targetResolver.ts:8`),
  `textCodec.ts`, `fsErrors.ts`, `watchBatcher.ts`. Re-check each with the grep rule above.
- [x] 5.9 Legacy process layer (after US-042): delete `src/execute/executeSession.ts`, `executeRequest.ts`, `executePaths.ts`,
  `streamCapture.ts`, `executeLimits.ts` entries used only by them, and `EXECUTE_*` types; keep `processRunner.ts`, `processRegistry.ts`,
  `childEnv.ts`, `killPlan.ts`, `commandLog.ts`, `jobSession.ts` and everything US-042 added. Legacy network: `FetchSession.fetch`
  (text mode) and `FetchResult` text decoding are deleted only if `fetchBinary` no longer shares them; keep the runner, policy,
  request parser and address checks.
- [x] 5.10 Debug text: `src/debug/livePage.ts:122` prefix `boardApi ` becomes `persephone ` (keep `<method>: <code>: <message>`), plus the
  matching expectations in tests (below). `src/agent/nodes/pagesNode.ts:139` summary ("failed bridge calls"), `boardsNode.ts:454`
  ("`persephone.host` is unavailable then").
- [x] 5.11 `package.json`, `esbuild` config or `src/webview/tsconfig.json`: no entry names `boardApi`; nothing to change expected (verify).
- [x] 5.12 Final check: `grep -rniE "boardApi|board-boot|BoardFeature|featuresForHost|buildBootMeta|has\(['\"]" src templates samples .boards test-fixtures README.md CLAUDE.md doc/roadmap.md`
  returns only historical mentions in `doc/tasks/*`, `doc/epics/*`, `doc/research/*` (history is not rewritten).

### Phase 6: guides, README, CLAUDE.md, roadmap

- [x] 6.1 `src/agent/guides/guidePages.ts`: rewrite `BOARDS` (`:125-200`) and add `BOARDS_API`; content outline below. Update
  `OVERVIEW` if it lists guide keys, and the recipe at `:105` ("`boardApi`" becomes "the persephone API"), the debug-loop line `:185`
  ("failed `boardApi` calls" -> "failed bridge calls").
- [x] 6.2 `src/test/agent/guides.test.ts:90-95`: new required words (`persephone.storage`, `persephone.version`, `--p-*`,
  `minBridgeVersion`, `board-base.css`, `absent`, `persephone.fetch`, `editorKind`), no `boardApi.has`, no `--vscode-`; add `boards-api` to the key list at `:40`; every path
  in `boards` and `boards-api` resolves (existing loop at `:79-88`).
- [x] 6.3 README.md: rewrite lines 8-22 (intro: boards run in Persephone unchanged; drop "not a port"), 24-70 (first board: the persephone
  table below instead of the `boardApi` table; `--p-*` instead of `--vscode-*`), 73-97 (editors: content-host, `getFilePath`), 98-116
  (views), 117-149 (permissions: the four flags, prompt wording), 150-206 (settings: types, `persephone.settings`, `persephone.var`),
  207-228 (Files), 229-258 (Running programs), 259-304 (Network), 305-336 (Dev-tool boards), 337-343 ("Move to Persephone: copy the board
  folder, trust it; the subset and its limits"), 376-384 (agent board workflow: replace the `boardApi` mention). Keep headings stable
  where the anchors are linked (`grep -n "README.md#" -r .`).
- [x] 6.4 CLAUDE.md: line 129-130 ("use the VS Code theme CSS variables (`--vscode-*`) in webviews" -> "boards use the Persephone `--p-*`
  variables (see `doc/persephone-subset.md` section 5); webview-internal pages such as the Board Settings page keep `--vscode-*`;
  never hardcode colours in either"); intro lines 8-12 ("VS Code boards, not Persephone-compatible" -> "boards run in Persephone unchanged;
  `window.persephone` is a strict subset of Persephone's board API, see EPIC-008"); add one design rule: "Board API = Persephone's names
  and signatures. Never add a board-facing member Persephone does not have; absent members are `undefined`."
- [x] 6.5 `doc/roadmap.md`: Phase 7 text (`:164-168`) from "Planned" to the state at completion; architecture table row "Board bridge" (`:50`)
  mentions `window.persephone`; remove the remaining "own `boardApi`" wording that is not marked superseded (`:105` is already marked).
  Do not edit `doc/active-work.md` or `doc/epics/EPIC-008.md` from this task document's authoring step; the completion step does.
- [x] 6.6 `doc/persephone-subset.md`: change the header line "US-044 turns it into agent guides" to past tense and link the guide pages;
  add the measurements/decisions this task makes (none expected).

### Phase 7: verification (main session, in the isolated test instance, `doc/dev-instance.md`)

- [ ] 7.1 `npm run typecheck && npm run lint && npm test`.
- [ ] 7.2 Open all six boards (the three file-bound ones with their files); `boards.pages["pN"].errors` is empty and `console` has no
  warnings except documented ones; screenshots of dark and light themes for each board (layout, `--p-*` colours, no
  `--vscode-*`).
- [ ] 7.3 Run each board's checks from the list below; fix findings (bugs and visual defects are fixed by the main session).
- [ ] 7.4 Hand over to US-045.

## Removal inventory (file -> action; what stays)

| File | Action |
|---|---|
| `src/webview/boardApi.ts` | delete |
| `src/webview/themeWatcher.ts` | delete if unused after 5.1, else keep with a local type |
| `src/webview/bootstrap.ts` | edit: no boardApi; keeps debug, pageState/meta, anchor fix, `announcePage` (`hello`), `installPersephone` |
| `src/webview/acquireGuard.ts` | edit message |
| `src/webview/themeKind.ts` | stays (used by `persephone/installPersephone.ts:7`, `themeDom.ts:14`) |
| `src/bridge/protocol.ts` | edit: remove the `boardApi` contract (list in 5.3); stays the shared envelope and persephone types |
| `src/bridge/bootContext.ts` | keep `themeKindName` only (or move it) |
| `src/bridge/bridgeMethods.ts` | edit: `hello` -> `{}`, `state.*` stay, `BridgeServices` loses `features`/`settingsPage` |
| `src/bridge/documentMethods.ts`, `settingsMethods.ts`, `fsMethods.ts` | delete |
| `src/bridge/executeMethods.ts`, `networkMethods.ts` | delete after US-042 |
| `src/bridge/boardDocumentSync.ts` | edit (5.6); stays for content hosts |
| `src/bridge/boardStateStore.ts`, `jsonLimits.ts`, `appMethods.ts`, `varsMethods.ts`, `persephone*.ts`, `hostedFile.ts`, `documentEchoTracker.ts`, `documentText.ts` | stay |
| `src/host/boardBridgeAttach.ts` | edit (5.5) |
| `src/host/boardPanelHooks.ts`, `boardHtml.ts`, `persephoneBootFragment.ts` | stay (check `BoardPanelHooks.headFragments` doc comment) |
| `src/extension.ts` | edit (`:23`, `:86`, `:96`) |
| `src/fs/boardFs.ts`, `fsWatchRegistry.ts` | delete; `fsLimits.ts` trimmed; the rest of `src/fs/` stays |
| `src/execute/executeSession.ts`, `executeRequest.ts`, `executePaths.ts`, `streamCapture.ts` | delete after US-042 (grep first) |
| `src/network/*` | keep (runner, policy, parser); drop the text-mode path only if unshared (5.9) |
| `src/debug/livePage.ts`, `src/agent/nodes/pagesNode.ts`, `boardsNode.ts` | text edits |
| `test-fixtures/boards/{api,state,perm,exec,fs,net-full,net-internet,debug}` | rewrite onto `persephone` where a kept test still uses them (`debug`, `perm` are used by `boardsNode.integration.test.ts` and `debugChannel.integration.test.ts`), delete the rest with their tests; `persephone-*` fixtures stay |
| `.boards/tasks-board/ui.log` | untracked leftover with `boardApi` lines; not a source, do not commit |

## Tests

**Delete** (they only cover `boardApi` or the legacy layer): `src/test/webview/boardApi.test.ts`;
`src/test/bridge/{documentMethods,fsMethods,settingsMethods}.test.ts` (and `executeMethods`, `networkMethods` after US-042);
`src/test/fsworkspace/boardFs.integration.test.ts`; `src/test/host/boardFs.host.integration.test.ts`; the legacy parts of
`src/test/host/boardExec.host.integration.test.ts` / `boardNetwork.host.integration.test.ts` and
`src/test/execute/execute.integration.test.ts` (rewrite onto `persephone.execute/fetch` fixtures unless US-042 already added equals;
do not lose process-kill and network-policy coverage: those modules stay); tests of deleted modules in `src/test/execute/`
(`executeRequest`, `executePaths`, `executeSession`, `streamCapture` as present) and `src/test/fs/` (`fsWatchRegistry` if it exists).

**Rewrite/adapt**:
- `src/test/bridge/boardBridge.test.ts:59-63,181-190` (`hello` returns `{}`; drop the features callback test);
  `boardBridge.integration.test.ts:103-115` (shape test checks `window.persephone` and that `window.boardApi` is `undefined`; keep the
  `acquireVsCodeApi` guard check with the new message);
- `src/test/bridge/bootContext.test.ts` (keep `themeKindName`; drop meta/features/`parseBootContext`);
  `protocol.test.ts` (`:4,24-27,38,46,64` drop `BOARD_FEATURES`, `isBoardFeature`, deleted-file `vscode` checks; keep the envelope and
  persephone-prefix tests);
- `src/test/bridge/boardDocumentSync.integration.test.ts:11,291-302` (no `hello` features; document methods only for content hosts);
  `src/test/agent/boardsNode.integration.test.ts:17,97`, `src/test/bridge/persephone{Core,Editor,Files}.integration.test.ts`,
  `src/test/debug/debugChannel.integration.test.ts:10,125,136`, `pageCommands.integration.test.ts:9` (replace `buildBootMeta` with the
  persephone boot fragment only; `persephoneCore.integration.test.ts:108-124`: `boardApi` is `undefined`);
- debug text: `src/test/agent/pagesNode.test.ts:94-95`, `src/test/debug/pageRegistry.test.ts:108-109`, `debugChannel.integration.test.ts:125`;
- `src/test/webview/acquireGuard.test.ts` (message);
- `src/test/board/sampleBoards.test.ts`, `sampleBoard.test.ts`, `tasksBoardModel.test.ts`, `src/test/agent/boardTemplates.test.ts`,
  `src/test/agent/guides.test.ts` (as in Phases 2-4 and 6).

**Add**:
- `src/test/board/portableBoards.test.ts`: for every folder under `samples/workspace/.boards`, `.boards` and `templates/*` and `_shared`:
  (1) no `boardApi`, no `--vscode-`, no `acquireVsCodeApi`, `localStorage`, `sessionStorage`, `new Worker`, `<iframe`, `alert(`, `confirm(`,
  `prompt(`, `eval(`, `new Function`, no `https?://` in `src=`/`href=`/`url(`; (2) no hex/`rgb()` colour outside `board-base.css`;
  (3) a scan of `persephone.<member>` accesses: every member is in the supported set (derived from the `FRAGMENTS`/contract list) or is
  on the absent list **and** used with `?.`; (4) a table member -> minimum bridge version (contract 4.3: `var.delete`/`var.keys` 1.67.0,
  `page.visible` 1.40.0, `trashFile` 1.41.0, `watch` 1.39.0, `listFolder` paging / `rememberFolder` / `rememberFile` / `getFileAccess` /
  `openFolderDialog` 1.38.0, `locale`/`i18n` 1.36.0, `pageState` 1.34.0, `settings` 1.13.0, `clipboard` 1.12.0, floor 1.30.0) and the board's
  `minBridgeVersion` is at least the maximum of the members it uses; (5) every `board-base.css` copy equals `templates/_shared/board-base.css`
  after LF normalisation; (6) every board's manifest parses with no issues and `boardManifestCompatibility(...)` is compatible.
- `src/test/board/tasksBoardPaths.test.ts` only if the join/normalise helpers are extracted to `tasks-model.js` (preferred: put
  `joinPath`, `toRelative` there with Node unit tests, no DOM).
- A bridge integration test that a `hello` after a page reload still kills the old page's watches and jobs (the page-start signal survives
  the `boardApi` removal): extend `persephoneFiles.integration.test.ts` (watch) and the US-042 exec test (job).

## Guide content (outline for `guides["boards"]` and `guides["boards-api"]`)

`boards` (entry): what a board is and that it runs unchanged in Persephone (`window.persephone` is a strict subset of Persephone's board
API; Persephone-only manifest keys and members are parsed and ignored with a warning or are absent); where boards live; manifest fields
(unchanged from `guidePages.ts:140-154`, plus `editorKind`, `standalone`, `languages`, `minBridgeVersion` rule 1.30.0 and the 1.67.0
pin); permissions and trust; templates and `boards.create` (now four files); the debug loop (unchanged); **portability rules**:
- relative URLs only (`href="board-base.css"`, `src="app.js"`); no `<base>` changes; no remote scripts, styles, fonts, images or
  `connect` targets (CSP is no looser than Persephone's in either host): load remote data with `persephone.fetch`, show remote images
  through `blob:` URLs, vendor libraries into the folder;
- no Web Workers (file workers are cross-origin in a webview, `blob:` workers are blocked in Persephone: use `executeNode` or chunked
  `requestIdleCallback`); no nested frames (`frame-src` is absent here, and no shim is injected into a frame);
- no `window.alert/confirm/prompt` (VS Code webviews have no modal; build an in-page dialog); `Ctrl+S` is VS Code's;
- style only with `--p-*` colours and `--p-space-*`/`--p-radius-*`/`--p-font-*` metrics (never `--vscode-*`, never hex), link
  `board-base.css` first; JS-coloured canvases read `getTheme()` and repaint on `onThemeChange`; do not cache `theme.vars`;
- never rely on `persephone` being frozen; feature-detect absent members with `?.`; set `minBridgeVersion` to the highest version of
  the members used (table in the guide); any board that needs a Persephone-only feature must say so in its description;
- persist on change (no `setModified`/`onSaveRequest`; a board never knows about unsaved state of its own);
- a content-host board reads `host.getContent()` once and registers `onContentChange` (the first call is synthetic, own writes do not echo).

`boards-api`: the member table (signature, gate, errors) by group (core, storage/pageState, settings/var, notify/clipboard, theme, editor
(`getFilePath`, `host`, `page`), files, opening, execute, fetch, aiVision) with the Persephone `.code` forms; the **absent list** (contract
section 3, verbatim); **VS Code differences and limits** (one bullet per difference, grouped):
- core: `notify` flood cap 20 per 10 s per page, `persistent` ignored, `success` is info; `var` over the OS secret store, 1 MiB per
  namespace, 60 s timeout, no `var.show`; language pack 1 MiB total; `locale.code` from VS Code's UI language; `pageState` is the webview
  state (lives until the tab is closed, not shared with frames); `getTheme().id` is VS Code's theme name; `--p-font-family` is not
  defined; theme tokens are Persephone's values; nested frames carry no shim;
- editor: raw document text (CRLF kept), `setContent` writes with the document's EOL (mixed endings collapse; the local `getContent()` is
  your string until the next host event), 8 Mi characters cap, `getFilePath()` is `undefined` for non-`file:` documents (content-host
  boards still work), `save()` failures are logged not reported, `page.visible` means "on screen" in VS Code;
- files: 64 MiB per file, Node `fs` semantics and errno codes, `.git` is the only protected write target, watch batches merge per path
  (`deleted`+`created` become `changed`) and a `rescan` flag marks overflow, 64 watches, remembered grants capped at 200 per board place,
  `openRawLink` ignores `editor`/`reuseKey`/`inPlace`/`highlightText`, `http(s)` without `openExternal` opens VS Code's Simple Browser,
  `mailto` and other schemes need `openExternal`, `<a href>` clicks are routed once (state the measured result of US-041 M1),
  `openContent` maps `md-view` to the Markdown preview and everything else to a text document, never rejects for an unknown editor;
- execute: 8 jobs per panel, 32 total, 64 MiB per stream in buffered mode, jobs die on reload/close/revoke, no `setBoardBusy`,
  `executeNode` runs on VS Code's Node (`process.versions.node`; a board needing `node:sqlite` is Persephone-first), a restricted
  workspace gets no `execute`, empty command is an `error` event;
- fetch: method whitelist (`GET HEAD POST PUT PATCH DELETE OPTIONS`), refused headers (`host`, `content-length`, `cookie`, `origin`,
  `accept-encoding`, `sec-*`), no credentials in URLs, request body <= 1 MiB, response <= 16 MiB, `maxRedirects` <= 5, `timeout` <= 120 s
  total, default `User-Agent` `PersephoneBoards/<version>`, `Authorization` dropped across origins, `set-cookie` never visible, 6 concurrent
  per panel, `tor`/`proxy`/`rejectUnauthorized:false` rejected with `TypeError`, `response.url` is `""`;
- aiVision: a board model is mounted at `boards.pages["pN"].app`; expose data as properties and nodes (a method is confirmed on every
  call, there is no remote read-only flag), shape caps 256 KiB / 2000 nodes / depth 16 / 1 MiB answers, `notify` 5 per minute per page and
  pull-only (`console({kinds:["app"]})`), `createElements` highlights use ai-vision's own colours.
The page ends with the mapping table "old name -> persephone" only as a "migrating a pre-EPIC-008 board" note (boardApi never shipped, so
one short paragraph).

## Cross-host check list for US-045 (what to run in Persephone)

Setup: Persephone with bridge >= 1.67.0 (`persephone.version`); copy each board folder **unchanged** (including `board-base.css`) into a
Persephone-visible location (a board folder opened through Persephone's normal open + trust flow); trust it and accept the prompt. Run the
same steps in the VS Code test instance first; expected results are identical unless a row says otherwise.

| Board | Steps | Expected (both hosts) | Known differences |
|---|---|---|---|
| all | open; switch dark <-> light (and a high-contrast theme in VS Code) | colours follow the theme live, no hardcoded colours, no console errors; `persephone.version` printed by hello-board is `1.67.0` or higher | VS Code shows theme name as `theme.id`; font is the board-base monospace in both |
| hello-board | click Increment 3 times, type notes, close and reopen the board | counter and notes restored | none |
| todo-board | open `shopping.todo` with the board (VS Code: "Open With... > Persephone Board"; Persephone: open the file, choose the board) | list renders; tick an item, add, remove; the text file changes; undo in the host restores; `Save` saves | dirty marker is the host's; VS Code collapses mixed line endings |
| todo-board | open the board plain (no file) | "open a .todo file" message, no error | none |
| fs-probe | open; read all rows | every row `pass`; `writeFile('probe-write.tmp')` then trash; `permission-denied` for outside paths; `link-out` row passes when the junction exists | `.git`-segment writes are refused here and allowed in Persephone (not probed) |
| fs-probe | manual group: pick a folder, `rememberFolder`, list it, `openRawLink` a file in it, reload the board, list it again | picks work, the prompt appears once, the remembered folder survives reload | prompt text and dialog look are the host's |
| dev-tool-board | Run script; Run failing script (exit code 3, state `failed`); Cancel mid-run; Run git; change settings on the Board Settings page and run again | output streams line by line, exit code and duration shown, Cancel stops it, settings applied on the next run (enum dropdowns) | `executeNode` runtime (Node versions differ); cmd quoting of `git --version` |
| dev-tool-board | revoke `execute` (VS Code: Reset Board Permissions) and run | the `error` text `permission-denied: "execute" ...` shown, no throw | none |
| network-board | open; repo card loads (`microsoft/vscode`); change `repo` on the settings page; enter a fake token, Save, reload, Clear | card, facts, avatar (through a blob URL), rate-limit footer; token survives reload and is gone after Clear; never visible after reload | `var.show` button appears only in Persephone; secret store differs |
| network-board | Run probe | row 1 ok, row 2 `blocked (CSP connect-src)`, rows 3-5 `permission-denied` | none expected |
| Tasks board | open `doc/active-work.md` with the board; select the doc folder when asked; check grid, filters, details dialog, markdown links, Dashboard tab; edit a task file and watch the grid refresh; reload the board | no second prompt after reload; grid matches the files; "Open in new tab" opens the document | first-run pick in both hosts; VS Code's dashboard text follows unsaved edits |
| Tasks board | open as a plain tab | select-folder panel, then the grid; Dashboard tab disabled with its explanation | none |
| templates | `boards.create` each template (VS Code), copy the result into Persephone | each opens and works | none |

If a row fails only in Persephone, the board or the subset is wrong, not Persephone: record it as a defect of this epic.

## Concerns / Open questions

1. **Tasks board access: `"board"` + pick (recommended) or `"full"`.** The pick costs one dialog on first use but the trust prompt
   stays honest and the repo is never writable. Say if you prefer `"full"` for zero friction (then D3's flow is deleted and the manifest
   is `"fileSystem": "full"`).
2. **Vendoring `board-base.css` (D1).** Gains the exact Persephone look and the `.p-*` chrome layer; costs seven 276-line copies, a
   monospace font in VS Code, hex fallbacks in the one file exempt from the colour guard, and a drift test. Alternative: no vendored CSS,
   each board writes its own `--p-*` rules (smaller, less Persephone-like). Recommended: vendor.
3. **`network-board` `minBridgeVersion` 1.67.0** because Clear uses `var.delete` (the sample then needs Persephone >= 1.67.0). Alternative:
   Clear calls `var.set(name, "")` and the board declares 1.30.0. Recommended: keep `var.delete`; the pin is 1.67.0 anyway.
4. **Persephone moved.** Its guide already describes bridge 1.68.0 (`bridge-versions.md:9`), the contract pins 1.67.0 (decision 1). Nothing here
   depends on 1.68.0 (tree-provider watch); the pin stays until its review (contract section 1).
5. **Chip colours in the Tasks board** lose the VS Code chart palette and use `--p-graph-*`, `--p-warning`, `--p-success`
   (the closest `--p-*` meanings). A visual change; judged by the main session on the screenshots.
6. **Conditional deletions** (Phase 5.4, 5.9, tests) depend on how US-042 landed (it adds `JobSession` and fetch methods and leaves
   `ExecuteSession` unmodified, US-042 plan lines 142-143). Every deletion is gated by a grep for non-test importers. If US-042 is not
   merged when this task starts, Phase 5 waits.
7. **`hello` kept as an RPC** with an empty answer rather than renamed (US-039 concern 9). A rename to `persephone.pageStart` is cleaner
   but touches the debug tests for no behaviour; left as is.
8. **Tasks board exposing `persephone.aiVision`** (US-043 line 29). Recommended: not in this task (it needs a model design and its own
   verification); the epic exit item "a board exposing aiVision is driven by the agent" is covered by US-043's fixture. If you want it, add a
   follow-up task (US-046) with a read-only model: `summary`, `counts`, `view` properties and an `items` node.
9. **Dirty marker and `setModified` gone from todo-board and the editor template.** VS Code owns dirty state for content-host boards;
   Persephone shows its own. No board-side marker in either host.
10. **Settings page and tree text still say `secret`/`options`?** `src/settingsPage/*` was updated in US-038; this task only greps for stray
    wording (`grep -rn "secret" src/settingsPage src/views`) and fixes text, not behaviour.
11. **Docs scope.** The old research doc (`doc/research/persephone-compat.md`) and completed task documents keep their `boardApi` text as history.

## Acceptance criteria

- [ ] `window.persephone` is the only board API: `grep -rniE "boardApi|board-boot|BoardFeature|featuresForHost|buildBootMeta"` over `src`,
      `templates`, `samples`, `.boards`, `test-fixtures`, `README.md`, `CLAUDE.md` finds nothing; a board page has no `window.boardApi`.
- [ ] `hello` still reaches the host once per page load and kills the previous page's watchers and jobs; `state.*` and `settings.change`
      still work for `persephone.storage` / `persephone.settings`; the debug channel is untouched.
- [ ] Six boards migrated as specified: no `--vscode-*`, no `boardApi`, no remote resources, each manifest compatible with the right
      `minBridgeVersion` (hello 1.30.0, todo 1.30.0, fs-probe 1.41.0, dev-tool 1.30.0, network 1.67.0, Tasks 1.39.0), `editorKind: "content-host"` for
      `todo-board` and the Tasks board, enum settings for `dev-tool-board`, no secret setting in `network-board`, the Tasks board reads
      `<repo>/doc` after one folder pick and never needs `"full"`.
- [ ] Templates and `boards.create` write boards that use `persephone`, `--p-*` and a copy of `board-base.css`; the editor template is
      content-host.
- [ ] `src/webview/boardApi.ts` and the legacy wire methods, events, boot meta, feature detection, `BoardFs` layer and legacy process/network
      session classes are deleted as listed (modules still imported elsewhere stay); the deleted tests are gone and no coverage of the
      remaining modules (watch hub, jobs, fetch policy, path guard) is lost.
- [ ] Agent guides (`boards`, `boards-api`), README, CLAUDE.md and `doc/roadmap.md` describe the persephone subset, the absent list, the VS Code
      differences, and the portability rules; CLAUDE.md's design rule says boards use `--p-*` and internal pages `--vscode-*`.
- [ ] `src/test/board/portableBoards.test.ts` passes and enforces the portability, `--p-*`, version and `board-base.css` drift rules.
- [ ] In the isolated test instance every board opens without errors in dark and light themes and its checks from the list pass;
      screenshots reviewed by the main session.
- [ ] The cross-host check list above is complete and handed to US-045.
- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass; the dashboard and EPIC-008 task row are updated at completion (user-initiated).

## Notes

### 2026-11-28
- Document written from a source read (this repo at the working-tree state of 2026-11-28 with US-040 to US-042 partly landed; US-042 is being
  implemented in parallel, so the Phase 5 file lists must be re-verified with grep before deleting).
- Source for the Persephone side: `C:\projects\persephone\assets\board-base.css`, `src/renderer/api/boards/board-scaffold.ts`,
  `assets/guides/agents/boards/bridge-versions.md`, `src/shared/board/board-manifest-queries.ts` (`isBoardStandalone`).

### 2026-11-28, implementation (Sonnet agent)

Done: Phases 1-6; Phase 7 (test instance) and the acceptance rows that need it are the main session's. `npm run typecheck`, `npm run lint` and
`npm test` pass (1709 tests). `board-base.css` is a byte copy of Persephone `assets/board-base.css` at Persephone commit `0711b5e7`.
Also applied the six US-043 contract changes to `doc/persephone-subset.md` section 2.5 and the past-tense header line (6.6).

Deviations from the plan:
- **hello-board** shows `persephone.version | view` only (no `locale.code`): `locale` is a 1.36.0 member and the board stays at 1.30.0 (the portability test enforces
  "minBridgeVersion >= the members used").
- **Tasks board** keeps paths relative to the doc folder in the model (`tasks/<id>/README.md`, `/` separators) and joins the picked host path on every read, open and watch
  (`joinPath`, `toRelative`, `normalizeSeparators` in `tasks-model.js`, unit-tested in `tasksBoardPaths.test.ts`); the saved folder is `docFolder` in `persephone.storage`;
  the picker asks for the repository folder, `rememberFolder` takes it and the board reads `<repo>/doc`.
- **Phase 5, after grep against the landed tree:** deleted `boardApi.ts`, `themeWatcher.ts`, `bridge/{document,settings,fs,execute,network}Methods.ts`, `fs/boardFs.ts`, `fs/fsWatchRegistry.ts`,
  `execute/{executeSession,executePaths,executeRequest}.ts`; `bootContext.ts` became `themeKindName.ts`. Kept: `streamCapture`, `executeLimits` (trimmed), `fsLimits` (trimmed to three constants),
  `pathGuard`, `boardPaths`, `workspaceRoots`, `workspacePath`, `textCodec`, `fsErrors`, `watchBatcher` (its two batch types moved in), `FetchSession` (only `fetchBinary` remains; `fetchRunner`
  keeps the text decode). `isWindowsScript` moved into `processRunner.ts`. `BoardDocumentSync` is created only for a content host.
- **Tests:** deleted the legacy suites (`boardApi`, `documentMethods`, `fsMethods`, `settingsMethods`, `networkMethods`, `executeMethods`, `executeSession`, `executePaths`, `executeRequest`, `boardFs.*`,
  `boardExec.host`, `boardNetwork.host`, `execute.integration`, `bootContext`); `boardDocumentSync.integration` and `fetchSession*` were rewritten onto the persephone wire methods / `fetchBinary`; added
  `portableBoards`, `tasksBoardPaths`, `themeKindName`, `pageStart` (a `hello` after a reload drops the old page's watches). The `test-fixtures/boards/exec` folder keeps only `scripts/` (used by the
  process runner tests); `fs`, `net-full`, `net-internet` and the `exec` board files are gone; `api`, `state`, `perm`, `debug` run on `persephone`. The debug test now provokes its bridge entry with
  `persephone.var.get` (unknown method in that test host), so the entry text is `persephone persephone.var.get: unknown-method: ...`.
- Not done: 0.2 (no baseline recorded before the change), 4.6 (agent `boards.create` run in the test instance), Phase 7. Ticks stay `[ ]` for acceptance until the epic's exit check.

## Related

- Epic: [EPIC-008](../../epics/EPIC-008.md); contract [persephone-subset.md](../../persephone-subset.md); research
  [persephone-compat.md](../../research/persephone-compat.md).
- Depends on: [US-040](../US-040-editor-boards/README.md), [US-041](../US-041-files-opening/README.md),
  [US-042](../US-042-processes-network/README.md), [US-043](../US-043-board-ai-vision/README.md). Followed by US-045 (exit check).
- [Roadmap](../../roadmap.md)

## Review (main session, 2026-11-28)

Approved. Answers to the open questions:
1. Tasks board: `fileSystem: "board"` plus `openFolderDialog` + `rememberFolder` (asked once, then remembered), not `"full"`. The board shows
   a clear "Choose the repository folder" state until it has access.
2. Vendor `board-base.css` (master in `templates/_shared` plus a drift test): accepted. Boards look like Persephone in both hosts.
3. Network Board at `minBridgeVersion` 1.67.0 because of `var.delete`: accepted.
8. No `aiVision` in the Tasks board in this task (the US-043 fixture covers the exit check).
- Implement after US-042 **and** US-043 have landed. Re-check every Phase 5 deletion with grep against the landed tree before deleting.

## Verification (main session, 2026-11-28, dev instance)

- Hello, Network, Dev Tool, Todo and Tasks boards render with Persephone's look (`board-base.css`, `--p-*`; monospace, as in Persephone).
- Network Board without a grant shows Persephone's exact `permission-denied: "network" is not enabled in board-manifest.json`.
- Tasks board: the trust prompt asks for `"board"` only; the "Choose the repository folder" state → the folder dialog → the "remember this
  folder" prompt → 43 tasks and 8 epics load.
- Dev Tool Board: `execute('git --version')` streams `git version …`; `executeNode('scripts/ticker.js', …)` runs.
- **Bug found and fixed (main session):** Dev Tool Board loaded its settings with `Promise.all`. A stale stored `lines` value (a number from
  before the enum change) makes `settings.get` reject (Persephone semantics), so the label was refreshed early while `mode` was applied
  later without a refresh (it ran "fail" while showing "normal"). Changed to `Promise.allSettled(...).then(refreshConfig)`.
- Todo board opens `test.todo` as a content-host editor.

