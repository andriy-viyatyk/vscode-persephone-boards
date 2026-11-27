---
id: US-011
kind: task
title: Sample `*.todo` board and EPIC-002 exit check
status: done
epic: EPIC-002
dependsOn: [US-008, US-009, US-010]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-011: Sample `*.todo` board and EPIC-002 exit check

## Context

**Epic:** [EPIC-002](../../epics/EPIC-002.md)
**Prerequisites:** US-008, US-009, US-010 implemented.

## Goal

Ship one sample file-editor board that uses `boardApi.document`, then run the epic's exit check in the
isolated test instance.

## Implementation plan

- [x] `samples/workspace/.boards/todo-board/board-manifest.json`: `fileMasks: ["*.todo"]`,
  `editorPriority: 10`, `editorName: "Todo list"`, `permissions: {}`.
- [x] `samples/workspace/.boards/todo-board/index.html`: one file, inline style and script. Parses lines
  `[ ] text` / `[x] text` (other lines kept and shown read-only), checkbox toggles, add, remove, Save button,
  "unsaved" marker from `onDirtyChange`, re-render on `onChange`. Every edit is one `setText(whole text)`.
  Without the `document` feature it shows how to open a `.todo` file.
- [x] `samples/workspace/.boards/todo-board/icon.svg` (`currentColor`).
- [x] `samples/workspace/shopping.todo`: four items.
- [x] README: a short "Boards as file editors" section.

## Exit check

See [EPIC-002 exit check](../../epics/EPIC-002.md#exit-check). Results go under Notes.

## Acceptance criteria

- [x] Sample files exist, only `--vscode-*` colors, no external resources.
- [x] EPIC-002 exit check steps 1–7 pass; findings in Notes.

## Notes

### 2026-11-27 — exit check run by the supervisor (dev instance, VS Code 1.146, chrome-devtools MCP)

- Step 1: `npm test` 177 passing; `npm run lint` and `npm run typecheck` clean.
- Step 2: `shopping.todo` opens as text by default (`priority: "option"`); "Reopen Editor With..." lists
  "Persephone Board"; choosing it shows the todo board with 4 items. The tab keeps the file icon (custom text
  editor tabs show the resource icon; `iconPath` is not used).
- Step 3: checking an item dirties the document (tab bullet, Explorer badge, board "unsaved" marker); Ctrl+Z
  with focus in the board undoes it and the board re-renders clean; check + add "Tea" + Ctrl+S writes the file
  (verified on disk, LF kept).
- Step 4: text editor and board side by side; typing a line in the text editor appears in the board live and
  marks it unsaved.
- Step 5: "Use Board as Default Editor" (palette: board pick, then User/This workspace pick) writes
  `persephoneBoards.editorAssociations` and `workbench.editorAssociations` to user settings; the file then
  opens in the board from the Explorer. "Stop Using" removes both keys; the file opens as text again.
  Observation: Quick Open (Ctrl+P) reopened a file as text right after the association was written, because
  it replays the editor recorded in its history entry; the Explorer honors the association. VS Code behaviour.
- Step 6: after a window reload the board editor tab comes back with its document; the no-board tab for
  `hello.txt` also comes back.
- Step 7: no CSP violations or extension-host errors (only VS Code's built-in warnings).
- Defect found and fixed: "Reopen as text" on the no-board page opened a text tab but left the board tab open
  beside it. `src/host/reopenAsTextCommand.ts` now opens the text editor in the board tab's group and closes
  that board tab; the integration test asserts it. Verified by the test only: the no-board page has scripts
  disabled, so the MCP tools cannot click its link.
- UX nit, not fixed: "Stop Using" with a single entry still needs the item ticked before OK.
- Step 8 passed: the user confirmed in their own F5 session (2026-11-27).
