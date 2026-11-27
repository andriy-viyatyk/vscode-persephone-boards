---
id: US-008
kind: task
title: Board custom text editor
status: done
epic: EPIC-002
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-008: Board custom text editor

## Context

**Epic:** [EPIC-002](../../epics/EPIC-002.md)

## Goal

Contribute one custom editor, `persephoneBoards.editor`, so any file can be opened with "Open With... ->
Persephone Board". A `CustomTextEditorProvider` resolves which board handles the file (a pure function in
`src/board/`), shows that board in the editor tab through the same loading code the board tabs use, runs the bridge
hooks for it, and handles the tie (quick pick), "no board" (in-tab page) and "registry not scanned yet" cases and
restore after a window reload.

Out of scope here: the `document` bridge feature (US-009), the associations setting and commands (US-010), the sample
todo board (US-011).

## Background (verified findings)

### Existing code (read in this repo)

- `matchesBoardMaskParts(fileName, folder, fileMasks, folderMasks)` (`src/board/fileMask.ts`): true iff some file mask
  matches the BASENAME (case-insensitive `*`/`?` globs, masks already normalized) and (no folder masks, or
  `folder === undefined`, or some folder mask matches the end of the parent folder path). **`contentMasks` are not
  used by it**; `matchesContentMasks(content, masks)` exists separately but content-based resolution is out of scope
  (epic).
- `wantsDefault` is on `ParsedManifest` (`entry.manifest.wantsDefault`) and equals `editorPriority > 0`.
  `editorPriority` (`entry.manifest.manifest.editorPriority`) is always a number >= 0; `editorName` is optional. A
  board with `fileMasks` but priority 0 is still a valid candidate for an explicit "Open With" (`wantsDefault` matters
  for US-010).
- `BoardRegistry.list()` is sorted by source rank (workspace, folders, global), then name, then key. `refresh()`
  returns the in-flight scan promise when one is running, so awaiting it twice is cheap. Duplicate identities are
  dropped by the scan, so ids of `ok` entries are unique.
- `BoardPanel` (`src/host/boardPanel.ts`) bundles `boardWebviewOptions`, `RETAIN_CONTEXT_WHEN_HIDDEN`, title/icon,
  `reload()` (read `index.html`, `buildBoardDocument` with CSP, `<base>`, `board-key`/`board-id` metas and
  `hooks.headFragments`), hook `attach`, and dispose. `BoardHost` tracks panels in `Map<boardKey, BoardPanel>` and
  registers a `WebviewPanelSerializer` for `persephoneBoards.board`. Editor panels must not go through `BoardHost`.
- `src/extension.ts` builds the hooks object inline for `BoardHost`; the editor provider must get the same object.
- `errorPage(title, message)` (`src/host/boardHtml.ts`) renders a page with CSP `default-src 'none'; style-src
  'unsafe-inline'`, no scripts and no links today.
- Tests run in VS Code 1.101.0 with `--disable-extensions`; the extension under development is still loaded, so it
  really registers `persephoneBoards.editor`. No workspace folder is configured in `.vscode-test.mjs`. Fixtures live in
  `test-fixtures/boards/{basic,api,state,noindex,invalid}`; helper `src/test/helpers/fixtureEnvironment.ts`.
  `BoardHost`'s test passes `registerSerializer = false` because a second registration for one id fails; the same
  applies to a second `registerCustomEditorProvider` for one view type.

### VS Code API (checked in `node_modules/@types/vscode/index.d.ts`, 1.101)

- `CustomTextEditorProvider.resolveCustomTextEditor(document, webviewPanel, token): Thenable<void> | void` (d.ts
  ~10305). It is called "when a user first opens a resource ... or reopens an existing editor"; the provider must set
  the html and hook listeners.
