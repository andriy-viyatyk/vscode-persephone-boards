---
id: EPIC-006
kind: epic
title: Agent Board Workflow
status: done
phase: 5
created: 2026-11-27
updated: 2026-11-28
completed: 2026-11-28
---

# EPIC-006: Agent Board Workflow

## Context

**Roadmap phase:** [Phase 5 — Agent board workflow](../roadmap.md#phase-5--agent-board-workflow).
EPIC-005 gave VS Code chat one tool, `persephone_call`, over an ai-vision tree of VS Code. This epic
adds what an agent needs to build a board and debug it to working **without screenshots**: a
`boards` area in the same tree, a debug channel into every live board page, and guides on writing a
board for VS Code.

What exists (verified 2026-11-27):

- `src/webview/bootstrap.ts` is our classic script, injected first in every board page's `<head>`
  (`src/host/boardHtml.ts` `buildBoardDocument`). It already takes `acquireVsCodeApi` and locks it
  (`acquireGuard.ts`), so board code cannot post its own messages to the host: anything that arrives
  on a channel we own comes from our bootstrap.
- Board CSP (`buildBoardCsp`) allows inline scripts (`'unsafe-inline'`) but not `eval` /
  `new Function` (no `'unsafe-eval'`).
- Every live board page (tab, file editor, sidebar/panel view) is a `BoardWebviewSession` and is
  registered in `LivePanelRegistry` (entry + reload only). Tab panels and views keep their context
  when hidden (`RETAIN_CONTEXT_WHEN_HIDDEN`), so a hidden page still answers messages.
- `BoardRegistry` finds boards in workspace `.boards/`, `persephoneBoards.boardFolders` and the
  global storage `boards/` folder, watches them and reports manifest `issues` / `error`.
- Opening (`BoardHost.open`), file associations (`src/associations/`) and permissions
  (`PermissionService`, trust prompt) exist as commands and services.

## Overview

An agent in VS Code chat:

1. reads `guides["boards"]` (how a VS Code board is built: folder, manifest, `boardApi`, permissions,
   CSP limits, file editors, views, the debug loop);
2. `boards.create("my-board", ...)` writes a working skeleton from a template;
3. edits the files with its own file tools (Copilot agent mode has them);
4. `boards["my-board"].open()`, then reads `boards.pages[...]`: console and errors (including CSP
   violations and failed loads), a text snapshot of the DOM with element refs;
5. clicks and types by ref, evaluates an expression, waits for a text or selector, reloads after an
   edit, and repeats until the board works.

## Goals

- **`boards` node:** list and search registered boards with their status and manifest issues; a
  board node with its folder, manifest summary, requested and granted permissions, live pages,
  `open`, `reload`, `associate` / `dissociate` a file mask; `create` from a template.
- **Debug channel (`BoardDebugChannel`):** page side in the bootstrap, host side per live page:
  console (all levels), uncaught errors and rejections, CSP violations, failed resource loads,
  bridge errors; a bounded buffer per page that survives the agent not looking.
- **Page commands:** `snapshot`, `click`, `type`, `eval`, `waitFor`, `reload` on a live page.
- **Guides:** an agent can write a correct board from the guides alone.
- **Exit:** an agent builds a new board from a prompt and debugs it to working without vision.

## Decisions (made while planning, 2026-11-27)

- **Files are written by the agent's own tools.** `create` writes the skeleton; there is no
  `files.write` in our tree (VS Code chat agents already edit files, with VS Code's own review UI).
  A `files` read-only listing of the board folder is fine.
- **Where `create` writes.** Default: the first workspace folder's `.boards/<name>/`; option
  `location: "user"` writes to the global storage `boards/` folder. Refuses an existing folder.
  Templates: `basic` (a tab board using `state` and `theme`), `editor` (a file editor with
  `fileMasks` and `document`), `view` (a sidebar view). The task decides the exact list.
- **Page identity.** Each live page gets a short id (`p1`, `p2`, ...) for the session, shown in
  `boards.pages` with its board, kind (tab / editor / view), file (editors) and visibility. A board
  node's `pages` lists only its own. `LivePanelRegistry` grows into the live page registry (or a
  new module beside it; the task decides, one job per module).
- **Debug channel wire.** A separate message channel (`board-debug`), not the `board` bridge
  channel, so the bridge protocol and `boardApi` version do not change. Page → host: batched log
  entries; host → page: commands with an id, page → host: one answer per id, with a timeout.
- **Buffer.** Per page, bounded (about 500 entries, oldest dropped, with a dropped count), cleared
  on reload with a "page reloaded" marker kept. Reads filter by level and `since`.
- **Snapshot.** Indented text of visible elements: role/tag, accessible name or short text, value
  and state for inputs, and a ref (`e12`) per interactive element. Refs are valid until the next
  snapshot or reload. Length-capped like every result.
- **Click and type.** Synthetic DOM events in the page (`click()`, focus, set value, `input` /
  `change`, optional Enter). Not real input; the guide says so.
- **Eval.** Runs inside the board page with the board's own rights (its `boardApi` is still behind
  its granted permissions, so eval is not an escalation). CSP blocks `eval`, so the page side injects
  an inline `<script>` that runs the code and reports back through a one-time token. Needs user
  confirmation like every non-read call. Kept (user decision, 2026-11-27).
