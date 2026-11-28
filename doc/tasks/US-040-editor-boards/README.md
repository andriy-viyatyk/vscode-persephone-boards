---
id: US-040
kind: task
title: "Editor boards: `getFilePath`, `host.*` (content-host) and page visibility"
status: done
epic: EPIC-008
priority: high
dependsOn: [US-039]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [bridge, compat, editor, webview]
---

# US-040: Editor boards: `getFilePath`, `host.*` (content-host) and page visibility

**Epic:** [EPIC-008](../../epics/EPIC-008.md). **Contract (binding):** [persephone-subset.md](../../persephone-subset.md) sections 0, 2.2, 3, 7 and 9
(decision 9.5: content-host is the supported editor path; `page.setModified`, `onSaveRequest`, `onDiscardRequest` are **absent**;
`page.visible` / `page.onVisibilityChange` exist; decision 9.10: `getFilePath()` is `undefined` for non-`file:` documents).
Builds on US-038 (landed: `editorKind` / `editorSources` resolution) and US-039 (being implemented: `src/webview/persephone/` layout,
`FRAGMENTS`, `PersephoneDeps`, `persephone.` wire prefix, `BridgeFailure.boardCode`, `BridgeClient.fire`).

Citation prefixes: `V:` is this repo's `src/`; `P:` is `C:\projects\persephone\src`. "Contract 2.2" is a section of the contract. Line numbers were
read on 2026-11-28 (the working tree has US-039 in progress; its files are cited from its task document).

## Goal

A board written for Persephone's editor model runs here unchanged:

- `persephone.getFilePath()`: absolute path of the hosted file (`undefined` for a tab, a view and a non-`file:` document).
- `persephone.host.getContent / setContent / onContentChange / getLanguage / save` for `editorKind: "content-host"` boards, over the existing
  document sync (VS Code owns dirty, undo, save). `host.streamUrl` stays absent. On any other board `getContent` / `getLanguage` reject with
  Persephone's message.
- `persephone.page.visible` and `persephone.page.onVisibilityChange(cb)` (replays) from the webview's real visibility, in all three hosts.
- `persephone.page` holds **only** these two members; `setModified`, `onSaveRequest`, `onDiscardRequest` are `undefined`.
- `window.boardApi.document` keeps working untouched until US-044.

## Background (verified)

### Persephone behaviour to match

- `getFilePath()`: `P:board-shim/source-api.ts:256-268`: `await whenHandshake()`, resolve the path delivered in the init message
  (`initFilePath`, `:230-235`); materialise only for non-local sources (not provided here). Safe as the first call of a script.
- `host.*`: `P:board-shim/host-content-api.ts:23-51`.
  - `getContent` / `getLanguage` (`:32-35`, `:43-47`): `await whenHandshake()`, then `throw new Error("persephone.host is available only for content-host boards")`
    when `!hostEnabled` (set by the init message `contentHost`, `:53-55`), else wait for the first `host.content` message and resolve the latest value.
  - `setContent` (`:37-41`): **synchronous**: stores `hostContent = content` and settles "ready" at once, then emits `content.set`; swallows a send failure.
    The host side coerces a non-string to `""` and ignores it for a board that is not a content host
    (`P:renderer/editors/board/frame/content-host-bridge.ts:48-51`).
  - `onContentChange` (`:42`): `Listeners` **without replay**; the `host.content` handler (`:16-21`) sets content and language, settles ready, emits
    `(content, language)`.
  - `save` (`:48-50`): fire-and-forget `content.save`; the host calls `saveFile()` and reports nothing
    (`P:...content-host-bridge.ts:53-55`, `BoardContentEditorModel.ts:139-145`).
- Echo: the host arms an exact-text guard on every board write (`P:renderer/editors/base/content-host-slot.ts:180-184`) and swallows the matching
  change (`:193-197`); a non-matching change clears the guard (`P:renderer/core/utils/echo-guard.ts`, header comment). So own writes never call
  `onContentChange`; undo, redo, other editors and external changes do. The first message is the initial content (`sendInitialContent`,
  `content-host-bridge.ts:57-62`), not echo-guarded, so a listener registered before it arrives is called once.
- Text: Persephone hands the board `host.state.content` as stored; `setContent` stores the board's string verbatim
  (`TextFileModel.changeContent`, `P:renderer/editors/content-host/TextFileModel.ts:195-203`). I found no EOL normalisation on that path, so a CRLF
  file reaches the board with CRLF and a board's `\n`-only text is saved as written.
- `page.visible` / `onVisibilityChange`: `P:board-shim/page-api.ts:69-70,88-92,116-118,124-134`. `pageVisible` starts `false`; the handshake
  (`initVisibilityAndVoice`, `:183-186`) or a `page.visibility` message sets it; emit only when the value changes; the `Listeners` replay the current
  value synchronously inside `add`; a non-function throws page-side `TypeError "persephone.page.onVisibilityChange expects a function."`.
- Gating: none. The init message, not a permission, says whether `host.*` is live. Guides: `guides/lifecycle-and-ui.md:45-55` (`host.*` is safe
  first thing; on a plain board `getContent`/`getLanguage` reject and `onContentChange` never fires), `guides/bridge.md:128-146`.
