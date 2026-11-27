---
id: EPIC-002
kind: epic
title: Boards as File Editors
status: done
phase: 2
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# EPIC-002: Boards as File Editors

## Context

**Roadmap phase:** [Phase 2 — Boards as file editors](../roadmap.md#phase-2--boards-as-file-editors)

## Overview

Let a board be the editor for a file. A board that declares `fileMasks` in its manifest can open a
matching file in an editor tab, show and edit its text, and save it, with dirty state, undo/redo and
save all handled by VS Code's own text document. The user can make a board the **default** editor
for a file pattern and undo that again, without rebuilding the extension.

## Goals

- One custom editor, `persephoneBoards.editor`, contributed with `filenamePattern: "*"` and
  `priority: "option"`, so it shows in "Open With..." for every file and never takes over a file
  unless the user asks.
- A `CustomTextEditorProvider` (not `CustomEditorProvider`): the file is a VS Code `TextDocument`, so
  dirty state, save, save-as, revert, undo/redo, hot exit and external-change reloads come from
  VS Code. The board only reads text and sends edits.
- Board resolution (which board opens a given file) as a pure function in `src/board/`, built on
  the existing `matchesBoardMaskParts` / `editorPriority` rules.
- A `document` bridge feature (`boardApi.document`), present only when the board is hosted as an
  editor.
- Commands to make a board the default editor for one of its masks and to stop that, writing
  `workbench.editorAssociations`.
- A sample text board (a todo-list editor for `*.todo`) and an exit check in the test instance.

## Decisions (made while planning, 2026-11-27)

- **Text only.** Phase 2 edits text files. Binary files open through the same text document and are
  not a goal; a binary-capable `CustomEditorProvider` can come later if a board needs it.
- **No permission needed for `document`.** The user chose to open this file with this board; the
  board can read and edit only that one document. Saving still happens through VS Code.
- **Resolution order:** (1) an explicit association the user made with our command, stored in the
  `persephoneBoards.editorAssociations` setting (`{ "<mask>": "<board id>" }`); (2) otherwise the
  matching `ok` boards (with `index.html`) sorted by `editorPriority` descending; one best → it;
  a tie → quick pick (name, `editorName`, source); none → an in-tab page saying no board handles the
  file, with a button to reopen it in the text editor.
- **`editorPriority` never writes settings by itself.** It only ranks candidates. Writing
  `workbench.editorAssociations` happens only through the user's command.
- **Stop using** removes our entries for that mask from both `workbench.editorAssociations` (only if
  the value is our view type) and `persephoneBoards.editorAssociations`. It does not try to restore a
  previous association.
- **Settings target:** user (global) settings by default; the command offers "This workspace" when a
  workspace is open.
- **Panels:** an editor panel belongs to its `(board, document)` pair; VS Code restores custom
  editor tabs after a reload by calling the provider again (activation event
  `onCustomEditor:persephoneBoards.editor`). `retainContextWhenHidden: true`, as for board tabs.
  Several editors on one document are allowed only if the design in US-008 makes echo handling safe;
  otherwise `supportsMultipleEditorsPerDocument: false`.
- **State:** `boardApi.state` stays per board, shared by the board's tabs and editors.

## Out of scope

- Binary documents, `CustomEditorProvider`, backups of non-text state.
- `contentMasks` / `folderMasks`-based resolution beyond what `matchesBoardMaskParts` already does.
- `WebviewView` hosting, fs/execute bridge APIs, permissions UI (Phase 3).

## Linked Tasks

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-008 | Board custom text editor: `persephoneBoards.editor` contribution, provider, pure board resolution, editor panel reuse of the board loading code, "no board" page, restore after reload | `package.json`, `src/board/`, `src/host/` | Completed |
| US-009 | `document` bridge feature: `boardApi.document` (info, getText, edit/setText, onChange, save), version-based echo handling, undo/dirty through VS Code | `src/bridge/`, `src/webview/` | Completed |
| US-010 | File associations: "Use as Default Editor" / "Stop Using as Default Editor" commands, `persephoneBoards.editorAssociations` setting, tree context menu, resolution step (1) | `src/associations/` (new), `src/views/`, `package.json` | Completed |
| US-011 | Sample `*.todo` board and exit check | `samples/` | Completed |

Order: US-008 first. US-009 and US-010 plans are written against the US-008 plan and can be
implemented after it, one after the other (both touch `package.json` and `extension.ts`). US-011 last.

## Exit check

1. `npm test` passes; `npm run lint` clean.
2. In the isolated test instance, `samples/workspace/shopping.todo` opens with "Open With... →
   Persephone Board" and the todo board shows its items.
3. Checking an item marks the tab dirty; Ctrl+Z undoes it (the board updates); Ctrl+S saves and the
   file on disk changes.
4. Editing the same file in the text editor side by side updates the board.
5. "Use Board as Default Editor" for `*.todo` writes the association; reopening the file opens the
   board directly. "Stop Using" removes it; the file opens as text again.
6. After a window reload, the board editor tab comes back with its document.
7. No CSP violations or extension-host errors; screenshots described in US-011 Notes.
8. The user confirms in their own F5 session.

**2026-11-27:** steps 1–7 passed in the isolated test instance (details in
[US-011 Notes](../tasks/US-011-todo-sample/README.md#notes)); one defect (reopen-as-text left the board tab)
fixed. Step 8: the user confirmed in their own F5 session the same day; epic completed.