- `window.registerCustomEditorProvider(viewType, provider, options?)` (d.ts ~11728): `options.webviewOptions:
  WebviewPanelOptions` (carries `retainContextWhenHidden`, d.ts ~10018) and `supportsMultipleEditorsPerDocument`. The
  d.ts says of the latter: "Only applies to `CustomReadonlyEditorProvider | CustomEditorProvider`." So for a
  `CustomTextEditorProvider` we cannot forbid a second editor on the same document (see Concerns 1).
- The panel passed to `resolveCustomTextEditor` has no `WebviewOptions` from us: set `panel.webview.options = {...}`
  in resolve (as `BoardPanel.adopt` does). `WebviewOptions.enableCommandUris?: boolean | readonly string[]` (d.ts
  ~9861), default false; an array limits which commands links may run.
- `TabInputCustom` (d.ts 19005) has `uri` and `viewType`; this is what `tabGroups` reports for our editor tabs. The
  existing `boardTabs()` test helper filters `TabInputWebview`, so a new helper is needed.
- `WebviewPanel.iconPath` and `title` exist on the type. Whether VS Code honors them for a custom text editor tab (the
  label comes from the resource) is NOT verifiable from the d.ts: verify item.
- Not in the d.ts, from the VS Code custom editors guide, and therefore verify items rather than facts: (a) VS Code
  restores custom editor tabs after a reload by calling `resolveCustomTextEditor` again, so no
  `WebviewPanelSerializer` is needed (unlike plain webview panels); (b) `onCustomEditor:<viewType>` fires when such an
  editor is opened or restored.

## Design

### Pure resolution: `src/board/boardResolution.ts` (no `vscode` import)

```ts
export type EditorAssociations = Readonly<Record<string, string>>; // mask -> board id (US-010 fills it)

export interface ResolveInput {
  fileName: string;                    // basename
  folder?: string;                     // parent folder path; undefined skips the folderMasks gate
  entries: readonly BoardEntry[];
  associations?: EditorAssociations;   // default {}
}

export type BoardResolution =
  | { kind: 'board'; entry: BoardEntry; via: 'association' | 'match' }
  | { kind: 'choose'; candidates: BoardEntry[] }   // tie, in registry order
  | { kind: 'none' };

export function resolveBoardForFile(input: ResolveInput): BoardResolution;
```

Rules (epic "Decisions" are binding):

1. Candidates = entries with `status === 'ok'`, `hasEntryHtml`, `manifest` present, and
   `matchesBoardMaskParts(fileName, folder, m.fileMasks, m.folderMasks)`.
2. Associations: association masks are normalized with `normalizeFileMasks`; those where `matchesFileMask(fileName,
   mask)` is true and whose board id is an `ok` entry with `index.html` count. An association to a missing or broken
   board is skipped and falls through to step 3. Several matching masks: the longest mask string wins, then
   lexicographic (deterministic). Result `{ kind: 'board', via: 'association' }`.
3. Otherwise sort candidates by `editorPriority` descending (stable, so registry order breaks ties); a single top
   priority -> `board`; several at the top priority -> `choose` with exactly the tied entries (lower priorities are
   dropped, per the epic "a tie -> quick pick"); no candidates -> `none`.
4. `text` is deliberately not a parameter: `contentMasks` do not take part in `matchesBoardMaskParts` and the epic keeps
   them out of scope. Add it when a task makes content masks gate resolution.

### Sharing the board loading code (no god file)

New `src/host/boardLoader.ts` takes the loading code out of `BoardPanel`:

```ts
export const RETAIN_CONTEXT_WHEN_HIDDEN = true;
export interface BoardPanelContext { extensionUri; hooks?; log }          // moved from boardPanel.ts
export function boardWebviewOptions(entry, extensionUri): vscode.WebviewOptions;
export function boardIconFor(entry, extensionUri): vscode.Uri;
/** Reads index.html and returns the board document, or the error page. Never throws. */
export async function loadBoardHtml(webview, entry, context, host: BoardHostContext): Promise<{ html: string; ok: boolean }>;
```

