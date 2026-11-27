---
id: US-009
kind: task
title: "`document` bridge feature (`boardApi.document`)"
status: done
epic: EPIC-002
priority: high
dependsOn: [US-008]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-009: `document` bridge feature (`boardApi.document`)

## Context

**Epic:** [EPIC-002](../../epics/EPIC-002.md)
**Depends on:** [US-008](../US-008-board-editor/README.md) (`BoardHostContext`, editor panels)

## Goal

A board hosted as a file editor (US-008) can read and edit the text of its one document through
`boardApi.document`: read text and info, replace the text, save, and hear about changes it did not make
(text editor, other board panels on the same file, undo/redo, revert, external file reload). Edits go
through `vscode.WorkspaceEdit` + `workspace.applyEdit`, so dirty state, undo/redo, save and hot exit stay
VS Code's. The member exists only in editor panels (`has("document")`); board tabs never see it.

Out of scope: ranged/structured edits, other documents, fs/execute APIs (Phase 3), the sample board (US-011).

## Background (verified findings)

### Existing bridge code (read in this repo)

- `src/bridge/protocol.ts`: `BRIDGE_API_VERSION = '0.1.0'`; `BOARD_FEATURES = ['state','theme'] as const`
  (also the source of the type `BoardFeature` and of the `isBoardFeature` filter); `BridgeErrorCode =
  'unknown-method' | 'invalid-params' | 'permission-denied' | 'limit-exceeded' | 'internal'`;
  `BridgeFailure(code, message)`; the `BoardApi` type (members optional per feature) is the API contract and
  its JSDoc is the reference. The file is pure and shared by both bundles.
- `src/bridge/bridgeMethods.ts`: `BridgeServices = { state: BoardStateStore; themeKind(): ThemeKind }` is
  **shared** across panels; `MethodContext = { entry, params, services }`; `BridgeMethod = { name,
  permission?, handler(context) }`; `BRIDGE_METHODS` holds `hello` and `state.*`. `hello` returns
  `features: [...BOARD_FEATURES]` (a constant, so it must become per panel, see Design).
- `src/bridge/boardBridge.ts`: `new BoardBridge(webview, entry, methods, services, log)`; the method list is
  **per instance** (a `Map` built from the array), so a panel can get extra methods without touching the
  shared table. `post(event, data)` sends `{channel:'board', v:1, event, data}` and is a no-op after
  `dispose()`. `handle()` is `async` per message with **no serialization**: two board requests run their
  handlers concurrently. `dispatch` checks `method.permission` only when set (document methods set none,
  per the epic decision).
- `src/bridge/bootContext.ts`: `buildBootMeta({ themeKind, features? })`; `features` defaults to
  `[...BOARD_FEATURES]`.
- `src/bridge/jsonLimits.ts`: pure validators throwing `BridgeFailure('limit-exceeded' | 'invalid-params')`,
  `serializedSize`; `MAX_STATE_BYTES = 1 MiB` (too small for documents, so documents get their own cap).
- `src/webview/bridgeClient.ts`: `BridgeClient.request(method, params)` (30 s timeout, rejects with
  `BoardBridgeError(code, message)`) and `onEvent(name, cb)` returning an unsubscribe. **`onEvent` is not
  used anywhere in `src/` yet** (grep: only its unit test); theme changes come from the body class, not from
  events. `handleMessage` dispatches `isEvent` messages to listeners, so host -> webview events already work
  end to end; US-009 is their first user.
- `src/webview/boardApi.ts`: `createBoardApi({boot, client, theme})` adds `theme`/`state` only when the
  feature is in `boot.features`, returns a frozen object; `parseBootContext` filters features with
  `isBoardFeature`. `bootstrap.ts` runs the `hello` handshake and only `console.warn`s when the host feature
  list differs from the boot meta.
- `src/extension.ts` (at the time of reading, mid-change by US-008): one `services` object; hooks built
  inline with `headFragments` calling `buildBootMeta(...)` and `attach` building `new BoardBridge(panel.webview,
  entry, BRIDGE_METHODS, services, log)`.
