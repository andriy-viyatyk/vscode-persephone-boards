---
id: US-032
kind: task
title: "`TestInstance`: launcher, CDP client, `testInstance` node (`start`, `stop`, `status`)"
status: done
epic: EPIC-007
priority: high
dependsOn: [US-031]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [vision, cdp, launcher]
---

# US-032: `TestInstance`: launcher, CDP client, `testInstance` node (`start`, `stop`, `status`)

Epic: [EPIC-007](../../epics/EPIC-007.md). Depends on US-031 (minimum VS Code 1.106, image results).
Its Decisions (launch, not-a-sandbox, CDP client, module layout) are binding here.

## Goal

An agent in VS Code chat can `testInstance.start()` (confirmed by the user) to launch an **isolated
VS Code** on the current workspace with this extension loaded, ask `testInstance.status` what is running
(pid, workspace, ports, start time), and `testInstance.stop()` it. The task ships the three building
blocks later tasks need and nothing more:

- the **launcher** (process lifecycle, isolated profile, readiness, kill, crash detection, the per-launch
  token and the ports),
- a generic **CDP client** (US-034 uses it for screenshots and input; the launcher uses it for the
  readiness check),
- the **`testInstance` node** with its port, `$help`, and tree registration.

Not in this task: forwarded calls and the hook that checks the token (US-033), `screen.*` (US-034),
guides and README (US-035).

## Background

### Existing code this follows (verified in the source)

- **Tree.** `src/agent/agentTree.ts`: `NODE_ENTRIES` is a list of `{ name, summary, example?, create(deps?) }`;
  `AgentTreeDeps` carries services a node needs beyond the VS Code API (`boards`, `pages`); a node built
  without its dep answers "not available" (`createUnavailableBoardsPort`). Nodes that wrap a VS Code API
  build their own port inside `create` (`createVsCodeWorkspacePort()`).
- **Node pattern.** `src/agent/nodes/workspaceNode.ts` / `boardsNode.ts`: the node file has no `vscode`
  import, defines the `Port` interface, a `HELP` string, `AgentMember[]` (`readOnly: true` on a read-only
  method, `caution` on a mutating one), argument checks from `src/agent/argChecks.ts`
  (`optionalOptions`, `requireOptions`, `optionalString`, ...). The `vscode` implementation lives in
  `src/agent/vscode/<name>Port.ts`.
- **Read vs mutation.** `src/agent/callClassifier.ts` walks the path: a property read is `read`; a method
  is `read` only when its member has `readOnly: true`, else `method`. `src/agent/callAdapter.ts` refuses
  every non-read when `isTrusted()` is false (Restricted Mode). `src/chatTool/persephoneCallTool.ts` +
  `confirmationText.ts` ask the user to confirm every non-read (the dialog shows the path and a 300-char
  preview of `args`). So `status` is a **property** (read, runs at once, still allowed in Restricted
  Mode) and `start` / `stop` are methods without `readOnly` (confirmed, refused in Restricted Mode).
  Rule in `agentTree.ts`: a getter must never do real work, so `status` must be a pure in-memory read.
- **Wiring.** `src/extension.ts` builds the tree with `createAgentTree(undefined, { boards, pages })`,
  pushes disposables into `context.subscriptions`, and `deactivate()` is an empty function. Terminals use
  a shared disposable (`{ dispose: disposeVsCodeTerminalsPort }`): the same pattern gives the launcher its
  deactivation cleanup. `context.globalStorageUri` is already used for the user boards folder.
- **Dev tooling to borrow ideas from (not files).** `scripts/dev-instance/start.mjs` (args, seeded
  settings merged without overwriting, forced settings), `ready.mjs` (page target + ext host inspector),
  `cdp.mjs` (a ~60 line client on `WebSocket`), `state.mjs` (`taskkill`-style `killTree`, port probes),
  `vscode-exe.mjs` (not needed: the product uses `process.execPath`).
- **Test patterns.** Node logic is unit-tested with fakes under `src/test/agent/`; real-VS-Code tests are
  `*.integration.test.ts` run by `npm test` (mocha `tdd`, 20 s default timeout, `.vscode-test.mjs`).
  Unit tests of pure modules use `Timers` fakes (`src/test/agent/fakeTimers.ts`).

### Measurements (2026-11-28, VS Code 1.148, Windows 11, throwaway instance launched by this task's
author with its own `--user-data-dir` / `--extensions-dir` under the OS temp folder, no
`--extensionDevelopmentPath`, an empty temp folder, killed with `taskkill /PID <pid> /T /F`; no other VS
Code process was touched or attached)

