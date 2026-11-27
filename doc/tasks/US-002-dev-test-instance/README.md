---
id: US-002
kind: task
title: Dev test instance scripts
status: done
epic: EPIC-001
priority: high
dependsOn: [US-001]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-002: Dev test instance scripts

## Context

**Epic:** [EPIC-001](../../epics/EPIC-001.md)
**Depends on:** US-001 (scaffold: `dist/extension.js`, npm scripts `compile` / `watch`)

## Goal

Node scripts under `scripts/dev-instance/` that let an AI agent (or a human) start, observe, restart
and stop an **isolated VS Code instance with this extension loaded from source**, reliably and without
touching the user's own VS Code. Screenshots, clicks and DOM mostly come from the `chrome-devtools` MCP
(`.mcp.json`, attached to `http://127.0.0.1:9333`); the scripts' priority is a reliable
`start` / `stop` / `logs` / `restart`, plus a dependency-free `screenshot` fallback.

Commands: `start`, `stop`, `restart`, `status`, `screenshot [out.png]`, `logs`. npm scripts:
`dev:start`, `dev:stop`, `dev:restart`, `dev:shot`, `dev:logs`.

This is dev tooling only: it uses the **fixed** ports 9333 (CDP) and 9334 (extension-host inspector).
The product's `TestInstance` module (roadmap Phase 6) will still use a random port.

## Background

Investigation done on this machine (Windows 11, VS Code 1.146, Node 24.18). I launched an isolated
instance, probed it, and stopped it; the temp folders were removed. "Verified" below means I ran it.

### Launching

- **Spawn `Code.exe` directly, not `code.cmd`.** `code.cmd` runs `Code.exe cli.js` with
  `ELECTRON_RUN_AS_NODE=1`; the CLI process then hands the request to the main process. Spawning
  `Code.exe` with `detached: true, stdio: 'ignore'` and `unref()` gives a main-process PID we can save
  and kill. (Verified: the PID returned by `spawn` was the main `Code.exe`.)
- Resolving `Code.exe`: `code` on PATH is `...\Microsoft VS Code\bin\code(.cmd)`; `Code.exe` is at
  `<bin>\..\Code.exe`. Fallbacks, Windows: `%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe`,
  `%ProgramFiles%\Microsoft VS Code\Code.exe`. macOS:
  `/Applications/Visual Studio Code.app/Contents/MacOS/Electron` (or `Code`); Linux: resolve the
  `code` symlink / `/usr/share/code/code`. An env override `VSCODE_EXECUTABLE` wins over all of these.
  (No `@vscode/test-electron` download fallback: local install only, decided.)
- Flags verified working together: `--user-data-dir`, `--extensions-dir`, `--remote-debugging-port=9333`,
  `--inspect-extensions=9334`, `--extensionDevelopmentPath=<repo>`, workspace folder as the last
  argument. `code --help` documents `--user-data-dir`, `--extensions-dir`, `--inspect-extensions`,
  `--inspect-brk-extensions`, `--disable-extensions`, `--disable-extension`, `--log`, `--locale`,
  `--new-window`. `--remote-debugging-port` is an Electron/Chromium switch, not in `--help`, but works.
- `--skip-welcome`, `--skip-release-notes`, `--disable-workspace-trust`, `--disable-telemetry`,
  `--disable-updates` are accepted (not listed in `--help`; no error, instance started). I did not
  verify each has the intended effect, so also **seed `user/User/settings.json`** before first launch
  (`workbench.startupEditor: "none"`, `security.workspace.trust.enabled: false`,
  `telemetry.telemetryLevel: "off"`, `update.mode: "none"`, `extensions.autoUpdate: false`,
  `window.restoreWindows: "none"`, `workbench.tips.enabled: false`).
- **Hide the Chat/Copilot secondary side bar** (it opens by default and steals width from board
  screenshots). Checked against the 1.146 workbench bundle (the setting key and schema exist; effect
  not yet observed): `workbench.secondarySideBar.defaultVisibility: "hidden"` (enum hidden /
  visibleInWorkspace / visible / ...; default `visibleInWorkspace`) and `chat.disableAIFeatures: true`.
  `chat.commandCenter.enabled` is **not present** in 1.146, so it is not used. Verify during
  implementation, by screenshot, that the side bar is gone; adjust if not. Seeding is deterministic; flags are
  a belt-and-braces addition.