- Tests: `src/test/bridge/boardBridge.test.ts` (FakeWebview with `sent`, `receive`, `settle()`; `makeEntry`;
  asserts `hello` -> `features: ['state','theme']` and `version: '0.1.0'`), `boardBridge.integration.test.ts`
  (real `BoardHost`, fixture boards, `FakeMemento`; asserts `version '0.1.0'`), `bootContext.test.ts`
  (default features `['state','theme']`), `src/test/webview/boardApi.test.ts` (DOM-free; `makeClient`,
  `FakeTheme`; members per feature, frozen, events). The default-feature assertions must keep passing:
  defaults stay `['state','theme']`; only the version literals change.
- US-008 design (binding): `BoardHostContext = {kind:'tab'} | {kind:'editor', document}` is passed to
  `BoardPanelHooks.headFragments(entry, host)` and `attach(panel, entry, host)`; several editors can exist
  per document (`supportsMultipleEditorsPerDocument` does not apply to text editors); each bridge keeps its
  own tracking, the `TextDocument` is the shared truth.

### VS Code API (checked in `node_modules/@types/vscode/index.d.ts`, 1.101)

- `TextDocument`: `uri`, `fileName` (fsPath, absolute), `isUntitled`, `languageId`, `encoding`, `version`
  ("strictly increase after each change, including undo/redo"), `isDirty`, `isClosed`, `save():
  Thenable<boolean>` ("`false` if the save failed"), `eol: EndOfLine` (`LF = 1`, `CRLF = 2`), `lineCount`,
  `positionAt(offset)`, `getText(range?)`.
- `workspace.onDidChangeTextDocument: Event<TextDocumentChangeEvent>` with `document`, `contentChanges`,
  `reason: TextDocumentChangeReason | undefined` (`Undo = 1`, `Redo = 2`). The d.ts says it also fires for
  "other things like the dirty-state changes", i.e. with empty `contentChanges`, so one event stream covers
  text and dirty changes (save, revert).
- `workspace.applyEdit(edit, metadata?): Thenable<boolean>`; for text-only edits it is all-or-nothing and
  resolves `false` when the edit could not be applied. `WorkspaceEdit.replace(uri, range, newText)`. One
  `WorkspaceEdit` is one undo step.
- `workspace.onDidCloseTextDocument: Event<TextDocument>`.
- NOT in the d.ts, so **verify items** (the design must not depend on them): (a) whether the change event of
  an edit is delivered before or after the `applyEdit` promise resolves; (b) that VS Code normalizes line
  endings of inserted text to the model EOL (`getText()` after replacing with `\n` in a CRLF document should
  give `\r\n`); (c) whether `applyEdit` replacing a range with identical text dirties the document (assumed
  yes, so we detect no-ops ourselves); (d) `commands.executeCommand('undo')` acts on the active **text**
  editor only (hence the test approach below).

## Design

### What is exposed (decisions)

The board edits one file the user chose; no permission is needed (epic). The surface stays small and leaks no
absolute path.

```ts
interface BoardDocument {
  /** Snapshot of the document metadata. */
  info(): Promise<BoardDocumentInfo>;
  /** Whole text, line breaks normalized to "\n". Over the size cap: rejects with limit-exceeded. */
  getText(): Promise<string>;
  /** Replace the whole text as ONE undoable edit. Same text = no-op: nothing changes, nothing dirties. */
  setText(text: string): Promise<{ changed: boolean; version: number }>;
  /** document.save(); resolves false when the save failed or was cancelled. */
  save(): Promise<boolean>;
  /** Text changed by someone other than this board instance. Returns unsubscribe. No replay. */
  onChange(callback: (change: BoardDocumentChange) => void): () => void;
  /** isDirty changed (edit, save, revert, undo to clean). Returns unsubscribe. No replay. */
  onDirtyChange(callback: (isDirty: boolean) => void): () => void;
}
interface BoardDocumentInfo {
  fileName: string;       // basename only, e.g. "shopping.todo"
  languageId: string;
  isUntitled: boolean;
  isDirty: boolean;
  version: number;        // VS Code document version
  eol: 'lf' | 'crlf';     // what VS Code writes on save
}
interface BoardDocumentChange {
  version: number;
  reason: 'edit' | 'undo' | 'redo';   // 'edit' = anything else (other editor, revert, file reload)
  text?: string;          // LF-normalized; absent when tooLarge
  tooLarge?: boolean;
}
```

