---
id: EPIC-001
kind: epic
title: Skeleton and First Board
status: done
phase: 1
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# EPIC-001: Skeleton and First Board

## Context

**Roadmap phase:** [Phase 1 — Skeleton and first board](../roadmap.md#phase-1--skeleton-and-first-board)

## Overview

Build the extension from nothing to the smallest useful thing: a Boards panel that lists boards found
on disk and opens one in an editor tab, with a bridge just large enough for the board to follow the
VS Code theme and keep its state.

The epic also sets up the **agent development loop** from day one: an isolated VS Code instance the
agent can launch with this extension loaded from source, screenshot through CDP, read console and
extension-host errors from, and close again. Every later phase depends on that loop, so it comes
right after the scaffold.

## Goals

- A TypeScript extension that builds with esbuild, packages with `vsce`, and runs with F5.
- Integration tests that run inside a real VS Code (`@vscode/test-electron`).
- A script-driven isolated test instance (own profile, CDP port, extension-host inspector) usable by
  an agent without touching the user's VS Code. This is a first draft of the roadmap's
  `TestInstance` module.
- Board rules in one module: find board folders, parse `board-manifest.json` (shape borrowed from
  [persephone-boards](https://github.com/andriy-viyatyk/persephone-boards); no compatibility promise).
- A Boards view in its own Activity Bar container.
- Opening a board in a `WebviewPanel` with a strict CSP and local resources via `asWebviewUri`.
- A minimal `postMessage` bridge: theme in, state persisted across reloads.

## Out of scope

- Custom editors and file-type binding (Phase 2).
- Permissions enforcement, the larger bridge API (fs, execute) and `WebviewView` hosting (Phase 3).
- The MCP server and `call` tree (Phase 4+).

## Linked Tasks

Task documents are written one at a time, before each task is implemented. IDs below are reserved.

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-001 | Extension scaffold: TS, esbuild, `vsce`, F5 launch config, `@vscode/test-electron` smoke test | `package.json`, `src/extension.ts`, `.vscode/` | Completed |
| US-002 | Dev test instance scripts: launch isolated VS Code with the extension, screenshot, read console/errors, stop | `scripts/dev-instance/` | Completed |
| US-003 | Board rules + `BoardRegistry`: manifest parsing, board folder discovery (user folder + workspace `.boards/`), file watching | `src/board/` | Completed |
| US-004 | Boards TreeView in its own Activity Bar container, refresh on registry changes | `src/views/` | Completed |
| US-005 | `BoardHost`: open a board in a `WebviewPanel` (bootstrap HTML, CSP, `asWebviewUri`, one panel per board) | `src/host/` | Completed |
| US-006 | Minimal `BoardBridge`: RPC over `postMessage`, theme info and changes, persisted board state | `src/bridge/` | Completed |
| US-007 | Sample static board and exit check | `samples/` | Completed |

## Open questions

- ~~**User boards folder location**~~ — decided in US-003: workspace `.boards/`, the
  `persephoneBoards.boardFolders` setting, and `globalStorageUri/boards`; Persephone's folder is not
  a default.
- ~~**Manifest compatibility**~~ — decided 2026-11-27 (user): no Persephone compatibility. See the
  roadmap's "Relation to Persephone boards". A manifest without `permissions` gets none.
- ~~**Test instance focus**~~ — decided 2026-11-27: the agent may launch the test instance whenever
  needed; focus grabs are accepted.
- ~~**Optional MCP**~~ — decided 2026-11-27: `chrome-devtools-mcp` is in the project's `.mcp.json`,
  attached to `http://127.0.0.1:9333`. The dev test instance (US-002) therefore uses the **fixed** CDP
  port 9333 (extension-host inspector 9334). This is dev tooling only; the product's `TestInstance`
  (Phase 6) still uses a random port.
- **Extension identity:** publisher and extension ID (roadmap open question) are needed for
  `package.json` in US-001; a placeholder is fine until publishing.

## Exit check

A static sample board opens from the Boards panel in VS Code:

1. The sample board appears in the Boards view of the isolated test instance (extension loaded from
   source).
2. Clicking it opens an editor tab showing the board, styled with the current VS Code theme.
3. Switching the theme updates the board; closing and reopening it keeps its state.
4. The agent verifies steps 1–3 by screenshots from the test instance, with no errors in the board
   console or extension host; the user confirms in their own F5 session.
5. Integration tests pass.

Until this passes, tasks under the epic stay `[ ]` on the dashboard.

**2026-11-27:** steps 1–5 passed in the agent run (details in
[US-007 Notes](../tasks/US-007-sample-board/README.md#notes)); 104 tests pass. The user confirmed in
their own F5 session the same day; epic completed.