1. `--remote-debugging-port=0` works: Chromium picked a port and wrote
   `<user-data-dir>/DevToolsActivePort` after **~0.55 s**; line 1 `54927`, line 2
   `/devtools/browser/<uuid>` (so the browser websocket is `ws://127.0.0.1:<port><line 2>`).
   `http://127.0.0.1:<port>/json/version` answers, with a `webSocketDebuggerUrl` of the same form.
2. The file is **not removed when the process is killed** (it still existed after `taskkill`), so a
   stale file from an earlier launch would be read as a live port: the launcher must delete it before
   every spawn.
3. `/json/list` shows the `page` target (`.../workbench.html`) at ~0.56 s, **before the workbench has
   rendered**. In a second launch, `Runtime.evaluate("!!document.querySelector('.monaco-workbench')")`
   on that page was `true` on the third poll (~1.5 s). So "page target exists" alone is not "ready".
4. `--inspect-extensions=<port>`: with a free port picked by binding `127.0.0.1:0` and closing, the
   inspector's `/json/list` listed a `node` target at **~2.1 s** (title `electron/js2c/utility_init`),
   and `Runtime.evaluate("process.pid")` style calls work on it (this is what `scripts/dev-instance`
   does). It is the extension host. Port-pick race (another process grabbing the port between
   close and the launch) was not observed; a failed launch is reported (see Concerns).
5. **The extension host's environment contains `VSCODE_IPC_HOOK`, `VSCODE_PID`, `VSCODE_CWD`,
   `VSCODE_NLS_CONFIG`, `VSCODE_CODE_CACHE_PATH`, `VSCODE_ESM_ENTRYPOINT`,
   `VSCODE_HANDLES_UNCAUGHT_ERRORS`, `VSCODE_CRASH_REPORTER_PROCESS_TYPE`,
   `VSCODE_NODE_COMPILE_CACHE_*`, `VSCODE_WILL_SEND_MESSAGE_PORT`** (no `ELECTRON_*` key), and
   `process.execPath` is the `Code.exe` of the installation. A child spawned from the extension host
   with the inherited environment would carry `VSCODE_IPC_HOOK` of the user's window; that variable is
   what makes a started VS Code hand its arguments to an already running instance (the reason the
   `code` CLI inside a VS Code terminal opens in the same window). The launcher therefore removes every
   `VSCODE_*` key and `ELECTRON_RUN_AS_NODE` from the child's environment (a unit test, and the
   integration test, which runs inside a VS Code test host that has the same variables).
6. `taskkill /PID <pid> /T /F` on the spawned root killed the instance (the root pid was gone 3 s
   later and no process with the throwaway paths remained). One log file (`agenthost.log`) in the
   throwaway profile stayed locked for minutes after the kill, so deleting a profile right after a kill
   can fail with EBUSY. The launcher never deletes the profile (it is kept on purpose), and the
   lock-file logic below must not depend on deleting files in it.
7. `WebSocket` and `fetch` are globals in the extension host (epic measurement); the global `WebSocket`
   also worked in the Node 24 used for these probes. `@types/vscode` 1.101 does not mention `WebSocket` (grep: 0 hits): the
   code declares the small subset it uses (see the plan) instead of relying on DOM lib types.

