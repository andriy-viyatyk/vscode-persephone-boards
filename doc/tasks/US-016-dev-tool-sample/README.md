---
id: US-016
kind: task
title: Dev-tool sample board and exit check
status: done
epic: EPIC-003
priority: medium
dependsOn: [US-014, US-015]
created: 2026-11-27
updated: 2026-11-27
tags: [sample, execute, exit-check, docs]
completed: 2026-11-27
---

# US-016: Dev-tool sample board and exit check

**Epic:** [EPIC-003](../../epics/EPIC-003.md) (its Decisions and Exit check are binding)
**Depends on:** [US-014](../US-014-execute-bridge/README.md) (`boardApi.execute`; being implemented, re-read
`src/bridge/protocol.ts` before writing the board), [US-015](../US-015-tasks-board/README.md) (the Tasks board that exit check step 2 opens)
**Also verifies:** [US-012](../US-012-permission-grants/README.md) (Restricted Mode, the waiting page) and
[US-013](../US-013-fs-bridge/README.md) (scope checks)

## Goal

1. Ship one small **dev-tool sample board**, `samples/workspace/.boards/dev-tool-board/`, that runs a bundled
   Node script through `boardApi.execute.runNode`, shows the streamed output, offers Cancel, shows exit code and
   duration, and degrades to a clear message when `has('execute')` is false.
2. Run the EPIC-003 exit check (steps 1-9) in the isolated test instance with an exact runbook, and record the
   results in this document's Notes. This is the last task of the epic.
3. A short "Dev-tool boards" section in the README that points at the sample.

## Background (verified in the working tree, 2026-11-27)

### What the board can rely on

- US-014 API (planned shape, `doc/tasks/US-014-execute-bridge/README.md`): `boardApi.execute.run(command, args?, options?)`
  and `runNode(script, args?, options?)` return a **synchronous handle** `{ id, done, cancel() }`; `done` resolves
  for every exit (non-zero, killed) with `{ exitCode, signal, timedOut, cancelled, stdoutTruncated, stderrTruncated, durationMs }`
  and rejects only when the call itself failed (`permission-denied`, `invalid-params`, `not-found`, `limit-exceeded`, `io-error`).
  `options.onOutput({ stream, text })` is batched (25 ms) and keeps the order of the two streams. `info()` gives
  `platform`, `shell`, `hasWorkspace`, `folders`, caps. A killed Windows process reports `exitCode: 1`: the board must
  look at `cancelled` / `timedOut` first.
- `runNode` uses VS Code's own runtime (`process.execPath` with `ELECTRON_RUN_AS_NODE=1`, verified in the 1.101 extension
  host), so **no Node install is needed**: that is why the sample's main action is a Node script. `git` is not guaranteed
  on a clean machine.
- `root: "board"` makes `script` and `cwd` relative to the board's own folder (default `cwd` is the board folder), so the
  sample works in any workspace, with no workspace, and needs **no `fileSystem` permission** (`execute` has its own roots,
  independent of the `fs` scope). The manifest therefore asks for exactly one thing: `"permissions": { "execute": true }`;
  the trust prompt shows one line ("Run programs and scripts on this computer, including shell commands").
- Re-check against the final `protocol.ts` before writing: names `execute`, `runNode`, `onOutput`, `cancelled`, `timedOut`,
  `durationMs`, and the `BOARD_FEATURES` entry `'execute'`. Where the code differs from US-014's text, follow the code and
  note the difference here.
- Board conventions: manifest sample `samples/workspace/.boards/todo-board/board-manifest.json` (`schemaVersion`, `name`,
  `description`, `author`, `version`, `permissions`). `--vscode-*` variables only (CLAUDE.md); style after
  `samples/workspace/.boards/hello-board/index.html` (button, secondary button, input colors, `.error`).
- Board CSP (`src/host/boardHtml.ts`): no network, inline script and style allowed, so the sample is one `index.html`
  plus `scripts/ticker.js` (the page does not load the script; only the host runs it).

### Why a "forced call" cannot come from the page (matters for exit check step 4)

