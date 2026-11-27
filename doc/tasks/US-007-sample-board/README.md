---
id: US-007
kind: task
title: Sample board and EPIC-001 exit check
status: done
epic: EPIC-001
dependsOn: [US-004, US-005, US-006]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-007: Sample board and EPIC-001 exit check

## Context

**Epic:** [EPIC-001](../../epics/EPIC-001.md)
**Prerequisites:** US-004, US-005, US-006 implemented.

## Goal

Ship one small sample board that exercises everything Phase 1 offers. Then run the epic's exit check
in the isolated test instance (US-002) with screenshots.

## Background

- Boards live in a workspace `.boards/<name>/` folder (US-003). The dev instance opens
  `samples/workspace`, so the sample goes in `samples/workspace/.boards/hello-board/`. That also
  makes it the board a user sees on F5 when they open `samples/workspace`.
- The board API is `window.boardApi` (US-006): `version`, `host`, `features`, `has()`,
  `theme.kind` / `theme.onChange`, `state.get/set/delete/keys`.
- Styling only via `--vscode-*` variables (CLAUDE.md design rule); VS Code injects them.

## Implementation plan

- [x] `samples/workspace/.boards/hello-board/board-manifest.json`: `schemaVersion: 1`,
  `name: "Hello Board"`, `description`, `author: "Persephone Boards"`, `version: "0.1.0"`,
  `permissions: {}` (declared, nothing granted, so there's no "no permissions declared" warning).
- [x] `samples/workspace/.boards/hello-board/index.html`: one file with inline `<style>` and
  `<script>`, which is the typical agent-written shape and exercises `'unsafe-inline'`.
  - Header: board name, `boardApi.version`, `boardApi.features`.
  - Theme row: the current `boardApi.theme.kind`, updated via `onChange`; one swatch each for
    `--vscode-editor-background`, `--vscode-button-background`, `--vscode-focusBorder`.
  - Counter: a button that increments a number persisted with `boardApi.state.set("count", n)`;
    the value is restored with `state.get` on load. A "Reset" button calls `state.delete("count")`.
  - A notes `<textarea>` persisted (debounced) under `"notes"`.
  - If `boardApi.has("state")` is false, show a clear message instead of throwing.
  - Buttons and inputs styled with `--vscode-button-*`, `--vscode-input-*`, `--vscode-font-family`.
- [x] `samples/workspace/.boards/hello-board/icon.svg`: simple, using `currentColor`.
- [x] `.vscodeignore` already excludes `samples/**` (decided: samples do not ship in the vsix).
- [x] README.md: a short "Your first board" section: folder layout, manifest, the `boardApi` table,
  and pointing at the sample.

## Exit check (supervisor, in the isolated test instance)

1. `npm run compile && npm run dev:start`.
2. Open the Boards view: the sample board is listed under Workspace with its icon. Screenshot.
3. Click it: the tab opens with title "Hello Board", the version/features line is right, and there are
   no CSP errors in the console (chrome-devtools `list_console_messages` on the webview frame plus
   `npm run dev:logs`). Screenshot.
4. Switch `workbench.colorTheme` to a light theme, then to a high-contrast one. The board recolors,
   and the theme row shows `light` / `high-contrast` (confirms the body-class names). Screenshots.
5. Increment the counter and type notes. Close the tab and reopen: the values are kept. Run
   `npm run dev:restart` (window reload): the tab comes back with the values. Screenshot.
6. Integration tests pass (`npm test`); `dev:logs` shows no extension errors.
7. `npm run dev:stop`.
8. The user confirms in their own F5 session (open `samples/workspace` in the Extension Development
   Host).

## Concerns

- The theme switch in step 4 uses the settings API from outside. In the dev instance that means the
  command palette via CDP ("Preferences: Color Theme") or editing the profile's `settings.json`
  (VS Code reloads settings on change). Whichever works gets recorded in `doc/dev-instance.md`.

## Acceptance criteria

- [x] Sample board files exist, only `--vscode-*` colors, no external resources.
- [x] Exit check steps 1–7 pass, with screenshots described in Notes.
- [x] README "Your first board" section written.

## Notes

### 2026-11-27 — exit check run by the supervisor (dev instance, VS Code 1.146, chrome-devtools MCP)

- Steps 1–2 pass: the Boards container is in the Activity Bar; "Workspace 1 → Hello Board v0.1.0" is listed
  with its icon.
- Step 3 passes: the tab "Hello Board" opens; the line reads `boardApi 0.1.0 | features: state, theme`; no
  CSP violations or extension errors in the console or `dev:logs` (only VS Code built-in warnings).
- Step 4 passes: the theme was switched by editing the profile's `settings.json` (VS Code applies it live;
  recorded as the method). The board recolored live and showed `light`, `high-contrast` and
  `high-contrast-light`, which confirms the body-class names.
- Step 5 passes: counter 3 + note survived closing/reopening the tab and a window reload (the tab
  came back by itself through the serializer).
- Step 6 passes: `npm test` shows 104 passing; `dev:logs` is clean.
- Defect found and fixed: swatch labels on the button/focus swatches were unreadable (foreground
  color on blue); they now use `--vscode-button-foreground`.
- Not exercised visually (covered by integration tests only): the "Board not found" page after reload,
  the welcome view, an invalid-manifest row, and a live tree update on manifest edit.
- Step 8 passed: the user confirmed in their own F5 session (2026-11-27).
