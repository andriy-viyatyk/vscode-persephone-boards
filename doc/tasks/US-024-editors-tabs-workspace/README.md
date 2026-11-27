---
id: US-024
kind: task
title: "`editors`, `tabs` and `workspace` nodes"
status: done
epic: EPIC-005
priority: high
dependsOn: [US-022, US-023]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [agent, ai-vision, editors, tabs, workspace]
---

# US-024: `editors`, `tabs` and `workspace` nodes

**Epic:** [EPIC-005](../../epics/EPIC-005.md) (its "Decisions" are binding: confirmation, Restricted Mode, module layout). Builds on
[US-022](../US-022-chat-tool-skeleton/README.md) (adapter, `agentTree.ts`, `AgentMember`, target-aware classification) and
[US-023](../US-023-commands-settings-extensions/README.md) (shared helpers `argChecks.ts`, `textSearch.ts`, `jsonSafe.ts`, the
`withTimeout` pattern, and its Decisions, which are binding here too). Roadmap: [Phase 4](../../roadmap.md).

## Goal

After this task an agent in VS Code chat, starting from `call` with no path, can:

- **see the editor state**: `editors.active` (file, language, dirty, selections and the selected text, visible range),
  `editors.visible`, `editors.documents`; `tabs.groups`, `tabs.list()` with the tab kinds (text, diff, custom editor = our boards,
  webview, notebook, terminal); `workspace.info` (folders, workspace file, trust);
- **read** a workspace file or an open document with limits: `editors.read("src/extension.ts", { fromLine: 0, toLine: 80 })`;
  **find files**: `workspace.find("**/*.md")`;
- **open files and split**: `editors.open("src/extension.ts", { column: "beside" })` (the epic exit "open a split editor"),
  `editors.diff(a, b)`, `editors.openUntitled(text, language)`, `editors.select(range)`, `editors.save()`;
- **manage tabs and layout**: `tabs.split("right")`, `tabs.setLayout("two-columns")`, `tabs.focus(2)`, `tabs.close(...)`,
  `tabs.closeGroup(2)`.

Three node modules plus three lines in `src/agent/agentTree.ts`; nothing in the adapter changes.

Out of scope (decided, see Decisions): text edits through the tree (`edit`/`replace`), creating, renaming and deleting files, adding or
removing workspace folders, notebooks, reading files outside the workspace without confirmation, text search in files
(`findTextInFiles` is a proposed API), pin/unpin and move-tab members (reachable through `commands.execute`).

## Background (verified findings)