Decisions and why:

- **No `uri`, no absolute path.** `fileName` (basename) is enough for display and extension sniffing. No
  `scheme` or `encoding` either. Revisit with the fs API.
- **Text is LF-normalized in both directions.** `getText()` replaces `\r\n` and lone `\r` with `\n` (`info().eol`
  tells what is stored); `setText` accepts any line breaks and the host converts them to the document's EOL.
  A board that parses text never sees CR, and a read/modify/write round trip does not change line endings.
  Raw text was rejected: it forces every board to normalize.
- **Whole-document `setText` only; no `edit(ranges)`.** Phase 2 boards (todo list, report editors) regenerate
  a whole text; ranges bring offset/position semantics (UTF-16 vs line/character, CRLF) and validation for
  little gain. To avoid the usual drawback of a whole replace (cursor, folding and decorations in a text
  editor beside the board reset), the host trims the common prefix and suffix of old and new text and issues
  **one** replace of the differing middle (`documentText.minimalReplace`), never splitting a `\r\n` pair or a
  surrogate pair. Still one undo step. Ranged edits can be added later as a minor bump.
- **`onChange` carries the text**, not just `{version}`. A version-only event costs an extra round trip per
  change and races (the document may change again before `getText` runs); with text the board always holds a
  consistent snapshot. Guard: over `MAX_DOCUMENT_CHARS` (8 MiB of UTF-16 code units) the event carries
  `tooLarge: true` and no text, and `getText`/`setText` reject with `limit-exceeded`. Text events are
  coalesced with a 50 ms trailing debounce, so typing in the text editor posts at most ~20 messages/s.
- **`onDirtyChange` yes** (boards show "modified" or toggle a save button); tiny, same event stream. No
  `onInfoChange`: language changes are close+open of a new `TextDocument` and not worth the surface.
- **No replay** on subscribe (unlike `theme.onChange`): the board calls `info()`/`getText()` for the initial
  state; replaying text would double-send.
- `save()` calls `document.save()` (not `workbench.action.files.save`, which acts on the active editor).
- Error codes (no new ones): bad params `invalid-params`; oversize `limit-exceeded`; closed document or
  `applyEdit` false `internal` with a clear message (`document is closed`, `the edit was not applied`).
- Feature gating: `BOARD_FEATURES` gains `'document'`; new `BASE_FEATURES = ['state','theme'] as const` is the
  default for `buildBootMeta`, `hello` and tabs; `featuresForHost(kind)` in `bootContext.ts` returns
  `BASE_FEATURES` for `'tab'` and `[...BASE_FEATURES, 'document']` for `'editor'`. `BRIDGE_API_VERSION`
  becomes `'0.2.0'`.

### Echo handling (the core of the task)

Goal: a board's own `setText` must not come back as its own `onChange`; other board panels on the document
and the text editor must still see it; an external change racing with a `setText` must not be swallowed.

