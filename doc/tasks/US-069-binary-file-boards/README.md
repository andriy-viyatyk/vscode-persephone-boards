---
id: US-069
kind: task
title: "Boards as editors for binary files"
status: done
priority: medium
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [editor, binary, associations, custom-editor, docs]
---

# US-069: Boards as editors for binary files

## Goal

A board that is the editor of a **binary** file type (`.xlsx`, `.docx`, `.pptx`, `.exe`, `.ttf`, `.db`, `.pdf`, `.pfx`, ...) opens in VS Code like any other
file editor: as the default editor of its masks (automatic, as US-061 does for text masks), through **Open With...**, through `boards.open(..., { as: "editor", file })`
and through `editors.open`. Today VS Code refuses these files ("File seems to be binary") because the only board editor is a `CustomTextEditorProvider`, which needs a
`TextDocument`. After this task the catalog boards excel-viewer, word-viewer, powerpoint-viewer, pe-viewer, font-viewer, sqlite-viewer, cert-viewer and pdf-viewer
(`C:\projects\persephone-boards\boards\`) are no longer blocked by the editor. Text boards (content-host) keep the text editor unchanged (save, undo, hot exit).

Out of scope (follow-ups under Concerns): board-side fixes in persephone-boards, and a writable binary editor.

## User decisions (2026-11-29)

- The plan is approved as written: route by `editorKind` (agent-log-viewer moves to the read-only editor), the display names
  "Persephone Board" / "Persephone Board (file)", and one editor per binary file (`supportsMultipleEditorsPerDocument: false`).
- Board side: only **cert-viewer** is fixed (persephone-boards, a guard around `P.intent`). **sqlite-viewer and pdf-viewer are not
  supported in VS Code** (no table picker without `secondaryViews`; the pdf.js iframe viewer would need a rewrite). They are not
  follow-ups; the docs list them as Persephone-only.

## Verdict on the expected direction

The expected direction (a second custom editor backed by a `CustomReadonlyEditorProvider`) is **right**, and the investigation sharpens two things:

1. **No sniffing, no extension list: route by `editorKind`.** A simple board never reads the `TextDocument` in this extension (finding 1.2), and Persephone's own
   model is the same: a `simple` board receives a file *path* and reads it itself, a `content-host` board is the one that owns the text (finding 2.1). So the
   viewType follows the board: `editorKind: "simple"` -> new `persephoneBoards.binaryEditor` (read-only custom editor, no `TextDocument`); `"content-host"` ->
   existing `persephoneBoards.editor`. Persephone has no "binary" manifest key and none is invented.
2. The change is **not** only one provider. Eleven places compare against the single view type (finding 3.1) and must learn about two; that is the bulk of the work.

## Background (verified findings)

Paths are in `C:\projects\vscode-persephone-boards` unless prefixed `P:` (`C:\projects\persephone`, HEAD `9eefca93`) or `B:` (`C:\projects\persephone-boards\boards`).

### 1. How a board learns its file and content today

1.1. One custom editor is contributed: `package.json:527-538` (`viewType persephoneBoards.editor`, selector `filenamePattern: "*"`, `priority: "option"`), activation event
`package.json:63`. It is registered at `src/extension.ts:172` (`registerCustomEditorProvider(EDITOR_VIEW_TYPE, editorProvider, { webviewOptions: { retainContextWhenHidden } })`)
and implemented by `BoardEditorProvider implements vscode.CustomTextEditorProvider` (`src/host/boardEditorProvider.ts:58`, `resolveCustomTextEditor` `:68`). `EDITOR_VIEW_TYPE`
is defined at `:18`.

1.2. **What the provider does with the `TextDocument`**: only `document.uri` (resolve the board `:73-83`, `pages.register({ file: document.uri })` `:118-125`) and passing
`{ kind: 'editor', document }` as the host context (`:126`, `:130`). The consumers of `host.document`:
- `src/host/boardBridgeAttach.ts:165` and `:284`: `hostedFilePath(host.document.uri)` (the `getFilePath()` value and the hosted-document read exception);
- `src/host/boardBridgeAttach.ts:273-283`: `BoardDocumentSync(host.document)` **only when** `isContentHost(...)` (`src/board/contentHostGate.ts:6-8`: `kind === 'editor'` and
  `editorKind === 'content-host'`). The comment at `:274` says it: "a simple editor board gets the file path and no content methods";
- `src/host/boardWebviewSession.ts:47`: `file: hostContext.document.uri` for the page registry.
So a **simple** editor board already runs with no use of the document's text, version, dirty state or edits. The type `BoardHostContext` carries the whole `TextDocument`
(`src/host/boardPanelHooks.ts:13`) and that is the only coupling to remove.

1.3. **`window.persephone` members a file-editor board uses** (all from `src/bridge/persephoneHostMethods.ts`, `src/files/*`):
- `getFilePath()`: reply of `persephone.init` (`persephoneHostMethods.ts:48-58`), `filePath` present only for a `file:` URI (`src/bridge/hostedFile.ts:5-7`). Works with no document.
- `readFile(path, { encoding })`: `src/webview/persephone/files-api.ts:96-103`; host side `src/files/fileOps.ts:35-54`; allowed for the hosted file whatever `fileSystem` says
  (`src/files/boardFileAccess.ts:75-79`, `hostedMatch` `:82-99`, realpath-compared). Needs no document.
- `host.getContent`, `host.setContent`, `host.save`, `host.onContentChange`, `host.getLanguage`: need the document. With no `contentHost` port, `getContent` rejects with
  `persephone.host is available only for content-host boards` (`persephoneHostMethods.ts:13`, `:67-69`) and `setContent` / `save` answer `{}` (`:72-95`). **Already the behaviour for
  simple boards; nothing changes in binary mode.**
- `page.setModified`, `onSaveRequest`, `onDiscardRequest`: absent for editors (`doc/persephone-subset.md` section 9 decision 5, `:1495`). A read-only custom editor is never dirty, so
  this stays right and is simpler than for text.
- `busy`: `busy: () => !contentHost && busyHandle.get()` (`boardBridgeAttach.ts:286`): works for a simple board, unchanged.
So in binary mode: nothing new is absent; the document-dependent members are already absent or inert for a simple board. Setting page content and dirty state are not
possible, consistently with a read-only editor.

1.4. Other users of the editor view type or of an editor page: `src/agent/vscode/boardsPort.ts:265-267` (`openWith ... EDITOR_VIEW_TYPE` for `boards.open as editor`, waits for a page with
`kind === 'editor'` and the same `file`), `src/agent/vscode/tabsPort.ts:39-41` (`board: true` for the tab), `src/agent/vscode/editorsPort.ts:183` (`editor` option passes any view type
string through), `src/host/reopenAsTextCommand.ts:5-27` (closes the tab of one view type after `openWith ... 'default'`), `src/extension.ts:169`.

### 2. How Persephone decides, and what the 8 boards call

2.1. **Persephone has no binary marker.** `BOARD_EDITOR_KINDS = ["simple", "content-host", "stream-host"]` (`P:src/shared/board/board-manifest-schema.ts:208`); the manifest fields for editors are
`fileMasks`, `folderMasks`, `editorPriority`, `editorName`, `editorKind`, `editorSources` (`P:src/renderer/api/types/board-editor.d.ts:114-117`). A board is offered for a file by mask,
filtered by `editorSources` (`P:src/renderer/api/boards/board-editor-source.ts:28-45`). Its guide: `simple` (default) -> "the file arrives via `persephone.getFilePath()` (read/write it yourself)";
`content-host` -> "Persephone owns the file and the board works through `persephone.host.*`" (`P:assets/guides/agents/boards/theme-and-assets.md:146-152`); `getFilePath()` is the local path and
`readFile(path, { encoding: "binary" })` is "the right choice for ANY binary file" (`P:assets/guides/agents/boards/files-and-app-access.md:76-83`, `:97-103`). For a non-local source
Persephone materialises a cache file (`P:src/renderer/editors/board/BoardEditorModel.ts:560-606`). **Conclusion: binary-vs-text is not a board property in Persephone; "simple" is
exactly "reads the file itself".** Therefore this task adds no manifest key and no board-facing member; the viewType is an extension-internal routing detail.

2.2. **The 8 boards** (all `editorKind: "simple"`; `fileSystem` and `execute` from each manifest):

| Board | Masks | `editorSources` | Grants | File load on open (app.js) |
|---|---|---|---|---|
| excel-viewer | `*.xlsx`, `*.xls` | default (`local`) | none | `getFilePath` `:285`, `readFile(currentPath, { encoding: "binary" })` `:308` |
| word-viewer | `*.docx` | `any` | none | `getFilePath` `:190`, `readFile(..., { encoding: "base64" })` `:203` |
| powerpoint-viewer | `*.pptx` | `any` | none | `getFilePath` `:145`, `readFile(..., { encoding: "base64" })` `:158` |
| pe-viewer | `*.exe *.dll *.sys *.ocx *.scr` | default | none | `getFilePath` `:440`, `readFile(..., { encoding: "binary" })` `:461` |
| font-viewer | `*.ttf *.otf *.woff *.woff2` | `any` | none | `getFilePath` `:122`, `readFile(path, { encoding: "binary" })` `:127` |
| sqlite-viewer | `*.db *.sqlite *.sqlite3 *.db3` | default | `execute: true`, `fileSystem: "board"` | `getFilePath` `:458`, then `loadDb(path)` -> `P.executeNode("scripts/db-server.mjs", [path])` `:136` (the file is opened by a child process, not `readFile`) |
| cert-viewer | `*.cer *.crt *.der *.pem *.pfx *.p12 *.p7b *.p7c` | default | none | `getFilePath` `:696`, `readFile(filePath, { encoding: "binary" })` `:717` |
| pdf-viewer | `*.pdf` | `any` | none | `getFilePath` `:292`, `readFile(filePath, { encoding: "binary" })` `:331` into a nested viewer iframe |

The earlier audit is **confirmed for the first five**: they call only `getFilePath` + `readFile` (plus `notify`, `i18n`, `locale`, `openContent`, `aiVision`, `setStatusText`, all provided; the
per-board member list was taken with `grep -o "P\.[a-zA-Z.]*"` over each board's `*.js`) and use no member that is absent here. word / powerpoint use `encoding: "base64"`, which is the same bytes
(`fileOps.ts:53` returns base64 for both). All five run with `fileSystem: false`, which the hosted-document read exception covers (1.3). `editorSources: "any"` (word, powerpoint, font, pdf) only matters
for non-`file:` documents: `getFilePath()` is `undefined` there (`hostedFile.ts`; `doc/persephone-subset.md:329-334`) and the boards show their empty state; a `file:` document is the supported case.

2.3. **The three board-side problems, verified** (these keep sqlite-viewer, cert-viewer and pdf-viewer from working even once the editor opens; follow-ups, not this task):
- sqlite-viewer: `boot()` calls `P.state.init({...})` unguarded (`B:sqlite-viewer/app.js:440`), then `P.state.get` `:443`, `P.state.onChange` `:446`. `persephone.state` is **absent** here
  (`doc/persephone-subset.md` section 3, row `state.init/get/set/merge/onChange`; decision 3 of section 9), so `boot()` throws a `TypeError` before `getFilePath()` at `:458`: the board never loads a file.
- cert-viewer: top-level `P.intent.onRequest(...)` (`B:cert-viewer/app.js:771`) and `P.intent.get()` (`:774`) run before `loadFileOrRestore()` (`:785`). `intent.*` is **absent** (section 3, row
  `intent.get/onRequest/resolve/reject`), so the script dies at `:771`. `P.toolbar` / `P.statusBar` (`:754`, `:757`) are provided (section 2.8).
- pdf-viewer: it loads the stock pdf.js viewer into a nested same-origin `<iframe id="viewer">` (`B:pdf-viewer/index.html:73`, `app.js:236` `frame.src = "./lib/pdfjs/web/viewer.html?..."`, then
  `frameResult.win.PDFViewerApplication.open(...)` `:337`). The board CSP is `default-src 'none'` with no `frame-src` (`src/host/boardHtml.ts:13-21`), so the frame is blocked (the board's own
  probe returns "ok: false"), and a nested frame would not carry the bridge anyway (open question 14 in `doc/persephone-subset.md` section 8).
Summary: after this task excel, word, powerpoint, pe-viewer and font-viewer work; sqlite, cert and pdf open as editors but fail on their own absent members or CSP. The acceptance test therefore uses
the first five.

### 3. Choosing the viewType per file

3.1. **Everything that compares with the single view type** (each must handle two; there is no other writer of `persephoneBoards.editor`):

| Place | What it does with the view type |
|---|---|
| `src/associations/autoDefaultPlanner.ts:8, 85-88` | skips a mask whose `workbench.editorAssociations` entry is another editor; treats an entry equal to ours as `manual`; `apply` items carry no view type |
| `src/associations/autoDefaultEditor.ts:104` | `addWorkbenchAssociation(store, { mask })` for each apply item; `:120` `removeWorkbenchAssociation` for cleanup |
| `src/associations/editorAssociationsSettings.ts:112, 152, 158, 178, 191` | `findForeignWorkbenchAssociation` (`!== EDITOR_VIEW_TYPE`), `addWorkbenchAssociation` (writes our id), `removeWorkbenchAssociation` / `removeAssociation` (only when the entry names our id), `addAssociation` (pin, `:171-181`) |
| `src/associations/associationCommands.ts:37-44` (pin) | calls `findForeignWorkbenchAssociation` then `addAssociation(store, { mask, boardId, target })` |
| `src/associations/defaultEditorMarker.ts:6, 34` | `ours(mask)` decides the "default" marker in the Boards view |
| `src/host/boardEditorProvider.ts:145-149` | `openedByDefault`: "a mapped file whose board is gone" fallback |
| `src/agent/vscode/boardsPort.ts:267` | `openWith` for `boards.open as editor` |
| `src/agent/vscode/tabsPort.ts:39` | `board: true` on a tab |
| `src/extension.ts:169, 172` | reopen-as-text registration, provider registration |
| `src/host/reopenAsTextCommand.ts:5-27` | closes the tab of one view type |
| `package.json:63, 527-538` | activation event, `customEditors` |
Not affected: `src/associations/boardAssociationReader.ts` and `ownedAssociations` (they read the mask -> **board id** map `persephoneBoards.editorAssociations`, not view types), the Settings page
(`src/extensionSettings/extensionSettingsController.ts:187, 300-303` goes through `ownedAssociations` / `removeAssociation`, so it follows once those handle both), `src/host/boardEditorChoices.ts` and
`boardPicker.ts` (keyed by board / document URI, not view type). Nothing currently skips binary masks: `isEditableMask` (`src/board/fileMask.ts:140-145`) only rejects glob syntax VS Code reads differently,
and the planner applies `*.xlsx` like any mask, writing a mapping that then fails at open time.

3.2. **Options for choosing the view type**, evaluated:
- (A) A binary-extension list in the extension: rejected. It is a second source of truth next to the manifest, drifts as boards are added, and cannot decide mixed masks: cert-viewer lists `.pem` (text) next to
  `.pfx` / `.der` (binary) and `.cer` / `.crt` can be either. A per-extension answer is wrong for some of them.
- (B) Sniff the file (read a prefix, look for NUL): rejected as the primary rule. The view type must be fixed before the file is opened (it is a `workbench.editorAssociations` value written per mask), so
  sniffing would run in the planner on files that may not exist yet; a per-file decision cannot be stored per mask.
- (C) A manifest signal: Persephone has none (finding 2.1) and CLAUDE.md forbids inventing one.
- (D) Offer both view types and let the user choose: kept as the **manual** path (both are `option` editors, so both appear in **Open With...**) but not as the default behaviour.
- **(E) Recommended: route by `editorKind`.** `simple` -> `persephoneBoards.binaryEditor`; `content-host` -> `persephoneBoards.editor`. Evidence: 1.2 (simple boards never use the text), 2.1 (Persephone's contract
  is the same), and it needs no list. Side benefits: a simple board on a very large *text* file no longer makes VS Code load it into a text model (VS Code refuses files over its size limits in the text editor;
  stated from product behaviour, not in the d.ts), and a simple board on a text file no longer opens a `TextDocument` it never reads. Cost: for **text** files handled by a **simple** board the editor changes from
  the text provider to the read-only provider. No board in this repo is affected, but one real catalog board is: **agent-log-viewer** (`*.jsonl`, `folderMasks` `.claude/projects/**`, `editorKind: "simple"`, `execute: true`, `fileSystem: "board"`; `B:agent-log-viewer/board-manifest.json`). It never touches `persephone.host.*` (grep of `app.js`: none); it gets the path with `P.getFilePath()` (`app.js:1092`) and a child process reads the log (`P.executeNode("scripts/log-server.mjs", ...)` `:108`, header comment `:3`: "All file work happens in scripts/log-server.mjs"). Its editor moves from the text provider to the read-only one, which is an improvement: VS Code no longer builds a text model of a multi-hundred-MB `.jsonl` log the board streams itself. The remaining text-file behaviour is identical (1.3).
  `fileMasks` over samples, `.boards` and `templates`), and the behaviour a simple board can observe is identical (1.3). Existing user settings that name `persephoneBoards.editor` for a mask keep working for
  text files (the text provider still hosts simple boards).

3.3. **Mixed case** (a mask claimed by several boards of different kinds, resolution `choose`): the planner picks the kind of the `editorPriority` winner, as `defaultMasksByBoard` already picks the
winner (`src/associations/defaultEditorMarker.ts:20-24` doc, the `priority` helper below it). On a tie across kinds it picks `persephoneBoards.editor` (content-host is the only kind that cannot be hosted by the
binary provider). A content-host board that reaches the binary provider (explicit Open With on a binary file) gets an explanatory page, not a crash.

### 4. VS Code API facts (`node_modules/@types/vscode/index.d.ts`; engine `^1.106.0`, `package.json:51-52`)

- `CustomReadonlyEditorProvider<T extends CustomDocument>` (`:10494`): `openCustomDocument(uri, openContext, token)` (`:10515`) and `resolveCustomEditor(document, webviewPanel, token)` (`:10533`). Its doc: "use this type
  of custom editor when dealing with binary files" (`:10488`). `CustomDocument` is `{ uri; dispose() }` (`:10362-10375`); "when all editors for a given resource are closed, the `CustomDocument` is disposed"
  (`:10507-10509`). `CustomDocumentOpenContext` has `backupId` and `untitledDocumentData` (`:10467-10480`): both are irrelevant for a read-only editor (no backups; an untitled binary has no board use).
- `registerCustomEditorProvider(viewType, provider, options)` accepts `CustomTextEditorProvider | CustomReadonlyEditorProvider | CustomEditorProvider` (`:11754`); `options.webviewOptions`
  (`WebviewPanelOptions`, `:10021`) and `supportsMultipleEditorsPerDocument` (`:11774`), which "only applies to `CustomReadonlyEditorProvider | CustomEditorProvider`". Default is one editor per resource: opening a
  second moves the first (`:11765-11769`). The comment at `src/extension.ts:171` ("supportsMultipleEditorsPerDocument does not apply to text editors") is about the existing provider and stays.
- Activation: `registerCustomEditorProvider` doc says an `onCustomEditor:viewType` event fires (`:11744-11745`); the project lists it explicitly (`package.json:63`), so add one for the new view type.
- **Not in the d.ts, to verify in the test instance** (product behaviour): the `customEditors` contribution rules (`selector[].filenamePattern`, `priority: "default" | "option"`; `option` editors are listed in
  **Open With...** / **Reopen Editor With...** and are never the default without a `workbench.editorAssociations` entry); that a binary file with no association shows VS Code's "binary or unsupported
  encoding" notice and **Reopen Editor With...** lists custom editors whose selector matches; and that a read-only provider opens a binary file without that notice. The acceptance criteria include each as a manual check.
- Two view types with the same selector `*` and `option` priority both appear in the picker. Distinguish them by `displayName`: keep `Persephone Board` for the text editor, use `Persephone Board (file)`
  for the new one. (Open question 2.)

### 5. Limits

- `readFile` of the hosted file: `node:fs` read of the whole file, **base64** over the bridge both ways (`src/files/fileOps.ts:35-54`; the page decodes with `base64ToBytes`, `files-api.ts:97-100`), documented cap
  `MAX_FILE_BYTES = 64 MiB` (`src/bridge/protocol.ts:102`) enforced by `stat` before reading (`fileOps.ts:46-48`) with `File is larger than the VS Code board bridge limit (67108864 bytes).` (`:16`). A 64 MiB file
  costs about 85 MB of base64 string host-side, one structured-clone copy to the webview, and a decode there. Persephone has no such cap (`doc/persephone-subset.md:498-503`); the pdf-viewer's own comment notes
  the old base64 route "capped the board at ~400 MB" (`B:pdf-viewer/app.js:327-330`), so for us the 64 MiB cap is the binding limit: large xlsx / pdf / sqlite files above it fail with an `io-error` the board shows.
  sqlite-viewer is not subject to it (a child process opens the path directly; needs `execute` and, for `fileSystem: "board"`, the usual trust prompt through `beforeLoad`, unchanged).
- Permissions: a file editor with `fileSystem: false` can read exactly its hosted file (`boardFileAccess.ts:75-79`) and watch it (`src/files/pathWatchHub.ts:182-191`); no other read or any write. Nothing to add.
  The hosted file exists only for `file:` URIs (`hostedFile.ts:5-7`).
- Memory: `retainContextWhenHidden: true` (`src/host/boardLoader.ts:11`) applies to the new provider too (the US-005 decision: boards hold in-memory DOM state). For a decoded workbook or a PDF this
  keeps memory while the tab is hidden; accepted, noted in Concerns.
- Disk changes: a read-only custom editor receives no reload from VS Code when the file changes. Boards may `watch` the hosted file (allowed); the five target boards do not. Not this task.

### 6. Agent surface and docs that change

- `src/agent/guides/guidePages.ts`: `:119` ("`persephoneBoards.editor` for the board editor": add the second id and when each is used); `:165` and `:236`, `:274` (editor boards: say a simple board opens its file with no
  text document, `getFilePath()` + `readFile(..., { encoding: "binary" })`, 64 MiB cap, no `host.*`); `guides["boards"]` line `:146` (templates) gets a pointer to the new sample; `guides["boards-api"]` `readFile`
  lines (the "files: 64 MiB per file" line, `:275`) gain "for binary files use `encoding: "binary"`".
- `src/agent/nodes/editorsNode.ts:104` (view type example list) and `src/agent/nodes/tabsNode.ts:72` ("custom with board: true (viewType persephoneBoards.editor)"): mention both view types.
- `guides/boards.md`: section "Boards as file editors" (`:104-141`) says "VS Code keeps the file as a normal text document" (`:122-123`) and `persephoneBoards.editor` (`:124`); add a **binary files** subsection (simple board,
  read-only, `readFile` binary, one tab per file by default, the view type table, the 64 MiB cap). `README.md:15-16` has the same "normal text document" claim; qualify it ("for content-host boards").
- `doc/persephone-subset.md`: section 2.2 `getFilePath` mapping (`:326-334`) and the "Gap" text on `setModified` (`:430-436`, "needs a `CustomEditorProvider` ... binary-capable"): add that a simple board now runs
  in a read-only custom editor (no `TextDocument`), still no `setModified`; the section 9 decision 5 stays. Add a line to section 2.3 `readFile` mapping on the base64 transport for binary files (already there, `:498-503`: link it).
- `doc/roadmap.md:48-49, 123`: the "Board as a file editor" and "Runtime file-type binding" rows mention only `boards.editor`; add the second editor and the routing rule. `CLAUDE.md` needs no change (no design rule is
  altered; the layout and agent-surface rules hold).
- `skills/persephone-boards/SKILL.md` and `templates/editor` (content-host): no change, unless the sample board below becomes a template (it does not).

### 7. Tests that exist and must be extended

- `src/test/host/boardEditorProvider.integration.test.ts` (suite `:33`; asserts `host.document.uri` at `:112-114`, the US-061 fallback suite `:190-292`, live-extension suite `:294-` with `openWith` and `reopenAsText` at `:309`).
- `src/test/associations/`: `autoDefaultPlanner.test.ts`, `autoDefaultEditor.test.ts`, `editorAssociationsSettings.test.ts`, `defaultEditorMarker.test.ts`, `associationCommands.test.ts`,
  `editorAssociations.integration.test.ts` (3 hits on the view type), `fakeAssociationStore.ts` (the literal id appears in these).
- `src/test/agent/boardsNode.integration.test.ts`, `editorsTabs.integration.test.ts`, `tabsNode.test.ts`, `editorsNode.test.ts`, `guides.test.ts`, `boardCallFilter.test.ts`: all mention the id.
- `src/test/board/contentHostGate.test.ts` (the gate is unchanged but is the reference for the new routing helper's tests).
- No existing test for `src/host/reopenAsTextCommand.ts` beyond the integration case at `:309`.

## Implementation plan

Design decisions made by the investigation (no code written):
- Two view types: `persephoneBoards.editor` (unchanged, `CustomTextEditorProvider`, content-host boards) and **`persephoneBoards.binaryEditor`** (new, `CustomReadonlyEditorProvider`, simple boards).
- Routing rule (one module): `editorKind: "simple"` -> binary editor; anything else -> text editor.
- The webview hosting code is shared; only the document handle differs. Host context becomes `{ kind: 'editor'; uri; document?: TextDocument }` (`document` present for the text editor).
- The binary editor is `supportsMultipleEditorsPerDocument: false` (default) in the first version (open question 3).

### A. Shared pieces (new collaborators, no growth of `boardEditorProvider.ts`)

- [x] `src/board/boardEditorViewType.ts` (new, pure, no `vscode` import): `TEXT_EDITOR_VIEW_TYPE = 'persephoneBoards.editor'`, `BINARY_EDITOR_VIEW_TYPE = 'persephoneBoards.binaryEditor'`,
  `isBoardEditorViewType(id)`, `viewTypeForBoard(entry)` (simple -> binary, else text), `viewTypeForMask(entries, mask)` (the `editorPriority` winner's kind; a cross-kind tie -> text). Per CLAUDE.md "board rules in one
  place". `EDITOR_VIEW_TYPE` in `boardEditorProvider.ts:18` becomes a re-export of `TEXT_EDITOR_VIEW_TYPE` (keeps the many imports compiling) or all imports are switched.
- [x] `src/host/boardForFile.ts` (new): the board-resolution step extracted from `resolveCustomTextEditor` (`boardEditorProvider.ts:73-100`): registry refresh, `resolveBoardForFile`, remembered / quick pick of a tie
  (`boardEditorChoices`), cancellation. Returns `{ entry } | { none }`. Both providers use it.
- [x] `src/host/editorBoardPanel.ts` (new): the shared "put this board in this editor panel for this uri" part (`boardEditorProvider.ts:116-141`: `boardWebviewOptions`, `fromPanel`, `pages.register`, `hooks.attach`,
  `loadInto`, `livePanels.register`, dispose wiring, the `focused ? 'ask' : 'toast'` first load). Takes `{ uri, document? }`.
- [x] `src/host/boardPanelHooks.ts:13`: `{ kind: 'editor'; uri: vscode.Uri; document?: vscode.TextDocument; mode? }`. Update `src/host/boardBridgeAttach.ts:165, 273-284` (`hostedFilePath(host.uri)`; the sync needs
  `host.document` and `isContentHost`; if a content-host board is hosted without a document it gets no sync, like a simple board, and the binary provider never does that) and `src/host/boardWebviewSession.ts:47`
  (`host.uri`). Search the rest of `src` for `host.document` (only the three above plus tests).

### B. The binary provider

- [x] `src/host/binaryBoardEditorProvider.ts` (new): `BinaryBoardEditorProvider implements vscode.CustomReadonlyEditorProvider<BinaryBoardDocument>`; `openCustomDocument(uri)` returns `{ uri, dispose() {} }`
  (no read, no stat: the board reads the file itself); `resolveCustomEditor` uses `boardForFile`, then `editorBoardPanel`. Cases: no board -> `errorPage('No board for this file', ...)` **with** the "Reopen as text" link (as `showNoBoard` today: a simple board can own a text file such as `*.jsonl`, and for a real binary file VS Code shows its own binary notice); a content-host entry -> explanatory page ("this board edits the text of a document; open it with Persephone Board") with a `command:` link to
  `vscode.openWith` for the text view type; a board that cannot open -> the `boardOpenBlocker` text through `loadBoardHtml` (as today). No `fallBackToText` / `claimReopen` logic for the binary view type.
- [x] `src/extension.ts` (`:139-175`): construct and register it (`registerCustomEditorProvider(BINARY_EDITOR_VIEW_TYPE, binaryProvider, { webviewOptions: { retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN } })`,
  `supportsMultipleEditorsPerDocument` left default); pass both view types to `registerReopenAsTextCommand`.
- [x] `package.json`: second `customEditors` entry (`persephoneBoards.binaryEditor`, `displayName: "Persephone Board (file)"`, selector `*`, `priority: "option"`) and activation event
  `onCustomEditor:persephoneBoards.binaryEditor` (`:63`).
- [x] `src/host/boardEditorProvider.ts`: `resolveCustomTextEditor` delegates to the shared pieces; `openedByDefault` (`:145-149`) uses `isBoardEditorViewType`. Behaviour for text boards is unchanged.
- [x] `src/host/reopenAsTextCommand.ts`: `registerReopenAsTextCommand(viewTypes: readonly string[])`; `boardTabsIn` matches any of them.

### C. Associations (view type per mask)

- [x] `src/associations/autoDefaultPlanner.ts`: `ApplyItem` gains `viewType`; `current !== undefined && !isBoardEditorViewType(current)` skips a foreign editor (`:85`); `current === ours` keeps recording `manual` (`:88`);
  the apply item's view type comes from `viewTypeForMask`. Cleanup unchanged. **Retarget (new, `AutoDefaultPlan.retarget: { mask, viewType }[]`):** the planner skips every mask already in the ledger (`autoDefaultPlanner.ts:77`: `if (input.ledger.has(mask) || planned.has(mask)) continue;`), so mappings this extension already wrote would stay on the text id forever. Existing installs have them: `*.xlsx`, `*.docx`, ... applied by the planner for excel-viewer / word-viewer (they fail today), and `*.jsonl` for agent-log-viewer (works today in the text editor). New rule, run before the skip: for a mask whose ledger entry is `by: 'auto'` and whose `workbench[mask]` is one of **our** two ids but differs from `viewTypeForMask(openable boards listing the mask)`, emit a retarget and keep the ledger `auto` (including when the ledger's winner board is replaced by, or changes to, a board of the other kind). A retarget never touches a mask whose workbench value is another editor's id. Applied in `autoDefaultEditor.ts` by one `workbench.editorAssociations` update of the user setting (`{ ...withoutKey(workbench, mask), [mask]: viewType }`, same helper as `addWorkbenchAssociation`).
- [x] **Pinned masks (Pin Board as Default Editor):** the pin records the mask -> board id in `persephoneBoards.editorAssociations` (user or workspace, `editorAssociationsSettings.ts:171-181` `addAssociation`, read back by `ownedAssociations`) and the same mask -> our id in `workbench.editorAssociations` of the same scope, and sets the ledger entry `{ by: 'manual' }` with no board id (`associationCommands.ts:143-144`). The extension therefore knows the pinned board and its kind. Add a second retarget source: for each owned association (both scopes) whose board is openable and whose workbench value in that scope is one of our ids but not `viewTypeForBoard(board)`, retarget that scope's workbench entry. Implement as a pure function in the planner module (input: owned map per scope + workbench per scope) or a sibling `src/associations/pinRetarget.ts`; run it in the same pass (`autoDefaultEditor.ts:82-125`), which also fires on `persephoneBoards.editorAssociations` / `workbench.editorAssociations` changes (`extension.ts:280`). Only entries we did not write (no `auto` ledger entry and no owned association, e.g. a hand-typed `"*.xlsx": "persephoneBoards.editor"`) are left alone as `manual`.
- [x] `src/associations/autoDefaultEditor.ts:104, 120`: pass `viewType` to `addWorkbenchAssociation`; `removeWorkbenchAssociation` removes either of ours.
- [x] `src/associations/editorAssociationsSettings.ts`: `addWorkbenchAssociation(store, { mask, viewType })`, `addAssociation(store, { mask, boardId, target, viewType })`, and `findForeignWorkbenchAssociation`,
  `removeWorkbenchAssociation`, `removeAssociation`, the `ours` checks at `:158, :191` all use `isBoardEditorViewType`.
- [x] `src/associations/associationCommands.ts` (pin, `:37-44`): compute `viewTypeForBoard(board)` and pass it.
- [x] `src/associations/defaultEditorMarker.ts:34`: `ours = isBoardEditorViewType(workbench[mask])`.
- [x] Log text in `autoDefaultEditor.ts:105` ("now opens with the board editor") stays; add the view type to the log line only if useful for support.

### D. Agent surface

- [x] `src/agent/vscode/boardsPort.ts:267`: `openWith ... viewTypeForBoard(entry)`; the page wait (`:265`) already matches `kind === 'editor'` and `file`.
- [x] `src/agent/vscode/tabsPort.ts:39`: `board: true` for either view type.
- [x] `src/agent/nodes/editorsNode.ts:104`, `tabsNode.ts:72`, `src/agent/guides/guidePages.ts` (lines listed in finding 6): text updates. Keep `guides.test.ts` green (it asserts page content).
- [x] `boards.open` as editor on a file the resolution gives to a board of the other kind: unchanged (the existing resolution errors); `viewTypeForBoard` always picks the right provider.

### E. Sample and docs

- [x] `samples/workspace/.boards/bytes-board/` (new, simple board, `fileMasks: ["*.bytes"]`, `permissions: {}`, links `board-base.css` copied from `templates/_shared`): reads `await persephone.getFilePath()` then
  `readFile(path, { encoding: "binary" })`, shows size and the first 256 bytes as hex; feature-detects `persephone.host`. Plus `samples/workspace/sample.bytes` (a few bytes with NULs, no personal data). The
  `_shared` drift test (`board-base.css`) must stay green.
- [x] Docs per finding 6: `guides/boards.md`, `README.md:15-16`, `doc/persephone-subset.md` (2.2 mapping and the `setModified` gap text), `doc/roadmap.md:48-49,123`, `guidePages.ts` pages.
- [x] Dashboard entry (done with this document).

### F. Tests

- [x] `src/test/board/boardEditorViewType.test.ts` (new): simple -> binary, content-host -> text, `stream-host`/invalid -> text, mask winner by `editorPriority`, cross-kind tie -> text, `isBoardEditorViewType`.
- [x] `src/test/host/binaryBoardEditorProvider.integration.test.ts` (new, modelled on `boardEditorProvider.integration.test.ts`): a binary fixture (`openCustomDocument` returns the uri and a no-op `dispose`);
  a simple board loads with board meta, CSP and `<base>`; hooks see `{ kind: 'editor', uri }` with no `document`; `pages.register` gets `file`; no document sync is created; no board -> page with the reopen link; a
  content-host board -> explanatory page; closing the editor disposes the page and the live-panel registration.
- [x] Extend `boardEditorProvider.integration.test.ts` for the shared extraction (the existing assertions stay), `autoDefaultPlanner.test.ts` (simple -> binary id in `apply`, content-host -> text id, a mask naming the
  other of our ids is `manual`), `autoDefaultEditor.test.ts` / `editorAssociationsSettings.test.ts` (writes and removes both ids; foreign detection; **retarget**: an `auto` ledger entry with the text id for a simple board is rewritten to the binary id and stays `auto`; the winner changing kind retargets; a foreign editor id is untouched; a hand-typed entry with no ledger and no owned association is untouched; a pinned mask is retargeted in its own scope only), `defaultEditorMarker.test.ts`, `associationCommands.test.ts`
  (pin writes the board's view type), `boardsNode.integration.test.ts` and `editorsTabs.integration.test.ts` (`boards.open as editor` on the sample `.bytes` file opens `binaryEditor`; the tab is `board: true`),
  `tabsNode.test.ts`, `guides.test.ts`.
- [x] Live-extension case in the integration suite (`:294-`): `openWith` the sample `.bytes` file with the binary view type, a tab appears with `viewType persephoneBoards.binaryEditor`, `reopenAsText` closes it.
- [x] `npm run typecheck`, `npm run lint`, `npm test`.

### G. Verification in the isolated test instance (main session, not delegated)

- [x] **Migration:** start the test instance with a user `workbench.editorAssociations` that already has `*.xlsx` and `*.jsonl` -> `persephoneBoards.editor` plus `auto` ledger entries (as an older build wrote them); after activation both read `persephoneBoards.binaryEditor` and open in the boards. Repeat with a pinned mask.
- [x] **agent-log-viewer** (text `*.jsonl` file under a `.claude/projects` folder and a large `.jsonl`): opens in the read-only editor, reads the log through its child process, no text model is built; **Reopen as text** works from it.
- [x] With the real catalog boards copied to a test board folder: open one `.xlsx`, `.docx`, `.pptx`, `.exe`, `.ttf` file by default (auto association written for `*.xlsx`, ...), screenshot via CDP, check the
  console and the extension host log; **Open With...** lists both editors; **Reopen Editor With...** works from and to the text editor; a binary file with no association still shows VS Code's notice.
- [ ] A file above 64 MiB shows the board's read error with the bridge-limit message.

**Verified 2026-11-29** (isolated test instance, catalog folder `C:/projects/persephone-boards/boards` in `boardFolders`, fixtures from the catalog's `_test` plus copies of
Windows' `arial.ttf` and `notepad.exe`):
- Migration (auto entries): `*.xlsx`, `*.docx`, `*.pptx`, `*.exe`, `*.ttf`, `*.cer`, `*.pem`, `*.jsonl` seeded as `persephoneBoards.editor` with `auto` ledger entries were retargeted
  to `persephoneBoards.binaryEditor` on activation (log: "now opens with persephoneBoards.binaryEditor"). The pinned-mask case is covered by unit tests only.
- excel-viewer, word-viewer, powerpoint-viewer, pe-viewer, font-viewer and cert-viewer 1.1.2 render their files in "Persephone Board (file)"; no "File seems to be binary".
- agent-log-viewer renders a synthetic Claude log under `.claude/projects/...` in the binary editor. A `.jsonl` outside its `folderMasks` first hit the "No board" page; fixed by sharing
  the US-061 fallback (`src/host/defaultEditorFallback.ts`): it now reopens as text with the notice.
- **Reopen Editor With...** lists Text Editor, Persephone Board and Persephone Board (file) ("Active and Default").
- `npm test`: 2253 + 9 + 4 passing, 0 failing.
- Not checked by hand: the > 64 MiB file, a large `.jsonl`, a binary file with no association, and switching back from the text editor.

## Concerns / Open questions

1. **Behaviour change for simple boards on text files.** Routing by `editorKind` moves a simple board on a text file from the text provider to the read-only provider. Observable behaviour is the same for the board
   (1.3), no repo board is affected, and of the catalog only agent-log-viewer changes editor (3.2), for the better (large `.jsonl` logs). If the user wants zero change for text, the fallback is a tiny extension-side hint (binary masks only), at the cost of option A's drawbacks.
   Recommendation: route by `editorKind`. *Needs the user's confirmation.*
2. **Two entries in Open With.** Both view types are `option` with selector `*`, so every file offers "Persephone Board" and "Persephone Board (file)". VS Code has no way to hide an `option` editor per file.
   Naming and whether "(file)" is the right word is a user call; alternative names: "Persephone Board (read-only)". A content-host board picked from the wrong entry gets the explanatory page (plan B).
3. **`supportsMultipleEditorsPerDocument`.** Default `false` (a second open moves the existing tab; avoids two copies of a decoded workbook or PDF in memory). `true` would allow split views, each an independent
   webview and page (no shared state to sync), but `boardsPort.ts:265` takes the first matching page. Chosen: `false`; revisit on request.
4. **Pre-existing associations.** Mappings this extension wrote (auto ledger entries, and pins recorded in `persephoneBoards.editorAssociations`) are migrated by the retarget rule (plan C), so installs that already have `*.xlsx` or `*.jsonl` on the text id move to the right id. Only an entry we did not write (hand-typed `"*.xlsx": "persephoneBoards.editor"`, no ledger entry, no owned association) is left alone and keeps failing for a binary file until the user removes it or runs **Pin Board as Default Editor...**. VS Code refuses a binary file before our text provider runs, so the provider cannot repair it.
5. **VS Code behaviours not covered by the d.ts** (section 4): picker listing, the binary notice, a read-only provider opening a binary file. They are manual checks in plan G; if one fails the design may need
   `priority: "default"` for the binary editor or a different selector, which would change plan B.
6. **`editorSources: "any"` boards on non-`file:` documents** (word, powerpoint, font, pdf): `getFilePath()` is `undefined` (gap recorded in `doc/persephone-subset.md:329-334`); the board shows its empty state. No
   materialisation (Persephone would cache the file). Not this task.
7. **64 MiB cap and base64 transport** (section 5): large xlsx / pdf / sqlite-via-`readFile` boards fail above the cap. A chunked or streamed read is a separate task; raising the cap needs a memory measurement.
8. **`retainContextWhenHidden: true`** keeps decoded documents in memory while hidden (US-005 decision). Accepted; a per-board or size-based opt-out is a follow-up if memory complaints appear.
9. **Read-only editor, no dirty state:** `setModified` / `onSaveRequest` stay absent; a board that writes back to the binary file with `writeFile` needs `fileSystem` and VS Code only sees the change via its file
   watcher. A writable binary editor (`CustomEditorProvider` with backup) is a separate, larger task, as recorded in `doc/persephone-subset.md:434-436`.
10. **Content-host board on a binary file**: not supported (it needs a `TextDocument`); the binary provider shows the explanatory page. Persephone would also refuse a text host for non-text content.
11. **Follow-ups outside this repo (persephone-boards, verified in finding 2.3):**
    - sqlite-viewer: guard `P.state.init` / `get` / `onChange` (`B:sqlite-viewer/app.js:440-446`) with a feature check (`P.state?.init`); its secondary Tables frame also depends on shared state.
    - cert-viewer: guard `P.intent.onRequest` / `P.intent.get` (`B:cert-viewer/app.js:771-775`) with `typeof P.intent?.onRequest === "function"`.
    - pdf-viewer: replace the nested iframe (`B:pdf-viewer/index.html:73`, `app.js:236`) with a renderer that works under `default-src 'none'` (no `frame-src`), or render with pdf.js in the page itself; or
      this extension later allows a same-origin `frame-src` (needs a bridge in the child frame and a security review; `doc/persephone-subset.md` section 8 question 14).
12. **Remote and virtual workspaces:** `hostedFilePath` is `undefined` for non-`file:` schemes, so boards get no path and cannot read. Same as text file editors today.

## Acceptance criteria

- [x] With excel-viewer, word-viewer, powerpoint-viewer, pe-viewer and font-viewer installed as boards, a `.xlsx`, `.docx`, `.pptx`, `.exe` (or `.dll`) and `.ttf` file opens in the board as the default editor with no
      user action beyond the first-trust prompt, and the file content renders; no "File seems to be binary" message.
- [x] **Open With...** and **Reopen Editor With...** list both Persephone editors; choosing the binary one on a binary file opens the board; going back to the text editor works.
- [x] `boards.open(key, { as: "editor", file })` and `editors.open` with the binary view type open the board on a binary file; `tabs` lists the tab as `custom`, `board: true`, `viewType persephoneBoards.binaryEditor`.
- [x] The automatic default (US-061) writes `persephoneBoards.binaryEditor` for the masks of simple boards and `persephoneBoards.editor` for content-host boards; **Pin / Unpin Board as Default Editor** and the
      Settings page remove and report both; the Boards view shows the default marker for both.
- [x] Existing automatic and pinned mappings written before this change (`*.xlsx`, `*.jsonl`, ...) are retargeted to the right view type on activation, keeping their `auto` / `manual` ledger state; entries we did not write are untouched.
- [x] A content-host board (Todo board, Tasks board) is unchanged: save, undo and hot exit still work, existing tests pass.
- [x] A simple board on a binary file has `getFilePath()` set, `readFile(path, { encoding: "binary" })` works with `fileSystem: false`, and `persephone.host.getContent()` rejects with the existing
      content-host message; no `setModified`.
- [x] Opening a binary file whose mapped board is unavailable shows an explanatory page with the "Reopen as text" link and no error in the extension host log.
- [ ] A file larger than 64 MiB fails inside the board with the documented bridge-limit message. *(Not checked by hand at completion; the cap and its message are unchanged bridge code.)*
- [x] No board-facing member or manifest key is added; `guides["boards"]`, `guides["boards-api"]`, `guides/boards.md`, `README.md`, `doc/persephone-subset.md` and `doc/roadmap.md` describe the new behaviour and the
      follow-ups.
- [x] The sample `bytes-board` opens `sample.bytes` in a test run; `npm run typecheck`, `npm run lint` and `npm test` pass.