Sources: `node_modules/@types/vscode/index.d.ts` (cited `d.ts:LINE`, the 1.101 typings), the VS Code 1.101.0 bundle
(`.vscode-test/vscode-win32-x64-archive-1.101.0/resources/app/out/vs/workbench/workbench.desktop.main.js`, marked "(bundle)"), the code of
US-022 as implemented in `src/agent/` (`agentMember.ts`, `agentTree.ts`, `callClassifier.ts`, `callAdapter.ts`), this repository's `src/fs/`
(path grammar and guard of the boards' `fs` feature), and the US-023 document. "To measure" items are not verified: the plan has a host test
that settles each one before the member is documented.

### Editors, documents (API)

- `window.activeTextEditor` (d.ts:11020, `TextEditor | undefined`; the doc says it is the focused text editor, not a custom editor),
  `window.visibleTextEditors` (d.ts:11025, text editors only), `workspace.textDocuments` (d.ts:13998: "All text documents currently known
  to the editor"; it includes documents that have no tab, for example `output:` and `git:` ones, so a `scheme` field is needed).
- `TextEditor` (d.ts:1260): `document`, `selection`/`selections` (primary first), `visibleRanges` (vertical only), `options`,
  `viewColumn` (d.ts:1295: `undefined` for embedded editors or a column larger than three), `revealRange(range, revealType?)` (d.ts:1366),
  `edit(...)`. `TextEditorRevealType` (d.ts:762): `Default = 0`, `InCenter = 1`, `InCenterIfOutsideViewport = 2`, `AtTop = 3`.
- `TextDocument` (d.ts:100-260): `uri`, `fileName`, `isUntitled` (d.ts:118), `languageId` (d.ts:123), `encoding` (d.ts:140), `isDirty`
  (d.ts:152), `isClosed` (d.ts:158), `save(): Thenable<boolean>` (d.ts:166, "will resolve to `false` if the save failed"), `lineCount`
  (d.ts:177), `getText(range?)` (d.ts:228), `validateRange(range)` (d.ts:256).
- `window.showTextDocument(uri, options?)` (d.ts:11193) with `TextDocumentShowOptions` (d.ts:830): `viewColumn`, `preserveFocus`, `preview`
  ("ignored if a user has disabled preview editors"), `selection: Range`. `ViewColumn` (d.ts:7290): `Active = -1`, `Beside = -2` ("the
  column to the side of the active one"), `One..Nine = 1..9`; "Columns that do not exist will be created as needed up to the maximum of
  `ViewColumn.Nine`" (d.ts:835). `showTextDocument` is the **text** editor: it does not honour a custom-editor association (inferred
  from the API shape; the `vscode.open` path below does). It rejects a binary file (to measure the exact error).
- `workspace.openTextDocument(options?)` with `language`/`content` opens an **untitled** document (d.ts:14082-14100).
  `workspace.openTextDocument(uri)` for a file loads it into the document list (a side effect on the document list and its events), so
  **read-only members never call it**: an unopened file is read from disk with `workspace.fs.readFile` (d.ts:9749, `FileSystem`
  `workspace.fs` d.ts:13666).
- **Built-in commands** (the d.ts has no list; the ids below were found by exact string in the 1.101 bundle (bundle) and **must be
  re-checked against `commands.getCommands(true)` in a host test**, because a string in the bundle is not proof of registration):
  - `vscode.open` (uri, `columnOrOptions` = `ViewColumn | TextDocumentShowOptions`, label): opens any resource through the editor resolver
    (so `workbench.editorAssociations` and our board-as-default-editor apply); the handler passes `openToSide` and `editorOptions`.
    Returns nothing, so the result must be read back from `tabGroups`. `vscode.openWith` (uri, viewType, `columnOrOptions`): a
    documented built-in (https://code.visualstudio.com/api/references/commands); step 0 of the plan verifies it is registered.
  - `vscode.diff` (left, right, title) (bundle): "Opens the provided resources in the diff editor to compare their contents"; args are
    `Uri`s.
  - `vscode.setEditorLayout` / `vscode.getEditorLayout` (bundle; the getter's metadata says it returns "An editor layout object, in the
    same format as vscode.setEditorLayout"). The setter's schema (bundle): `{ orientation: 0 | 1 (0 horizontal, 1 vertical), groups:
    [{ groups?: [...], size?: number }] }` (this is the `EditorGroupLayout` shape of the built-in command docs; to measure with a 2x2).
  - Split: `workbench.action.splitEditor`, `...splitEditorRight`, `...splitEditorDown`, `...splitEditorLeft`, `...splitEditorUp` (all in
    the bundle). Focus a group: `workbench.action.focusFirstEditorGroup` ... `focusEighthEditorGroup` (the ordinal names exist; Second,
    Third and Eighth checked), `focusNextGroup`, `focusPreviousGroup`, `focusLeftGroup`, `focusRightGroup`. Others used only in `$help`
    (as `commands.execute` targets): `workbench.action.closeAllEditors`, `closeOtherEditors`, `closeEditorsInGroup`, `joinAllGroups`,
    `moveEditorToNextGroup`, `pinEditor`, `unpinEditor`, `keepEditor`, `files.saveAll`, `revertAndCloseActiveEditor`. **Not found** as exact
    strings (so not used): `workbench.action.openEditorAtIndex1`, `workbench.action.moveEditorToSecondGroup`, `workbench.action.closeEmptyGroups`.
  - Executing a command that raises a dialog does not resolve until the user acts and cannot be cancelled (US-023, Background "Executing"),
    which is why the layout and split calls use the same timeout wrapper.

### Tabs (API)

- `window.tabGroups: TabGroups` (d.ts:11013). `TabGroups` (d.ts:19212): `all`, `activeTabGroup`, `onDidChangeTabGroups`, `onDidChangeTabs`,
  `close(tab | tabs, preserveFocus?)` (d.ts:19242) and `close(tabGroup | groups, preserveFocus?)` (d.ts:19251). The doc of the first
  warns: **"In the case of a dirty tab, a confirmation dialog will be shown which may be cancelled."** (d.ts:19237): a modal can block the
  call, hence the dirty rule below. Closed tab and group objects "become invalid".
- `TabGroup` (d.ts:19178): `isActive`, `viewColumn`, `activeTab`, `tabs`. `Tab` (d.ts:19097): `label`, `group`, `input`, `isActive`,
  `isDirty`, `isPinned`, `isPreview`. `Tab.input` (d.ts:19108) is a union of `TabInputText` (`uri`, d.ts:18969), `TabInputTextDiff`
  (`original`, `modified`, d.ts:18985), `TabInputCustom` (`uri`, `viewType`, d.ts:19005), `TabInputWebview` (`viewType`, d.ts:19025),
  `TabInputNotebook` (`uri`, `notebookType`, d.ts:19040), `TabInputNotebookDiff` (d.ts:19060), `TabInputTerminal` (d.ts:19085) **or
  `unknown`**. There is **no `TabInputTextMultiDiff`** in the 1.101 typings (grep), so multi-file diffs fall under "other" with
  the label only. Kinds are detected with `instanceof` (same technique as `src/host/reopenAsTextCommand.ts`).
- **Our boards are custom-editor tabs**: `package.json` contributes the custom editor `persephoneBoards.editor` (`filenamePattern: "*"`,
  `priority: "option"`), so a board bound to a file is a `TabInputCustom` with that `viewType`. `tabs.list` flags it (`board: true`).
  Board *view* panels (sidebar views) are not tabs.
- The API has **no** "focus this tab", "move this tab" or "set layout" function. Focusing a group is the ordinal commands above;
  activating a text tab is `showTextDocument(uri, { viewColumn })`; activating a non-text tab has no verified route (Concerns 6).
- A webview panel's `TabInputWebview.viewType` may carry an internal prefix (to measure); the node reports it as is.

### Workspace (API)

- `workspace.workspaceFolders` (d.ts:13686, `undefined` when no workspace is open), `workspace.name` (d.ts:13695), `workspace.workspaceFile`
  (d.ts:13729: `undefined`, a `file:` Uri or an `untitled:` Uri), `workspace.isTrusted` (d.ts:14376), `workspace.getWorkspaceFolder(uri)`
  (d.ts:13749), `workspace.asRelativePath` (d.ts:13763), `env.remoteName` (d.ts:10779, `undefined` for local).
- `workspace.findFiles(include, exclude?, maxResults?, token?)` (d.ts:13942): `include` is a `GlobPattern` (string or `RelativePattern`,
  d.ts:2335); exclude `undefined` = default file excludes (`files.exclude`, **not** `search.exclude`), `null` = none; "Will return no
  results if no workspace folders are opened". There is no ignore-file option in the 1.101 typings. `src/test/fsworkspace/
  vscodeFsBehavior.integration.test.ts` already proves (in the `fsworkspace` launch) that a `RelativePattern` whose base is outside the
  workspace folders works and honours `exclude`, and that `null` removes excludes.
- `WorkspaceEdit` (d.ts:3942) has `createFile` (d.ts:4037), `deleteFile` (d.ts:4061, options `recursive`, `ignoreIfNotExists`, **no trash
  option**), `renameFile` (d.ts:4081); `workspace.applyEdit` (d.ts:13993). Not used (Decisions 3).

### Existing code this task reuses (read before implementing)

- **Path grammar and containment of the boards' fs feature**, directly reusable and already tested:
  - `src/fs/pathGuard.ts` `PathGuard.resolve(input, { scope, mode })`: lexical parse (`parseBoardPath`: "/" separators, rejects `..` that
    leaves the root and backslashes, length and control-character checks), root choice (single folder: relative to it; several folders:
    the first segment must be a folder name; `anchorBoardPath` in `src/fs/boardPaths.ts`), then `realpath` containment (a symlink that leaves
    the workspace is refused: "path resolves outside the allowed folder"). `scope: "workspace"` = workspace folders only (absolute paths are
    refused: "absolute paths need fileSystem full"); `scope: "full"` = any absolute or relative path. It needs a `PathProbe`
    (`realpath`, `lstat`; Node `fs.promises` in production) and `GuardRoots` (`workspaceRoots()` from
    `createWorkspaceRootsProvider()` in `src/fs/workspaceRoots.ts`; `boardRoot()` is unused for scopes other than `board`, so a stub works).
    Errors are `BridgeFailure` (`src/bridge/protocol.ts`), a plain `Error` subclass with a `code` and a readable message: nodes catch it
    and rethrow `new Error(message)`.
  - `documentBoardPath(uri, folders)` in `src/fs/workspacePath.ts`: the inverse (document Uri to a workspace-relative path, prefixed with the
    folder name when several folders are open). Used for the `path` field of every record, so the agent can feed a result back in.
  - `src/fs/textCodec.ts` `decodeText(bytes)`: strict UTF-8 without NUL bytes (throws `BridgeFailure` `not-text`), for reading unopened files.
    `src/fs/fsLimits.ts` has `FIND_TIMEOUT_MS = 15_000` and `MAX_FIND_PATTERN_LENGTH = 512`, reused as the same numbers (re-exported
    constants are imported, not copied).
  - **Not reused:** `BoardFs` (`src/fs/boardFs.ts`) belongs to the webview bridge (board permissions, watch registry, `BoardFsPort`);
    the agent nodes use the guard and the pure helpers only.
- US-022: `AgentMember` (`readOnly?: boolean`), `callClassifier.ts` (a method is a read only when its member has `readOnly: true`), the
  adapter's Restricted Mode refusal. US-023 (planned): `argChecks.ts`, `textSearch.ts`, `jsonSafe.ts`, `reviveArgs.ts`, the timeout wrapper.
  None of the US-023 files exists yet at the time of writing; this task uses them **as designed in US-023** and, if the implemented
  signature differs, adapts to it (do not fork the helper).
- Tests: mocha `tdd`; `.vscode-test.mjs` has two launches, `main` (no folder, `--disable-extensions --disable-workspace-trust`) and
  `fsworkspace` (opens `test-fixtures/ws-open`, which contains only `readme.md`). `workspace.findFiles` returns nothing in `main`.

## Design

### Principles

1. **Reads need no confirmation and have no side effects.** Properties and `readOnly` methods (`read`, `find`, `list`, `getLayout`) never open an editor,
   a document or a dialog, never move focus, and never touch the document list (`openTextDocument` is not called).
2. **Reads are confined to what the user can already see.** Because reads run without confirmation and in Restricted Mode, `editors.read`
   and `workspace.find` reach **workspace folders only** (`PathGuard` scope `workspace`, symlink-safe) plus documents that are **already open**
   in the window (addressed by the `uri` string from `editors.documents`). A path outside both is refused with a message telling the agent to
   `editors.open(path)` it first (a confirmed call, the gate the epic prescribes) and then read the open document. Nothing else in the tree
   needs a rule like this; it is the price of "no confirmation for reads".
3. **Mutations are plain methods with a `caution` where needed**, confirmed by the user and refused in Restricted Mode by the adapter.
   `open`, `openUntitled`, `diff`, `select`, `focus`, `split`, `setLayout`, `close`, `closeGroup`, `save`. UI-only ones carry no `caution`
   (the confirmation already names the path and the arguments); `save` and the closers do.
4. **Ports, not `vscode` in logic.** Each node's logic depends on a small port with plain-data types (strings and numbers, never `Uri`); the
   `vscode` implementations in `src/agent/vscode/` are the only files that import `vscode` for these nodes.
5. **Plain JSON, small results.** Records use workspace-relative `path` (when inside the workspace, via `documentBoardPath`) plus `uri`
   (string) only when the resource is outside it. Caps: 50 documents, 100 tabs per `list` (default 50), 20 selections, 5 visible ranges,
   100 found files (max 500), read window 20 000 characters. Every capped list carries `total` and a `note`.
6. **Line and column numbers are 0-based everywhere** in these nodes (inputs and outputs), the same as the VS Code API and the
   `{ "$range": [sl, sc, el, ec] }` form of US-023's `reviveArgs` (the agent can move a value between `editors.select` and
   `commands.execute("vscode.open", ...)` unchanged). A range argument is an array of four non-negative integers
   `[startLine, startCharacter, endLine, endCharacter]`. Each node's `$help` says "0-based" in its first sentence, with the note that VS Code's editor displays line + 1 (Decisions 1).
7. **One timeout wrapper.** Awaited commands (`vscode.open`, `vscode.diff`, split, focus, layout) and `tabs.close` with `force` are raced
   against `UI_TIMEOUT_MS = 10_000` (constant); on timeout the result is `{ pending: true, note: "...may be waiting for the user (a dialog);
   it was not cancelled" }`. The helper is US-023's (`withTimeout`); if US-023 keeps it private inside `commandsNode.ts`, extract it to
   `src/agent/withTimeout.ts` in this task (a behaviour-preserving move, US-023's tests must still pass).

### Module layout (one job per module, direct imports)

| Module | Job |
|---|---|
| `src/agent/nodes/editorsNode.ts` | `editors` descriptor and logic over `EditorsPort` (state, `read`, `open`, `openUntitled`, `diff`, `select`, `save`). |
| `src/agent/nodes/tabsNode.ts` | `tabs` descriptor and logic over `TabsPort` (`groups`, `list`, `getLayout`, `focus`, `split`, `setLayout`, `close`, `closeGroup`). |
| `src/agent/nodes/workspaceNode.ts` | `workspace` descriptor and logic over `WorkspacePort` (`info`, `find`). |
| `src/agent/editorLayout.ts` | Pure: layout presets (`single`, `two-columns`, `three-columns`, `two-rows`, `grid`) and validation of a custom `EditorGroupLayout`. |
| `src/agent/rangeArg.ts` | Pure: `parseRange(value, name)` and `parseRanges` for the four-integer form (Error with an example on a bad value). Next to `argChecks.ts`; if `argChecks.ts` as implemented is a natural home, add the function there instead. |
| `src/agent/vscode/targetResolver.ts` | `TargetResolver` over `PathGuard` + `vscode.Uri`: `forRead(input)` (workspace scope, or an open document's uri) and `forOpen(input)` (scope `full`, or a URI with a scheme). Returns plain `{ uri, fsPath?, path? }`. The only `vscode` file that builds `Uri` from agent input. |
| `src/agent/vscode/editorsPort.ts` | `EditorsPort` over `window`, `workspace.textDocuments`, `workspace.fs`, `commands` (`vscode.open`, `vscode.diff`, `vscode.openWith`). |
| `src/agent/vscode/tabsPort.ts` | `TabsPort` over `window.tabGroups` and the layout/split/focus commands; the `instanceof` kind mapping. |
| `src/agent/vscode/workspacePort.ts` | `WorkspacePort` over `workspace.workspaceFolders`/`findFiles`/`isTrusted` and `files.exclude`. |

`src/agent/agentTree.ts` gets three entries (`editors`, `tabs`, `workspace`), each with an `example` path. `src/extension.ts` is touched only
if US-022/US-023 pass real ports through a deps bag (add the three ports there, nothing else).

### `editors` node (kind `Editors`)

Members:

| Member | Kind | Summary |
|---|---|---|
| `active` | property | The focused text editor, or `null`. |
| `visible` | property | The visible text editors (not custom editors or webviews: those are in `tabs`). |
| `documents` | property | Text documents known to the window (open or loaded), 50 max, files first. |
| `read` | method, `readOnly` | `read(target?, options?)`: text of a document or workspace file. |
| `open` | method | `open(target, options?)`: open a file in an editor (split, preview, selection, custom editor). |
| `openUntitled` | method | `openUntitled(content?, language?)`: a new unsaved document. |
| `diff` | method | `diff(left, right, title?)`: open the diff editor for two files. |
| `select` | method | `select(range | range[], options?)`: set the selection of a text editor and scroll to it. |
| `save` | method | `save(target?)`: save a dirty document to disk. `caution`: writes the file. |

- **Records.** Editor: `{ path?, uri, scheme, language, dirty, untitled, lineCount, viewColumn?, active?: boolean, selections: [[sl,sc,el,ec]...],
  selectedText?, visibleRanges: [[sl,sc,el,ec]...], eol: "lf" | "crlf", encoding }`. `selectedText` is the text of the primary selection, cut
  at 500 characters with `selectedTextTruncated`. Document record: `{ path?, uri, scheme, language, dirty, untitled, lineCount, visible }`
  (`visible` = shown in some editor). `active` is `null` when no text editor has focus (for example a board or a webview has it), and the node's
  `$help` says to look at `tabs.groups` then.
- **`read(target?, { fromLine?, toLine?, maxChars? })`**: `target` omitted = the active text editor's document (error if none). Resolution
  order: an **open** document whose `uri`, workspace path or `fsPath` equals the target (gives unsaved text, `source: "open document"`); else a
  workspace file through `forRead` (`source: "disk"`). Disk read: `workspace.fs.stat` first, refuse over `MAX_READ_BYTES = 2 MiB` ("file is
  N bytes; read a window of an open document or use a smaller file" - a disk file cannot be windowed without reading it, so the cap is on
  the file), `workspace.fs.readFile`, `decodeText` (a non-UTF-8 or binary file is "not text"; an open document handles other encodings).
  Window: `fromLine` (default 0), `toLine` (inclusive, default last), `maxChars` (default and cap 20 000). Result:
  `{ path?, uri, source, language?, dirty?, lineCount, fromLine, toLine, truncated: boolean, nextFromLine?, text }`; when the character cap
  cuts the window, `toLine` is the last whole line returned and `nextFromLine` tells where to continue; one single longer line is cut at the
  cap with `truncated: true`. Invalid window (negative, `fromLine > toLine`, non-integer) throws an Error with an example.
- **`open(target, options?)`**, options `{ column?: "active" | "beside" | 1..9, preview?: boolean, preserveFocus?: boolean,
  selection?: range, editor?: "default" | "text" | <viewType> }`. `target`: any absolute path, workspace path or a URI string with a scheme
  (`forOpen`; the user's confirmation sees it). `column` maps to `ViewColumn` (`"beside"` = `ViewColumn.Beside`, d.ts:7302). `editor`:
  - `"default"` (default): `executeCommand("vscode.open", uri, { viewColumn, preview, preserveFocus, selection })`: respects the user's
    editor associations, so a file bound to a board opens in the board;
  - `"text"`: `window.showTextDocument(uri, { viewColumn, preview, preserveFocus, selection })` (d.ts:11193); returns the real `TextEditor`;
  - any other string is a custom editor view type: `executeCommand("vscode.openWith", uri, viewType, { viewColumn, ... })` (our boards:
    `"persephoneBoards.editor"`; the `$help` says so).
  Result (read back after the await): `{ opened: true, path?, uri, group: <viewColumn>, tab: { label, kind, board?, viewType?, dirty, preview },
  groups: <count> }` from the active tab of the active group when it shows the target, else `{ opened: true, confirmed: false, note }`
  (the command returned but the active tab is another resource; to measure how fast `tabGroups` updates, Concerns 5). A missing file or
  an unreadable one throws with VS Code's message. The path of a **missing** file is checked up front (`forOpen` resolves with `realpath`)
  so the error is "not found: ..." rather than a generic command failure.
- **`openUntitled(content?, language?)`**: `language` checked against `languages.getLanguages()` (d.ts:14577, as US-023); `content` at most
  200 000 characters; `workspace.openTextDocument({ language, content })` then `showTextDocument`. Result: the editor record. This gives the agent a
  scratch document to show the user text without touching a file.
- **`diff(left, right, title?)`**: both through `forOpen`; `executeCommand("vscode.diff", leftUri, rightUri, title)`; result as `open`
  (the active tab, `kind: "diff"`).
- **`select(range | range[], { reveal?, target? })`**: operates on the active text editor, or on the visible editor showing `target`; ranges
  parsed by `rangeArg`, clamped with `document.validateRange` (d.ts:256), result says if a range was clamped. `reveal`: `"default"` |
  `"center"` | `"centerIfOutside"` | `"top"` | `"none"` (default `"center"`), mapped to `TextEditorRevealType`, called as
  `editor.revealRange(first range, type)` (d.ts:1366). The selection is set by `editor.selections = ...`. No editor: Error ("open the file
  with editors.open first"). This one member replaces separate `reveal`/`select`.
- **`save(target?)`**: the open document for the target (default active); not open: `{ saved: false, note: "not open" }`-style Error; an untitled
  document is refused ("save as is interactive; use commands.execute(\"workbench.action.files.saveAs\")"); a clean document returns
  `{ saved: true, alreadySaved: true }`; `document.save()` (d.ts:166) returning `false` throws "VS Code could not save ...". Result
  `{ saved, path?, uri }`. `caution`: "writes the file to disk".
- `summarize()`: `{ active: <path or null>, visible: n, documents: n }`.
- `$help` states: 0-based; `read` works on the workspace and on documents already open; to read anything else open it first; file edits are not offered here (use
  the agent's own edit tools or `commands.execute`); closing is in `tabs`; useful commands via `commands.execute`.

### `tabs` node (kind `Tabs`)

Members:

| Member | Kind | Summary |
|---|---|---|
| `groups` | property | Editor groups: `[{ group, active, tabCount, activeTab? }]`. |
| `list` | method, `readOnly` | `list(query?, limit = 50)`: tabs of all groups, filterable. |
| `getLayout` | method, `readOnly` | `getLayout()`: the editor grid as `{ orientation, groups }` (runs the read-only `vscode.getEditorLayout`). |
| `focus` | method | `focus(group)`: move focus to a group. |
| `split` | method | `split(direction = "right")`: split the active editor to a new group. |
| `setLayout` | method | `setLayout(layout)`: a preset name or an `EditorGroupLayout` object. |
| `close` | method | `close(selector, options?)`: close tabs. `caution`: closing can discard a view; dirty tabs are refused unless `force`. |
| `closeGroup` | method | `closeGroup(group)`: close a group and its tabs. `caution` as `close`. |

- **Group id** = `TabGroup.viewColumn` (d.ts:19183), 1-based as VS Code shows it. Ids can change after a group closes (the `$help` says to re-read
  `tabs.groups`).
- **Tab record**: `{ group, index, label, kind, path?, uri?, viewType?, board?: boolean, original?, modified?, notebookType?, active, dirty,
  pinned, preview }`, `kind` in `text | diff | custom | webview | notebook | notebookDiff | terminal | other`. `path`/`uri` as in principle 5.
  `board` is `true` for `TabInputCustom` with `viewType === "persephoneBoards.editor"`. The `instanceof` mapping lives in `tabsPort.ts`; the node
  sees plain records.
- **`list(query?, limit?)`**: `searchItems` from US-023's `textSearch.ts` over `label`, `path`, `uri`, `kind`, with filter tokens
  `is:active`, `is:dirty`, `is:pinned`, `is:preview`, `kind:<kind>`, `group:<n>`; `limit` 1..100. Result
  `{ total, shown, items, note? }`. (If the implemented `searchItems` filter hook is shaped differently, adapt the token set only.)
- **`getLayout()`**: a `readOnly` method (not a getter: reads stay plain, Decisions 4) that runs `executeCommand("vscode.getEditorLayout")`, which only
  reads. Shape returned as is, plus a `groups` count.
- **`focus(group)`**: integer 1..8 and an existing group; `workbench.action.focus{First..Eighth}EditorGroup` (table in the port); result
  `{ focused: group }`. A group above 8 throws ("use commands.execute with workbench.action.focusNextGroup").
- **`split(direction)`**: `"right"` (default) | `"down"` | `"left"` | `"up"` -> `workbench.action.splitEditor{Right,Down,Left,Up}`; splits the active
  editor, duplicating it into the new group. No active editor: Error. Result: `tabs.groups` after the call.
- **`setLayout(layout)`**: presets (`editorLayout.ts`): `"single"` `{orientation:0,groups:[{}]}`, `"two-columns"` `{orientation:0,groups:[{},{}]}`,
  `"three-columns"`, `"two-rows"` `{orientation:1,groups:[{},{}]}`, `"grid"` `{orientation:0,groups:[{groups:[{},{}]},{groups:[{},{}]}]}`; or an
  object validated by `editorLayout.ts` (orientation 0|1, `groups` non-empty, nesting depth at most 3, at most 9 leaves, `size` a number
  in (0, 1], otherwise an Error with the expected shape). `executeCommand("vscode.setEditorLayout", layout)`; result: the layout read
  back. A smaller layout merges the extra groups' editors (VS Code behaviour; to measure and state in `$help`).
- **`close(selector, { force? })`**: `selector` is one of:
  - a **string**: a path/uri; closes every tab whose input resource equals it (text, custom, notebook, either side of a diff);
  - `{ group, index }`: one tab;
  - `{ group }`: every tab in the group (the group stays, empty);
  - `{ kind: "diff" | ... , group? }` is **not** offered (keep the surface small; the agent lists tabs and closes by path).
  Matching uses the same records as `list` (resolved to `Tab` objects in the port by the (group, index) or by resource, **at call time**).
  **Dirty rule:** a matching tab with `isDirty` is skipped and reported (`skippedDirty: [labels]`), unless `force: true`, in which case it goes
  to `tabGroups.close(tabs)` and VS Code asks the user (d.ts:19237); the call is raced against `UI_TIMEOUT_MS` and returns `pending` on
  timeout. Result: `{ closed: <n>, tabs: [labels], skippedDirty?: [...], note? }`; `tabGroups.close` resolving `false` is reported as
  `cancelled: true`. No match is an Error listing nothing, with the hint to run `tabs.list`.
- **`closeGroup(group)`**: closes the group object with `tabGroups.close(group)` (d.ts:19251); the same dirty rule (a group with dirty tabs
  is refused unless `force` -> second argument `{ force }`); the last remaining group is never "closed" (VS Code keeps one): result states it.
- `summarize()`: `{ groups, tabs, dirty, activeGroup }`.
- `$help`: ids, kinds, our boards as `custom` + `board: true`, no pin/move members, and the `commands.execute` ids for them
  (`workbench.action.pinEditor`, `moveEditorToNextGroup`, `joinAllGroups`, `closeAllEditors`, `closeOtherEditors`).

### `workspace` node (kind `Workspace`)

Members:

| Member | Kind | Summary |
|---|---|---|
| `info` | property | Folders, workspace file, name, trust, remote. |
| `find` | method, `readOnly` | `find(glob, options?)`: files in the workspace folders matching a glob. |

- **`info`**: `{ kind: "none" | "folder" | "workspace" | "untitledWorkspace", name?, folders: [{ index, name, path (fsPath for file: folders), uri }],
  workspaceFile?: <fsPath or uri>, trusted: boolean, remote?: string }`. `kind` from `workspaceFolders` length and `workspaceFile`
  (`untitled:` scheme = untitled). Pure read.
- **`find(glob, { exclude?, folder?, limit? })`**: `glob` non-empty string, at most 512 characters (`MAX_FIND_PATTERN_LENGTH`); `limit` default 100,
  max 500. `folder`: a workspace folder name -> `new RelativePattern(folder, glob)`, else the plain glob over all folders. **Exclude:** omitted =
  the effective `files.exclude` globs (read from `getConfiguration("files").get("exclude")`, keys whose value is `true`) plus
  `**/node_modules/**` and `**/.git/**`, joined as one `{a,b}` glob (an explicit exclude replaces the default, because
  `findFiles` does not merge; stated in the `$help`); a string = that glob only; `null` = no excludes (`findFiles(..., null)`).
  `findFiles(include, exclude, limit + 1, token)` with a `CancellationTokenSource` cancelled after `FIND_TIMEOUT_MS` (15 s; a timeout throws
  "search timed out, narrow the glob"). The extra item detects truncation. Result: `{ pattern, folder?, total: <n found, up to limit>,
  truncated: boolean, items: [path], note? }`, `items` sorted ordinally and spelled as workspace paths (`documentBoardPath`); no workspace
  folder open: `{ items: [], note: "no workspace folder is open" }` (not an error). A result outside every folder (only possible with a
  strange symlink) is dropped.
- `summarize()`: `{ kind, folders: <n>, trusted }`.
- `$help`: glob examples (`**/*.ts`, `src/**/test*.ts`), the exclude rules, "to read a found file: `editors.read(path)`; to open it:
  `editors.open(path)`", and that file create/rename/delete and folder changes are not offered.

### Result shaping and errors

Nodes return plain objects/arrays/strings/numbers/booleans, never `undefined` in objects meant to be seen (optional fields are omitted),
so `toJsonSafe` is a safety net only (applied once at the node boundary in a tiny wrapper if US-023's helper is convenient; not required).
Errors are `Error`s with an example call in the message (the `argChecks` style). A `BridgeFailure` from the guard becomes
`new Error(failure.message)` in `targetResolver.ts`, so the nodes never import the bridge protocol.

## Implementation plan

- [x] **Step 0, verify command ids (before any port code):** a host test (`src/test/agent/editorCommandIds.integration.test.ts`, `main` launch) asserts each id of the Background list
      (`vscode.open`, `vscode.openWith`, `vscode.diff`, `vscode.setEditorLayout`, `vscode.getEditorLayout`, the `splitEditor*` and `focus*EditorGroup` ordinals, `focusNextGroup`...) is in
      `commands.getCommands(false)`. An id that is missing is dropped or replaced by an API call (for example `showTextDocument` for open) and this document is corrected before continuing.
      **Result (measured, 1.101.0):** all ids are registered except `vscode.openWith`, which `getCommands(false)` does not list although `executeCommand('vscode.openWith', ...)` works (proved by `boardEditorProvider.integration.test.ts`). It is kept; the port runs it without a registry check.
- [x] **Shared helpers:** US-023 is being implemented in parallel and creates `jsonSafe.ts`, `reviveArgs.ts`, `textSearch.ts`, `argChecks.ts` (maybe a timeout helper) in `src/agent/`. Use whatever exists at
      implementation time; add `rangeArg.ts`, `editorLayout.ts` and `withTimeout.ts` only if no equivalent exists. Do not fork a helper.
- [x] **Pure helpers**
  - [x] `src/agent/rangeArg.ts`: `parseRange`, `parseRanges` (four non-negative integers; array of ranges; helpful errors); add integer/boolean option
        checkers to `src/agent/argChecks.ts` only if US-023 did not already provide them (`optionalInteger`, `optionalBoolean`).
  - [x] `src/agent/editorLayout.ts`: presets, `validateLayout`, `layoutLeafCount`.
  - [x] `src/agent/withTimeout.ts` only if US-023 left it private (see principle 7); otherwise import US-023's.
- [x] **Target resolution**
  - [x] `src/agent/vscode/targetResolver.ts`: build a `PathGuard` from `createWorkspaceRootsProvider()` (stub `boardRoot`) and a `PathProbe` over `node:fs/promises`;
        `forRead(input)`: normalise backslashes to "/", turn an absolute path inside a workspace folder into the workspace path with `documentBoardPath`,
        try an exact open-document match (uri string or `fsPath`), else `PathGuard.resolve(..., { scope: "workspace", mode: "read" })`;
        `forOpen(input)`: URI with a scheme (`^[a-zA-Z][a-zA-Z0-9+.-]+:` with at least two characters before the colon, so `C:\x` is a path), else
        `PathGuard.resolve(..., { scope: "full", mode: "read" })`; use `candidatePath` for the Uri (what the user sees), `fsPath` for disk reads;
        map `BridgeFailure` to `Error`. Unit-test the pure part (`classifyTarget`) in `src/agent/targetInput.ts` if split out.
- [x] **Workspace**
  - [x] `src/agent/vscode/workspacePort.ts`; `src/agent/nodes/workspaceNode.ts` (`info`, `find`, exclude builder as an exported pure function, caps, timeout).
- [x] **Editors**
  - [x] `src/agent/vscode/editorsPort.ts`: editor/document records, `readOpenDocument`, `readDisk` (stat, cap, `decodeText`), `openWithCommand`/`showText`, `openUntitled`,
        `diff`, `select`, `save`, `languages`.
  - [x] `src/agent/nodes/editorsNode.ts`.
- [x] **Tabs**
  - [x] `src/agent/vscode/tabsPort.ts`: tab records with the `instanceof` mapping, `close(tabs | group)`, `focusGroup`, `split`, `getLayout`, `setLayout`.
  - [x] `src/agent/nodes/tabsNode.ts`.
- [x] **Wire** `src/agent/agentTree.ts`: three entries (name, summary, example, `create`):
      `editors: the focused/visible editors, read, open, split; e.g. editors.active`, `tabs: editor groups and tabs, close, layout; e.g. tabs.list()`,
      `workspace: folders, trust, find files; e.g. workspace.info`. `src/extension.ts` only if deps are passed there (see layout).
- [x] **Fixtures** (committed; check with `rg "ws-open" src/test` that no test enumerates that folder first): `test-fixtures/ws-open/lines.txt` (30 numbered
      lines `line 00`..`line 29`, LF), `test-fixtures/ws-open/sub/nested.md`. `main` launch uses `test-fixtures/files/sample.fixture` for opens outside a workspace.
- [x] **Unit tests** (pure TS, `src/test/agent/`, fake ports; no extension host)
  - [x] `rangeArg.test.ts`: valid, negative, float, wrong length, array of ranges, error text has an example.
  - [x] `editorLayout.test.ts`: presets exact, `validateLayout` (orientation, depth, leaf cap, size range, empty groups).
  - [x] `editorsNode.test.ts`: `active` null and populated (selected text cut at 500), `visible`, `documents` cap/order/total; `read`: open document wins over disk (unsaved text),
        disk path, window and `nextFromLine` on char cap, bad window errors, over-size file refused, not-text error mapped, outside-workspace refused with the "open it first" message,
        open document outside the workspace readable by its uri; `open`: option mapping to the port (`beside`, number, `preview`, `selection`), `editor: "text"` vs default vs view type,
        missing file error, result from the active tab and the unconfirmed variant, timeout returns `pending`; `openUntitled` language/size validation; `diff`; `select` (clamp reported,
        reveal mapping, no editor error, multiple ranges); `save` (untitled refused, clean no-op, `false` throws, not open).
  - [x] `tabsNode.test.ts`: `groups`, `list` with each filter token and the cap, kind mapping from port records (text, diff, custom with `board`, webview, notebook, terminal, other),
        `getLayout` passthrough, `focus` (range 1..8, nonexistent group), `split` directions and no-active-editor error, `setLayout` preset/object/invalid, `close`: by path (several tabs, two groups),
        by `(group,index)`, by group, dirty skipped and reported, `force` passes dirty tabs, `false` from the port is `cancelled`, no match error, timeout `pending`; `closeGroup` incl. last group.
  - [x] `workspaceNode.test.ts`: `info` for none/folder/multi-root/workspace file/untitled, `find` (exclude builder: default = files.exclude + node_modules + .git, string, `null`; `folder` option; limit
        clamp and `truncated`; empty workspace note; pattern length; timeout error; sorted ordinal output).
  - [x] `targetResolver` pure-part test (`classifyTarget`: `C:\x` is a path, `file:///c%3A/x` and `untitled:Untitled-1` are URIs, backslash normalisation, absolute-inside-workspace conversion with fake folders).
  - [x] Extend `src/test/agent/agentTree.test.ts` (adapter with fake ports): the three nodes exist with summary, non-empty `$help` and example; classification as `read`
        (no confirmation, works with `isTrusted() === false`): `editors.active`, `editors.read("a")`, `tabs.list()`, `tabs.getLayout()`, `workspace.info`, `workspace.find("*")`; classification as `method`
        (refused in Restricted Mode): `editors.open`, `openUntitled`, `diff`, `select`, `save`, `tabs.focus`, `split`, `setLayout`, `close`, `closeGroup`; every `readOnly` member of the three nodes
        is one of `read`, `find`, `list`, `getLayout`.
- [x] **Extension-host tests** (real ports; mutating members are called on the node objects directly, **never through `lm.invokeTool`**, which would open a modal; a read through
      `lm.invokeTool` is optional and only if US-022 added the helper)
  - [x] `src/test/agent/editorsTabs.integration.test.ts` in the `main` launch (no folder). `setup`/`teardown`: `workbench.action.closeAllEditors`, `vscode.setEditorLayout` single, close untitled documents.
        Cases: `open(sample.fixture, { editor: "text" })` then `editors.active` matches; `open(..., { column: "beside" })` makes two groups and the result `group` is 2 (**the epic's split-editor exit**);
        `open` with `selection` and `preview: false`; `read` of an **open** document outside the workspace by its uri works while `read` of a closed outside file is refused;
        unsaved text is returned (dirty via a test-side `editor.edit`); `openUntitled("hello", "markdown")`; `save` of untitled refused; `diff(sample.fixture, sample.nomatch)` yields a `diff` tab;
        `select([0,0,0,3])` updates `active.selections` and `selectedText`; `tabs.groups`/`list` kinds; `split("right")`/`setLayout("two-columns")`/`getLayout()` round trip (also a 2x2 `grid`);
        `focus(1)`; `close` by path, dirty refused then `force` skipped from the test (do not leave a modal: assert only the refusal; the `force` path is covered in unit tests);
        `closeGroup(2)`; `open` with `editor: "persephoneBoards.editor"` on `sample.fixture` creates a `TabInputCustom` tab with `board: true` (measure; if the board editor needs a matching board, assert only the
        tab, and drop the case if flaky). Also: the command ids of Background (`vscode.open`, `vscode.openWith`, `vscode.diff`, `vscode.setEditorLayout`, `vscode.getEditorLayout`,
        the split and focus ordinals) are in `commands.getCommands(true)`.
  - [x] `src/test/fsworkspace/workspaceEditors.integration.test.ts` in the `fsworkspace` launch (folder `test-fixtures/ws-open`): `workspace.info` (one folder, `kind: "folder"`, `trusted: true`),
        `find("**/*.md")` returns `readme.md` and `sub/nested.md` sorted, `limit: 1` truncates, `find("**/*.md", { exclude: "sub/**" })`, `folder` option, `exclude: null`; `editors.read("readme.md")` from disk
        (`source: "disk"`), `read("lines.txt", { fromLine: 10, toLine: 12 })` returns `line 10`..`line 12`, absolute path inside the workspace works, `../x` and an absolute outside path are refused
        and the refusal mentions `editors.open`; after `open("lines.txt")` and a dirty edit `read` returns the unsaved text with `source: "open document"`; `tabs.list("is:dirty")`. A symlink escape needs
        privileges on Windows, so it stays a `PathGuard` unit concern (already tested); say so in the test file header.
  - [x] Existing suites still pass.
- [ ] **Verify (main session, isolated test instance):** `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test`. In the dev instance drive the adapter by a script:
      `editors.open("README.md", { column: "beside" })` (a real split appears: screenshot over CDP), `tabs.list()`, `tabs.setLayout("grid")`, `editors.read("package.json", { fromLine: 0, toLine: 20 })`,
      `workspace.find("**/*.ts", { limit: 20 })`, `tabs.close("README.md")`; confirm no extension-host errors and that no read changed the window (compare `tabs.groups` before and after
      a batch of reads).
- [x] **Docs:** node `$help` texts are the documentation; the README "Agent control" section is US-026. Update the dashboard line and the epic table when the status changes.

## Decisions (planner, 2026-11-27)

1. **Reads are confined to workspace folders and already-open documents** (principle 2). Reason: reads run without confirmation and in Restricted Mode, and an agent
   reading any absolute path (a key file, another project) with no click is a different risk class from the epic's confirmed-calls model. Opening a file is confirmed and then
   makes it readable. The cost: `read` of an outside file is two calls.
2. **`open` defaults to `vscode.open`** (respects editor associations, so boards-as-default-editors open as boards) with `editor: "text"` and a view-type override as alternatives.
   Reason: this repository's reason for existing is boards as editors; a text-only `showTextDocument` would bypass them.
3. **No text edits and no file create/rename/delete in this task.** Agents in chat have their own edit tools; an edit made through `call` would bypass their diff/review UI and enlarge the
   blast radius of a "confirm once" call. `WorkspaceEdit` has no trash option for deletes (d.ts:4061). The epic exit (setting, split editor, task) does not need them. Backlog if wanted (then:
   `workspace.fs` with `useTrash`, a protected-path list like `PROTECTED_WRITE_SEGMENTS` in `src/fs/boardPaths.ts`, and `caution`).
4. **No separate `reveal`**: `select(range, { reveal })` does both; **no `moveTab`/`pin`** members (command ids in `$help`). **No `activate(tab)`**: no verified route for non-text tabs (Concerns 6).
5. **Closing dirty tabs is refused by default**, because `tabGroups.close` opens a modal for a dirty tab (d.ts:19237) that can block the call; `force` hands the decision to the user and is
   timeout-guarded.
6. **0-based positions everywhere** (principle 6).

## Decisions (reviewer, 2026-11-27)

1. **0-based coordinates everywhere** (epic-wide; US-025 records the same). Every node's `$help` says so and notes that editors display line + 1.
2. **Read scope rule accepted:** readOnly reads reach only workspace folders and already-open documents; reuse `src/fs/` (`PathGuard`, ...). No secrets deny-list for in-workspace reads.
3. **UI methods stay confirmed** (`open`, `focus`, `split`, `setLayout`, `select`, `close`, ...). After the first confirmation the user can choose "Allow" for the session or workspace,
   which covers all calls of the tool. No third call class.
4. **`tabs.getLayout()` is a `readOnly` method**, not a getter that runs a command (reads stay plain and side-effect free; `vscode.getEditorLayout` only reads).
5. **Command ids are verified first:** step 0 of the plan checks each against `commands.getCommands(false)` in a host test; missing ids are dropped or replaced by an API call. `vscode.openWith`
   is a documented built-in (https://code.visualstudio.com/api/references/commands).
6. **Shared helpers:** use those US-023 creates (`jsonSafe`, `reviveArgs`, `textSearch`, `argChecks`, any timeout helper); add `rangeArg.ts`, `editorLayout.ts`, `withTimeout.ts` only if no equivalent exists.

## Concerns / Open questions

1. *(decided: Decisions 1)* 0-based everywhere.
2. **Confirmation fatigue (accepted).** `open`, `select`, `focus`, `split`, `setLayout`, `close` stay confirmed methods; no third call class (Decisions 3).
3. **Reads inside the workspace expose secrets (accepted).** `.env` or keys in the folder are readable without a click; VS Code's own read tools do the same. No deny-list (Decisions 2).
4. **Built-in command ids come from bundle strings, not from the API (see Decisions 5).** A host test asserts every id is registered in 1.101.0; another VS Code version may rename one. The ports hold the ids in one
   table and fail with "command X is not available in this VS Code version".
5. **`vscode.open`/`diff` return nothing, and `tabGroups` may lag** behind the awaited command. The result is read back from the active tab; if a host test shows a lag, the port polls up
   to 500 ms (cheap, bounded) before answering `confirmed: false`. To measure, then settle.
6. **No way to activate a non-text tab or move a tab through the API** (and `openEditorAtIndexN` was not found in the bundle). Left out; a text tab is reachable via
   `editors.open(path, { column: <group>, editor: "text" })` (which reveals the existing tab in that column; to measure). Boards as tabs: `editors.open(path, { editor: "persephoneBoards.editor" })`
   reveals or opens.
7. *(decided: Decisions 4)* `getLayout()` is a `readOnly` method, not a getter.
8. **Layout shrink semantics and `viewColumn` above three.** `TextEditor.viewColumn` is `undefined` beyond column three (d.ts:1295) while `TabGroup.viewColumn` is the source for tabs; `active.viewColumn`
   may be missing. Documented, not worked around. The `grid` preset and the 2x2 test measure the layout command.
9. **`TabInputWebview.viewType` prefix** and **multi-file diff tabs** (`other`): reported as is.
10. **Windows paths.** Agents will send `C:\...`; the resolver normalises backslashes (the board grammar forbids them) and the case-insensitive containment check of `isInside` handles drive-letter
    case. Verified by unit tests with `platform: "win32"` fakes and by the host tests on the Windows dev machine; Linux/macOS CI is not set up in this repo.
11. **`workspace.find` ordering and the cap.** `findFiles` returns in search-engine order; the node sorts the capped subset, so with truncation the subset is arbitrary but stable-looking. The `note` says to
    narrow the glob.

## Acceptance criteria

- [ ] `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test` pass; no extension-host errors.
- [ ] `editors`, `tabs`, `workspace` appear in the root overview with example paths; each has `kind`, `summary`, a non-empty `$help` (first sentence says positions are 0-based where relevant), members with
      signatures; `save`, `close`, `closeGroup` carry a `caution`.
- [ ] Classification through the adapter: `editors.active/visible/documents`, `editors.read(...)`, `tabs.groups`, `tabs.list(...)`, `tabs.getLayout()`, `workspace.info`, `workspace.find(...)` are `read`
      (no confirmation, work in Restricted Mode); `open`, `openUntitled`, `diff`, `select`, `save`, `focus`, `split`, `setLayout`, `close`, `closeGroup` are `method` and refused in Restricted Mode.
- [ ] No read-only member opens a document, moves focus or changes the layout (host test compares `tabGroups` and `textDocuments` before and after reads).
- [ ] `editors.open(path, { column: "beside" })` creates a second editor group showing the file (host test and dev-instance screenshot): the epic's split-editor exit.
- [ ] `editors.read`: workspace files from disk with `fromLine`/`toLine`, open documents with unsaved text, 20 000-character cap with `nextFromLine`, 2 MiB file cap, binary refused, outside-workspace and
      symlink-escape paths refused with the "open it first" hint, open documents outside the workspace readable by uri.
- [ ] `tabs.list` reports kinds including our board tabs (`custom`, `board: true`) and filters by `is:`/`kind:`/`group:`; `tabs.close` refuses dirty tabs by default and reports them; `setLayout`/`split`/`focus`/`getLayout`
      round-trip in the host test.
- [ ] `workspace.info` and `workspace.find` (glob, `exclude` default/string/`null`, `folder`, `limit`, `truncated`) work in the `fsworkspace` launch; no folder open gives an empty result with a note.
- [ ] Unit tests (fakes) for helpers, the three nodes and the resolver's pure part, and the host tests above, exist; none calls a mutating member through `lm.invokeTool`; tests leave no editors, untitled documents
      or stray files behind.
- [ ] Dashboard and epic task table current; no regressions in existing suites.

## Files to modify or create

- Modify: `src/agent/agentTree.ts` (three entries), `src/agent/argChecks.ts` (only if integer/boolean checkers are missing), `src/extension.ts` only if deps are passed there, `doc/active-work.md`,
  `doc/epics/EPIC-005.md` table status when the work starts, this document's status.
- Create: `src/agent/{rangeArg,editorLayout}.ts` (+ `withTimeout.ts` if needed), `src/agent/nodes/{editorsNode,tabsNode,workspaceNode}.ts`,
  `src/agent/vscode/{targetResolver,editorsPort,tabsPort,workspacePort}.ts`, `src/test/agent/*.test.ts`, `src/test/agent/editorsTabs.integration.test.ts`,
  `src/test/fsworkspace/workspaceEditors.integration.test.ts`, `test-fixtures/ws-open/{lines.txt,sub/nested.md}`.

## Related

- Epic: [EPIC-005](../../epics/EPIC-005.md); previous: [US-023](../US-023-commands-settings-extensions/README.md); next: US-025 (`terminals`, `tasks`, `diagnostics`), which will want the same
  workspace-confined `read` rule for any file path it accepts and the `UI_TIMEOUT_MS` pattern.
- Code reused: `src/fs/pathGuard.ts`, `src/fs/boardPaths.ts`, `src/fs/workspacePath.ts`, `src/fs/workspaceRoots.ts`, `src/fs/textCodec.ts`, `src/fs/fsLimits.ts`, `src/host/reopenAsTextCommand.ts` (tab detection pattern).
- ai-vision: `C:\projects\ai-vision\src\core\types.ts` (`IAiMember`, `IAiVisionDescriptor`, `index`, `summarize`); Persephone style reference:
  `C:\projects\persephone\src\main\mcp\ai-vision\`.