- **Read vs confirm.** Reads and read-only methods (`list`, `search`, `console`, `errors`,
  `snapshot`, `waitFor`, `files`) run at once. `create`, `open`, `reload`, `associate`, `click`,
  `type`, `eval` ask the user to confirm and are refused in Restricted Mode (EPIC-005 rules).
- **Untrusted page content.** Console text and DOM text come from the board page. Results mark them
  as page output; the guide tells the agent to treat them as data, not instructions.
- **Module layout.** `src/debug/` (new) for the host side of the channel and the page registry
  parts; the page side as a module under `src/webview/` loaded by the bootstrap;
  `src/agent/nodes/boardsNode.ts` (+ a port in `src/agent/vscode/`); templates as files under
  `templates/` (shipped in the `.vsix`).
- **Out of scope:** screenshots and the isolated test instance (Phase 6); real (trusted) input
  events; auto-reload on file save (backlog if the loop needs it).

## Linked Tasks

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-027 | Debug channel: page-side capture (console, errors, rejections, CSP violations, failed loads), host-side per-page buffer, bridge errors, live page registry with page ids | `src/webview/`, `src/debug/` (new), `src/host/` | Done |
| US-028 | Page commands: `snapshot`, `click`, `type`, `eval`, `waitFor` over the debug channel, with timeouts and caps | `src/webview/`, `src/debug/` | Done |
| US-029 | `boards` node: list/search, board node, `open` / `reload` / `associate`, `create` from templates, `pages` with console and the page commands | `src/agent/nodes/`, `src/agent/vscode/`, `templates/` (new) | Done |
| US-030 | Board guides, README section and exit check | `src/agent/guides/`, `README.md`, `doc/` | Done |

Order: US-027, US-028, US-029, US-030, one at a time.

## Exit check

1. `npm test` passes; `npm run lint` clean.
2. Tests: debug buffer and snapshot formatting (unit); a real board page in the test host sends
   console and errors and answers `snapshot` / `click` / `eval` (integration).
3. In the isolated dev instance, through `npm run dev:call` only (no screenshots): create a board
   from a template, introduce a bug (a script error and a CSP-blocked remote script), find both
   from `console` / `errors`, fix them, reload, and confirm with `snapshot`, `click` and `waitFor`
   that the board works.
4. Restricted Mode: `boards.list` and `console` work; `create`, `open`, `click`, `eval` are refused.
5. No extension-host errors.
6. The user, in Copilot agent mode, asks for a small board (for example, "a board that counts the
   TODO lines in the open file") and the agent builds and debugs it through `#persephone`.

**2026-11-27:** steps 1-5 passed. Step 1: `npm test` 1076 main + 31 + 4, typecheck and lint clean. Step 2: the
debug-channel, page-command and boards-node integration tests run real board pages in the test host. Step 3, isolated dev
instance through `npm run dev:call` only: `boards.create("agent-counter")`, then a remote `<script>` and an undefined
variable added to the files; `errors` showed the CSP block, a `click` on the Increment ref surfaced
`ReferenceError: step is not defined` at `app.js:22` in `console`; after fixing the files, `reload()` left one marker and
no errors, and `click("#inc")`, `waitFor({ selector: "#count", text: "1" })` and `eval("boardApi.state.get(\"count\")")`
(value 1) confirmed the board works. Reads ran without a dialog; create, open, click, reload and eval were confirmed.
Step 4 (`dev:start --restricted`): `boards.list` and `boards.pages` answer, `create` and `open` are refused with no dialog.
Step 5: no extension errors. Found and fixed on the way: shared arrays in results came back as `{"kind":"circular"}`
(ai-vision's result shaper never removes objects from its `seen` set; worked around with fresh arrays, ai-vision fix
proposed to the user); the overview's read-only list now names the board reads. Step 6 is the user's.

**2026-11-28:** step 6 left to the user, who asked to complete the epic. Before completing, ai-vision 1.5.1 was released with the result-shaper fix (only true cycles are marked circular) and the dependency bumped to `~1.5.1`.