`BoardPanel` keeps panel lifetime (title, icon, attach, reload with its `disposed` guard, dispose) and calls these.
`BOARD_VIEW_TYPE`, `BoardPanel` and `showBoardNotFound` stay in `boardPanel.ts` (tests import `BOARD_VIEW_TYPE` from
there). Both `BoardPanel` and the editor provider depend on the loader, not on each other.

### `src/host/boardEditorProvider.ts` (new; one job: resolve and host one editor)

`BoardEditorProvider implements vscode.CustomTextEditorProvider`:

- Constructor: `registry`, `extensionUri`, `log`, `hooks?`, `choices` (see Restore), `associations: () =>
  EditorAssociations` (returns `{}` in US-008) and `pickBoard(candidates)` (default wraps
  `vscode.window.showQuickPick`; injectable so tests need no UI).
- `resolveCustomTextEditor(document, panel, token)`:
  1. If `registry.list().length === 0`, `await registry.refresh()` (same trick as `BoardHost.restore`). The provider is
     registered before `activate()` awaits its first `refresh()`, so VS Code never waits on a half-activated provider;
     a restored tab after reload hits this path.
  2. `resolveBoardForFile({ fileName: basename of document.uri.path, folder: dirname of fsPath for `file:` URIs else
     undefined, entries: registry.list(), associations: associations() })`.
  3. `board` -> step 5. `choose` -> use the remembered choice for this document URI if it is still among the
     candidates, else quick pick (title "Open <file> with which board?"; item label = name, description = `editorName`,
     detail = source plus folder path). Cancel -> no-board page. `none` -> no-board page.
  4. Remember a quick-pick answer in the choice memory.
  5. `panel.webview.options = boardWebviewOptions(...)`, `panel.webview.html = (await loadBoardHtml(...)).html` with
     `host = { kind: 'editor', document }`, `attached = hooks.attach(panel, entry, host)`, disposed on
     `panel.onDidDispose`. Guard for a panel disposed during the awaits; honor `token`.
- The panel is not stored in any shared map, and not in `BoardHost`.
- Registration in `extension.ts`: `vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, provider, {
  webviewOptions: { retainContextWhenHidden: true } })` with `EDITOR_VIEW_TYPE = 'persephoneBoards.editor'`.
  Do **not** pass `supportsMultipleEditorsPerDocument`: it is ignored for text editors (d.ts 11735) and passing it
  would mislead readers; leave a one-line comment saying N editors per document are possible.

### "No board" page and reopen-as-text

`errorPage` has no link support. Add an optional third parameter `actions?: { label: string; href: string }[]` to
`boardHtml.ts`, rendered as `<a>` links styled with `--vscode-textLink-foreground` (CSP unchanged: navigation, not
script). The no-board webview gets `enableCommandUris: ['persephoneBoards.reopenAsText']` (array form, d.ts) and the
link is `command:persephoneBoards.reopenAsText?<encodeURIComponent(JSON.stringify([document.uri.toString()]))>`.

Why our own command and not VS Code's built-in `workbench.action.reopenTextEditor`: that id and its argument handling
cannot be verified from the d.ts, and it acts on the active editor, not on a given resource. Ours
(`src/host/reopenAsTextCommand.ts`, hidden from the palette) runs `vscode.commands.executeCommand('vscode.openWith',
Uri.parse(arg), 'default')`; `'default'` is the built-in text editor view type id used with `vscode.openWith`
(verify in the test instance; fallback: open the text editor, then close the board tab found through
`window.tabGroups` by `TabInputCustom` uri + viewType).

### Restore after window reload