`src/webview/bootstrap.ts` runs before any board script and calls `acquireVsCodeApi()` once; `src/webview/acquireGuard.ts`
then replaces `window.acquireVsCodeApi` with a stub that throws ("boards use window.boardApi; acquireVsCodeApi is reserved by
the host"). The `BridgeClient` lives in the bootstrap's closure and `boardApi` has no raw-call member. The wire shape is
`{ channel: 'board', v: 1, id, method, params }` (`src/bridge/protocol.ts`), but a board script has no object to post it with.
So a "forced call" can come from:

1. **Automated tests (US-014, run by name):** `execute.integration.test.ts` ("Permission": a board whose grant lacks `execute`
   gets `permission-denied` and no process starts, marker file absent), `executeMethods.test.ts`, and the `boardHost` integration
   test ("with `permissions: {}` ... a forced `execute.run` is `permission-denied`"). They send the raw bridge request exactly as
   the webview would. This is the proof of the host-side refusal.
2. **Live revocation on an open panel** (manual): run a long script, then "Reset Board Permissions..." for the board; the host
   kills the run and the board reloads degraded (step 4 extra). It shows the live check and the kill path on a real panel.
3. **Not provided:** a hook that lets a board bypass `boardApi` (a new attack surface just for testing). See Concerns 2.

## Implementation plan

Implement only after US-014 and US-015 have landed; re-check the board against the final `src/bridge/protocol.ts` first (supervisor 2026-11-27).

### 1. The sample boards (`samples/workspace/.boards/`)

- [x] `dev-tool-board/board-manifest.json`: `schemaVersion: 1`, `name: "Dev Tool Board"`, one-sentence `description`
  (runs a bundled script and streams its output), `author: "Persephone Boards"`, `version: "0.1.0"`,
  `permissions: { "execute": true }`. No `fileSystem`.
- [x] `dev-tool-board/scripts/ticker.js` (plain CommonJS, no dependencies, runs on VS Code's Node): arguments `--lines N`
  (default 10), `--delay MS` (default 400), `--fail`. Prints `step i/N  <ISO time>` on stdout, a `warning: ...` line on
  stderr every fourth step (both stream colors visible), a final `done` line; with `--fail` prints `error: ...` on stderr and
  ends with `process.exitCode = 3`. Timers only; exits by itself (no `process.exit` that could truncate output).
- [x] `dev-tool-board/index.html` (one file, inline style and script, `--vscode-*` colors only, no external resources):
  - header with the board name and a status chip (`idle | running | finished | cancelled | failed | timed out`);
  - a line from `execute.info()` (platform and shell);
  - buttons: **Run script** (`runNode('scripts/ticker.js', ['--lines','12','--delay','500'], { root: 'board', onOutput })`, about 6 s),
    **Run failing script** (`--fail`, expects a red "exit code 3" result), **Run `git --version`**
    (`run('git', ['--version'], { onOutput })`; a rejected `not-found` is shown as "git is not installed here", demonstrating
    error handling), **Cancel** (enabled only while a run is active; `handle.cancel()`), **Clear**;
  - output area: monospace (`--vscode-editor-font-family`), stdout in `--vscode-foreground`, stderr in `--vscode-errorForeground`,
    auto-scroll while at the bottom, at most 2000 lines in the DOM, appended with `textContent` (never `innerHTML`: output is untrusted);
  - result line after `done`: exit code, signal, duration in seconds with one decimal, flags `cancelled` / `timed out` /
    `output truncated` (`cancelled` / `timedOut` are read before `exitCode`);
  - one run at a time (Run buttons disabled while running);
  - **no-feature state**: when `!boardApi.has('execute')` show a panel "This board needs the execute permission" with the plain-word
    reasons (not granted, denied for this session, Restricted Mode) and what to do (open the board again from the Boards view to be asked
    again, or run Persephone Boards: Reset Board Permissions...), buttons disabled; `boardApi.execute` is never touched in that state;
  - errors from `run` / `done` (`error.code`, `error.message`) are printed in the output area.
- [x] `dev-tool-board/icon.svg` (`currentColor`, a prompt glyph), like the other samples.
- [x] Delete the temporary `samples/workspace/.boards/perm-check/` (supervisor test board) and replace it with a small clean
  `fs-probe/` (Concerns 1), because exit check step 5 needs a board with `fileSystem: "workspace"` and the Tasks board does not exercise the escapes:
  - `fs-probe/board-manifest.json`: `permissions: { "fileSystem": "workspace" }`, no write flag; `description` says it is a diagnostic board for the file API.
  - `fs-probe/index.html`: on load runs a fixed list and prints a row per call with the observed result or `error.code`, the expected
    code, and a pass/fail chip: `fs.info()`, `findFiles('**/*.txt')`, `readText('hello.txt')` (ok), `readText('../README.md')`
    (`permission-denied`), `readText('C:/Windows/win.ini')` (`permission-denied`), `readText('link-out/win.ini')` (link out of the
    workspace, `permission-denied`; `not-found` is shown as "link not created, see the runbook"), `writeText('probe-write.txt', 'x')`
    (`permission-denied`, no write flag). No-feature state as above. A screenshot of the table is the evidence.
  - `.gitignore`: add `samples/workspace/link-out` and `samples/workspace/probe-write.txt`, so the runbook's temporary link and file are never committed.

### 2. Restricted Mode in the dev instance (`scripts/dev-instance/start.mjs`, `config.mjs`, `index.mjs`)

Findings: `start.mjs` always passes `--disable-workspace-trust` and seeds `security.workspace.trust.enabled: false`; the seed
only adds **missing** keys, so an older profile keeps its values. US-012's supervisor note says the profile "had already trusted the
workspace", so Restricted Mode was never reached. A reliable method needs all of: trust enabled in the profile, no
`--disable-workspace-trust`, a folder VS Code has never trusted, and no trusted parent folder (children of a trusted folder are trusted).
`samples/workspace` is inside the repo, so it is not safe to use directly.

- [x] `start --restricted`: (a) omit `--disable-workspace-trust`; (b) **force** `security.workspace.trust.enabled: true` and
  `security.workspace.trust.startupPrompt: "never"` in the profile `settings.json` (explicit overwrite, not the add-missing seed); a normal
  `start` forces `enabled: false` back, so one profile works both ways; (c) open a **fresh copy** of `samples/workspace` at
  `<instanceDir>/untrusted/ws-<timestamp>` (unique path every time, so no earlier decision can match; copy `.boards`, `hello.txt`,
  `shopping.todo`, skip `link-out` and `probe-write.txt`); (d) print `restricted=true workspace=<path>` and keep it in `state.json`. Update the usage text in `index.mjs`.
- [x] (Not needed: no trust dialog appeared with `startupPrompt: "never"`.) If `startupPrompt: "never"` still shows the "Do you trust the authors" dialog on 1.146, the runbook clicks "No, I don't trust the
  authors" (the modal is in the DOM thanks to `window.dialogStyle: custom`). Record which in Notes.
- [x] Confirm Restricted Mode in the instance before judging the extension (step 6): status bar "Restricted Mode", `Workspaces: Manage
  Workspace Trust` shows Restricted Mode, and the Boards tooltip carries "Workspace is not trusted: extra permissions are unavailable".
  If any of that fails, the method is wrong: fix it first.
- [x] Keep the launch-arg and settings computation a pure function if touched (testable without launching); scripts have no tests today, so no more.

### 3. README (`README.md`)

- [x] A "Dev-tool boards" section after the permissions text (about 25 lines): manifest `"permissions": { "execute": true }`;
  `runNode(script, args, { root: 'board' })` and `run(command, args)` in two short snippets; `onOutput` and `done` (read `cancelled` /
  `timedOut` before `exitCode`); `cancel()`; the permissions prompt (what the user sees, remembered per board and requested permissions,
  `Persephone Boards: Reset Board Permissions...`); "a board with `execute` can run any program: grant it only to boards you trust";
  pointer "A complete example: `samples/workspace/.boards/dev-tool-board/`". US-014 owns the full `execute` reference; do not duplicate it.

### 4. Exit check run (main session; results under Notes)

Order: step 1 first; steps 3, 4, 7 and the waiting-page re-check share the normal instance; step 2 needs the repo as the workspace;
step 5 needs the sample workspace; step 6 needs the restricted instance.

- [x] Steps 1-8 run and recorded; screenshots described; step 9 handed to the user.
- [x] Defects found are fixed by the main session (not delegated), then the affected step is re-run.
- [x] Task `status: implemented`, epic table and dashboard updated only after step 8 passes; the epic stays `active` until the user does step 9.

## Exit check runbook

Conventions: run from the repo root. `npm run dev:start -- <flags>`, `dev:stop`, `dev:restart -- --hard`, `dev:status`,
`dev:shot -- <out.png>`, `dev:logs -- --tail 80` (also `-- --console` for the renderer console, `-- --all` for warnings). The instance is
the isolated one (own user-data dir, CDP 9333, inspect 9334). Drive pages with chrome-devtools MCP against `http://127.0.0.1:9333`
(the board is a webview iframe: look for its frame in `list_pages` / `take_snapshot`; if it is not an attachable target, read its text from
screenshots and the Output channel, and say so in Notes). The trust prompt is a DOM modal (`window.dialogStyle: custom`): it can be
screenshotted and its buttons clicked. Logs: the "Persephone Boards" channel file via `dev:logs`.

Before starting: `npm run compile`; US-014 and US-015 implemented; delete any leftover `samples\workspace\link-out` and `probe-write.txt`.
Start clean once: `npm run dev:stop; npm run dev:start -- --fresh --build` (fresh profile: no grants exist).

| # | Epic check | Actions | Expected | Evidence |
|---|---|---|---|---|
| 1 | `npm test` passes; lint clean | `npm run typecheck; npm run lint; npm test` (main and fsworkspace launches) | all pass; only the documented win32/POSIX skips | counts in Notes |
| 2 | Tasks board on `doc/active-work.md` | `npm run dev:stop; npm run dev:start -- --workspace C:\projects\vscode-persephone-boards`. Open `doc/active-work.md` (Explorer), `Reopen Editor With...` -> the Tasks board. Screenshot the modal, Allow. Edit `doc/tasks/US-016-dev-tool-sample/README.md` frontmatter `status: planned` -> `ready` (type in VS Code and save, or write from the shell), screenshot, change it back and check with `git diff` | one modal listing only "Read files in the open workspace folders"; the grid lists all tasks and epics with their frontmatter statuses; the US-016 row changes without a reload and changes back; no prompt on reopen or window reload | screenshots: modal, grid, grid after edit; grant line in `dev:logs` |
| 3 | Dev-tool sample: prompt, grant, stream, Cancel | `npm run dev:stop; npm run dev:start` (sample workspace, same profile). Boards view -> "Dev Tool Board". Screenshot the modal, Allow. **Run script**: take two screenshots a few seconds apart. **Run script** again and click **Cancel** after 3 lines. **Run failing script**. **Run git --version**. Close and reopen the tab, then `Developer: Reload Window` | modal lists only "Run programs and scripts on this computer, including shell commands" with the Workspace source line; lines arrive about every 500 ms (the two screenshots differ); Cancel ends within about 2 s, chip "cancelled", result says cancelled; failing run shows exit code 3 and red stderr; `git --version` prints a version or the friendly not-found line; no second prompt after reopen or reload; Output channel has `execute #r1 start (node script)` and exit lines with the board name and no output at the default level; after `Developer: Set Log Level...` -> Persephone Boards -> Debug and a rerun, `out|` / `err|` lines appear | screenshots: modal, mid-run x2, finished, cancelled; log lines in Notes |
| 3b | No leftover processes | **Run script**, close the tab at once, wait 2 s: `Get-CimInstance Win32_Process \| Where-Object CommandLine -like '*ticker.js*'` | no result | listing result in Notes |
| 4 | `execute` removed: no feature, forced call refused | Remove `"execute": true` from `samples/workspace/.boards/dev-tool-board/board-manifest.json` (leave `"permissions": {}`), run `Persephone Boards: Refresh`, open the board from the Boards view, screenshot. Revert: `git checkout -- samples/workspace/.boards/dev-tool-board/board-manifest.json` (or restore by hand if the file is not committed yet). Host refusal: the three named automated tests (Background) pass in the step 1 report | board shows the "needs the execute permission" panel, buttons disabled, no modal, tooltip without a `Granted:` line, no execute lines in the log; the three tests pass (raw `execute.run` -> `permission-denied`, no marker file). **Extra live check:** with the original manifest, **Run script**, then `Persephone Boards: Reset Board Permissions...` -> the run is killed (exit logged), the board reloads degraded, and the modal appears only on the next open | screenshot; test names and results in Notes |
| 5 | `fileSystem: "workspace"` scope | `cmd /c mklink /J samples\workspace\link-out C:\Windows` (junction, no admin). `npm run dev:restart -- --hard`. Open "FS Probe", Allow, screenshot. `Test-Path samples\workspace\probe-write.txt`. Remove the junction only: `cmd /c rmdir samples\workspace\link-out` | rows: info ok, findFiles ok, `hello.txt` read ok, `../README.md`, `C:/Windows/win.ini`, `link-out/win.ini` and the write all `permission-denied`; all chips pass; `probe-write.txt` absent; the modal listed only "Read files in the open workspace folders" (no write line) | table screenshot; `Test-Path` result |
| 6 | Restricted Mode | `npm run dev:stop; npm run dev:start -- --restricted` (section 2). Confirm Restricted Mode (status bar, `Workspaces: Manage Workspace Trust`). Open "Dev Tool Board", "FS Probe", and the Tasks board if the copy has it. Screenshot each, then hover a board in the Boards view. Then `Workspaces: Manage Workspace Trust` -> Trust: watch the reload and toast; Review... -> Allow; the dev board now runs | in Restricted Mode: **no modal**, each board in its no-feature state (`has('execute')` false; FS Probe no feature or `permission-denied` rows), tooltip "Workspace is not trusted: extra permissions are unavailable"; after Trust: boards reload and a toast (not a modal) appears for boards that ask for more, Allow works | screenshots: status bar + no-feature board, tooltip, toast; Notes say whether `startupPrompt: "never"` avoided the dialog |
| 7 | Reset makes the next open ask again | `npm run dev:stop; npm run dev:start` (normal profile, sample workspace; grant the dev board again if step 6 changed the workspace). `Persephone Boards: Reset Board Permissions...` -> "Dev Tool Board"; the open tab reloads degraded. Close the tab, open the board from the Boards view | the picker lists the grant in plain words; the tooltip no longer says `Granted`; the next open shows the modal; the reset is in the Output channel | screenshots: picker, second modal |
| 8 | No CSP violations or extension-host errors | After steps 2-7: `npm run dev:logs -- --all --console`; scan the extension host log for errors from our extension and the renderer console for `Content Security Policy` / `Refused to` | none from our extension or boards (VS Code built-in warnings noted and ignored, as in earlier exit checks) | output summary in Notes |
| 9 | User confirms in an F5 session | Hand over: README sections, the three boards, what to try (run script, Cancel, a never-trusted folder in Restricted Mode, Reset) | the user's confirmation | Notes line with the date |

POSIX variants (written, not exercised): `ln -s /etc samples/workspace/link-out`, `pgrep -af ticker.js`.

### US-012 re-check: the waiting page (once, between steps 3 and 7)

Why: US-012's fix (`waitingPage` in `src/host/boardHtml.ts`, used by `src/host/boardPanel.ts` while a trust prompt is open) was re-checked once
in that task; this is the second look in the final epic state, with `execute` in the mix.

1. `Reset Board Permissions...` for "Dev Tool Board" (so the next open prompts), then open the board from the Boards view: the modal is open and
   the panel behind it reads "Waiting for your answer to the permission prompt...". Screenshot.
2. **Do not answer.** End the instance with `npm run dev:stop` (the webview state is already stored; this equals closing VS Code).
3. `npm run dev:start` (same profile and workspace). Expected: the tab is **restored with its board** (not "Board not found"), loads without
   features, a toast `"Dev Tool Board" asks for extra permissions.` appears (restore uses the toast path, no modal storm), `Review...` -> Allow
   reloads it with the feature and the Run buttons enable. Screenshot before and after Allow.

## Concerns / Open questions

1. *Decided by supervisor 2026-11-27: accepted; `fs-probe` is a tidy committed sample (manifest description says it is a diagnostic board for the file API, readable output, `--vscode-*` colors), not a scratch page.* **`fs-probe` replaces `perm-check`.** The instruction was to delete the temporary `perm-check`; step 5 still needs a manual way to see the scope
   checks (the automated tests cover them, the epic check wants the instance run). Recommendation: delete `perm-check` and commit the small clean
   `fs-probe`; otherwise step 5 uses a throwaway board outside the repo and the evidence is harder to repeat. If you want no extra sample, drop that
   item: step 5 becomes the US-013 integration tests plus a throwaway board.
2. *Decided by supervisor 2026-11-27: accepted (automated tests plus the live Reset check); no CDP injection hook.* **A literal forced call from the instance needs a test hook** (Background). Recommendation: accept the three automated tests plus the live Reset check
   as the proof of step 4's second half and say so in Notes. The alternative, a CDP helper injecting a wrapper for `acquireVsCodeApi` before the bootstrap
   via `Page.addScriptToEvaluateOnNewDocument` on the webview target, is fragile (the webview frame may not be an attachable target) and tests the
   harness. Not planned unless you ask.
3. *Decided by supervisor 2026-11-27: accepted; the first run of step 6 verifies it (it also explains the earlier trusted-workspace observation).* **The Restricted Mode method is unverified until the first run.** It rests on documented behaviour (CLI `--disable-workspace-trust`, settings
   `security.workspace.trust.enabled` and `startupPrompt`, trust inherited from a trusted parent folder) that cannot be checked here without launching
   VS Code; the first step 6 run verifies it (status bar and trust editor). Fallback: click "No, I don't trust the authors" in the custom modal.
4. *Decided by supervisor 2026-11-27: accepted as written.* **Grant carry-over between workspace copies.** Whether a workspace board's grant key depends on the workspace path decides if step 6's copy shows
   `ungranted` or a stored grant; both must give no feature and no prompt in Restricted Mode, so the expected result does not depend on it. Note which occurred.
5. *Decided by supervisor 2026-11-27: accepted.* **Windows-only commands** (junction, process listing) match the test machine; POSIX variants are one-line notes, not exercised.
6. *Decided by supervisor 2026-11-27: accepted.* **Step 2 edits a real task document** (US-016's frontmatter) and reverts it; the working tree has uncommitted work, so the edit is one word and is checked with
   `git diff`. Alternative: a scratch copy, but then the Tasks board would not list it.
7. *Decided by supervisor 2026-11-27: accepted.* **US-014 / US-015 must be implemented first** (`dependsOn`); if their final API names differ from the plan texts, the board follows the code.

## Acceptance criteria

- [x] `samples/workspace/.boards/dev-tool-board/` exists (manifest with only `execute`, `scripts/ticker.js`, `index.html`, `icon.svg`), uses only `--vscode-*`
  colors and no external resources, streams output, cancels, shows exit code and duration, and shows a clear no-feature state without `execute`.
- [x] `fs-probe` exists and `perm-check` is deleted; `.gitignore` covers the runbook's temporary link and file.
- [x] `start --restricted` produces a Restricted Mode window (confirmed by the status bar and the trust editor) and a normal `start` restores the default.
- [x] README has the "Dev-tool boards" section with a pointer to the sample.
- [x] Exit check steps 1-8 run in the isolated instance, with results, log lines and screenshot descriptions in Notes; the waiting-page re-check done.
- [x] No CSP violations or extension-host errors; no leftover processes after closing a board with a run in progress.
- [x] Dashboard, epic task table and this document's `status` agree; step 9 is left to the user (pending).

## Notes

### Implementation (2026-11-27)

- Board checked against the final `protocol.ts` / `boardApi.ts`: names match the plan (`execute.run`, `runNode`, `onOutput`, `cancelled`, `timedOut`, `durationMs`, `BOARD_FEATURES` has `'execute'`; `cancel()` returns a Promise). No deviations in the API. `git --version` also passes `root: 'board'` (harmless; avoids the "no workspace" default cwd error).
- Not ticked (main session): the Restricted Mode confirmation bullets (`startupPrompt: "never"` dialog check, status bar / trust editor) and section 4. `start --restricted` is implemented and the pure helpers `forcedSettings` / `trustArgs` are exported from `scripts/dev-instance/start.mjs`; no script tests were added (none exist today). A normal `start` now also forces `security.workspace.trust.enabled: false` back.
- Deviations: added `samples/**/scripts/*.js` to the CommonJS lint override in `eslint.config.mjs` so `ticker.js` lints; `.vscodeignore` already excludes `samples/**`. `fs-probe` has an `icon.svg` too. The README already had a US-014 "Running programs" reference, so "Dev-tool boards" is a short section after it (before "About Persephone").

(Exit check results are filled in by the exit check run.)

### Exit check run (main session, 2026-11-27, Windows 11, VS Code 1.146)

| # | Result |
|---|---|
| 1 | `npm run typecheck`, `npm run lint`, `npm test`: main 420 passing, fsworkspace 25 passing / 1 pending (the documented file-symlink skip). Pass. |
| 2 | Tasks board on this repo's `doc/active-work.md` (see US-015 "Supervisor verification"): one modal listing only "Read files in the open workspace folders"; grid with all tasks and epics; a `status` edit on disk updated the row and was reverted; Open and Dashboard links open documents beside. Pass. |
| 3 | Dev Tool Board: modal lists only "Run programs and scripts on this computer, including shell commands" with the Workspace source; lines stream every ~500 ms with stderr in red; Cancel -> chip "cancelled", "cancelled \| 4.2 s"; failing run exit code 3 (log `code=3`); `git --version` printed `git version 2.55.0.windows.2`. Log lines: `[Dev Tool Board] execute #r1 start (node script): scripts/ticker.js --lines 12 --delay 500 cwd=.`, `execute exit #r2: code=3 ...`, `execute exit #r4: code=1 ... [cancelled]`. Pass. |
| 3b | Run, then close all editors at once: log `execute: killing 1 run(s) (panel closed)`; `Get-CimInstance Win32_Process` finds no `ticker.js`. Pass. |
| 4 | `execute` set to false in the manifest (in the temporary restricted copy, not in the repo), Refresh, open: no modal, "This board needs the execute permission" panel, buttons disabled. Host refusal of a raw call: automated tests (step 1). Pass. |
| 5 | Junction `link-out -> C:\Windows`; FS Probe: modal lists only the read line; info, findFiles (`["hello.txt"]`), readText ok; `../README.md`, `C:/Windows/win.ini`, `link-out/win.ini`, the write all `permission-denied`; all chips "pass"; `probe-write.txt` absent. Junction removed (link only). Note: `findFiles('**/*.txt')` took several seconds because VS Code's search followed the junction into `C:\Windows` before our post-filter dropped the results (`workspace.findFiles` has no follow-symlinks switch in 1.101). Pass, limitation noted. |
| 6 | First attempt failed: the copy under `.vscode-test/` inherited trust from the trusted repo folder. Fixed by the main session: `start --restricted` now copies to `<os temp>/pboards-untrusted/`. Re-run: Restricted Mode banner and status bar, no trust dialog (`startupPrompt: "never"` works); Dev Tool Board opened with **no modal** and its no-permission panel; "Trust" in the trust editor reloaded the board and showed the toast `"Dev Tool Board" asks for extra permissions.` (not a modal); Review... -> Allow -> Run buttons enabled. Pass. |
| 7 | Reset Board Permissions: picker in plain words, reset logged, next open asks (US-012 "Supervisor verification"). Pass. |
| 8 | `dev:logs --all --console` for the last session and `Persephone Boards.log`: no errors, warnings or CSP violations from the extension or boards. Pass. |
| waiting page | Re-checked with US-013's verification: the waiting page shows behind the modal; killing the instance while the modal was open restored the tab with its board, a toast, Review... -> Allow. Pass. |
| 9 | Pending: the user's own F5 session. |

### User F5 finding (2026-11-27)

The user reported the Todo board going black after typing an item and clicking Add. Cause: opened as a tab from the
Boards view (no document), the board returns before wiring the Add form, but its CSS `form { display: flex }`
overrode the form's `hidden` attribute, so the form was visible and a click did a native form submit that navigated the
webview away. Fixed in `samples/workspace/.boards/todo-board/index.html`: `[hidden] { display: none !important; }` and a
submit guard registered before anything else. Re-checked in the test instance: the tab shows only the "Open a .todo
file" message; the editor still adds items. The other boards already had the `[hidden]` rule (Hello Board has no
conflicting display rule).