- **`editorSources` is ignored for content-host boards.** `P:renderer/api/boards/board-editor-source.ts:35,53`:
  `local || hostOwnsPipe(editorKind) || editorSources === "any"`; the guide says so (`guides/theme-and-assets.md:153-154`).

### This extension today

- A file-editor board is a `CustomTextEditorProvider` over one `TextDocument` (`V:host/boardEditorProvider.ts:45-120`, `resolveCustomTextEditor` at :52).
  It registers the page with `visibility: panel` (:96-103) and calls `hooks.attach(panel, entry, { kind: 'editor', document }, page)` (:104).
  Tabs (`V:host/boardPanel.ts:25-35`, `attachTarget: panel, visibility: panel`) and view slots (`V:slots/boardSlot.ts:198-206`, `visibility: view`) go through
  `BoardWebviewSession` (`V:host/boardWebviewSession.ts:11-24,48-54`). `visibility` is only a **read-on-demand** `{ visible }`
  (`V:debug/livePage.ts:23,72-78`); nothing listens to `onDidChangeViewState` / `onDidChangeVisibility` (rg: no hit in `src/host`, `src/slots`).
  `attach` receives `{ webview }` only (`BoardPanelHooks.attach`, `V:host/boardPanelHooks.ts:23-29`; the session passes `options.attachTarget ?? { webview }`, :54),
  so the bridge cannot subscribe to visibility today.
- `attachBoardBridge` (`V:host/boardBridgeAttach.ts:62-221`): a non-editor host gets the base methods only (:203-206). **Every** editor host gets a
  `BoardDocumentSync` (:207-211, `host.kind === 'editor'`, whatever the manifest `editorKind`) and `createDocumentMethods(sync)` (:215). The boot
  `document` feature is likewise per host kind, not per `editorKind`: `featuresForHost` (`V:bridge/bootContext.ts:40-42`).
- `BoardDocumentSync` (`V:bridge/boardDocumentSync.ts`): `getText` returns **LF-normalised** text (:67) and calls `tracker.seen` (:70); `setText`
  compares normalised texts, converts to CRLF when the document is CRLF, applies a `minimalReplace` edit, `tracker.beginOwn` before and
  `failedOwn` on failure (:79-107); `save` -> `document.save()` (:110-117); change events are debounced 50 ms, filtered by `DocumentEchoTracker.shouldNotify`
  (`V:bridge/documentEchoTracker.ts:26-37`: equals the baseline or an older version -> drop) and posted as `document.change` with LF text and `reason`,
  or `tooLarge` above `MAX_DOCUMENT_CHARS` = 8 Mi chars (:195-211, `V:bridge/documentText.ts:5`). The tracker is order independent, which suits
  fire-and-forget writes.
- Wire: webview -> host has **requests only**; `BridgeClient.fire` exists (`V:webview/bridgeClient.ts:377-381`, US-039 step 1.1) and answers are dropped.
  Host -> webview events by name (`BoardBridge.post`, `V:bridge/boardBridge.ts:61-64`). Requests run in arrival order up to the handler's first `await`
  (`dispatch` has none before the handler, :93-108), and `BoardDocumentSync.enqueue` (:259-263) serialises the work, so a `setText` followed by
  a `save` sent as two fire-and-forget messages cannot reorder.
- Resolution (US-038): `isFileEditorCandidate` (`V:board/boardResolution.ts:26-35`) offers a board only for `file:` documents unless
  `editorSources === 'any'`. That does **not** exempt content-host boards, unlike Persephone (above).
- Webview: `bootstrap.ts` sends `hello` from `installBridge` (`V:webview/bootstrap.ts:257-277`); the host treats `hello` as page start
  (`V:bridge/boardBridge.ts:94-96` -> `onPageStart`). US-039 extracts `announcePage()` and adds `installPersephone()`.

## Design

### D1. The handshake is needed (small, one request)

Persephone's fragments `await whenHandshake()`. Here the host already knows `filePath` and `contentHost` at page build, but **`visible` cannot be
page-side and cannot be pushed alone**:

- `document.visibilityState` does not follow VS Code's tab switching: VS Code hides a webview with CSS (`visibility: hidden`) inside the workbench page,
  so the webview document stays `"visible"`. It is the wrong signal; the host (`panel.visible`, `view.visible`) is the only truth.
- A host event posted before the page registered its `message` listener is lost, so the initial value must be **pulled**.

Decision: **one request `persephone.init`**, answered `{ filePath?: string; contentHost: boolean; visible: boolean }`. It is the Persephone
init message (`BoardPortInitMsg.filePath/contentHost/pageVisible`, `P:ipc/board-bridge/frame-protocol.ts:38`). The shim sends it eagerly from
`installPersephone` right after `announcePage()` (same tick, so `hello` -> page-start reaches the host first and the order holds), and
`deps.whenHandshake(): Promise<HandshakeInfo>` returns that one promise. Nothing in `getFilePath` / `host.*` / `page.*` needs a second round trip
except the initial content fetch (D3). US-039 does not stub it; this task adds `src/webview/persephone/handshake.ts` and the dep.