A purely version-based filter ("skip events whose resulting version equals the version our applyEdit
produced") is fragile: whether the change event arrives before or after the `applyEdit` promise resolves is
unspecified (verify item a), and an external edit can land between our `applyEdit` call and its resolution,
so the version after `applyEdit` is not necessarily the version our edit produced. The design is therefore
**order-independent**: it compares what the board already knows with the document's current content, and uses
versions only to drop stale information.

Each `BoardDocumentSync` instance (one per panel) owns a pure `DocumentEchoTracker` holding the **baseline**:
the LF-normalized text the board last saw and the version it was seen at.

- `seen(text, version)`: the board was given this text (`getText`, or an event we forwarded).
- `beginOwn(text)`: called by `setText` right **before** `applyEdit`; baseline := the new text (LF-normalized);
  the previous baseline is kept for rollback. `failedOwn()` restores it when `applyEdit` returns false or
  throws.
- `shouldNotify(currentText, currentVersion)`: called at flush time. False when `currentText ===
  baselineText` (our own edit, a change and change-back inside the debounce window, or a dirty-only event) or
  when `currentVersion < baselineVersion`; otherwise true and the baseline advances.

Flow in `BoardDocumentSync`:

1. `workspace.onDidChangeTextDocument(e)`: ignore when `e.document.uri.toString()` differs from ours (events
   for other documents). If `e.contentChanges.length > 0`, remember the `reason` (Undo, Redo or other) and
   schedule the debounced flush. Independently compare `document.isDirty` with the last posted value and post
   `document.dirty` `{ isDirty }` on a change.
2. Flush: read the **current** text of the live `TextDocument`, normalize, ask `shouldNotify`; if true post
   `document.change` `{ version, reason, text }`. Because the flush reads the present state, event/promise
   ordering does not matter: if our event fires first, the text equals the pre-set baseline and nothing is
   posted; if an external edit follows our own, the text differs and is posted (it also contains the board's
   own change, which is right: the board receives a consistent snapshot, not a diff).
3. Several panels on one document: each has its own sync and baseline. Panel A's `setText` moves A's baseline
   only; B's baseline is the old text, so B is notified and A is not. The text editor needs nothing.
4. `setText(text)` (serialized, see 5): `assertDocumentText`; if `normalize(text) ===
   normalize(document.getText())` return `{changed:false, version}` without `applyEdit` (no dirty, no undo
   entry). Else `beginOwn`, compute `minimalReplace(document.getText(), text converted to the document's
   EOL)`, build one `WorkspaceEdit.replace(uri, new Range(positionAt(start), positionAt(end)), middle)` and
   `await workspace.applyEdit(edit)`; false -> `failedOwn()` and `BridgeFailure('internal', 'the edit was
   not applied')`; true -> `{changed:true, version: document.version}`.
5. Races: (i) range computed from the live document immediately before `applyEdit` with no await in between;
   VS Code's all-or-nothing/`false` result covers a rejected edit (see Concerns 3); (ii) concurrent board
   requests are serialized by a promise chain in the sync (`getText/setText/save/info`), so baseline updates
   cannot interleave; (iii) closed document: `isClosed` is checked before and after the await; on
   `onDidCloseTextDocument` for our uri the sync disposes itself and later calls reject with `internal`
   (`document is closed`); (iv) panel dispose: `dispose()` clears the timer and subscriptions;
   `BoardBridge.post` is already a no-op after the bridge's own dispose.
6. `getText()` calls `seen(...)` so a later flush does not resend what the board just read.

### Modules (one job each)

| File | Job | `vscode`? |
|---|---|---|
| `src/bridge/documentText.ts` | `normalizeEol`, `minimalReplace(oldText, newText)`, `MAX_DOCUMENT_CHARS`, `assertDocumentText(value)` | no |
| `src/bridge/documentEchoTracker.ts` | `DocumentEchoTracker` (baseline, `seen`, `beginOwn`, `failedOwn`, `shouldNotify`) | no |
| `src/bridge/documentMethods.ts` | `BoardDocumentPort` interface (`info/getText/setText/save`) and `createDocumentMethods(port): BridgeMethod[]` (`document.info`, `document.getText`, `document.setText`, `document.save`) with param validation | no |
| `src/bridge/boardDocumentSync.ts` | `BoardDocumentSync implements BoardDocumentPort, Disposable`: subscriptions, debounce, tracker, `applyEdit`, `save`, posting `document.change` / `document.dirty` through a `post(event, data)` callback; injectable `debounceMs` | yes |
| `src/host/boardBridgeAttach.ts` | `attachBoardBridge(panel, entry, host, services, log): Disposable`: builds the `BoardBridge` (base methods, plus document methods when `host.kind === 'editor'`), the sync, disposes both | yes |
| `src/webview/boardApi.ts` | `createDocument(client)` | no |

Why methods take a **port** instead of extending `MethodContext`: `BoardBridge` already takes a per-instance
method array, so `createDocumentMethods(port)` closes over the panel's port; `MethodContext` and the shared
`BridgeServices` stay unchanged (nothing per panel leaks into shared services). The one shared-table change
is `hello`, whose feature list must be per panel: `BridgeServices` gets an optional `features?: readonly
BoardFeature[]` (default `BASE_FEATURES`) and `attachBoardBridge` passes `{ ...services, features:
featuresForHost(host.kind) }` to that panel's bridge.

### Wiring (`src/extension.ts`, wiring only)

```ts
headFragments: (_entry, host) => [buildBootMeta({ themeKind: services.themeKind(), features: featuresForHost(host.kind) })],
attach: (panel, entry, host) => attachBoardBridge(panel, entry, host, services, log),
```

`boardBridge.integration.test.ts` builds its own hooks; adapt it to the new hook signature (keeps passing
`{kind:'tab'}` behaviour).

### Webview (`src/bridge/protocol.ts`, `src/webview/boardApi.ts`)

- `protocol.ts`: `'document'` in `BOARD_FEATURES`; `BASE_FEATURES`; `BoardApi.document?: BoardDocument`
  ("present iff `has("document")`; editor panels only"); the types above with JSDoc; event-name constants
  `DOCUMENT_CHANGE_EVENT = 'document.change'`, `DOCUMENT_DIRTY_EVENT = 'document.dirty'`; version bump.
- `createDocument(client)`: `info/getText/setText/save` map to `client.request('document.*')` with result
  unwrapping (`getText` returns `.text`); `onChange`/`onDirtyChange` wrap `client.onEvent(...)`, ignore
  malformed payloads and return the unsubscribe; frozen like `state`. `createBoardApi` adds it only when
  `features.includes('document')`.

## Implementation plan

Order: pure modules with tests, then the sync, wiring, webview, integration tests, docs. Implement after
US-008 lands (needs `BoardHostContext`).

- [x] `src/bridge/protocol.ts`: `'document'` feature, `BASE_FEATURES`, version `0.2.0`, event constants,
      `BoardDocument*` types, `BoardApi.document`, JSDoc.
- [x] `src/bridge/bootContext.ts`: default features = `BASE_FEATURES`; add `featuresForHost(kind)`.
- [x] `src/bridge/bridgeMethods.ts`: `BridgeServices.features?`; `hello` returns `services.features ?? BASE_FEATURES`.
- [x] `src/bridge/documentText.ts` + `src/test/bridge/documentText.test.ts`: normalize (`\r\n`, lone `\r`, mixed);
      `minimalReplace` for equal text, insert, delete, middle replace, whole replace, CRLF and surrogate-pair
      edges, empty old/new; type and size validation.
- [x] `src/bridge/documentEchoTracker.ts` + `src/test/bridge/documentEchoTracker.test.ts`: own edit not
      notified; foreign change notified once and baseline advances; own then external notified; failed own
      edit restores the baseline; change and revert inside the window not notified; stale version dropped;
      `seen` after `getText` suppresses a resend.
- [x] `src/bridge/documentMethods.ts` + `src/test/bridge/documentMethods.test.ts` (fake port driven through
      `BoardBridge` + FakeWebview): `setText` params `undefined`/`null`/number/array/`{text: 5}` ->
      `invalid-params`; oversize -> `limit-exceeded`; valid -> port called; result shapes for
      `info/getText/save`; port failure -> `internal`; a bridge built without document methods answers
      `unknown-method`.
- [x] `src/bridge/boardDocumentSync.ts` (constructor `(document, post, { debounceMs = 50, log })`).
- [x] `src/host/boardBridgeAttach.ts`; `src/extension.ts` hooks as above.
- [x] `src/webview/boardApi.ts`: `createDocument`; extend `src/test/webview/boardApi.test.ts`: member only
      with the feature, `has('document')`, request shapes, `getText` unwrapping, `onChange`/`onDirtyChange`
      deliver and unsubscribe, malformed event data ignored, frozen.
- [x] Update the existing version literals (`0.1.0` -> `0.2.0`) in `boardBridge.test.ts`, `bootContext.test.ts`,
      `boardApi.test.ts`, `boardBridge.integration.test.ts`; defaults stay `['state','theme']`.
- [x] `src/test/bridge/boardDocumentSync.integration.test.ts` (real documents from files in an
      `os.tmpdir()` temp dir; `debounceMs` small; `BoardBridge` over a FakeWebview in every case; poll with a
      `waitFor` helper, no fixed sleeps):
      - `setText` changes the text, `isDirty` true, a `document.dirty {isDirty:true}` event is posted and no
        `document.change` reaches the same panel.
      - Two panels (two syncs/bridges) on one document: A `setText` -> B gets `document.change` with the new
        LF text, A gets none.
      - A foreign edit (`workspace.applyEdit` from the test) reaches every panel (`reason: 'edit'`).
      - Undo/redo: `window.showTextDocument(doc)` then `commands.executeCommand('undo')` (works on the active
        text editor of the same model) -> the board gets `document.change` with `reason: 'undo'` and the old
        text, `document.dirty {false}` when back to clean; redo likewise. (Checks verify item d; if the
        command does not act as expected, fall back to a second `applyEdit` for the event path.)
      - No-op `setText` (same text, also LF vs CRLF variants) on a clean document: `changed:false`,
        `isDirty` stays false, `version` unchanged.
      - CRLF file: `getText` has no `\r`, `info().eol === 'crlf'`, `setText('a\nb')` stores `a\r\nb`
        (verify item b); a one-line change leaves the other lines untouched (minimal replace).
      - Save: temp file, `setText`, `save()` -> `true`, file on disk equals the text, `isDirty` false, dirty
        event posted. (Untitled skipped: Save As UI.)
      - Race: `setText` concurrent with a foreign `applyEdit`: final text is consistent and the foreign edit
        is reported (not swallowed); two concurrent `setText` calls both resolve in order.
      - Events of another document never reach the panel; after closing the document or `dispose()` no events
        and later calls reject with `internal`.
      - Gating: a base bridge answers `document.getText` with `unknown-method`; `hello` for the editor
        services lists `document`; `featuresForHost('tab'|'editor')` and boot meta agree.
- [x] README "Your first board": add the rows below to the `boardApi` table and one sentence that `document`
      exists only when the board is opened as a file editor.
- [x] Docs on completion: EPIC-002 table; dashboard; record verify items (a), (b), (c), (d) in Notes. The (EPIC-002 table and dashboard: supervisor; verify items (a)-(e) are in Notes)
      manual run in the test instance is part of US-011's exit check.

README rows to add:

| Member | Meaning |
|---|---|
| `boardApi.has("document")` | True only when the board is open as a file editor |
| `boardApi.document.info()` | `{ fileName, languageId, isUntitled, isDirty, version, eol }` |
| `boardApi.document.getText()` | Whole text with `\n` line breaks |
| `boardApi.document.setText(text)` | Replaces the whole text as one undoable edit; no-op when unchanged |
| `boardApi.document.save()` | Saves the file; resolves `false` when it failed |
| `boardApi.document.onChange(cb)` / `onDirtyChange(cb)` | Changes made by others (text editor, undo/redo, reload) and dirty-state changes; return an unsubscribe function |

## Concerns / Open questions

1. **Whole-text `setText` vs `edit(ranges)`.** Whole text with host-side minimal diff chosen; the diff is
   O(n) per call. Ranged edits can come later as a minor bump.
2. **Events always carry text.** With a large document open beside a board every debounced change posts the
   full text (cap 8 MiB, then `tooLarge`). If heavy, add subscribe/unsubscribe requests so only boards with
   callbacks receive events (not done: a webview reload under a retained bridge would leave subscription
   state to resync).
3. **External edit between range computation and `applyEdit`.** The window is the RPC to the main thread; a
   text `WorkspaceEdit` has no version precondition in the API, so VS Code may apply the replace at a
   shifted place. The result is still a normal undoable edit, and the board receives the actual text via the
   change event. Accepted.
4. **Event/promise order** (verify item a) is irrelevant to correctness; integration tests assert behaviour,
   not order.
5. **Language, encoding and EOL change events** are not exposed (`info().eol` is a snapshot; an EOL change
   leaves normalized text equal and is not forwarded).
6. **`save()` on an untitled document** may open Save As and wait for the user (the 30 s request timeout may
   fire first, the save still happens). Documented in JSDoc.
7. **A board can overwrite the file's content** by design (user opened it with that board; edits are
   undoable and need a save). No permission, per the epic; the board reaches no other document.