Per the guide (to be confirmed), VS Code re-invokes `resolveCustomTextEditor` for each restored tab, so there is no
serializer to write. Risk: the registry may now resolve differently, or a tie reopens a quick pick once per restored
tab. Decision (simple): `src/host/boardEditorChoices.ts`, a thin wrapper over `context.workspaceState` (`Memento`) with
key `persephoneBoards.editorChoices` and value `{ [documentUri]: boardId }`, capped at the 200 most recent entries.
Written only when the user answers a quick pick, read only in the `choose` branch, ignored when the remembered board
is no longer among the candidates. Unambiguous resolutions stay dynamic (they follow the manifests). No
webview-side `getState/setState`: it would exist only after the webview does, i.e. after the decision. When US-010
associations exist they win before this memory is consulted.

### Tab title and icon

The tab label is the file name; we do not set `panel.title`. `iconPath` exists on the type; try
`boardIconFor(entry)` once in the test instance and keep it only if the tab shows it. Record the result in Notes.

### Interfaces for later tasks

Edit `src/host/boardPanelHooks.ts`:

```ts
/** What a board panel hosts: a plain board tab, or a file editor for one text document. */
export type BoardHostContext =
  | { kind: 'tab' }
  | { kind: 'editor'; document: vscode.TextDocument };

export interface BoardPanelHooks {
  headFragments?(entry: BoardEntry, host: BoardHostContext): string[];
  attach?(panel: vscode.WebviewPanel, entry: BoardEntry, host: BoardHostContext): vscode.Disposable;
}
```

- **US-009 (document bridge):** `attach` with `host.kind === 'editor'` builds the document feature over
  `host.document` and registers it on that panel's `BoardBridge`; `headFragments` for an editor passes a `features`
  list including `document` to `buildBootMeta` (it already accepts a `features` override), so `boardApi.has('document')`
  is true only in editors. Since several editors can exist per document (Concerns 1), each bridge instance keeps its own
  applied-edit/version tracking; the `TextDocument` is the shared truth. US-008 passes `{ kind: 'tab' }` from
  `BoardPanel` and `{ kind: 'editor', document }` from the provider, and the `extension.ts` callbacks ignore it.
- **US-010 (associations):** `resolveBoardForFile` already takes `associations`; the provider takes a getter that
  returns `{}` now. US-010 swaps in a reader of `persephoneBoards.editorAssociations` (resolution happens on open
  only, no live reopen).

## Implementation plan

Order: pure resolution, then the loader extraction (no behaviour change, existing tests stay green), then the
provider.

- [x] `src/board/boardResolution.ts`: types and `resolveBoardForFile`. Pure.
- [x] `src/test/board/boardResolution.test.ts` (unit, `BoardEntry` literals): single match; higher priority wins; equal
      priority -> `choose` in registry order; priority 0 is still a candidate; invalid, no-`index.html` and
      non-matching skipped; `folderMasks` gate with and without `folder`; association beats a higher-priority match;
      association to a missing or invalid board falls through; longest association mask wins; case-insensitive
      basename; no entries -> `none`.
- [x] `src/host/boardLoader.ts` (new): move `RETAIN_CONTEXT_WHEN_HIDDEN`, `boardWebviewOptions`, `BoardPanelContext`,
      `iconFor` (as `boardIconFor`) and the HTML-building part of `reload()` (`loadBoardHtml`).
      `src/host/boardPanel.ts` uses them. Existing host tests stay green.
- [x] `src/host/boardPanelHooks.ts`: add `BoardHostContext` and the new parameters. `BoardPanel` passes
      `{ kind: 'tab' }`. `src/extension.ts` callbacks accept the argument and ignore it.
- [x] `src/host/boardHtml.ts`: `errorPage(title, message, actions?)`; tests in `src/test/host/boardHtml.test.ts`
      (link rendered and escaped; output unchanged without actions).
- [x] `src/host/boardEditorChoices.ts` (new) plus a unit test with `src/test/helpers/fakeMemento.ts`.
- [x] `src/host/boardEditorProvider.ts` (new): `BoardEditorProvider`, `EDITOR_VIEW_TYPE`, as designed.
- [x] `src/host/reopenAsTextCommand.ts` (new): `persephoneBoards.reopenAsText`.
- [x] `src/extension.ts`: build the hooks object once for host and provider; create the choice memory from
      `context.workspaceState`; register the provider (before `await registry.refresh()`) and the command; push to
      `subscriptions`. Wiring only.