- Fresh `--extensions-dir` is empty (built-in extensions still load), so no user extensions leak in.
  Do **not** pass `--disable-extensions`: it also disables `--extensionDevelopmentPath` extensions.

### Readiness

- `http://127.0.0.1:9333/json/list` listed `type: "page"` titled `<folder> - Visual Studio Code`
  (workbench.html) about 10 s after launch, plus a `worker`. `/json/version` also answers.
- `http://127.0.0.1:9334/json/list` shows one `node` target (`electron/js2c/utility_init`), which **is
  the extension host** (verified: `Runtime.evaluate("process.pid")` equals the pid in
  `exthost.log` "Extension host with pid ... started"). 9334 answers before the workbench page may be
  fully loaded and again after every reload (new host, new target, same port).
- Ready = page target present **and** `Runtime.evaluate("1")` on the 9334 target returns, with a
  timeout (default 60 s) and a clear message of which half is missing.

### Reload (restart)

Both work (verified by watching the ext-host pid change: 20820 -> 34732 and 26144 -> 24304), same
window, 9333/9334 stay up, extension re-activated from source:

1. **Command palette via CDP** (most robust, uses the real command): on the page target,
   `Input.dispatchKeyEvent` Ctrl+Shift+P (`rawKeyDown` + `keyUp`, `key:'P'`, `code:'KeyP'`,
   `windowsVirtualKeyCode:80`, `modifiers: 2|8`), `Input.insertText "Developer: Reload Window"`,
   `Enter` (`windowsVirtualKeyCode:13`). Needs ~600 ms pauses between steps.
2. **Ctrl+R** via `Input.dispatchKeyEvent` (`modifiers: 2`, `windowsVirtualKeyCode:82`). Works on this
   release build, simpler, but the keybinding is dev-only/may be rebound, so use it as fallback.

Not tried: `location.reload()` on the workbench page (would bypass the main process, likely leaves the
window/ext host out of sync). Not recommended. `restart` default = reload; `restart --hard` =
stop + start (needed after `package.json` contribution changes? No: reload re-reads the manifest of a
development extension; hard restart is needed only if the instance is wedged or flags change).
After reload, wait for readiness again (new ext-host target), not just for the page.

Rebuild is separate: the agent runs `npm run compile` (or has `npm run watch` running) first;
`dev:restart` can take `--build` to run `npm run compile` before reloading.

### Logs

Layout (verified): `<user-data-dir>/logs/<launchTimestamp>/` (a new folder per **launch**; Ctrl+R /
reload reuses it and adds a new `output_<ts>` folder):

```
main.log  sharedprocess.log  terminal.log  ...
window1/renderer.log                      workbench renderer + "[Extension Host] ..." console.error/warn
window1/exthost/exthost.log               ext-host lifecycle, uncaught exceptions, unhandled rejections
window1/exthost/<publisher.name>/<Channel>.log      createOutputChannel(name, { log: true })
window1/exthost/output_logging_<ts>/<n>-<Channel>.log   plain createOutputChannel(name)
```

What each source captures (verified with a throwaway extension that did `console.log`,
`console.error`, a throw from a timer, an unhandled rejection, a plain channel and a log channel):

| Source | console.log | console.error | uncaught throw | unhandled rejection | OutputChannel | Survives reload / after crash |
|---|---|---|---|---|---|---|
| `exthost.log` | no | no | yes (`[error] Error: ...` + stack) | yes | no | yes (file) |
| `renderer.log` | no | yes (`[Extension Host] ...`) | yes | yes | no | yes |
| channel log files | no | no | no | no | yes (all levels for log channels; plain channels as written) | yes |
| 9334 inspector `Runtime.enable` | yes (replayed) | yes (replayed) | **not replayed** (only live `Runtime.exceptionThrown`) | as `console.warning` "rejected promise not handled" (replayed) | no | no: lost on reload, needs the host alive |