8. **Depends on US-008 interfaces** (`BoardHostContext`); if the code differs from the US-008 document,
   align with the code.

## Acceptance criteria

- [x] `boardApi.has("document")` is true and `boardApi.document` exists only in editor panels; board tabs
      have neither; boot meta and `hello` agree; `BRIDGE_API_VERSION` is `0.2.0`.
- [x] `getText()` returns LF text; `setText()` is one undoable edit, dirties the document, works for CRLF
      documents; a no-op does not dirty or bump the version.
- [x] A board's own `setText` is not delivered to its own `onChange`; other panels on the document and the
      text editor see it; undo/redo and text-editor edits reach every panel with the right `reason`.
- [x] `onDirtyChange` fires on edit, save and undo-to-clean.
- [x] `save()` writes the file and resolves `true`.
- [x] Invalid params and oversize text give `invalid-params` / `limit-exceeded`; a closed document and a
      failed `applyEdit` give `internal`; no absolute path is exposed.
- [x] Pure modules have no `vscode` import; `extension.ts` only wires; `MethodContext` unchanged.
- [x] New unit and integration tests pass with `npm test`; `npm run typecheck` and `npm run lint` clean;
      existing tests changed only for the version bump and the hook signature.
- [x] README table updated; verify items (a)-(d) recorded in Notes.

