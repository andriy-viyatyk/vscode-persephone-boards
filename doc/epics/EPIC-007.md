---
id: EPIC-007
kind: epic
title: Vision via Isolated Test Instance
status: done
phase: 6
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
---

# EPIC-007: Vision via Isolated Test Instance

## Context

**Roadmap phase:** [Phase 6 — Vision via isolated test instance](../roadmap.md#phase-6--vision-via-isolated-test-instance).
EPIC-006 lets an agent build and debug a board without pixels (console, errors, DOM snapshot, click,
eval). Layout defects (overlap, overflow, wrong colours, a hidden scrollbar) need a picture. An
extension cannot read or screenshot VS Code's own window, so the agent launches a **separate, isolated
VS Code** with a CDP port, drives it, and screenshots it.

What exists (verified 2026-11-28):

- `scripts/dev-instance/` (our dev tooling, not shipped) already launches an isolated VS Code:
  `start.mjs` (own `--user-data-dir` and `--extensions-dir`, `--remote-debugging-port`,
  `--inspect-extensions`, `--extensionDevelopmentPath`, seeded settings such as
  `window.dialogStyle: custom` so modal dialogs render in the workbench DOM), `cdp.mjs` (a small CDP
  client on the global `WebSocket`), `call.mjs` (runs `persephone_call` in the dev instance through the
  extension-host inspector and the Development-mode hook `globalThis.__persephoneInvokeTool`). The
  product feature is new code under `src/`; these scripts are the proof that the approach works.
- Measured in the extension host of VS Code 1.148 (dev instance): `process.execPath` is `Code.exe`,
  `WebSocket` and `fetch` are globals (Node 24, Electron 43). Chromium writes `DevToolsActivePort`
  (port + browser path) into the user-data dir.
- CDP targets of a VS Code window: one `page` (`workbench.html`) and one `iframe` target per webview
  (`vscode-webview://<authority>/index.html?id=<uuid>`); our board document is a frame inside that
  webview target.
- Image results: `vscode.LanguageModelDataPart.image(data, mime)` and `LanguageModelToolResult` content
  accepting it are in `@types/vscode` **1.106.0** (not in 1.101–1.105). ai-vision's `shapeResult`
  already passes an `{ type: "image", data, mimeType }` record through unshaped.

## Overview

An agent in VS Code chat:

1. `testInstance.start()` (confirmed by the user) launches an isolated VS Code on the current
   workspace with this extension loaded;
2. `testInstance.call("boards[\"my-board\"].open()")` runs a path in the test instance's own tree;
3. `screen.screenshot({ page: "p1" })` returns an image of that board (or the whole window), seen
   directly by the model;
4. finds a layout defect, edits the files with its own tools, reloads through `testInstance.call`,
   and takes a second screenshot;
5. can also read a text outline of the workbench (`screen.snapshot()`) and click / type / press keys in
   the test window (a trust prompt, a menu, a quick pick);
6. `testInstance.stop()`.

## Goals

- **Minimum VS Code 1.106** and image results in the chat tool.
- **`TestInstance`:** launch / stop / status from the extension, isolated profile, random localhost
  ports, user-approved, closed with the extension.
- **Forwarded calls:** `testInstance.call(path, args)` into the test instance's tree, with the same
  read / confirm split and confirmations in the user's window.
- **`screen` node:** screenshot (window, a board page, a region), workbench outline with refs, click,
  type, keys.
- **Exit:** an agent screenshots a board in the test instance, finds a layout defect, fixes it, and
  verifies with a second screenshot.

## Decisions (made while planning, 2026-11-28)

- **Minimum VS Code 1.106 (user decision).** `engines.vscode` `^1.106.0`, `@types/vscode` `~1.106.0`,
  `.vscode-test.mjs` test version 1.106.x, CLAUDE.md command note. The chat tool turns an ai-vision
  image record into `LanguageModelDataPart.image`; other parts stay text.
- **Forward calls (user decision).** The agent drives the test instance through its own `call` tree
  (`boards`, `editors`, `commands`, ...), not by typing into the Command Palette. Workbench input is
  for what the tree cannot reach (dialogs, menus, layout).
- **Forwarding transport.** The launcher starts the test instance with `--inspect-extensions=<port>`
  and a per-launch random token in the environment. Only when that token is present does the extension
  in the test instance install a hook that runs a path **without** VS Code's confirmation; the outer
  `testInstance.call` in the user's window does the confirming. The hook first answers whether the path
  is a read (the test instance's own `callClassifier`), so reads forward with no dialog and mutations
  show one dialog in the user's window naming the inner path and args. The token is checked on every
  call. The existing Development-mode `__persephoneInvokeTool` hook (dev tooling) stays as it is.
- **Not a sandbox.** The test instance opens the user's real workspace with the user's real files and
  can run real processes. So: `start`, every mutating forwarded call and every workbench click / type /
  key need the user's confirmation and are refused in Restricted Mode; `start` also needs a trusted
  workspace (the test instance is launched with workspace trust disabled, mirroring the user's trust).
  Reads (status, screenshot, outline, read-only forwarded paths) run at once.
- **Launch.** Executable: `process.execPath`. Profile and extensions dir under the extension's global
  storage (`test-instance/`), kept between launches (board permission grants made in the test instance
  persist there; they are separate from the user's grants). This extension is loaded with
  `--extensionDevelopmentPath=<context.extensionPath>`. Workspace: the first workspace folder (option to
  pick another). Seeded settings as in `scripts/dev-instance/start.mjs` (no welcome, no telemetry, no
  updates, `window.dialogStyle: custom`, chat hidden). CDP port: `--remote-debugging-port=0` and read
  `DevToolsActivePort`; inspector port: a free localhost port. One test instance per window. `stop()`
  kills the process tree; deactivation stops it too.
- **CDP client.** Our own small client on the global `WebSocket` (no new dependency), with per-request
  timeouts, flat sessions (`Target.setAutoAttach`/`attachToTarget` with `flatten`) for webview targets.
- **Screenshots.** `Page.captureScreenshot` on the workbench page: whole window, or clipped to a board
  page's webview bounds, or to a given rectangle. A board page is named by its id in the test instance
  (`p1`, as shown by `testInstance.call("boards.pages")`); the task decides how a page id maps to its
  webview element (for example a per-page marker the test instance knows). A hidden page is brought to
  the front first or reported as not visible (task decides). PNG by default, JPEG with quality as an
  option; a maximum size (downscale) so one image stays small.
- **Workbench outline and input.** `screen.snapshot()`: an indented text outline of the workbench from
  the accessibility tree, with refs for clickable elements (valid until the next outline), length-capped.
  `click({ ref } | { x, y })`, `type(text)`, `press(key)` through `Input.*` events. Coordinates are CSS
  pixels of the window, the same space as an unscaled screenshot (the result says the scale).
- **Untrusted content.** Screenshot pixels, outline text and forwarded results come from the test
  instance (board pages, files); results carry the same `untrusted` note as board page content.
- **Module layout.** `src/vision/` (new): `testInstanceLauncher`, `cdpClient`, `workbenchScreen`
  (screenshot / outline / input), one job each; `src/agent/nodes/testInstanceNode.ts` and
  `screenNode.ts` with ports in `src/agent/vscode/`; the token hook in its own module wired from
  `extension.ts`.
- **Out of scope:** recording video; screenshots of the user's own window (never); remote / WSL /
  Codespaces windows; reusing these modules from `scripts/dev-instance/` (backlog if useful).

## Linked Tasks

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-031 | Minimum VS Code 1.106; image results in the chat tool | `package.json`, `.vscode-test.mjs`, `src/agent/` | Done |
| US-032 | `TestInstance`: launcher, CDP client, `testInstance` node (`start`, `stop`, `status`) | `src/vision/` (new), `src/agent/` | Done |
| US-033 | Forwarded calls: token hook in the test instance, `testInstance.call` | `src/vision/`, `src/agent/` | Done |
| US-034 | `screen` node: screenshot (window / board page / region), workbench outline, click / type / keys | `src/vision/`, `src/agent/` | Done |
| US-035 | Guides, README section and exit check | `src/agent/guides/`, `README.md`, `doc/` | Done |

Order: US-031, US-032, US-033, US-034, US-035, one at a time.

## Exit check

1. `npm test` passes (now in VS Code 1.106.x); `npm run lint` clean.
2. Tests: image part conversion, launcher arguments and port discovery, token check and read/confirm
   split of forwarded calls, outline formatting (unit); a real test-instance launch where the
   environment allows it (integration, may be skipped in CI).
3. In the isolated dev instance (acting as the user's VS Code), through `npm run dev:call` only:
   `testInstance.start()`, open a board there with `testInstance.call`, `screen.screenshot` of the
   board shows a deliberate layout defect, fix the files, reload, a second screenshot shows it fixed;
   `screen.snapshot()` + `click` on a workbench element; `testInstance.stop()` leaves no process.
4. Restricted Mode: `testInstance.status` answers; `start`, mutating forwarded calls and `click` are
   refused.
5. No extension-host errors; the user's window (here the dev instance) is never attached by CDP.
6. The user, in Copilot agent mode, asks the agent to check a board's layout with a screenshot and fix
   what it sees.

**2026-11-28:** steps 1-5 passed. Step 1: `npm run lint` clean, `npm test` 1248 main + 31 + 4 on VS Code 1.106.3 (two
runs; one earlier run had a timing failure in `BoardHost integration` "closing the panel frees the entry and reopening
works", which counted two board tabs right after a close and reopen; it passed in the runs before and after, and
nothing in this epic touches that code). Step 2: `npm run test:launch` 6 passing (real launch, forwarded calls, screen
suite). Step 3, isolated dev instance through `npm run dev:call` only: `testInstance.start()`, a `layout-check` board
written into the sample workspace with a status badge pulled over its toolbar, opened in the test window with
`{ "path": "testInstance.call", "args": ["boards[\"layout-check\"].open()"] }`; `screen.screenshot({"page":"p2"})`
showed the badge covering Save and Load; after the CSS fix and a forwarded `reload()`, a second screenshot showed the
badge below the buttons; `stop()` left no test-instance process. `screen.snapshot()` + `screen.click("w12")` were run
in the same session (US-034 notes). Step 4 (`dev:start --restricted`): `testInstance.status` and `screen.screenshot`
answer; `start`, `click`, `press` refused with no dialog; a mutating forwarded call needs a running instance, which a
Restricted window cannot start, so its refusal is covered by unit tests only. Step 5: no extension errors in the dev
instance logs; the user's own window was never attached. Found and fixed on the way: confirmation dialogs now show the
member caution; outline icon glyphs; JSON examples in help, overview and error hints; the vision guide's snapshot step.
Step 6 is the user's.

**2026-11-28:** step 6 left to the user, who asked to complete the epic.