**Decision:** `logs` reads **log files** by default: they persist, need no live connection, work after
the host crashed or the window was reloaded, and cover errors from the extension host and the renderer
(including webview-related errors reaching `renderer.log`). Output: `exthost.log` + `renderer.log`
lines at `[error]`/`[warning]`, plus the tail of this extension's channel log. **Filter:** extension id
`andriy-viyatyk.persephone-boards` (folder `exthost/andriy-viyatyk.persephone-boards/`) and channel
name "Persephone Boards" (`Persephone Boards.log`); `--all` shows everything.
**Recommendation for US-001 and later code:** the extension's own logging uses
`vscode.window.createOutputChannel('Persephone Boards', { log: true })`, which writes under that
folder and carries levels, so `dev:logs` can filter reliably; avoid bare `console.log`, with `--tail N` (default 100) and `--since
<ISO|minutes>`. Because the log folder changes per launch, pick the newest folder under `logs/` (and
`windowN` with the newest mtime).

`logs --console` additionally attaches to 9334, sends `Runtime.enable`, collects the replayed
`consoleAPICalled` events for ~1 s, prints them (log/info/warn/error, first arg + top stack frame) and
exits. This is the only way to see plain `console.log` from the extension; document that it is a
snapshot of the host's buffer (V8 keeps a bounded buffer) and is empty right after a reload.

Console/errors **inside webviews** (boards) are not in these sources; the agent uses the
`chrome-devtools` MCP (`list_console_messages`) on the webview targets (roadmap: webviews are often
separate CDP targets, needs auto-attach; out of scope here beyond listing targets).

### Process / port handling

- `/json/list` on 9333 failing before launch = free. Refuse to start when 9333 or 9334 accepts a TCP
  connection (print what owns it: `netstat -ano`/`Get-NetTCPConnection` on Windows, `lsof -i` elsewhere)
  unless it is our own saved pid (then report "already running" and exit 0).
- State file: `.vscode-test/dev-instance/state.json` = `{ pid, startedAt, cdpPort, inspectPort,
  userDataDir, workspace, exePath }`. `stop` uses the pid; if the file is missing or the pid is dead, fall
  back to the process listening on 9333, **but only if** its command line contains our
  `--user-data-dir` (never kill a VS Code that is not ours; do not kill by image name).
- Windows kill: `taskkill /PID <pid> /T /F` (verified; kills the Electron tree: gpu, utility, renderer,
  ext host). POSIX: `process.kill(-pid)` on a detached group, then SIGKILL after a grace period.
  After kill, wait until 9333 and 9334 stop answering, delete the state file.
- Graceful close option for later: `Browser.close` over CDP on the browser websocket
  (`/json/version` -> `webSocketDebuggerUrl`) lets VS Code flush state; use it first with a 5 s
  timeout, then fall back to taskkill. Not tested yet (see Concerns).

## Implementation plan

Everything is ESM (`.mjs`), **Node >= 22** (global `fetch` and `WebSocket`; 24.18 is installed). Check
`process.versions.node` in `index.mjs` and fail with a clear message below 22. No new dependencies and
no `ws` fallback (decided).

**Module structure:** each command file (`start.mjs`, `stop.mjs`, `screenshot.mjs`, `logs.mjs`,
`restart.mjs`, `status.mjs`) exports one function (e.g. `export async function start(args)`).
`index.mjs` is only the dispatcher: it imports each command directly and routes `argv`; it re-exports
nothing (no barrel).

- [x] `scripts/dev-instance/config.mjs`: constants and path helpers: repo root (from
  `import.meta.url`), ports 9333/9334 (env overrides `DEV_CDP_PORT`, `DEV_INSPECT_PORT`),
  `.vscode-test/dev-instance/{user,ext,state.json}`, default workspace `samples/workspace`, timeouts.
- [x] `scripts/dev-instance/vscode-exe.mjs`: resolve the VS Code executable (env override, `code` on
  PATH via `where`/`which`, known install locations per platform); throws with the list of what it tried.
- [x] `scripts/dev-instance/cdp.mjs`: tiny CDP client over global `WebSocket`: `listTargets(port)`,
  `connect(wsUrl)` -> `{ send, on, close }`, request timeouts, `pageTarget()` picker (first `type:
  "page"` whose URL contains `workbench.html`).
