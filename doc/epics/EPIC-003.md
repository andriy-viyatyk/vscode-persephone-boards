---
id: EPIC-003
kind: epic
title: Files, Execute and Permissions
status: done
phase: 3
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# EPIC-003: Files, Execute and Permissions

## Context

**Roadmap phase:** [Phase 3 — Bridge and permissions](../roadmap.md#phase-3--bridge-and-permissions)
(first part: the privileged bridge features; `WebviewView` hosting and the board settings UI are
left for a later epic, see Decisions).

## Overview

Give boards their first privileged features: read (and, when allowed, write) files, and run
commands and scripts through the extension host. Everything runs in the host, behind the board's
manifest `permissions` **and** a grant the user gives once per board. Two boards come out of it and
are committed to the repo as real examples: the **Tasks board** (the custom editor for
`doc/active-work.md`, built from the task frontmatter) and a small **dev-tool board** that runs a
script and shows its output.

## Goals

- A permission layer in the host: what the manifest requests (already parsed in
  `src/board/boardPermissions.ts`), what the user granted, and one check every privileged bridge
  method goes through. `boardApi.has(feature)` reports only granted features.
- `boardApi.fs`: stat, list a folder, find files by glob, read text, watch for changes; write text
  only with the write flag. Paths are checked in the host against the granted scope.
- `boardApi.execute`: run a program with arguments (no shell unless asked), run a Node script with
  VS Code's own runtime, stream stdout/stderr, cancel, time out, cap output.
- The Tasks board in the repo's own `.boards/` folder, and a dev-tool sample board.

## Decisions (made while planning, 2026-11-27)

- **Scope split.** This epic is fs + execute + permissions + trust. `WebviewView` hosting (sidebar /
  panel boards), the board settings UI, a `settings` bridge feature and `network` (CSP
  `connect-src`) move to a later epic. Accepted by the user ("proceed with epic implementation autonomously", 2026-11-27).
- **Manifest values (our own model, not Persephone's):**
  - `fileSystem`: `false` | `"board"` (the board's own folder) | `"workspace"` (the open workspace
    folders) | `"full"` (any local path). Read access only.
  - `fileSystemWrite: true` adds write access inside the same scope. Default false, so a viewer
    board like the Tasks board asks for read only.
  - `execute: true`: run programs and Node scripts. The working folder must be inside the
    workspace or the board folder.
  - Parsing stays in `src/board/boardPermissions.ts` (board rules in one place); Persephone-only
    flags already parsed there stay unused.
- **Trust prompt.** A privileged permission is granted only after the user accepts a modal that
  lists exactly what the board asks for (board name, source folder, each permission in plain
  words). Exception: `fileSystem: "board"` read-only is granted without a prompt (the board can
  already load its own files through the webview).
  - The grant is stored in `globalState`, keyed by board id **and** a hash of its requested
    permissions; a manifest that asks for more invalidates the grant and asks again.
  - "Deny" is remembered for the session only; the board still opens, without the features.
  - A command "Reset Board Permissions..." clears grants; the tree tooltip shows granted
    permissions.
- **Workspace Trust.** Declare `capabilities.untrustedWorkspaces: { supported: "limited" }`. In
  Restricted Mode boards from the workspace `.boards/` folder get no privileged permission and no
  prompt; boards from the user's own `boardFolders` keep their grants.
- **Paths.** The bridge takes workspace-relative paths (first workspace folder, or
  `"<folder name>/..."` in multi-root), board-relative paths for `"board"` scope, absolute paths
  only with `"full"`. The host normalizes, rejects `..` escapes, and for `file:` URIs resolves
  symlinks with `realpath` before the scope check. File I/O uses `vscode.workspace.fs`.
- **Editor boards** get `document.info().path` (workspace-relative path of the opened file), so a
  board like the Tasks board can find files next to its document.
- **Execute.** `child_process.spawn` with `shell: false` by default; `shell: true` must be
  requested per call and is shown in the trust prompt wording ("run shell commands"). Node scripts
  run with `process.execPath` and `ELECTRON_RUN_AS_NODE=1`, so they need no installed Node.
  Defaults: 5-minute timeout, 4 MiB output cap per stream, all of a board's processes killed when
  its panel closes. Output is logged to the "Persephone Boards" channel with the board name.
- **Bridge version** goes to 0.3.0; `fs` and `execute` are features present only when granted.
- **`fs.openInEditor`** (added by US-015, supervisor 2026-11-27): opens a scoped existing file in a VS Code editor; same `fs.read` check and `PathGuard`; no version bump.

## Out of scope

- `WebviewView` hosting, board settings UI, `settings` and `network` features (later epic).
- Terminals, VS Code tasks and debug sessions from boards.
- Binary file writes, file delete / rename / move (add when a board needs them).
- Agent `call` / MCP (Phase 4).

## Linked Tasks

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-012 | Permission grants and trust: grant store, trust prompt, Workspace Trust, one host-side check for privileged methods, `has()` from grants, reset command, tree tooltip; manifest `fileSystem` values and `fileSystemWrite` | `src/board/`, `src/permissions/` (new), `src/bridge/`, `src/views/`, `package.json` | Completed |
| US-013 | `fs` bridge feature: stat, readDirectory, findFiles, readText, watch, writeText; scope and path checks; `document.info().path` | `src/bridge/`, `src/fs/` (new), `src/webview/` | Completed |
| US-014 | `execute` bridge feature: run, runNode, streamed output, cancel, timeout, output caps, cleanup on close | `src/bridge/`, `src/execute/` (new), `src/webview/` | Completed |
| US-015 | Tasks board: `.boards/tasks-board/` in this repo, the custom editor for `doc/active-work.md`; grid of tasks and epics from frontmatter with filters, search, Active/All, details view | `.boards/` | Completed |
| US-016 | Dev-tool sample board and exit check | `samples/` | Completed |

Order: US-012 first (both features depend on its check). US-013 and US-014 after it, one at a time
(both touch `protocol.ts`, `boardApi.ts` and `extension.ts`). US-015 after US-013; US-016 last.

## Exit check

1. `npm test` passes; `npm run lint` clean.
2. In the isolated test instance, opening `doc/active-work.md` of this repo with "Open With... →
   Persephone Board" shows the Tasks board after one trust prompt; it lists all tasks and epics
   with the statuses from their frontmatter, and changing a task's `status` in its file updates the
   grid without a reload.
3. The dev-tool sample asks for `execute`, runs its script after the grant and shows streamed
   output; Cancel stops a long run.
4. The same sample with `execute` removed from its manifest gets no `execute` feature, and a forced
   call is refused by the host with a permission error.
5. A board with `fileSystem: "workspace"` cannot read outside the workspace (`../`, absolute path,
   symlink out) and cannot write without `fileSystemWrite`.
6. In Restricted Mode a workspace board gets no privileged feature and no prompt.
7. "Reset Board Permissions..." makes the next open ask again.
8. No CSP violations or extension-host errors; screenshots described in US-016 Notes.
9. The user confirms in their own F5 session.

**2026-11-27:** steps 1-8 passed in the isolated test instance (details in
[US-016 Notes](../tasks/US-016-dev-tool-sample/README.md#notes)). Defects found and fixed on the way: the
restored-tab "Board not found" while a trust prompt was open (US-012, waiting page), Tasks board dashboard links
resolved against the wrong folder (US-015), and the Restricted Mode test copy inheriting trust from the repo
folder (US-016 launcher). Known limitation: `fs.findFiles` can be slow when the workspace contains a link to a large
folder outside it (VS Code's search follows it; our filter drops the results). Step 9: the user confirmed in their own F5 session the same day (one Todo board defect found and fixed, see US-016 Notes); epic completed.