Not measured (the integration test and the epic's exit check cover them): macOS and Linux launches
(`process.execPath` there is the Electron binary; the plan keeps the same args), a launch **with**
`--extensionDevelopmentPath` from the packaged extension, workspace-trust behaviour of the test window.

## Implementation plan

Module layout (one job each; `src/vision/` has no `vscode` import, everything it needs is injected, so
it is unit-testable):

| File | One job |
|---|---|
| `src/vision/cdpClient.ts` | A CDP connection over an abstract socket: send with timeout, events, flat sessions |
| `src/vision/cdpTargets.ts` | The HTTP side of CDP: `/json/list`, `/json/version`, `DevToolsActivePort` parsing |
| `src/vision/testInstanceLauncher.ts` | The isolated VS Code process: args, profile, env, spawn, readiness, stop, crash state |
| `src/vision/testInstanceProfile.ts` | The profile on disk: seeded settings merge, lock file, stale-file cleanup |
| `src/agent/nodes/testInstanceNode.ts` | The `testInstance` node over `TestInstancePort` (no `vscode` import) |
| `src/agent/vscode/testInstancePort.ts` | `TestInstancePort` over the launcher + `vscode.workspace` (folders, trust) + the context paths |

### 1. CDP client (`src/vision/cdpClient.ts`)

- [x] Types: `CdpSocket` (what the client needs from a WebSocket: `send(data: string)`, `close()`,
      `onMessage(cb: (data: string) => void)`, `onClose(cb: () => void)`, `onError(cb)`), and
      `CdpSocketFactory = (url: string) => Promise<CdpSocket>` (resolves when open, rejects on error).
      `createWebSocketFactory(WebSocketCtor = globalThis.WebSocket)` adapts the global `WebSocket`
      (declare a minimal local interface for it; do not add the DOM lib).
- [x] `CdpClient.connect(url, options?)` -> `{ send, on, once/waitForEvent, session(sessionId), attach(targetId), close, onClose, closed }`:
  - `send(method, params?, { sessionId?, timeoutMs? })`: ids from 1, a pending map, default timeout
    10 s (`CdpTimeoutError` naming the method), CDP error responses reject with `CdpError` (code, message),
    all pending requests reject when the socket closes (`CdpClosedError`).
  - `on(method, handler, { sessionId? })` returns a disposer; events are matched by `method` and
    `sessionId` (absent = browser-level). `waitForEvent(method, predicate?, { sessionId?, timeoutMs })`.
  - Flat sessions: `attach(targetId)` sends `Target.attachToTarget { targetId, flatten: true }` and
    returns a `CdpSession { sessionId, send, on, waitForEvent, detach }` whose messages carry
    `sessionId`; `Target.detachedFromTarget` / `Target.targetDestroyed` end the session
    (its pending requests reject). `setAutoAttach(flatten)` is just `send("Target.setAutoAttach", ...)`
    by the caller; the client only routes by `sessionId`.
  - Malformed JSON and unknown ids are ignored (counted for tests), never thrown inside the socket callback.
  - `close()` is idempotent; a connect timeout (default 10 s) rejects and closes the socket.
  - Timers are injected (`setTimeout` / `clearTimeout` through a small `Clock`) for tests.
- [x] `src/vision/cdpTargets.ts`: `parseDevToolsActivePort(text) -> { port, browserPath } | undefined`
      (two lines, port an integer 1-65535, path starts with `/devtools/browser/`); `listTargets(port, fetchFn, timeoutMs)`
      returning `{ id, type, url, title, webSocketDebuggerUrl }[]`; `browserWebSocketUrl(port, browserPath)`;
      `findWorkbenchPage(targets)` (`type === "page"` and url contains `workbench.html`). Host is always
      `127.0.0.1`. `fetchFn` injected (default global `fetch` with `AbortSignal.timeout`).

### 2. Profile and settings (`src/vision/testInstanceProfile.ts`)

- [x] `seedSettings(userDataDir, fs)`: the **seeded** keys are added only when missing, the **forced**
      keys always (as in `start.mjs`). Seeded: `workbench.startupEditor: "none"`,
      `telemetry.telemetryLevel: "off"`, `update.mode: "none"`, `extensions.autoUpdate: false`,
      `window.restoreWindows: "none"`, `workbench.tips.enabled: false`,
      `workbench.secondarySideBar.defaultVisibility: "hidden"`, `chat.disableAIFeatures: true`,
      `git.openRepositoryInParentFolders: "never"`, `window.dialogStyle: "custom"` (modal dialogs render in
      the workbench DOM so screenshots and clicks reach them). Forced: `security.workspace.trust.enabled: false`
      (the user's trust is mirrored: `start` already refused an untrusted window). A settings file that
      does not parse as JSON (hand-edited, comments) is left alone, with a note in the launch result.
      File: `<profile>/User/settings.json`.
- [x] **Profile lock** (one test instance per profile, across windows): `<profile>/instance.lock` holds
      `{ pid, ownerPid: process.pid, startedAt }`. `acquire()` fails with a clear message when the file
      names a live pid (`isAlive`, injected) whose process is not us-dead; a stale file is taken over.
      Released on stop / crash / dispose. Why: the profile is shared by every window of every VS Code
      that uses this extension (it lives in global storage), and a second launch with the same
      `--user-data-dir` would make Chromium / VS Code **forward the launch to the first instance**
      instead of starting a new one (no `DevToolsActivePort`, wrong window). Failure text: "A test
      instance is already running for this profile (pid N, started by another window). Stop it from that
      window or close it."
- [x] `removeStalePortFile(userDataDir)`: deletes `DevToolsActivePort` before every spawn (measurement 2).

### 3. Launcher (`src/vision/testInstanceLauncher.ts`)

Dependencies injected (`LauncherDeps`): `execPath`, `extensionPath`, `profileRoot` (the
`test-instance/` folder), `spawn` (default `child_process.spawn`), `fs`, `listTargets`/`fetch`,
`connectCdp` (the client factory, for the DOM readiness probe), `pickFreePort`, `randomToken`, `now`,
`sleep`, `isAlive`, `killTree`, `platform`, `ownEnv` (`process.env`), `log`.

- [x] **State** (in memory only, one launcher per window = per extension host):
      `stopped | starting | running | stopping | crashed`, with `pid`, `workspace`, `cdpPort`, `inspectPort`,
      `startedAt`, `exitCode`/`signal`/`endedAt`, `lastError`, and the private launch record
      `{ token, browserWsUrl }`. `snapshot()` is a synchronous pure read (status getter rule).
      `connection()` returns `{ cdpPort, inspectPort, browserWsUrl, token } | undefined` for US-033/034
      (the node never prints the token).
- [x] **Per-launch token:** `randomBytes(32).toString("hex")`, generated for each `start`, passed to the
      child as env `PERSEPHONE_BOARDS_TEST_TOKEN`, kept only in launcher state, never logged or returned
      by `status`. US-033 only adds the hook that compares against `process.env.PERSEPHONE_BOARDS_TEST_TOKEN`
      in the test instance and reads `connection().token` in the outer window. Export the env var name
      from one constant (`TEST_TOKEN_ENV`) so both tasks import it.
- [x] **Args:** `--user-data-dir=<profileRoot>/user`, `--extensions-dir=<profileRoot>/ext`,
      `--remote-debugging-port=0`, `--inspect-extensions=<free port>`, `--extensionDevelopmentPath=<extensionPath>`,
      `--skip-welcome`, `--skip-release-notes`, `--disable-workspace-trust`, `--disable-telemetry`,
      `--disable-updates`, `--new-window`, then the workspace folder path last. Reference-pinned in a unit
      test (a pure `buildArgs(options)` function; the order and the absence of any other port flag).
      `--inspect-extensions` port: `pickFreePort()` binds `127.0.0.1:0`, reads the port, closes.
      The inspector is bound to localhost by Node's default (`--inspect-extensions=<port>` has no host);
      recorded in status. Race with other processes is accepted (Concerns).
- [x] **Env:** copy of `process.env` without any key matching `/^VSCODE_/` and without
      `ELECTRON_RUN_AS_NODE` (measurement 5), plus `TEST_TOKEN_ENV`. Pure `buildEnv(ownEnv, token)`, unit-tested.
- [x] **Spawn:** `spawn(execPath, args, { detached: true, stdio: "ignore", env, windowsHide: false })`, then
      `child.unref()` (as the dev script; the window is visible on purpose so the user sees the test
      instance). `detached: true` also makes the child a process-group leader on POSIX so the group can be
      killed. `child.on("exit")` / `child.on("error")` feed the state (below).
- [x] **Start sequence** (`start({ folder })`, rejects with `Error` carrying the message the node returns):
  1. refuse when state is `starting`/`running`/`stopping` ("already running, pid N: stop it first"),
     when `process.env[TEST_TOKEN_ENV]` is set in this very process (a test instance does not launch
     test instances), when `execPath` does not exist, and when `<extensionPath>/dist/extension.js` is
     missing in a development checkout ("run npm run compile"): a packaged install always has it.
  2. validate the folder exists and is a directory (the node did trust and option checks already).
  3. create `profileRoot/{user,ext}`, `seedSettings`, `acquire` the profile lock, `removeStalePortFile`,
     pick the inspector port, generate the token.
  4. spawn; record `pid`, state `starting`.
  5. **Readiness** (poll every 250 ms, total timeout 60 s, like `scripts/dev-instance/ready.mjs`), all
     three must hold:
     a. `DevToolsActivePort` exists and parses (read each poll; the first appearance gives `cdpPort`);
     b. `/json/list` on `cdpPort` has the `workbench.html` page **and** a CDP `Runtime.evaluate` on it
        returns `true` for `!!document.querySelector('.monaco-workbench')` (measurement 3: the page target
        alone is too early);
     c. `/json/list` on the inspector port has a `type: "node"` target (measurement 4).
     US-033 will add "the extension answers the hook" as a fourth condition after its hook exists.
     Each poll failure is swallowed (not up yet) and the last missing piece is remembered.
  6. process exit during start (e.g. a forwarded launch that returned at once, a bad flag) -> `crashed`,
     reject "the test instance exited before it was ready (exit code N)" plus the tail (last 15 lines) of
     `<profile>/user/logs/*/main.log`, like `printLogTail` in `start.mjs`.
  7. on timeout: kill the tree, state `stopped`, reject naming the missing pieces ("not ready after 60 s;
     missing: workbench DOM on port N, extension host inspector on port M").
  8. success: state `running`, release nothing (lock stays), resolve `snapshot()`.
- [x] **Stop** (`stop()`, idempotent, never throws for "not running"): state `stopping`, `killTree(pid)`
      (Windows: `taskkill /PID <pid> /T /F` via `spawn`, awaited; POSIX: `process.kill(-pid, "SIGTERM")`,
      then `SIGKILL` after 5 s if still alive), wait for the child `exit` event or until the pid is not
      alive (max 15 s), remove the lock, state `stopped`, clear the launch record (token forgotten).
      Returns `{ wasRunning, pid? }`. It only ever kills the pid this launcher spawned and recorded
      (never a pid found by port or by name).
- [x] **Crash detection:** the `exit` handler of a launch the launcher did not ask to stop sets `crashed`
      with `exitCode`/`signal`/`endedAt`, releases the lock, clears the token; `snapshot()` then reports
      it (`state: "crashed"`) until the next `start`. A user closing the test window counts as `stopped`
      only through `stop()`; an unrequested exit is reported as `exited` (state name `exited` rather
      than `crashed` when `exitCode === 0`, since closing the window is not a crash).
- [x] **Dispose / deactivation:** `dispose()` kills synchronously (it must work from
      `deactivate()`, which VS Code does not wait for long): on Windows `spawnSync("taskkill", ["/PID",
      pid, "/T", "/F"])`, on POSIX `process.kill(-pid, "SIGKILL")`; releases the lock. Wired as a
      `context.subscriptions` entry **and** called from `deactivate()` via a module-level reference (the
      `disposeVsCodeTerminalsPort` pattern), so a window reload or close stops the child.
      Safety net for an extension-host crash that skips deactivate: the lock file's `ownerPid` lets the
      next `start` (in any window) see an orphan and report it (the node's `status` mentions
      "a test instance from an earlier session may still run (pid N)" with a hint to close it by hand;
      the launcher does **not** kill a pid it did not spawn in this session).
- [x] No `vscode` import in this file; its public shape (`TestInstanceLauncher`, `LauncherDeps`,
      `LaunchOptions { folder: string }`, `LauncherSnapshot`, `TEST_TOKEN_ENV`) is the contract US-033 and
      US-034 build on.

### 4. Node and port

- [x] `src/agent/nodes/testInstanceNode.ts`: `TestInstancePort { status(): TestInstanceStatus;
      start(request: { folder: string }): Promise<TestInstanceStatus>; stop(): Promise<{ wasRunning: boolean; pid?: number }>;
      folders(): { name: string; path: string }[]; isRemote(): boolean; isTrusted(): boolean; nested(): boolean }`,
      `createUnavailableTestInstancePort()` (status reports `unavailable`; start/stop throw "The test
      instance is not available here.").
- [x] Members:
  - `status` (property, **read**): `{ state: "stopped" | "starting" | "running" | "stopping" | "exited" | "crashed",
    pid?, workspace?, cdpPort?, inspectPort?, startedAt? (ISO), uptimeSeconds?, exitCode?, endedAt?, lastError?,
    profile (path), note }`. Pure and synchronous, no token, `note` says what to do next
    (e.g. "not running: testInstance.start()", or the orphan hint). Allowed in Restricted Mode.
  - `start(options?)` (method, confirmed, `caution`: "Launches a second VS Code window on your real
    workspace folder; it can run real processes and change real files. Close it with testInstance.stop()."):
    options `{ folder?: string }` checked with `optionalOptions`/`requireOptions`. `folder` is a workspace
    folder **name** (from `workspace.info`) or an absolute path to an existing directory; default: the
    first workspace folder. Refusals (before anything spawns): the window is not trusted
    ("the test instance opens your real workspace with trust disabled; trust this workspace first");
    the window is remote (`isRemote()`: `vscode.env.remoteName` set; message "the test instance is local only") or the folder is not a `file:` folder; no workspace folder and no `folder` option; unknown folder name (lists the names, like
    `workspace.find`); a relative path; a path that is not a directory; nested instance. Returns the
    status snapshot after readiness (so ports and pid are in the confirmed result).
  - `stop()` (method, confirmed; `caution`: "Closes the test window and everything running in it; unsaved
    changes in it are lost."): returns `{ stopped: true, pid }` or `{ stopped: false, note: "not running" }`.
- [x] `HELP` states: what it is, the isolated profile (own settings, extensions, board grants, kept
      between launches), that it opens the real workspace with real files and can run real processes
      (not a sandbox), the confirm/Restricted Mode rule, that `status` is free, the workspace and
      `folder` option, typical flow (`status`, `start`, ...US-033/034 will add `call` / `screen`), and that
      the ports are localhost only. Do not mention `call` / `screen` until their tasks land (US-035 writes the
      guide); the HELP says "more members are added by later tasks" only in the doc, not in the text.
- [x] `src/agent/vscode/testInstancePort.ts`: builds the launcher with real deps (`process.execPath`,
      `context.extensionPath`, `path.join(context.globalStorageUri.fsPath, "test-instance")`,
      `child_process`, `fs`, `net`, global `fetch` / `WebSocket`), `folders()` from
      `vscode.workspace.workspaceFolders` (`file:` scheme only; a remote or virtual folder is refused with
      a note: out of scope), `isTrusted()` from `vscode.workspace.isTrusted`, `nested()` from
      `process.env[TEST_TOKEN_ENV]`. Returns `{ port, launcher, dispose }` so `extension.ts` can register
      the dispose and US-033/034 can take the launcher.
- [x] `src/agent/agentTree.ts`: `AgentTreeDeps.testInstance?: TestInstancePort`; a `NODE_ENTRIES` entry
      `{ name: "testInstance", summary: "An isolated second VS Code window for screenshots (start, stop, status).",
      example: "testInstance.status", create: (deps) => createTestInstanceNode({ port: deps?.testInstance ?? createUnavailableTestInstancePort() }) }`.
- [x] `src/extension.ts`: build the test-instance port after `registerSlotViews`, pass it in the
      `createAgentTree` deps, push its `dispose` to `context.subscriptions`, and call the same dispose from
      `deactivate()`. No other logic in `extension.ts`.

### 5. Tests

Unit (no VS Code API where possible; run under `npm test`):

- [x] `src/test/vision/cdpClient.test.ts` with a **fake socket** (a class with `receive(json)` and a
      `sent` array): ids increment and responses resolve the right promise out of order; CDP error
      response rejects with code/message; request timeout rejects with the method name and clears the
      pending entry (fake clock); socket close rejects all pending and fires `onClose`; events dispatch
      by method and by `sessionId` (a session handler does not see browser events and vice versa);
      disposer stops delivery; `waitForEvent` with predicate and timeout; `attach` sends
      `Target.attachToTarget` with `flatten: true`, builds a session, session `send` adds `sessionId`,
      `Target.detachedFromTarget` rejects that session's pending requests; malformed JSON and unknown
      ids are ignored; connect timeout; double `close()`.
- [x] `src/test/vision/cdpTargets.test.ts`: `parseDevToolsActivePort` (valid, one line, bad port, wrong path,
      CRLF, trailing blank), `findWorkbenchPage`, `listTargets` over a fake `fetch` (non-200, bad JSON,
      timeout).
- [x] `src/test/vision/testInstanceProfile.test.ts` over a temp folder: seeded keys added without
      overwriting a user value, forced key always set, unparsable file left alone, lock acquire /
      live-pid conflict / stale takeover / release, stale `DevToolsActivePort` removal.
- [x] `src/test/vision/testInstanceLauncher.test.ts` with fake `spawn` (an EventEmitter child), fake clock
      and fake fetch/CDP: `buildArgs` exact list and order (workspace last, `--remote-debugging-port=0`,
      inspector port included, no `--remote-debugging-port` other than 0); `buildEnv` strips every
      `VSCODE_*` and `ELECTRON_RUN_AS_NODE`, keeps `PATH`, adds the token; token differs per launch and
      is absent from `snapshot()` and the log; readiness needs all three conditions (each missing one
      keeps `starting`; a `workbench.html` page without `.monaco-workbench` is not ready; a stale
      port file deleted before spawn); timeout kills the tree and reports the missing pieces; exit
      before ready rejects with the log tail; second `start` while running rejects; `stop()` kills only
      the recorded pid (fake `killTree` asserted), is idempotent, clears the token and the lock;
      unrequested exit -> `crashed` (non-zero) / `exited` (zero) with `exitCode`; `dispose()` calls the
      synchronous kill; nested (`TEST_TOKEN_ENV` set) refuses; missing exe / missing `dist/extension.js`
      refuse with the right text.
- [x] `src/test/agent/testInstanceNode.test.ts` with a fake port: `status` is a property and a pure read,
      has no token field; `start()` / `stop()` have `caution` and are not `readOnly`; options validation
      and examples in errors; refusals (untrusted, no folder, unknown folder name lists names, relative
      path, nested, remote via a fake `isRemote()`); default folder is the first workspace folder; `folder` by name and by absolute
      path; `stop` when not running; `$help` mentions not-a-sandbox, Restricted Mode and the profile.
- [x] `src/test/agent/agentTree.test.ts` / `callClassifier.test.ts`: the new entry is in the overview;
      `testInstance.status` classifies as `read`, `testInstance.start()` / `.stop()` as `method`;
      `callAdapter` in Restricted Mode refuses `start` and answers `status`. Update the node-count assertions
      the existing tests make.
- [x] `guides.test.ts` (if it enumerates nodes' `$help`): the new node must satisfy it.

Integration (a real launch):

- [x] `src/test/vision/testInstance.integration.test.ts`: builds the real launcher with a temp
      `profileRoot`, the repo as `extensionPath`, the fixture `test-fixtures/ws-open` as the folder;
      `start` resolves within 60 s; asserts `running`, a pid that is alive, `cdpPort` with a live
      `/json/version`, a `workbench.html` page target, a `Runtime.evaluate` of `document.title` or the
      `.monaco-workbench` check through the real `CdpClient` (this also exercises the client against a
      real browser), the inspector target, the `DevToolsActivePort` file, and **no `VSCODE_IPC_HOOK`**
      effect: the new window's pid is a new process (the test host's own window stays untouched);
      `stop` -> pid not alive, ports closed (`portInUse` false), lock removed; a second `start` after
      `stop` works (profile reuse). Always stops in a `finally` / `teardown` so a failing test leaves no
      process.
- [x] **When it runs (decided):** verified in `node_modules/@vscode/test-cli/out/config.d.cts` that a config entry supports `env?: Record<string, string | undefined>`. So `.vscode-test.mjs` gets a fourth label `launch`: `files: 'out/test/vision/**/*.integration.test.js'`, `env: { PBOARDS_LAUNCH_TEST: '1' }`, `launchArgs: ['--disable-extensions','--disable-workspace-trust']`, `mocha: { ui: 'tdd', timeout: 120000 }`, and `package.json` gets `"test:launch": "vscode-test --label launch"` (after compile, like `test`). The `main` label glob is changed to also exclude `vision` integration tests (`!(fsworkspace|tasksworkspace|vision)`), so plain `npm test` opens no window and the new test file is not matched by `main`. The test also skips itself unless `PBOARDS_LAUNCH_TEST=1` and on Linux without `DISPLAY` / `WAYLAND_DISPLAY`. Not in CI by default; the epic's exit check runs `npm run test:launch` once.
- [ ] Manual / exit-check (main session, in the dev instance only through `npm run dev:call`):
      `testInstance.status`, `testInstance.start()`, `status` shows ports and pid, `stop()`, then verify
      no `Code.exe` with the profile path remains; Restricted Mode refuses `start` and still answers
      `status`.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass; no new runtime dependency.

## Concerns / Open questions

1. **Shared profile across windows: DECIDED (main session, 2026-11-28): shared profile in global storage plus the lock file.** The profile is in global storage (to keep
   board grants), so two windows share it; two launches on one `--user-data-dir` would hand off to the first. The lock file gives a clear refusal (one instance per profile, not only per window). A per-window profile was rejected.
2. **Extension host environment.** Measured: `VSCODE_IPC_HOOK` is present and would redirect a naive
   spawn into the user's window. The env scrub is therefore a hard requirement (unit-tested, and the
   integration test asserts a new process). Other inherited variables (`NODE_OPTIONS`, proxy variables,
   `PATH`) are kept except `VSCODE_*` and `ELECTRON_RUN_AS_NODE`; `NODE_OPTIONS` in the ext host was not
   measured, revisit if a launch misbehaves.
3. **Readiness is DOM-based.** `.monaco-workbench` is VS Code's own class, stable for years but not API;
   a change would make `start` time out (and fail loudly, killing the child). Acceptable; the check is one
   constant. The timeout (60 s) matches the dev tooling; a cold first launch (empty extensions dir,
   first-run profile creation) was ~2 s here, but a slow disk or antivirus can exceed that.
4. **Free-port race.** The inspector port is picked by bind-and-close; another process could take it
   before the instance starts. `--inspect-extensions` then fails inside the child (the exthost keeps
   running without an inspector), which `start` reports as "extension host inspector not answering on
   port N" after the timeout. One automatic retry with a new port is cheap and is in scope only if the
   integration test ever flakes; not planned.
5. **Confirmation text and the folder.** `prepareInvocation` (`src/chatTool/persephoneCallTool.ts`) builds the dialog only from `describeCall(input, kind, trusted)` (path + args preview); a member has no way to add detail, so `testInstance.start()` with no args shows no folder. Kept: the static `caution` ("your real workspace folder"); no new mechanism in this task (a candidate follow-up: a member-level confirmation-detail hook). `start`'s result names the folder.
   **Not a sandbox (restated).** `start` opens the user's real folder with workspace trust disabled in
   the test window and a visible, usable window. The confirmation text names the folder (the dialog
   built from `args` shows the `folder` option). If `folder` points outside the workspace it is still
   allowed after confirmation, because the user sees the path; say so in `$help`. The trusted-workspace
   requirement is about the *user's window* being trusted, not the folder given.
6. **CDP/inspector ports are reachable by any local process** while the instance runs (same as
   `scripts/dev-instance`). Localhost only; documented in `$help` and in the US-035 guide. A random
   per-launch CDP port (not fixed 9333) reduces collisions with the dev tooling, which uses 9333/9334.
7. **Windows-first.** Only Windows was measured. macOS: `process.execPath` is the Electron binary, args
   are the same; Linux: `--no-sandbox` is not added (only needed when running as root; revisit if the
   integration test is ever run in a root container). Remote / WSL / Codespaces windows are out of scope (the refusal is in the plan, section 4).
8. **Orphans: DECIDED (main session, 2026-11-28): only reported, no `stop({ force })`.** If the extension host dies without `deactivate`, the child stays alive (detached). The lock
   file records the owner and child pid; `status` / `start` report such an orphan and never kill a pid not spawned this session. The force-stop idea is in `doc/tasks/backlog.md`.
9. **`status` for a crashed instance** keeps its last facts until the next `start`; there is no
   "history". `exited` (code 0, the user closed the window) vs `crashed` (non-zero or signal) is a
   judgement call; the doc'd states are stable API for the guides.
10. **`start` blocks until ready** (typically 2-5 s, up to 60 s). The repo's `UI_TIMEOUT_MS` guard (`src/agent/withTimeout.ts`, used by boards/editors nodes) is not applied here;
    if the chat client times out sooner, `status` shows `starting` and a later `status` shows `running`. No separate async-start mode.
11. **Dependency on US-031.** US-031 moves the minimum, types and test host to 1.106; nothing here needs a newer API, so the order is a project choice. The integration test version follows `.vscode-test.mjs`.
12. **Token plumbing for US-033.** The token lives only in the launcher (memory) and the child's
    environment; `connection()` exposes it to in-process callers. It is never in `status`, logs, or
    confirmation text. US-033 must not add it anywhere an agent can read.

## Acceptance criteria

- [ ] `testInstance.status` (a read, no confirmation, works in Restricted Mode) returns `state`,
      `profile`, a `note`, and, while running, `pid`, `workspace`, `cdpPort`, `inspectPort`,
      `startedAt`, `uptimeSeconds`; it never contains the token.
- [ ] `testInstance.start()` is a confirmed method, refused in Restricted Mode, an untrusted window, a
      window without a workspace folder (unless `folder` is given), a nested instance, a second start in
      the same window or on the same profile; on success a separate VS Code window with this extension
      is open on the folder, its CDP port was chosen by VS Code (`--remote-debugging-port=0`) and read from
      `DevToolsActivePort`, and the result is the running status.
- [ ] The child environment has no `VSCODE_*` / `ELECTRON_RUN_AS_NODE` and has the per-launch token env
      var; the user's window is never attached by CDP and is unaffected.
- [ ] Readiness requires the workbench DOM and the extension-host inspector; a timeout or an early exit
      kills the child and reports what was missing / the log tail.
- [ ] `testInstance.stop()` (confirmed) kills the whole process tree, leaves no process and no open port,
      is idempotent, and forgets the token; deactivation / window reload does the same synchronously.
- [ ] An unrequested exit shows as `exited` / `crashed` in `status` with the exit code.
- [ ] `src/vision/cdpClient.ts` is generic (no VS Code or launcher knowledge), unit-tested with a fake
      socket (timeouts, errors, close, events, flat sessions), and also works against the real browser in
      the integration test.
- [ ] `src/vision/` has no `vscode` import; the node file has none; `extension.ts` only wires.
- [ ] Unit tests for the CDP client, targets parsing, profile/lock, launcher (args, env, token,
      readiness, kill, crash, dispose), node and tree; the opt-in integration test launches and stops a
      real instance; `npm run typecheck`, `npm run lint`, `npm test` pass; the temp
      process checks leave no stray VS Code process.
- [ ] The task document's measurements still hold on the implementation machine (re-run the two probes:
      port file, DOM readiness) before the task is marked implemented.