- [x] `scripts/dev-instance/state.mjs`: read/write/delete `state.json`; `isAlive(pid)`; `portInUse(port)`
  (TCP connect to 127.0.0.1) and `portOwner(port)` (Windows `Get-NetTCPConnection`/`netstat`, POSIX
  `lsof`).
- [x] `scripts/dev-instance/start.mjs`: validate port free, ensure dirs, seed `settings.json` if absent,
  ensure `samples/workspace` exists (create a one-file sample if missing, or fall back to an empty
  `.vscode-test/dev-instance/workspace`), spawn detached with the flags above, save state, poll
  readiness (page target + 9334 `Runtime.evaluate`), print JSON-ish summary (pid, ports, log dir,
  MCP hint). On timeout: print the last log lines and kill the half-started instance.
  Options: `--workspace <path>`, `--no-extension` (omit `--extensionDevelopmentPath`), `--fresh`
  (wipe `user/` and `ext/`), `--build`, `--timeout <s>`.
- [x] `scripts/dev-instance/stop.mjs`: graceful (optional) then tree kill as described; idempotent
  ("not running" exits 0); verifies ports closed.
- [x] `scripts/dev-instance/screenshot.mjs`: `Page.captureScreenshot` (png) of the workbench page to
  `[out.png]` (default `.vscode-test/dev-instance/screenshots/<timestamp>.png`), prints the absolute path;
  `--clip x,y,w,h` optional.
- [x] `scripts/dev-instance/logs.mjs`: file-based reader (default), `--console`, `--tail`, `--since`,
  `--all`; latest-log-dir picker. Exports `logs(args)`. (No `--follow`.)
- [x] `scripts/dev-instance/restart.mjs`: reload via palette (fallback Ctrl+R), wait for the ext-host pid
  to change and readiness; `--hard` = stop + start; `--build` runs `npm run compile` first.
- [x] `scripts/dev-instance/status.mjs` (or a `status` subcommand): running?, pid, ports, targets, ext-host pid.
- [x] `scripts/dev-instance/index.mjs`: CLI dispatcher `node scripts/dev-instance/index.mjs <cmd> [args]`
  with `--help`; exit codes: 0 ok, 1 failure, 2 usage. All output plain text, single-line key facts, no
  ANSI, so an agent can parse it.
- [x] `package.json` scripts (coordinate with US-001): `dev:start`, `dev:stop`, `dev:restart`,
  `dev:shot`, `dev:logs`, `dev:status`, each `node scripts/dev-instance/index.mjs <cmd>`.
- [x] `samples/workspace/` with a trivial file (e.g. `hello.txt`) so the instance has a workspace; US-007
  will add the sample board later.
- [x] `.gitignore`: `.vscode-test/` is already ignored; nothing to add.
- [x] `doc/dev-instance.md` (short how-to for agents: the commands, ports, what to use the MCP for), one
  line under `CLAUDE.md` Quick Start pointing at it (nothing in Design rules), linked from `README.md`.
- [x] Manual verification run (see Acceptance criteria), including the throwaway-extension error test, and
  stop the instance at the end.

## Concerns / Open questions

1. **Fixed ports vs. a second dev instance.** 9333/9334 are fixed because `.mcp.json` points at 9333. A
   leftover instance (crashed shell, no state file) blocks `start`. Mitigation: refuse with the owner
   info, plus `stop` fallback by port restricted to our `--user-data-dir`. A user already using 9333 for
   a real browser would conflict; env override exists but the MCP config would need changing too.
2. **Unverified flags.** `--skip-welcome` and friends are hidden flags; seed settings as primary.
   **Decided:** `--disable-workspace-trust` is acceptable; keep the flag plus the seeded setting.
3. **Focus stealing.** The new window takes focus; accepted by the user (EPIC-001 decision). `Input.
   dispatchKeyEvent` over CDP goes to the page, not the OS, so reload does not type into the user's
   other windows; still, the palette flow is timing-based. If it proves flaky, retry once, then fall
   back to Ctrl+R, then `--hard`.
4. **Graceful vs. forced stop.** `taskkill /F` loses unflushed profile state, fine for a throwaway
   profile. **Rule:** try `Browser.close` then taskkill only if `Browser.close` is verified during
   implementation to cleanly exit Code on Windows; otherwise taskkill only.