- [x] `package.json`: `activationEvents` add `"onCustomEditor:persephoneBoards.editor"`; `contributes.customEditors`:
      `[{ "viewType": "persephoneBoards.editor", "displayName": "Persephone Board", "selector": [{ "filenamePattern":
      "*" }], "priority": "option" }]`; command `persephoneBoards.reopenAsText` (title "Reopen as Text", category
      "Persephone Boards") plus `menus.commandPalette` `{ "command": "persephoneBoards.reopenAsText", "when": "false" }`.
      Confirm the `customEditors` field names against the contribution-points docs while implementing.
- [x] Fixtures: `test-fixtures/boards/editor-text` (`fileMasks: ["*.fixture"]`, `editorPriority: 10`, `editorName:
      "Fixture Text"`), `editor-tie-a` and `editor-tie-b` (both `*.tie`, equal priority), files
      `test-fixtures/files/sample.fixture`, `sample.tie`, `sample.nomatch`.
- [x] `src/test/host/boardEditorProvider.integration.test.ts`:
      - Direct provider calls (the live extension owns the view type, so build `new BoardEditorProvider(testRegistry,
        ...)` and call `resolveCustomTextEditor` with a panel from `vscode.window.createWebviewPanel` and
        `vscode.workspace.openTextDocument(uri)`): match -> html has the board-id meta, CSP and `<base>`; tie -> injected
        picker gets both candidates, chosen board loads, a second resolve of the same document skips the picker; cancel
        -> no-board page; no match -> no-board page containing the `command:persephoneBoards.reopenAsText` link; empty
        registry before the first `refresh()` -> awaits the scan and loads the board; hooks receive `{ kind: 'editor',
        document }` in both `headFragments` and `attach`; the attached disposable is disposed with the panel; the panel
        is absent from a `BoardHost.list()`.
      - End to end through the live extension: set `persephoneBoards.boardFolders` (machine scope, Global target in the
        test user-data dir) to the fixture folder, run `persephoneBoards.refresh`, `executeCommand('vscode.openWith',
        uri, 'persephoneBoards.editor')`, assert a `TabInputCustom` tab (viewType, uri); restore the setting after.
        Assert `persephoneBoards.reopenAsText` leaves a `TabInputText` tab for the uri.
      - Open the same document beside in a second group and record whether one or two `TabInputCustom` tabs exist.
- [x] Manual check in the isolated test instance (see US-011 Notes, 2026-11-27) (CDP screenshots): restore after window reload (one tab, no repeat
      quick pick for a remembered tie, no log errors), tab label, `iconPath` effect, no-board link works, "Open With"
      lists "Persephone Board" for an arbitrary file and does not become the default. Record under Notes.
- [x] Docs: dashboard line (done at writing); EPIC-002 table on completion; mention the hooks seam in the roadmap's
      architecture table only if it lists host collaborators.

## Concerns / Open questions

1. **Multiple editors per document cannot be switched off.** `supportsMultipleEditorsPerDocument` applies only to
   `CustomReadonlyEditorProvider | CustomEditorProvider` (d.ts). The epic's "false unless echo handling is safe" is
   moot for the text provider; US-009 must assume N editors per document and treat its own edits as echoes by
   version tracking. We pass `false` anyway and verify actual split behaviour in the integration test.
2. **Restore without a serializer, and title/icon on custom tabs,** come from the guide, not the d.ts; both are
   explicit verify items. If restore needs more (for example resolve is deferred until the tab is visible), the memory
   plus refresh-if-empty design still holds.
3. **Quick pick at startup.** With a tie and no memory, a reload with several restored tie tabs would show several
   pickers; the memory limits this to the first-ever open. Acceptable.