Failure (host unreachable, timeout): `whenHandshake()` rejects with the US-039 plain `Error("Persephone host is unavailable.")`; `getFilePath`
/ `getContent` / `getLanguage` propagate it, `page.visible` stays `false`; one `console.error` line. (Persephone's handshake cannot fail; this is the
closest honest behaviour.)

### D2. Hosts and gates

| Host | `getFilePath()` | `host.getContent/getLanguage` | `host.setContent/save` | `page.visible` source |
|---|---|---|---|---|
| tab (`BoardPanel`) | `undefined` | reject (not content-host) | ignored silently | `WebviewPanel.visible` |
| file editor, `editorKind: "simple"` | `document.uri.fsPath` for `file:`, else `undefined` | reject | ignored silently | `WebviewPanel.visible` |
| file editor, `editorKind: "content-host"` | same | live | live | `WebviewPanel.visible` |
| view slot | `undefined` | reject | ignored silently | `WebviewView.visible` |

- **Content-host gate** (one pure module, `src/board/contentHostGate.ts`): `isContentHost(kind: BoardHostKind, manifest: BoardManifest | undefined): boolean`
  = `kind === 'editor' && manifest?.editorKind === 'content-host'`. `stream-host` never reaches an editor (US-038 refuses it). Used by `attachBoardBridge`
  for the port and by the `persephone.init` answer; nothing else decides it.
- **No permission gate** (Persephone has none): `host.*` and `getFilePath` work in every grant state, including `none` (Restricted Mode). The
  webview is untrusted, but the same text is already reachable through `boardApi.document` today (no `requires`); the host re-checks the gate and
  validates sizes.
- **Feature flag**: the boot `document` feature (`featuresForHost`, `V:bridge/bootContext.ts:40`) stays **as is** (every editor host) so `boardApi.document`
  and its tests keep working. US-044 removes the feature with `boardApi`; at that point `BoardDocumentSync` is created only when `isContentHost`.
  This task does not change `featuresForHost`.
- **Host methods are registered for every page** (`persephone.init`, `persephone.host.content`, `persephone.host.setContent`, `persephone.host.save`,
  `persephone.page...` is event only). For a page without a content host: `content` fails with plain-message `BridgeFailure('internal', 'persephone.host is available only for content-host boards')`
  (the shim never sends it, it checks `init.contentHost` first), `setContent` and `save` resolve `{}` and do nothing. That mirrors Persephone's host ("ignored
  for non-content-host boards") and keeps `setContent` simple: fire and forget, no queue, no `unknown-method` noise in the debug buffer.
- **Resolution fix (this task, one line, plus test):** a content-host board is offered for **every** document scheme, as in Persephone
  (`board-editor-source.ts:35`): `isFileEditorCandidate` returns `true` when `manifest.editorKind === 'content-host'` before the `editorSources` test.
  Without it `host.*` could never be reached on an untitled or virtual document, which is the one place content-host is better than a path. Contract 4.2's
  `editorSources` row gets the exception.

### D3. Content semantics

State in the shim (`host-content-api.ts`, a port of the Persephone fragment): `hostEnabled`, `hostContent`, `hostLanguage`, `ready: SettledValue<void>`,
`lastVersion`, `changeListeners: Listeners<[string, string?]>` (no replay).

1. After the handshake, if `contentHost`, the shim requests **`persephone.host.content`** -> `{ content, language, version }` (host: `BoardDocumentSync.readContent()`).
   The reply is applied exactly like Persephone's first `host.content` message: set content and language, settle ready, **emit to listeners** (so a listener
   registered synchronously at load is called once, as in Persephone; a listener registered later is not).
2. Later changes arrive as the event **`persephone.host.contentChanged`** `{ content, language, version }`. Both the reply and the events carry the document
   `version`; the shim ignores a payload whose `version` is lower than `lastVersion` (an event that raced the initial fetch cannot be applied twice or out of order).
3. **Own edits do not echo.** Nothing new: `setContent` -> `persephone.host.setContent` -> `BoardDocumentSync.setText` (`tracker.beginOwn(text)`); the debounced
   flush compares the document to the baseline and drops it. Undo/redo after an own edit differ from the baseline and are reported, as in Persephone. Several
   quick `setContent` calls end with the last text as baseline: intermediate flushes compare equal to the baseline or to nothing and are dropped.