5. **Console visibility.** Plain `console.log` is only reachable through the live 9334 inspector (replay
   snapshot only; live streaming is the future idea in item 10); files miss it. Recommend that the extension logs through
   `LogOutputChannel` (US-001 note) so everything is in files. Replay buffer size/limit not measured.
6. **Log folder naming** (`logs/<timestamp>/window1/...`, `output_logging_<ts>`) is a VS Code internal
   layout and may change; pick folders by newest mtime and search recursively rather than hard-coding
   `window1`.
7. **`@vscode/test-electron` overlap.** **Decided:** the locally installed VS Code is desired (matches
   what the user runs, no download); the US-001 test harness stays independent.
8. **Windows paths with spaces / 8.3 names.** `Code.exe` lives under `Microsoft VS Code`; always use
   `spawn` with an args array (no shell). Stack traces may show 8.3 temp paths; irrelevant for the repo.
9. **Webview targets** are not covered here (listing only); full webview debugging belongs to the
   `BoardDebugChannel` / Phase 6 work.
10. **Future idea:** `logs --follow` (stream `consoleAPICalled` / `exceptionThrown` from 9334, re-attach
    after reload). Deliberately out of scope for this task.

## Acceptance criteria

- [x] `npm run dev:start` on a machine with nothing on 9333 launches an isolated instance (own
  `.vscode-test/dev-instance/user` and `ext`), returns only when the page target is up and the 9334
  ext-host inspector answers, writes `state.json`, and exits 0 within ~60 s; the user's own VS Code
  windows are unaffected.
- [x] A second `dev:start` reports "already running" (same pid) and does not launch; with a foreign
  process on 9333 it refuses with the owner's PID and exits 1.
- [x] The `chrome-devtools` MCP (`list_pages` / `take_screenshot`) sees the workbench page of the
  instance.
- [x] `npm run dev:shot -- out.png` writes a valid PNG of the workbench and prints its absolute path.
- [x] `npm run dev:logs` prints recent `[error]`/`[warning]` lines from `exthost.log` and `renderer.log`
  and this extension's channel logs; with a deliberately thrown error in the extension (manual test)
  the error and its stack appear; `--console` shows a `console.log` from the extension.
- [x] `npm run dev:restart` reloads the window (ext-host pid changes, ports stay up, readiness
  re-checked) and the extension re-activates from freshly compiled `dist/extension.js`; `--hard` does
  stop + start.
- [x] `npm run dev:stop` kills the whole process tree, both ports close, `state.json` is removed;
  running it again exits 0 with "not running"; it never kills a process that is not ours.
- [x] Windows is fully tested; the macOS/Linux code paths are written and read-reviewed (not tested).
- [x] `doc/dev-instance.md` written and linked; no new runtime dependencies in `package.json`.
- [x] No regressions in the scaffold's `compile`, `lint`, `test` scripts.

## Notes

- **2026-11-27** Implemented. Extra module `ready.mjs` (shared readiness probe). Verified on Windows: start (about 3 s), second start ("already running"), foreign process on 9333 (refused, exit 1, owner pid shown), status, shot (PNG, 38 KB), logs (file-based: thrown error + stack in exthost.log and renderer.log, channel log; `--console` shows console.log; `--since`), restart via palette (ext-host pid changed), restart --hard, stop (ports closed, state removed, second stop exits 0). Chat side bar confirmed hidden by screenshot with the seeded settings. Tested with a throwaway extension in `ext/` (removed afterwards).
- `process.exit()` right after closing CDP websockets crashes Node on Windows (libuv assertion); `index.mjs` sets `process.exitCode` and lets the loop drain.
- Stop uses taskkill only; `Browser.close` was not tried (not needed). macOS/Linux paths written, not tested.
- `scripts/**/*.mjs` needed a small globals block in `eslint.config.mjs`.
- Fresh `--extensions-dir` still shows warnings from built-in extensions in `dev:logs` (API proposals, resource-scoped config); harmless noise.

## Related

- Epic: [EPIC-001](../../epics/EPIC-001.md)
- Related task: US-001 (scaffold), US-007 (sample board and exit check uses this loop)
- Related doc: [Roadmap, Isolated test instance](../../roadmap.md)
