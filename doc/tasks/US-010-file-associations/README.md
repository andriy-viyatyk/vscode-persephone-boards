---
id: US-010
kind: task
title: File associations (default editor commands)
status: done
epic: EPIC-002
priority: high
dependsOn: [US-008]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-010: File associations (default editor commands)

## Context

**Epic:** [EPIC-002](../../epics/EPIC-002.md)
**Depends on:** [US-008](../US-008-board-editor/README.md) (provider, `EditorAssociations`, `associations` getter)

## Goal

Let the user make a board the default editor for one of its file masks, and undo that, from the Boards tree or
the command palette, without editing JSON:

- `persephoneBoards.useAsDefaultEditor` ("Use Board as Default Editor...") writes
  `workbench.editorAssociations[mask] = "persephoneBoards.editor"` and
  `persephoneBoards.editorAssociations[mask] = board.id` to the same settings target.
- `persephoneBoards.stopUsingAsDefaultEditor` ("Stop Using Board as Default Editor...") removes our entries.
- A new setting `persephoneBoards.editorAssociations` is read by a small module that gives the US-008 provider its
  `associations: () => EditorAssociations` getter (resolution step 1 of the epic).

Out of scope: the board custom editor itself (US-008), the `document` bridge (US-009), the sample board (US-011),
live reopen of already open editors when an association changes, content-mask based association.

## Background (verified findings)

### Existing code (read in this repo)

- `normalizeFileMasks` (`src/board/fileMask.ts`): trim, lowercase, dedupe; a mask without `*`/`?` becomes `*.ext`
  (leading dot) or `*.name` (no dot) or stays exact (contains a dot). So manifest masks are usually `*.ext`, but may
  also be `?`-globs, exact names (`readme.md`) or contain any other character. It does **not** reject `/`, `{`, `[`,
  `!`, `**`.