4. **Associations beat manifests.** An association may name a board that does not list the mask (user forced a board
   onto `*.txt`). Resolution trusts it while the board is `ok` with `index.html`. Confirm with the user.
5. **`reopenAsText` is our own command** because the built-in id/arguments cannot be verified. The user may prefer a
   `postMessage` button (needs scripts on the no-board page and a different CSP); the command link is the smallest
   surface.
6. Binary and very large files are not guarded (epic: text only); Open With on a binary file shows the board over
   whatever VS Code decodes.
7. `BoardPanel.create(column)` stays used by board tabs only; editor panel layout is VS Code's.

## Acceptance criteria

- [x] `resolveBoardForFile` passes its unit tests and has no `vscode` import.
- [x] `package.json` contributes `persephoneBoards.editor` (`filenamePattern: "*"`, `priority: "option"`, displayName
      "Persephone Board") and the activation event; "Open With..." lists it for any file and no file opens in it by
      default.
- [x] Opening a fixture file with a fixture board via `vscode.openWith` shows the board (html, CSP, bridge boot meta),
      `retainContextWhenHidden` on, and the panel is not in `BoardHost.list()`.
- [x] A tie shows a quick pick with name, `editorName` and source; the answer is remembered for the document across
      reloads.
- [x] No match or a cancelled pick shows the no-board page whose link reopens the file in the text editor.
- [x] An empty registry at resolve time awaits the scan and still opens the right board.
- [x] Bridge hooks attach for editor panels with `{ kind: 'editor', document }`; board tabs pass `{ kind: 'tab' }`; all
      existing tests (`BoardHost`, bridge integration) still pass.
- [x] No loading code duplicated between `BoardPanel` and the provider; `extension.ts` only wires.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass; restore, tab label and icon behaviour recorded in Notes
      from the test instance.
- [x] Documentation updated (dashboard; EPIC-002 on completion). (supervisor)

## Review (supervisor, 2026-11-27)

- Concern 1 confirmed against d.ts 11735; `supportsMultipleEditorsPerDocument` is not passed (plan edited).
- Concern 4: accepted. US-010's command only offers a board's own masks; a hand-edited setting is trusted while the
  board is `ok`.
- Concern 5: accepted; the command link is the smallest surface. Verify `vscode.openWith(uri, 'default')` in the
  integration test (it is the documented id for the built-in text editor) and keep the tabGroups fallback only if it fails.
- Out of scope, noted: neither board tabs nor board editors reload when the board's files change; that is the same
  for both and is left for the Phase 5 "reload" work.
- Approved for implementation.

## Notes

### 2026-11-27
- Written from source reading and `@types/vscode` 1.101 checks only; VS Code was not launched. The two guide-sourced
  claims (restore via re-resolve, tab icon/title) are verify items for implementation.

### 2026-11-27 (implementation)
- Implemented as planned. `npm run typecheck`, `npm run lint` and `npm test` pass (126 tests).
- `vscode.openWith(uri, 'default')` worked: after `persephoneBoards.reopenAsText` a `TabInputText` tab exists for the
  uri, so the tabGroups fallback is not needed. The test only asserts a text tab exists, not that the board tab closed.
- Split editor: opening the same document with `ViewColumn.Beside` produced **2** `TabInputCustom` tabs for one
  document (as predicted in Concern 1); US-009 must assume N editors per document.
- Tab label and `iconPath` effects, restore after reload and the "Open With" listing were not checked (manual item).
- `BoardEditorChoices` takes `Pick<vscode.Memento, 'get' | 'update'>` like `BoardStateStore` (the `FakeMemento` helper
  does not satisfy the full two-argument `get` signature).
- Package contribution field names (`customEditors`, `viewType`, `displayName`, `selector`, `priority`) were used as
  planned; VS Code loaded them in the test host. Not cross-checked against the online docs.
- Not done: EPIC-002 table and dashboard completion update (left for task completion).