4. `setContent(content)`: synchronous `void`. Local state first (`hostContent = content`, settle ready), then `client.fire('persephone.host.setContent', { content: typeof content === 'string' ? content : '' })`
   (Persephone keeps the raw value locally and coerces on the host; match it). Above `MAX_DOCUMENT_CHARS` the shim does **not** send and does **not** store, and
   logs `console.error("[host.setContent]", ...)`: it cannot throw (Persephone's signature), and local state must not diverge from the document. Never throws otherwise.
5. `getContent()`: `await whenHandshake()`; `if (!info.contentHost) throw new Error("persephone.host is available only for content-host boards")` (exact text, plain `Error`);
   then `await ready.get()` and resolve `hostContent` (so the latest local `setContent` wins until the next host event). `getLanguage()` identical with `hostLanguage`.
   `onContentChange` on a non-content-host board never fires. `save()`: `client.fire('persephone.host.save')`; host `await sync.save()`, failures go to `log.warn`, never to the board.
6. **Language** is `document.languageId`, delivered with every content payload and never pushed alone (Persephone does the same: `host.content` only), so a
   language-mode switch is seen at the next content change. Not a gap versus Persephone.
7. **EOL decision: raw document text, not LF-normalised.** Persephone passes stored text through unchanged, so a Persephone board sees `\r\n` for a CRLF file. A
   board that splits on `"\n"` or round-trips content must see the same thing here, otherwise the same board behaves differently per host. So `getContent()`,
   the initial reply and `onContentChange` deliver `document.getText()` as VS Code returns it (VS Code documents have **one** EOL, `document.eol`). The existing
   LF-normalised `document.*` methods and `document.change` event are untouched (`boardApi` until US-044); echo comparison keeps using LF-normalised text, so
   `DocumentEchoTracker` is unchanged. `setContent` input goes through the existing `setText`: the board's text is compared normalised and written with the
   **document's** EOL (VS Code cannot hold mixed line endings). Residual gaps, listed in the guide (US-044): (a) after `setContent("a\r\nb")` on an LF document the
   board's local `getContent()` is the string it wrote until the next host event, then the document's `a\nb`; (b) a Persephone board that relies on saving mixed
   endings loses them. Persephone's own Monaco view normalises the same way when it edits the content.
8. **Size:** `MAX_DOCUMENT_CHARS` (8 Mi chars) stays. Contract 2.2 delta (1) said the shim re-fetches `getText()` for a `tooLarge` event; that cannot work (`getText` throws
   above the cap, `V:bridge/boardDocumentSync.ts:68`). Corrected rule: above the cap `persephone.host.content` fails with `limit-exceeded` and the message
   `The document is longer than 8388608 characters.`, which the shim maps to a plain `Error` from `getContent` / `getLanguage` (never settles ready); change events carry
   `tooLarge: true` and are ignored with one `console.warn` per page. Persephone has no limit: a VS Code difference, documented.

### D4. Page visibility

- Host: new `src/host/pageVisibilitySource.ts` (one job: turn a panel / view into `{ readonly visible: boolean; onDidChange(listener: (visible: boolean) => void): vscode.Disposable }`):
  `fromPanel(panel)` over `panel.onDidChangeViewState` (compares `panel.visible` with the last value; ignores changes of `active` / `viewColumn`; `visible` read inside try/catch because
  it throws after dispose, as `LivePage.visible` does, `V:debug/livePage.ts:72-78`), `fromView(view)` over `view.onDidChangeVisibility`. The slot's view is **replaced** when VS Code re-resolves it
  (`BoardSlot` disposes the session per resolve, `V:slots/boardSlot.ts:36-74`), so the source is created per resolve with the session.
- It replaces the bare `visibility?: { readonly visible: boolean }` option of `BoardWebviewSession` (`:23`) and the `visibility: panel` of `BoardEditorProvider` (:101); the type is a superset of
  what `LivePage` reads, so debug code is unchanged. `attach` gets it through the target: `BoardPanelHooks.attach(panel: { webview; visibility?: PageVisibilitySource }, ...)`
  and `attachTarget` in `BoardWebviewSession` / `BoardEditorProvider` carry it (`panel` is already passed for tabs and editors; views build `{ webview, visibility }`).
- Bridge: `attachBoardBridge` subscribes (`visibility.onDidChange` -> `bridge.post('persephone.page.visibility', { visible })`), the subscription is part of the returned disposable. The
  value is posted on change only; `persephone.init` returns the current `visible` (absent source, e.g. a test double: `true`, the `LivePage` default).
- Shim: `page-api.ts` ports Persephone's fragment **minus** `setMuted`, `onMuteToggle`, `setModified`, `onSaveRequest`, `onDiscardRequest`, `setBoardBusy`, `getBoardBusy`, `setWorking`, `voiceTyping`:
  `page = { get visible(), onVisibilityChange(cb) }`. `pageVisible` starts `false`, `setPageVisibility` dedups, `Listeners` replay `[pageVisible]` synchronously inside `add`, a non-function
  throws `TypeError("persephone.page.onVisibilityChange expects a function.")`. The init reply applies `visible`, the event applies later changes.
- **Meaning** (guide text): "the board's tab or view is on screen". Persephone's "grouped beside the active page" has no VS Code analogue (contract 2.2 gap). The page keeps running
  while hidden (`RETAIN_CONTEXT_WHEN_HIDDEN = true`, `V:host/boardLoader.ts:11`), the flag is how it pauses. Not related to window minimisation (neither host).

### D5. Wire additions (all through `BoardBridge.dispatch`, none with `requires`)

| Wire | Direction | Params -> result / payload | Host module |
|---|---|---|---|
| `persephone.init` | request | `{}` -> `{ filePath?: string, contentHost: boolean, visible: boolean }` | `persephoneHostMethods.ts` |
| `persephone.host.content` | request | `{}` -> `{ content: string, language: string, version: number }` | same, `BoardDocumentSync.readContent` |
| `persephone.host.setContent` | fire | `{ content: string }` -> `{}` (ignored) | same, `BoardDocumentSync.setText` |
| `persephone.host.save` | fire | `{}` -> `{}` (ignored) | same, `BoardDocumentSync.save` |
| `persephone.host.contentChanged` | event | `{ content?: string, language: string, version: number, tooLarge?: true }` | `BoardDocumentSync` option `onContent` |
| `persephone.page.visibility` | event | `{ visible: boolean }` | `boardBridgeAttach.ts` |

Names live as constants in `V:bridge/protocol.ts` next to `DOCUMENT_CHANGE_EVENT` (US-039's `PERSEPHONE_METHODS` block). `BoardDocumentChange` / `document.change` stay as they are; the
flush posts the new event **in addition** only when a `onContent` callback is set (content-host pages), so non-content-host editor pages and `boardApi` payloads are byte-identical to today.

### D6. `getFilePath`

`hostedFilePath(uri: { scheme: string; fsPath: string }): string | undefined` in new pure `src/bridge/hostedFile.ts`: `scheme === 'file'` and not untitled -> `fsPath`, else `undefined`. The same
function is what US-041 uses for the hosted-document read/watch exception (contract 2.3, `fileSystem: false`), so the two cannot disagree; `attachBoardBridge` exposes it on the port
(`PersephonePagePort.hostedFilePath()`). The shim: `async getFilePath() { return (await whenHandshake()).filePath; }` (rejects only when the handshake fails). No cache file, no
`materialize`: non-`file:` documents never reach `getFilePath` with a path (contract 9.10; `editorSources: "any"` boards on such documents see `undefined`).

## Implementation plan

Order matters: host contract first, shim second, tests with each step. Build on US-039's tree; reconcile names with what landed (`PersephoneDeps`, `FRAGMENTS`, `errors.ts`).

### Phase 0. Preconditions

- [x] 0.1 US-039 is in the tree: `src/webview/persephone/{primitives,errors,composePersephone,installPersephone}.ts`, `BridgeClient.fire`, `BridgeFailure.boardCode`, `announcePage()`. If
      `SettledValue` is not in `primitives.ts`, add it verbatim from `P:board-shim/primitives.ts:1-19`. Re-read `PersephoneDeps` and adapt D1's `whenHandshake` dep to it.
- [x] 0.2 Re-verify against Persephone source if the pin moved (`board-shim/host-content-api.ts`, `page-api.ts`, `source-api.ts`).

### Phase 1. Host side

- [x] 1.1 `src/bridge/hostedFile.ts` (pure): `hostedFilePath` (D6). `src/board/contentHostGate.ts` (pure): `isContentHost` (D2).
- [x] 1.2 `src/bridge/protocol.ts`: constants for the six names of D5 and the payload types (`PersephoneInit`, `PersephoneContent`, `PersephoneContentChange`).
- [x] 1.3 `src/bridge/boardDocumentSync.ts`: `readContent(): Promise<{ content: string; language: string; version: number }>` (raw `document.getText()`; `tracker.seen(normalizeEol(text), version)`; over the cap
      `BridgeFailure('limit-exceeded', 'The document is longer than 8388608 characters.')`); option `onContent?: (change: PersephoneContentChange) => void` called from `flush()` after
      `shouldNotify` passes, with raw text or `tooLarge: true`. `normalizeEol`-based echo logic unchanged.
- [x] 1.4 `src/bridge/persephoneHostMethods.ts`: `createPersephoneHostMethods(port: PersephonePagePort)` with `PersephonePagePort = { hostedFilePath(): string | undefined; contentHost: ContentHostPort | undefined; visible(): boolean }` and
      `ContentHostPort = { readContent(); setText(text); save() }` (`BoardDocumentSync` implements it). Handlers per D5: `init`, `host.content` (rejects `BridgeFailure('internal', 'persephone.host is available only for content-host boards')` when `contentHost` is undefined),
      `host.setContent` (validate `typeof content === 'string'` else `''` coercion like Persephone, then `assertDocumentText` -> `limit-exceeded`; resolves `{}` also when no content host; a failed edit -> `log.warn`, resolves `{}`),
      `host.save` (same, `save()` result ignored). Handlers call the port synchronously (no `await` before) so order holds.
- [x] 1.5 `src/host/pageVisibilitySource.ts` (`fromPanel`, `fromView`, `PageVisibilitySource`, D4). Wire it: `src/host/boardWebviewSession.ts` (`visibility?: PageVisibilitySource`; pass it in the attach target),
      `src/host/boardPanel.ts` (:31-32), `src/slots/boardSlot.ts` (:205), `src/host/boardEditorProvider.ts` (:101, :104), `src/host/boardPanelHooks.ts` (`attach` target type). `LivePage` keeps reading `.visible`.
- [x] 1.6 `src/host/boardBridgeAttach.ts`: build the port (`hostedFilePath` from `host.document.uri` for editors, `undefined` otherwise; `contentHost` = the sync when `isContentHost(host.kind, entry.manifest?.manifest)`, else `undefined`;
      `visible` from the source), append `createPersephoneHostMethods(port)` to the method table for **both** branches (:203-220), pass `onContent: (change) => bridge.post(PERSEPHONE_CONTENT_EVENT, change)` to `BoardDocumentSync` only for content hosts,
      subscribe `visibility.onDidChange` and add it to the returned `Disposable.from(...)`. The editor branch still creates the sync for every editor host (`boardApi.document`); add the comment that US-044 narrows it.
- [x] 1.7 `src/board/boardResolution.ts` `isFileEditorCandidate` (:26-35): content-host boards ignore `editorSources` (D2). `package.json`: check the `customEditors` selector still covers `untitled`
      (document how a content-host board is reached on an untitled document; no change if it already matches `*`).

### Phase 2. Page side (fragments)

- [x] 2.1 `src/webview/persephone/handshake.ts` (DOM-free): `createHandshake(client, log)` -> `{ whenHandshake(): Promise<HandshakeInfo> }`, eager `client.request('persephone.init', {})`, a failed request rejects with the plain
      US-039 error and logs once. `HandshakeInfo = { filePath?: string; contentHost: boolean; visible: boolean }` validated (non-string `filePath` -> `undefined`, non-boolean flags -> `false`).
- [x] 2.2 `src/webview/persephone/source-api.ts`: `getFilePath` only (D6). Add to `PersephoneDeps`: `whenHandshake`.
- [x] 2.3 `src/webview/persephone/host-content-api.ts`: `host = { getContent, getLanguage, setContent, onContentChange, save }` per D3 (no `streamUrl`); subscribes `client.onEvent('persephone.host.contentChanged', ...)` at creation (so an early event is not
      lost), runs the initial `persephone.host.content` fetch after the handshake when `contentHost`; version guard; `Listeners` label `persephone.host.onContentChange callback error:`.
- [x] 2.4 `src/webview/persephone/page-api.ts`: `page = { get visible, onVisibilityChange }` per D4; applies `handshake.visible`, subscribes `client.onEvent('persephone.page.visibility', ...)` (ignores non-boolean).
- [x] 2.5 `src/webview/persephone/composePersephone.ts`: append the three fragments to `FRAGMENTS`; `installPersephone.ts`: create the handshake after `announcePage()` and pass `whenHandshake`. No change to `bootstrap.ts` order beyond what US-039 set.
- [x] 2.6 Contract and docs: edit `doc/persephone-subset.md` (2.2 `page` text and the `setModified/onSaveRequest/onDiscardRequest` section, section 3 line "`persephone.page` ... `setModified`", 2.2 delta (1) `tooLarge`, 4.2 `editorSources` row,
      EOL decision, `persephone.init` wire). Do not touch the dashboard or the epic table.
- [x] 2.7 `npm run typecheck && npm run lint && npm run compile`.

## Tests

Unit (root mocha, DOM-free; fakes: recording `BridgeClient` sink as in `V:test/webview/boardApi.test.ts`, fake `PersephonePagePort`, fake visibility source):

- [x] `src/test/webview/persephone/handshake.test.ts`: sends one `persephone.init` eagerly; `whenHandshake` resolves the validated info; failure rejects with the plain error and logs once; malformed reply fields default.
- [x] `.../sourceApi.test.ts`: `getFilePath` awaits the handshake (call before the reply), resolves the path, `undefined` for tab/view, rejects when the handshake failed.
- [x] `.../hostContentApi.test.ts`: non-content-host -> `getContent`/`getLanguage` reject with the exact message (plain `Error`, no `.code`), `setContent`/`save` do not throw, `onContentChange` never fires; content-host -> initial fetch emits once to a
      listener registered at load and not to a late one; `getContent` after `setContent` returns the written value (also before the initial reply); events apply content and language and call listeners with `(content, language)`; lower `version` ignored; own edits
      produce no call (host never sends); `setContent` is sync `void`, fires once, coerces a non-string to `''` on the wire while keeping the raw value locally, refuses and logs above the cap without storing; unsubscribe works; a throwing callback is logged and the others run;
      `tooLarge` event ignored with a warning; `streamUrl` is `undefined`.
- [x] `.../pageApi.test.ts`: own keys of `page` are exactly `visible`, `onVisibilityChange` (`setModified`, `onSaveRequest`, `onDiscardRequest`, `setMuted`, `onMuteToggle` are `undefined`); starts `false`; init reply sets it; event updates; replay inside `add`; dedup (same value no emit);
      non-function throws the exact `TypeError`; `visible` is a getter.
- [x] `.../compose.test.ts` (US-039's, extended): own keys now include `getFilePath`, `host`, `page`; none of `onSaveRequest`, `onDiscardRequest`, `setBoardBusy`, `setWorking`, `getFolderPath`, `getSourceUrl`, `source`, `content`; a duplicate fragment key still throws.
- [x] `src/test/bridge/hostedFile.test.ts` (file, untitled, `vscode-remote`, Windows drive path), `src/test/board/contentHostGate.test.ts` (kinds x editorKinds).
- [x] `src/test/bridge/persephoneHostMethods.test.ts`: `init` shapes for tab / simple editor / content-host editor / view; `host.content` rejects without a content host; `setContent`/`save` resolve `{}` without one; coercion and cap; a `setContent` followed at once by `save`
      reaches the port in order; a failed edit logs and resolves.
- [x] `src/test/host/pageVisibilitySource.test.ts` (fake panel/view): change of `visible` notifies once; `active`-only change is ignored; read after dispose is `false`; dispose unsubscribes.
- [x] `src/test/board/boardResolution.test.ts`: content-host board offered for `untitled` / `vscode-remote` documents with the default `editorSources`, simple board still not; `stream-host` still refused.
- [x] Updated: `src/test/bridge/boardDocumentSync.integration.test.ts` (real documents): `readContent` returns raw CRLF text and LF text; the content event carries raw text, `language`, `version`; an own `setText` produces no content event; undo after it does;
      an external edit does; over-cap gives `tooLarge`; the existing `document.change` payloads are unchanged. `src/test/bridge/bootContext.test.ts`: `document` feature unchanged. `src/test/host/boardWebviewSession.test.ts`: visibility source reaches `attach`.

Integration (real webview): fixtures `test-fixtures/boards/persephone-editor-content/` (manifest `editorKind: "content-host"`, `fileMasks: ["*.fixture"]`) and `.../persephone-editor-simple/`; the board reports through `persephone.storage.set('__report', ...)` into the store the test reads
(pattern of `V:test/bridge/boardBridge.integration.test.ts:75-104`). Test `src/test/bridge/persephoneEditor.integration.test.ts`: content-host fixture opened on a file: `getFilePath()` equals the file's `fsPath`; `getContent()` equals the file text; `setContent` marks the tab dirty and does not fire `onContentChange`;
a text-editor edit does (once, with language); `save()` clears dirty; `getLanguage()`; simple fixture: `getContent()` rejects with the exact message; both: `page.visible` is `true`, becomes `false` when another tab is shown and `true` again, and `onVisibilityChange` was called with `true` then `false` then `true`;
tab and view hosts: `getFilePath()` is `undefined`.

## Verification (main session, not delegated)

- [ ] `npm test` passes.
- [ ] In the isolated test instance: content-host sample on a CRLF file shows `\r\n` in `getContent()`; `setContent` -> dirty dot, Ctrl+Z reports the change; `save()` on an **untitled** document (does `TextDocument.save()` prompt a Save As dialog as Persephone's `saveFile()` would? record it);
  `page.visible` toggles on tab switch, split view and sidebar collapse (view slot); a window reload keeps the board working; page debug buffer has no `persephone` errors.
- [ ] Record the measurements in `doc/persephone-subset.md` (visibility on hidden/retained webview, untitled save).

## Concerns / Open questions

1. **EOL raw vs normalised (D3.7).** Recommended: raw (Persephone fidelity). Cost: a second text path next to the LF-normalised `document.*`. Alternative: normalise to `\n` and call it a documented gap (simpler, one path, but boards that depend on `\r\n` behave differently). Confirm raw.
2. **`editorSources` exemption for content-host (D2, step 1.7).** Persephone ignores `editorSources` for content-host (`board-editor-source.ts:35`); US-038 (landed) does not, and contract 4.2 records only the `local` rule. Fixing it here is one line plus a test and makes `host.*` usable on untitled and virtual documents. Confirm,
   and check the `customEditors` selector reaches `untitled:` documents (VS Code only routes untitled files to a custom editor when the selector and `priority` allow it; if not, the exemption still helps `vscode-remote` and virtual schemes).
3. **Handshake vs boot block (D1).** `filePath` and `contentHost` could ride in US-039's `persephone-boot` block (the head fragment has the document), but `visible` cannot (stale by load time, no event before the listener exists), so one request carries all three: simpler, one source of truth. Boot-block inclusion would
   make `getFilePath` synchronous inside the shim only, which Persephone's `Promise` signature does not need. Confirm one `persephone.init`.
4. **`document.visibilityState` is not used** (webview stays `"visible"` under a hidden tab). Not measured here (no VS Code launch in this task); the main session confirms in Verification and the doc line in D4 is corrected if it differs. The host-driven design is correct either way.
5. **First `onContentChange` is page-synthesised** (the shim emits after the initial fetch) rather than host-pushed. Behaviour matches Persephone for a board that registers at load; a board that registers after an `await` misses it in both hosts. No change needed; noted so the guide tells boards to read `getContent()` once instead of relying on the first callback.
6. **Over-cap documents** (8 Mi chars): `getContent` rejects, events are ignored. A Persephone board handles larger files. Raising the cap is a separate decision (the cap exists for postMessage cost); alternatives: chunked fetch later.
7. **`save()` on an untitled document** may open a Save As dialog and the result is unreported (matches Persephone's fire-and-forget). Verify in the test instance (Verification).
8. **Mixed line endings** collapse to the document's EOL on `setContent` (D3.7 b). VS Code limitation; guide states it.
9. **`BoardDocumentSync` is still created for every editor host** (needed by `boardApi.document` until US-044). It subscribes to every text-document change for a simple editor board that never uses it; negligible, removed in US-044. US-044 must also drop the `document` feature and `featuresForHost`'s editor branch.
10. **Visibility of a split editor**: both panels of one document each report their own `panel.visible`; a board in a background tab of a visible group is `false`. Same as the contract 2.2 gap ("on screen", not "grouped beside the active page").
11. **No `setModified` for simple boards** is decision 9.5, not a regression: a simple board that saves its own file persists on change (guide, US-044). Not revisited here.

## Acceptance criteria

- [ ] `persephone.getFilePath()` resolves the absolute path for a board over a `file:` document, `undefined` for tabs, views and non-`file:` documents, and rejects only when the host is unreachable; it can be the first call of a script.
- [ ] A content-host board: `host.getContent()` is the document's raw text (CRLF preserved), `host.getLanguage()` the language id, `host.setContent(text)` is synchronous `void`, marks the tab dirty and makes an immediate `getContent()` return `text`, `host.save()` saves, and `onContentChange(content, language)` fires for the
      first content, undo, redo, other editors and external edits and **never** for the board's own `setContent`; no replay for later registrations.
- [ ] On any other board `getContent()` / `getLanguage()` reject with exactly `persephone.host is available only for content-host boards`; `setContent` / `save` do not throw and change nothing; `onContentChange` never fires; `host.streamUrl` is `undefined`.
- [ ] `persephone.page.visible` is a boolean getter and `onVisibilityChange(cb)` replays the current value synchronously, fires only on change, returns an unsubscribe, and throws the exact `TypeError` for a non-function, in tabs, file editors and view slots; its value follows tab switching in the test instance.
- [ ] `persephone.page` has exactly `visible` and `onVisibilityChange`; `onSaveRequest`, `onDiscardRequest`, `page.setModified` are `undefined`.
- [ ] A content-host board is offered for `untitled` and virtual documents; a simple board and `stream-host` behave as before.
- [ ] `window.boardApi.document` and the `document` feature behave exactly as before (existing tests green).
- [ ] No permission is needed for any of this (works with `permissions: {}` and in Restricted Mode).
- [ ] The contract document carries the corrections of step 2.6; `npm test` passes.

## Notes

- 2026-11-28: document written from source (Persephone `host-content-api.ts`, `page-api.ts`, `source-api.ts`, `content-host-bridge.ts`, `content-host-slot.ts`, `echo-guard.ts`, `board-editor-source.ts`; this repo's editor provider, bridge, document sync, session and slot code).
  US-039 was being implemented concurrently; its design (D1/D2) is taken from its task document, not from code.

## Related

- Epic: [EPIC-008](../../epics/EPIC-008.md); contract: [persephone-subset.md](../../persephone-subset.md).
- Depends on: [US-039](../US-039-persephone-core/README.md). Touches US-041 (the hosted-document exception reuses `hostedFilePath`), US-044 (removes `boardApi.document`, narrows the sync, writes the guide notes).

## Review (main session, 2026-11-28)

Approved.
- `editorSources` exemption for content-host boards: **yes**, verified in Persephone
  (`src/renderer/api/boards/board-editor-source.ts:35,53,83,86` use `hostOwnsPipe(editorKind)`, which is `content-host || stream-host`,
  `src/shared/board/board-manifest-queries.ts`). Apply the one-line fix in `boardResolution.ts` with its test.
- Raw EOL for `host.*` (Persephone passes text through): accepted. 8 Mi-char cap: accepted (a documented VS Code limit).
  `save()` on an untitled document opening Save As: accepted.
- Visibility via the `persephone.init` handshake plus host events: accepted. The main session verifies `page.visible` on a tab hide/show
  in the test instance after implementation.


- 2026-11-28 (implementation, Sonnet agent): Phases 1 and 2 and the unit and integration tests are in; Verification (test instance) is the main session's. Deviations from the plan:
  `PersephonePagePort` / `ContentHostPort` / `NOT_CONTENT_HOST_MESSAGE` live in `src/bridge/persephoneHostMethods.ts`; the wire names are in `PERSEPHONE_METHODS` (`init`, `hostContent`, `hostSetContent`, `hostSave`) and the
  events `PERSEPHONE_CONTENT_EVENT` / `PERSEPHONE_VISIBILITY_EVENT` in `src/bridge/protocol.ts`. `SettledValue` was added to `primitives.ts`. `HandshakeInfo` is in `types.ts` (`PersephoneDeps.whenHandshake`, created by
  `installPersephone` right after `announcePage()`). The session no longer takes `attachTarget`: it always passes `{ webview, visibility }` to `hooks.attach` (tabs and editors build a `fromPanel` source, view slots `fromView`).
  A content-host `getContent` / `getLanguage` also rejects (plain `Error`) when the initial fetch failed (over the cap) instead of waiting forever. The `customEditors` selector is `filenamePattern: "*"`; whether VS Code routes an
  untitled document to it was not checked (needs the test instance). Not covered by a test: the over-cap `tooLarge` content event (8 Mi chars) on a real document. Core fixture's `absent` probe now lists `onSaveRequest` /
  `onDiscardRequest` instead of `host` / `page`.

## Verification (main session, 2026-11-28, dev instance)

A content-host probe board (`fileMasks: ["*.probe"]`, `editorKind: "content-host"`) on a CRLF file outside the workspace:
- Keys add `getFilePath`, `host`, `page`. `page.setModified`, `onSaveRequest` and `host.streamUrl` are absent.
- `getFilePath()` returns the absolute path; `host.getLanguage()` returns `plaintext`; `host.getContent()` returns the raw text with CRLF
  (`"line one
line two
"`).
- Typing in the board → `host.setContent` → the VS Code document becomes **dirty** with the board's text (read back through `editors.read`).
- `page.visible`: false → true at open. Switching to another tab in the same group gives false; switching back gives true.
- Not checked: untitled documents (open question), and the over-cap event with a real document.