- Our own matcher `maskToRegExp` escapes `. + ^ $ { } ( ) | [ ] \` and turns only `*` and `?` into wildcards, against
  the BASENAME, case-insensitive. So `*.{a,b}` or `*.[ch]` are literal text for us but glob syntax for VS Code
  (see below). Such masks must not be offered by the command (Design, mask filter).
- `BoardEntry` (`src/board/boardEntry.ts`): `key` (normalized folder, tree item id), `id` (`author/name` or the key),
  `source: 'workspace' | 'folders' | 'global'`, `status`, `hasEntryHtml`, `manifest?.manifest.fileMasks` (already
  normalized masks), `manifest.wantsDefault`. Ids of `ok` entries are unique (duplicates dropped by the scan, per
  US-008 background).
- Tree: `buildBoardItem` (`src/views/boardTreeModel.ts`) gives `contextValue` `'board.ok' | 'board.noEntry' |
  'board.invalid'` (type union on `BoardTreeItem.contextValue`); the tree item `id` is `entry.key`; the item's
  `command` is `persephoneBoards.openBoard` with the key. `package.json` has **no** `view/item/context` menu yet
  (only `view/title`). `getTreeItem` copies `contextValue` straight from the node.
- When a tree context-menu command runs, VS Code passes the clicked **tree element** (our `BoardTreeNode`, which has
  `kind: 'board'` and `key`) as the first argument. `openBoardCommand.ts` already shows the pattern: accept a string or
  an object with a string `key`. The new command reuses that style (look up the entry by key in the registry).
- `extension.ts` only wires; `BoardRegistry.list()` / `refresh()` / `onDidChange` are the registry surface; the tree
  takes a narrow `BoardListSource`.
- Existing `package.json` setting `persephoneBoards.boardFolders` uses `"scope": "machine"` (so it cannot be set in a
  workspace; correct for paths). Tests run in VS Code 1.101.0 with `--disable-extensions`, **no workspace folder**
  (`.vscode-test.mjs`), user data dir isolated by `@vscode/test-cli`, so Global-target writes in tests do not touch the
  developer's real settings. `src/test/helpers/fakeMemento.ts` and `fixtureEnvironment.ts` exist.

### VS Code API (checked in `node_modules/@types/vscode/index.d.ts`, 1.101)

- `WorkspaceConfiguration.inspect<T>(section)` returns `{ key, defaultValue?, globalValue?, workspaceValue?,
  workspaceFolderValue?, ...language variants }`: the per-target values, unmerged (d.ts ~6814). We read only
  `globalValue` and `workspaceValue` and never copy a value from another target into the target being written.
- `update(section, value, target?, overrideInLanguage?)` (d.ts ~6897): `ConfigurationTarget.Global` / `Workspace` /
  `WorkspaceFolder`; "To remove a configuration value use `undefined`". It **throws** for a configuration that is not
  registered, and for Workspace/WorkspaceFolder "when no workspace is opened". So the Workspace option must be
  offered only when `vscode.workspace.workspaceFolders?.length` (or `workspaceFile`) is set, and every write is in
  try/catch with an error message.
- `workspace.getConfiguration('workbench')` for a core setting: `workbench.editorAssociations` is registered by
  the workbench, so `inspect` should return a result. Not provable from the d.ts: the integration test asserts it
  (fallback: `getConfiguration()` with the full key).

### VS Code behaviour of `workbench.editorAssociations` (checked in the 1.101.0 source on GitHub)

Sources: `src/vs/workbench/browser/parts/editor/editorConfiguration.ts` (setting schema),
`src/vs/workbench/services/editor/browser/editorResolverService.ts` (`getAllUserAssociations`,
`getAssociationsForResource`, `updateUserAssociations`) and `.../common/editorResolverService.ts`
(`globMatchesResource`). The official docs pages for custom editors and the user interface do **not** document this
setting's key format (checked), so the source is the authority.

- **Schema:** `type: 'object'`, `markdownDescription` "Configure glob patterns to editors ... These have precedence
  over the default behavior.", values constrained (`patternProperties '.*'`) to an `enum` of registered non-exclusive
  editor ids. No `scope` is declared on it (default `window` scope: user and workspace allowed). No array-form
  handling or migration appears in these files; only the object form exists in 1.101. Our code treats a
  non-object value as "cannot edit automatically" and shows a message instead of overwriting it.
- **Matching (`globMatchesResource`):** `matchOnPath = typeof globPattern === 'string' && globPattern.indexOf('/') >= 0`;
  target = `scheme:path` when the pattern contains `/`, else the **basename**; then
  `glob.match(globPattern.toLowerCase(), target.toLowerCase())`. So: a key without `/` matches the file name only;
  matching is **case-insensitive** (both sides lowercased); `*.ext` is the normal form (the "Configure default"
  picker itself writes `` `*${extname(resource)}` ``). Our lowercase `*.ext` keys match the same way VS Code and our
  own matcher do. `?` is a single-char wildcard in VS Code's glob (syntax linked from the setting description,
  aka.ms/vscode-glob-patterns); `{a,b}`, `[ab]`, `**`, `!` are glob syntax there too.
- **Which entries win:** `getAllUserAssociations` uses `inspect` and applies workspace values first, then default and
  user values only for keys not already present (workspace overrides user per key); `getAssociationsForResource`
  filters by `globMatchesResource`, sorts longer globs first, and drops associations whose view type is **not
  registered**. A stale `workbench.editorAssociations` entry naming our view type while the extension is disabled
  is therefore harmless.
- **Write by VS Code itself:** `updateUserAssociations` calls `configurationService.updateValue(settingId, object)`
  with no explicit target (VS Code's own "Reopen With -> Configure default"). It writes only
  `workbench.editorAssociations`, never ours; if only that names our view type, the provider still resolves by
  manifest masks and `editorPriority` (steps 2+).
- **Consequence for the design:** "Use as default" needs both settings: `workbench.editorAssociations` decides *which
  editor opens the file* (our view type vs text), `persephoneBoards.editorAssociations` decides *which board that
  editor shows* (step 1 of resolution).

### Not verified (explicitly)

- Array-form legacy `workbench.editorAssociations`: no code for it was found in the 1.101 files above; behaviour of a
  stale array value is not tested. Handled defensively (refuse to write).
- Whether VS Code deep-merges object settings across scopes for **our** setting: we do not rely on it; our reader
  calls `inspect` and merges `globalValue` then `workspaceValue` itself (workspace wins per key), the same rule
  VS Code applies to `workbench.editorAssociations`.

## Design

### Setting `persephoneBoards.editorAssociations` (package.json)

```json
"persephoneBoards.editorAssociations": {
  "type": "object",
  "additionalProperties": { "type": "string" },
  "default": {},
  "scope": "window",
  "markdownDescription": "File masks that open with a specific board by default. Keys are file masks such as `*.todo`, values are board ids (`author/name`). Written by **Use Board as Default Editor** together with `workbench.editorAssociations`; this setting decides which board is shown, that one decides which editor opens the file."
}
```

Scope decision: **`window`**. `machine` (used by `boardFolders`) forbids workspace settings, which this task needs
("This workspace" target); `resource` would add per-folder targets we do not use. A workspace-level association can
only name a board the user already has installed; boards run in our sandboxed webview with their manifest
permissions, so this is no escalation (Concerns 7).

### Module split (new folder `src/associations/`, one job each)

1. `src/associations/editorAssociationsSettings.ts` (read/modify/write logic over an injected store):

   ```ts
   export type AssociationTarget = 'user' | 'workspace';
   export type AssociationSection = 'workbench' | 'persephoneBoards';   // both use the key 'editorAssociations'
   export interface ScopedValues { user?: unknown; workspace?: unknown } // inspect().globalValue / workspaceValue

   /** Injected so tests need no VS Code. */
   export interface AssociationSettingsStore {
     inspect(section: AssociationSection): ScopedValues;
     update(section: AssociationSection, target: AssociationTarget, value: Record<string, string> | undefined): Promise<void>;
     hasWorkspace(): boolean;
   }

   export function mergedBoardAssociations(store): EditorAssociations;      // user, workspace over it; non-string values ignored; keys normalizeFileMasks'd
   export function ownedAssociations(store): OwnedAssociation[];            // { mask, boardId, target } from either target's board object
   export function findForeignWorkbenchAssociation(store, mask, target): string | undefined; // other editor id for that mask in that target, key compare case-insensitive
   export async function addAssociation(store, { mask, boardId, target }): Promise<void>;
   export async function removeAssociation(store, { mask, target }): Promise<void>;
   export function createVsCodeAssociationStore(): AssociationSettingsStore; // only place calling getConfiguration/update
   ```

   Rules:
   - Only the **chosen target's own object** is read-modified-written: `inspect(...).globalValue` for user,
     `.workspaceValue` for workspace, `{}` when undefined. `defaultValue`, `workspaceFolderValue` and the other
     target are never copied in. An empty result is written as `undefined` (key removed from settings.json).
   - A non-object scoped value (array, string) makes add/remove throw an `AssociationSettingsError` ("is not an
     object; edit settings.json by hand"); the command shows it.
   - Existing keys are matched **case-insensitively** (VS Code lowercases both sides); on add the differently-cased
     old key is dropped and the lowercase key written.
   - `addAssociation` writes `persephoneBoards.editorAssociations` first, then `workbench.editorAssociations`; if the
     second write fails it restores the first and rethrows (no board entry without an editor entry).
   - `removeAssociation` removes the key from our setting, and from `workbench.editorAssociations` of the same target
     **only if its value is `persephoneBoards.editor`** (never delete someone else's association). It does not restore a
     previous association (epic decision).
   - Real store: `vscode.workspace.getConfiguration(section).inspect('editorAssociations')`, `update('editorAssociations',
     value, ConfigurationTarget.Global | Workspace)`; `hasWorkspace` = `(workspace.workspaceFolders?.length ?? 0) > 0 ||
     !!workspace.workspaceFile`.
   - `EDITOR_VIEW_TYPE` is imported from US-008's provider module (do not redefine).

2. `isEditableMask(mask)` in **`src/board/fileMask.ts`** (board rules stay in one place; pure): true when the mask has
   no `/`, `{ } [ ] ( ) | + ^ $ \ !`, and no `**`, and is non-empty. Reason: those characters are literal text to our
   matcher (`maskToRegExp` escapes them) but glob syntax or path matching in VS Code, so the two layers would
   disagree. Masks using only `*` and `?` are fine (both treat them as wildcards over the basename). The command
   filters masks through it and explains when none is left.

3. `src/associations/boardAssociationReader.ts`: `createAssociationsGetter(store): () => EditorAssociations` returning
   `mergedBoardAssociations(store)`. Reads settings on every call (the provider calls it once per open; no cache, no
   listener, always current). `extension.ts` passes it to `BoardEditorProvider` in place of US-008's `() => ({})`.
   The pure `resolveBoardForFile` already falls through for associations naming a missing/broken board (US-008 rule 2).

4. `src/associations/associationCommands.ts` (UI flow; every picker injectable like US-008's `pickBoard`): registers
   both commands.

   **`persephoneBoards.useAsDefaultEditor`** (arg optional: tree node, or key string):
   1. Board: from the arg's `key` (same style as `openBoardCommand`'s `keyOf`; copy locally, extract only if a third
      user appears), looked up in the registry; else quick pick of `ok` boards with `hasEntryHtml` and at least one
      editable mask (label name, description id). None -> information message.
   2. Mask: the board's `fileMasks` filtered by `isEditableMask`; zero -> message explaining unsupported characters;
      one -> use it; several -> quick pick ("Use <board> as default editor for which file type?"), single select.
   3. Target: only when `store.hasWorkspace()`: quick pick "User settings (all workspaces)" (first/default) or "This
      workspace"; otherwise User silently.
   4. Conflict: `findForeignWorkbenchAssociation(store, mask, target)` returning an editor id other than
      `persephoneBoards.editor` -> `showWarningMessage('"*.todo" already opens with "<id>". Replace it?', { modal:
      true }, 'Replace')`; cancel stops. Already ours (another board): no prompt, plain reassignment. If the other
      target already maps the mask, add a line to the result message (workspace overrides user).
   5. `addAssociation`; information message "<board> is now the default editor for *.todo (user settings). Reopen
      open files to use it." Errors -> `showErrorMessage` + `log`.

   **`persephoneBoards.stopUsingAsDefaultEditor`** (arg optional, same as above):
   1. `ownedAssociations(store)`; with a board arg keep entries whose `boardId === entry.id`. None -> information
      message.
   2. Multi-select quick pick (`canPickMany`; label mask, description `board name or id (user|workspace)`; name from
      `registry.list()` by id, falling back to the raw id, which is the stale-entry case the command exists for).
   3. `removeAssociation` for each pick, one summary message.

   Both commands appear in the palette (category "Persephone Boards", titles above) and work without an argument.

### Tree integration (`src/views/`)

- `boardTreeModel.ts`: add `contextValue` `'board.ok.editor'` for an `ok` board with `hasEntryHtml` and at least one
  `isEditableMask` file mask (the model stays pure; it imports the pure function from `src/board/fileMask.ts`).
  Update the `BoardTreeItem.contextValue` union and tree tests asserting `'board.ok'`.
- `package.json` `menus.view/item/context`:
  - `persephoneBoards.useAsDefaultEditor`, `when: view == persephoneBoards.boards && viewItem == board.ok.editor`,
    `group: editor@1`
  - `persephoneBoards.stopUsingAsDefaultEditor`, same `when`, `group: editor@2` (Stop is shown for every
    editor-capable board; it reports "none" when nothing is associated; showing it only when an association exists
    would need the tree to track the setting).
- **Optional last step (decided: include, small):** tooltip line "Default editor for: *.todo". `buildBoardItem`
  gets an optional `defaultFor` option (data only, model-tested); `BoardsTreeProvider` takes an `associations:
  () => EditorAssociations` source and refreshes on
  `workspace.onDidChangeConfiguration(e => e.affectsConfiguration('persephoneBoards.editorAssociations'))`. The
  `description` stays version/path. Droppable without affecting the commands.

### "Open With Board" in the explorer: decided NOT to add

VS Code already lists "Open With..." for any file (explorer and editor context menus) and `persephoneBoards.editor`
(US-008, `priority: "option"`) shows there. A `menus.explorer/context` entry running `vscode.openWith(uri,
'persephoneBoards.editor')` would duplicate it and skip the "which editor" step. Skip.

### extension.ts wiring (after US-008 has landed)

```ts
const associationStore = createVsCodeAssociationStore();
// provider construction (US-008): associations: createAssociationsGetter(associationStore)
context.subscriptions.push(...registerAssociationCommands(registry, associationStore, log));
```
Wiring only; no logic in `extension.ts`.

## Implementation plan

Prerequisite: US-008 implemented (`EditorAssociations` in `src/board/boardResolution.ts`, `EDITOR_VIEW_TYPE` exported,
`associations` getter in the provider constructor).

- [x] `src/board/fileMask.ts`: `isEditableMask`; tests in `src/test/board/fileMask.test.ts` (`*.todo`, `*.t?do`,
      `readme.md` accepted; `*.{a,b}`, `*.[ch]`, `docs/*.md`, `**/*.md`, `!x`, empty rejected).
- [x] `src/associations/editorAssociationsSettings.ts`: store interface, merge/owned/foreign/add/remove, error type,
      real store factory.
- [x] `src/test/associations/editorAssociationsSettings.test.ts` (unit, `FakeStore` with two scopes x two sections as
      plain objects, recording every write): add writes both settings in the chosen target only, other target and
      defaults untouched, workspace values not copied into user; add replaces a differently-cased key; foreign
      association detected per target (case-insensitive); remove deletes ours and the workbench entry only when it is
      our view type, a foreign value stays; empty object becomes `undefined`; non-object scoped value throws; failure
      of the second write rolls the first back; `mergedBoardAssociations` order (workspace over user), non-string
      values and unnormalizable keys skipped.
- [x] `src/associations/boardAssociationReader.ts`: `createAssociationsGetter`.
- [x] `src/associations/associationCommands.ts`: both commands, injectable pickers (`pickBoard`, `pickMask`,
      `pickTarget`, `confirmReplace`, `pickRemovals`), `registerAssociationCommands`.
- [x] `src/test/associations/associationCommands.test.ts` (injected pickers, fake store, entry literals): tree arg
      skips the board pick; one mask skips the mask pick; no workspace skips the target pick; foreign association asks
      for confirmation and cancel writes nothing; stop filters by board when given an arg; palette stop lists all;
      nothing to stop -> message only.
- [x] `src/views/boardTreeModel.ts` (+ `src/test/views/boardTreeModel.test.ts`, adjust
      `src/test/views/boardsTreeProvider.test.ts`): `board.ok.editor`, union type.
- [x] `package.json`: setting, two commands, `menus.view/item/context`.
- [x] `src/extension.ts`: store, getter into the provider (replace `() => ({})`), register commands.
- [x] `src/test/associations/editorAssociations.integration.test.ts` (test instance, **Global** target; no workspace
      is open): snapshot `inspect('editorAssociations').globalValue` of both settings and restore in `teardown`
      (`undefined` when it was undefined); with the real store: `addAssociation` for `*.fixture` then both settings read
      back through `inspect` and `getConfiguration('workbench').get('editorAssociations')` contains the key;
      `createAssociationsGetter` returns it; a provider built with the getter (US-008 test style, direct
      `resolveCustomTextEditor` on `sample.fixture`) opens the associated board although another has higher priority;
      `removeAssociation` leaves both clean. Also assert `inspect` on `workbench.editorAssociations` is defined.
      The Workspace target is covered by unit tests only.
- [x] Optional last step: tree tooltip "Default editor for" with model unit test.
- [x] Manual check in the isolated test instance (see US-011 Notes, 2026-11-27; commands run from the palette — the tree context menu entries were not exercised) (CDP): right-click a board in the tree shows both commands; run Use
      for a fixture mask, open the file from the explorer, it opens in the board directly; "Open With" still lists the
      text editor; run Stop, the file opens as text; the instance's settings.json has neither key. Record in Notes.
- [x] Docs: dashboard line (linked at writing); EPIC-002 table on completion; README settings/commands list if one (supervisor)
      exists then.

## Concerns / Open questions

1. **Two settings can drift.** Either can be edited by hand, and VS Code's own "Configure default editor" writes only
   `workbench.editorAssociations`. Consequences are benign: step 1 applies only to our setting's entries; "Stop"
   lists *our* entries so it cleans stale ones. Accepted.
2. **Workspace vs user precedence.** A workspace mapping wins over a user one for the same mask (VS Code's rule for
   `workbench.editorAssociations`, and ours). The command mentions an existing mapping in the other target in its
   result message instead of blocking.
3. **Masks needing glob syntax** (`{ } [ ] ! / **` ...) are hidden because our regex and VS Code's glob disagree.
   A board author can list two masks instead of `*.{md,markdown}`. Confirm with the user that hiding rather than
   rewriting is fine.
4. **One mask per run.** Boards with several masks need the command once per mask (single-select); multi-select
   would multiply conflict prompts. Revisit on demand.
5. **Bare names coerced by `normalizeFileMasks`** (`Makefile` -> `*.makefile`) happen at manifest parse time; the
   association key is the coerced mask, consistent with how our own matcher decides. Not fixed here.
6. **Open editors do not switch.** Resolution runs on open only (US-008); the success message says to reopen.
7. **Trust.** A *workspace* `persephoneBoards.editorAssociations` can choose which installed board opens matching
   files in a cloned repo. No new capability (bridge calls still need manifest permissions), but if the user dislikes
   it, set the scope to `machine` and drop the workspace target (one-line design change).
8. **`inspect` on a core setting** from an extension should work like any registered setting; the integration test
   asserts it, fallback is the full-key `getConfiguration().inspect(...)`.
9. **Legacy array value** of `workbench.editorAssociations`: not handled beyond refusing to write (no migration found
   in the 1.101 source). Settings UI and VS Code write the object form.

## Acceptance criteria

- [ ] `package.json` contributes the setting `persephoneBoards.editorAssociations` (object of strings, scope — not verified at completion: tree context-menu (`view/item/context`) entries were not exercised by hand; commands run from the palette only
      `window`, `markdownDescription`) and both commands; `view/item/context` shows them on boards with editable
      file masks.
- [ ] "Use Board as Default Editor..." from the tree and from the palette writes — not verified at completion: tree context-menu entry was not exercised by hand; palette only
      `workbench.editorAssociations[mask] = "persephoneBoards.editor"` and `persephoneBoards.editorAssociations[mask]
      = <board id>` to the chosen target only (User by default; "This workspace" only when a workspace is open),
      without copying values from other scopes.
- [x] An existing `workbench.editorAssociations` entry for the mask pointing to another editor requires a modal
      confirmation; cancel changes nothing.
- [x] After "Use", opening a matching file opens the board directly; the association beats a higher-priority manifest
      candidate (US-008 resolution step 1).
- [x] "Stop Using..." lists our masks across targets (filtered by board from the tree), removes them from both
      settings, and removes the `workbench.editorAssociations` entry only when it is `persephoneBoards.editor`.
- [x] Masks that cannot be expressed identically in both matchers are not offered; the user is told why.
- [x] `editorPriority` never writes a setting (only `associationCommands` / `editorAssociationsSettings` call
      `update` on these keys).
- [x] Unit tests (fake store) and the Global-target integration test pass and restore the settings;
      `npm run typecheck`, `npm run lint`, `npm test` pass.
- [x] Manual test-instance check recorded under Notes; dashboard and EPIC-002 updated on completion.

## Review (supervisor, 2026-11-27)

- Concern 3 (hide masks with glob syntax): accepted. Concern 4 (one mask per run): accepted.
- Concern 7: `window` scope accepted. A workspace association can only choose among installed boards, which stay
  sandboxed and permission-gated; the Phase 3 trust prompt covers boards that are not authored locally.
- The optional tree tooltip is in scope (small).
- US-008 has landed: `EDITOR_VIEW_TYPE` is exported from `src/host/boardEditorProvider.ts`; the provider option
  `associations` is optional (absent today), so wire the getter there.
- Approved for implementation.

## Notes

### 2026-11-27
- Written from repo source, `@types/vscode` 1.101 and the VS Code 1.101.0 source on GitHub (see Background); VS Code
  was not launched. The official docs pages checked (custom editors guide, user interface) do not describe
  `workbench.editorAssociations`; the custom editors guide only says `selector` globs are "matched against file
  names" and that `priority: "option"` lets users "configure it as their default".

### 2026-11-27 (implementation)
- Implemented as written; `npm run typecheck`, `npm run lint`, `npm test` pass (147 tests). Manual check in the test
  instance is left for the supervisor.
- `inspect('editorAssociations')` on `workbench` works from an extension: the integration test got a defined result with
  key `workbench.editorAssociations`; add/read-back via `inspect().globalValue` and `get()` and removal all work on the
  Global target, and the settings are restored in `suiteTeardown`.
- Deviations: the shared `FakeStore` lives in `src/test/associations/fakeAssociationStore.ts` (imported by two test
  files). `buildBoardTree`/`buildBoardItem` take an `associations` argument for the tooltip `defaultFor`;
  `BoardsTreeProvider` takes `associations` and an `onAssociationsChanged` event as optional extra constructor args;
  `extension.ts` fires that event from `onDidChangeConfiguration`.
- The integration test's registry logs an ENOENT for the temp `boards` dir (empty global dir); harmless, same as other
  fixture environments.