## Review (supervisor, 2026-11-27)

- Baseline-based echo filter accepted: it is order-independent and covers N panels per document (US-008 found that
  a split gives two custom tabs).
- Concerns 1, 2, 3, 5, 6, 7 accepted as written. For Concern 2, keep text in events; revisit only if a real board shows
  a cost.
- Before the board's first `getText` the baseline is empty, so the first change is always forwarded; that is correct.
- US-008 and US-010 have landed in the working tree; align with the code (`src/host/boardPanelHooks.ts`,
  `src/extension.ts`) where it differs from the US-008 document.
- Approved for implementation.

## Notes

### 2026-11-27
- Written from source and `@types/vscode` 1.101 reading only; VS Code was not launched. US-008 was being
  implemented concurrently, so this plan targets its document, not its in-progress source.

### 2026-11-27 (implementation)
- Implemented as planned; `npm run typecheck`, `lint` and `npm test` (177 passing) are green. New files: `src/bridge/{documentText,documentEchoTracker,documentMethods,boardDocumentSync}.ts`, `src/host/boardBridgeAttach.ts` (+ unit and integration tests). `attachBoardBridge` takes an optional `{ documentDebounceMs }` test seam.
- Verify (a): the change event is delivered BEFORE the `applyEdit` promise resolves (order `event>resolved`); the design does not depend on it.
- Verify (b): confirmed. Inserting `\nNEW` into a CRLF document stores `\r\n` (result `X\r\nNEW\r\nv2\r\n`); also `setText` of LF text on a CRLF file stores CRLF and leaves other lines untouched.
- Verify (c): `applyEdit` replacing a range with identical text DOES dirty the document (`isDirty` true), so the host's own no-op detection in `setText` is needed (and tested).
- Verify (d): confirmed. `commands.executeCommand('undo'/'redo')` after `showTextDocument` acts on that document; events carry `reason` undo/redo and dirty returns to false on undo-to-clean.
- New finding (e), refines Concern 3: when a foreign edit lands between our range computation and `applyEdit`, VS Code does NOT apply the stale edit: `applyEdit` resolves `false`. The board gets `internal` "the edit was not applied", the baseline is restored (`failedOwn`), and the foreign change is forwarded as `document.change`. The board should retry after the change event.
- Not covered by an integration test: a real document close (VS Code did not close the model within 15 s after closing editors). The closed path is covered through `dispose()` (shared `closed` flag, message "document is closed"). Manual check in the isolated test instance left to the supervisor/US-011.
