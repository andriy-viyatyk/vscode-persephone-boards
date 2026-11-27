---
id: US-014
kind: task
title: "`execute` bridge feature"
status: done
epic: EPIC-003
priority: high
dependsOn: [US-012, US-013]
created: 2026-11-27
updated: 2026-11-27
tags: [bridge, execute, security]
completed: 2026-11-27
---

# US-014: `execute` bridge feature

**Epic:** [EPIC-003](../../epics/EPIC-003.md) (its Decisions section is binding, "Execute" in particular)
**Depends on:** [US-012](../US-012-permission-grants/README.md) (`requires: 'execute'`, `MethodContext.grant`, `boardFeatures`),
[US-013](../US-013-fs-bridge/README.md) (board-path grammar `src/fs/boardPaths.ts`, `PathGuard`, roots provider, `onPageStart` seam, error codes)
**Blocks:** US-016 (the dev-tool sample board runs a script through this API)

## Goal

`boardApi.execute`: a board that was granted `execute` can

- run a **program** with arguments (`shell: false`; a command line through the platform shell only when the call says `shell: true`),
- run a **Node script** with VS Code's own runtime (no installed Node needed),
- get **streamed** stdout/stderr, **cancel** a run, hit a **timeout** (default 5 min) and an **output cap** (4 MiB per stream),
- and never leave a process behind: all of a board's processes die when its panel closes, when its page reloads, and when the extension deactivates.

Every call runs in the extension host behind the board's grant (`requires: 'execute'`). The working folder
and script paths are checked with the US-013 path grammar and `PathGuard`, so they stay inside the workspace or the board's
own folder, symbolic links included. Everything that runs is logged to the "Persephone Boards" output channel with the board name.

Out of scope (epic): interactive stdin after start, pseudo-terminals, VS Code tasks / terminals / debug sessions, detached
background processes that outlive the panel, binary output, the dev-tool sample board (US-016).

## Background (verified findings)

### What exists in this repo (US-012 landed, US-013 mostly landed; read in the working tree)

- `src/bridge/bridgeMethods.ts`: `BridgeMethod { name, requires?: PermissionNeed, handler(ctx) }`; `MethodContext { entry, params, services, grant }`.
  `PermissionNeed` already contains `'execute'`, and `EffectiveGrant.features()` already returns `'execute'` when the effective request has it
  (`src/permissions/effectiveGrant.ts`); `boardFeatures()` filters by `isBoardFeature`, so **the feature appears the moment `'execute'` is
  added to `BOARD_FEATURES`** (this task).
- `src/board/boardPermissions.ts` `describeRequest`: the `execute` line already reads "Run programs and scripts on this computer, including shell commands", so the trust prompt wording is **already done** and this task does not touch it.
  The grant key hash includes `exec` (`canonicalRequestKey`).
- `src/bridge/boardBridge.ts`: `dispatch` runs the `requires` check against the live grant on every call; the 6th constructor argument is the
  `BoardBridgeHooks { onPageStart? }` object that US-013 added (called synchronously on `hello`). It is a **single callback**, so US-014 composes
  with US-013's in `src/host/boardBridgeAttach.ts` (the file already builds `hooks = { onPageStart: () => boardFs?.dropWatches() }`).
- `src/host/boardBridgeAttach.ts` (US-013 state): per panel, lazy resources (`ensureFs()`), `AttachOptions { documentDebounceMs, extraMethods, fsRoots, fsWatchDebounceMs }`,
  `roots = options.fsRoots ?? createWorkspaceRootsProvider()`. US-014 follows the same shape: `ensureExecute()` creates the per-panel session on the first `execute.*` call, so boards without the feature allocate nothing.
- `src/fs/boardPaths.ts` `anchorBoardPath(input, {platform, scope, boardRoot, workspaceRoots})`: relative paths only for `scope: 'board' | 'workspace'`; one workspace folder = relative to it; several = first segment must be the folder name
  (else `invalid-params` with the names); none = `not-found` "no workspace folder is open"; absolute needs `full` (else `permission-denied`); `""`/`"."` in multi-root is `invalid-params` (no guessing). `PathGuard.resolve(input, {scope, mode})` adds the `realpath` containment (symlinks, dangling links, non-`file:` roots refused) and returns `fsPath`, the **checked real path** all I/O must use.
  `FsRootsProvider { boardRoot(entry), workspaceRoots() }` is the roots seam tests inject (`.vscode-test.mjs` opens no workspace in the `main` launch).
- `src/fs/fsErrors.ts` `mapFsError` (errno `code` -> `not-found | wrong-type | io-error`, fixed messages, original logged at warn): reused for the cwd / script `stat`.
- `src/bridge/protocol.ts`: `BRIDGE_API_VERSION = '0.3.0'` (US-013), `BOARD_FEATURES = ['state','theme','document','fs']`, error codes incl. `not-found | wrong-type | not-text | io-error`.
  Wire types live in `protocol.ts` because `src/webview/tsconfig.json` includes only `../bridge/protocol.ts` and `../bridge/jsonLimits.ts`.
- `src/webview/bridgeClient.ts`: `request` has a 30 s timeout, `onEvent(name, cb)` returns the unsubscribe. `src/webview/bootstrap.ts` sends `hello` once per page load.
- `BridgeLog` is `{info, warn}`; `src/extension.ts` passes the `LogOutputChannel` (`createOutputChannel('Persephone Boards', {log:true})`), which also has `debug`.
- `RETAIN_CONTEXT_WHEN_HIDDEN = true` (`src/host/boardLoader.ts`): a hidden board page keeps running and receives events, so a hidden board's runs keep streaming (bounded by the caps).

### Verified by running real processes inside the VS Code 1.101 extension host (probe extension, `.vscode-test/vscode-win32-x64-archive-1.101.0/Code.exe`, 2026-11-27)

| Fact | Result | Consequence |
|---|---|---|
| `process.execPath` in the host | `...\Code.exe` (the **Electron** binary); `process.versions` = Node 22.15.1, Electron 35.5.1 | Node scripts run with `process.execPath` |
| `process.env.ELECTRON_RUN_AS_NODE` in the host | already `1` (inherited); also `VSCODE_PID`, `VSCODE_CWD`, `VSCODE_IPC_HOOK`, `VSCODE_ESM_ENTRYPOINT`, `VSCODE_NLS_CONFIG`, `VSCODE_HANDLES_UNCAUGHT_ERRORS`, `VSCODE_CRASH_REPORTER_PROCESS_TYPE` | children inherit them unless we strip them (see Env) |
| spawn `execPath -e ...` **with** `ELECTRON_RUN_AS_NODE=1` | runs as Node 22.15.1 (`process.versions.electron` present), exit 0 | works, no Node install needed |
| spawn `execPath` **without** the variable | **starts a second full VS Code** (stderr "Error mutex already exists", the probe had to kill it) | the variable must be forced for Node runs and can never be left to the caller; a unit test pins it |
| spawn a `.cmd` file, `shell: false` | throws `EINVAL` synchronously (the CVE-2024-27980 hardening; Node docs "Spawning .bat and .cmd files on Windows" say they need `shell` or `cmd.exe`) | map to a clear `invalid-params`; pre-check by extension on win32 |
| spawn `npm` (no extension), `shell: false` | `ENOENT` (npm is `npm.cmd`); `git` and `node` resolve (`.exe`) | libuv resolves `.exe`/`.com` only, not `PATHEXT`; ENOENT message hints at `shell: true` on Windows |
| spawn `.cmd`, `shell: true` | works (`ComSpec` = `C:\WINDOWS\system32\cmd.exe` is in the host env) | |
| `shell: true` with `args: ['a b','c&d']` | args are **concatenated unquoted**: `c&d` ran a second command (cmd: "'d' is not recognized"). Node docs: DEP0190 "Passing args to `execFile`/`spawn` with `shell: true`" is deprecated | **shell mode takes one command-line string and no args array** |
| `child.kill()` on `cmd.exe /c ping ...` | `ping.exe` **keeps running** (orphan) | process-tree kill needed on Windows |
| `taskkill /pid N /T /F` (absolute `System32\taskkill.exe`) | exit 0, "child process of PID ... has been terminated" for the whole tree; the killed child's `close` reports `code 1, signal null` | tree kill works; a killed run's `exitCode` is meaningless, `cancelled` / `timedOut` carry the truth |
| bare-name lookup with a look-alike exe in the child's `cwd` (`whoami.exe` copied from `hostname.exe` into `cwd`) | the real `whoami` ran, with `shell: false` and `shell: true` (host Node 22.15.1 and Node 24) | no cwd hijack of bare commands; kept as a win32 regression test because a cloned workspace is untrusted input |
| `cmd.exe` output code page | `chcp` = 437, not UTF-8 | shell output of non-ASCII text on Windows is OEM-encoded (Concerns 8) |
| `powershell.exe -NoProfile -Command ...` with `shell: false` | works | PowerShell is a normal program, no special shell option |

Not verified here (no macOS/Linux machine): `process.execPath` + `ELECTRON_RUN_AS_NODE` in a Linux/macOS or remote (server) extension host (on macOS VS Code's host is a helper binary; the variable is documented Electron behaviour, but check on a real machine); process-group kill on POSIX is taken from the Node docs
(`options.detached`: "On non-Windows platforms ... the child process will be made the leader of a new process group and session") and `process.kill(-pid, signal)`.

### Node `child_process` facts used (https://nodejs.org/api/child_process.html, v22)

- `spawn` emits `'spawn'` once the process exists and `'error'` when it could not start or could not be killed; `'exit'` fires when the process ends, `'close'` after its stdio streams are closed (a grandchild holding the pipe delays `close`).
- `windowsHide: true` hides the console window on Windows (default false). `detached: true` on Windows gives the child its own console window and is **not** used there; on POSIX it makes a new process group (used for tree kill).
- `shell: true` uses `process.env.ComSpec` on Windows and `/bin/sh` on Unix; `windowsVerbatimArguments` is set automatically for cmd.
- A write to `child.stdin` after the child exited can raise an `'error'` (EPIPE) event on the stream; with no listener that is an uncaught exception in the extension host, so a listener is mandatory (the probe wrote 1 MiB after exit and saw no event, so the listener is protection, not a tested path).
- `timeout` / `signal` options only `kill()` the direct child (no tree), so the timeout is our own timer.

## Design

### The wire API (`src/bridge/protocol.ts`; JSDoc there is the reference)

```ts
export interface BoardExecute {
  /** What this board can do here: platform, workspace shape, defaults and caps. */
  info(): Promise<BoardExecuteInfo>;
  /** Run a program. `shell: false` (default): `args` are passed as they are, no quoting. `shell: true`: `command` is a whole command line for the platform shell and `args` must be omitted. */
  run(command: string, args?: readonly string[], options?: BoardExecuteOptions): BoardExecuteRun;
  /** Run a Node script with VS Code's own Node (Electron as Node). `script` is a board path inside the workspace or the board folder. */
  runNode(script: string, args?: readonly string[], options?: BoardExecuteOptions): BoardExecuteRun;
}
export interface BoardExecuteOptions {
  /** Where board paths (`cwd`, a relative `command`, `script`) start. Default "workspace". */
  root?: 'workspace' | 'board';
  /** Board path of the working folder inside `root`. Default: the workspace folder (single-root) or the board folder. */
  cwd?: string;
  /** Extra environment variables on top of the inherited ones (strings only). */
  env?: Record<string, string>;
  /** Written to stdin once, then stdin is closed. Without it stdin is closed at once. Max 1 MiB. */
  input?: string;
  /** Default 300000 (5 min), max 86400000. */
  timeoutMs?: number;
  /** Only for `run`. Default false. */
  shell?: boolean;
  /** Called with output as it arrives (batched, order kept between the two streams). */
  onOutput?: (chunk: { stream: 'stdout' | 'stderr'; text: string }) => void;
  /** Also collect the text into the result (`stdout`, `stderr`; capped like the stream). Default false. */
  collect?: boolean;
}
export interface BoardExecuteRun {
  readonly id: string;
  /** Resolves when the run ended, whatever the exit code. Rejects (BoardBridgeError) when the host refused or could not start it. */
  readonly done: Promise<BoardExecuteResult>;
  /** Idempotent; resolves when the host has taken the request. `done` then reports `cancelled: true`. */
  cancel(): Promise<void>;
}
export interface BoardExecuteResult {
  /** null when the process was killed (cancel, timeout) or ended by a signal. On Windows a killed process reports 1: look at `cancelled` / `timedOut` first. */
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  /** Output beyond 4 MiB of that stream was dropped (the process keeps running). */
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
  /** Present with `collect: true`. */
  stdout?: string;
  stderr?: string;
}
export interface BoardExecuteInfo {
  platform: 'win32' | 'darwin' | 'linux' | string;
  /** Shell used by `shell: true` (`cmd.exe` | `/bin/sh`). */
  shell: string;
  /** A workspace folder is open (`root: "workspace"` needs one). */
  hasWorkspace: boolean;
  multiRoot: boolean;
  folders: string[];
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  maxOutputBytes: number;
  maxConcurrent: number;
}
```

`BoardApi.execute?: BoardExecute`, present iff `has("execute")`. `BRIDGE_API_VERSION` stays **`0.3.0`** (the epic versions EPIC-003 as a whole; nothing was released between US-013 and US-014); `'execute'` joins `BOARD_FEATURES`; error codes unchanged (all needed codes exist after US-013).

**Why this shape (decisions):**

- **`run(command, args, options)` returning a handle synchronously** (not `Promise<handle>`, not a bare callback form). A board needs three things from one call: the end result, a way to stop it, and the stream. A synchronous handle with `done` and `cancel()` is the shape `child_process` boards already know and works with `await`. The run **id is allocated in the webview** (`"r1"`, `"r2"`, ...), so the output/exit listener exists before the request goes out and `cancel()` can be sent right after `run()` without waiting for the host (the host registers the id before its first `await`, see Cancel). Rejected: a host-allocated id (events can race the response, `cancel` needs to wait), and one global `onOutput` event stream (every board would need its own demultiplexer).
- **`done` resolves for every exit** (non-zero, signal, killed) and rejects only when the call itself failed (`permission-denied`, `invalid-params`, `not-found` for a missing program, `limit-exceeded`, `io-error`). A non-zero exit is a normal result a build board shows, not an error.
- **`runNode` is separate from `run`** so that the Node binary and its env flag are never expressed by the board (a board cannot write `process.execPath`, and cannot forget the variable, see Env). Both wire into one host method family (`execute.run` with `kind: 'program' | 'node'`).
- **`shell: true` means "command line for the platform shell, no args".** Verified above: args are concatenated unquoted, `c&d` becomes a second command, and DEP0190 deprecates it. A single string states the truth (the board owns its quoting) and a board cannot believe `args` are escaped. The shell is `ComSpec` on Windows (cmd.exe, Node's default), `/bin/sh` elsewhere; no `shell: "<path>"` string (YAGNI; `run('powershell.exe', ['-NoProfile', '-Command', ...])` is a normal program run, verified). `info().shell` and `info().platform` let a board pick its syntax.
- **stdin: `input` string once**, then the pipe is closed. No interactive stdin: it would need a write/close protocol and a back-pressure story for no current board.
- **Encoding: UTF-8 only**, streaming `TextDecoder('utf-8')` per stream (a multi-byte character split across two chunks decodes correctly; invalid bytes become U+FFFD, no failure). Binary output is out of scope. Windows `cmd.exe` builtins write the OEM code page (437 here), see Concerns 8.
- **Output events** `execute.output` `{ id, stream, text }` and `execute.exit` `{ id, result }` (constants `EXECUTE_OUTPUT_EVENT`, `EXECUTE_EXIT_EVENT`). Chunks are coalesced (25 ms, flushed at 64 KiB or when the stream switches so the interleaving of stdout and stderr is kept) by a pure `OutputBatcher`. `execute.exit` is sent **after** the last output flush, and only after the child's `close` (or 500 ms after `exit` when a grandchild holds the pipes open; the pipes are then destroyed).
- **`collect: true` is webview-side only** (the wrapper appends the `onOutput` text and puts `stdout`/`stderr` on the result). No host memory, no extra protocol; the 4 MiB host cap already bounds it. Without it the board decides what to keep.

### Wire methods (shared table shape; `src/bridge/executeMethods.ts`)

| Method | `requires` | Params -> result |
|---|---|---|
| `execute.info` | `execute` | `{}` -> `BoardExecuteInfo` |
| `execute.run` | `execute` | `{ id, kind: 'program' \| 'node', command?, script?, args?, shell?, root?, cwd?, env?, input?, timeoutMs? }` -> `{ pid: number or null }` after the process **spawned** (`null` when cancelled before it could spawn), or rejects |
| `execute.cancel` | none | `{ id }` -> `{ cancelled: boolean }` (idempotent; unknown id -> false) |

`execute.cancel` has no `requires` on purpose: cancelling is cleanup of the board's **own** runs (the session only knows this panel's ids), so it must keep working after a grant was revoked, when the run is exactly what must stop. Everything that starts something requires the live grant.

### Where paths start: `root`, `cwd`, `script`, relative `command` (reuse of the US-013 grammar)

`execute` has its **own two roots, independent of the board's `fs` scope** (a board may hold `execute` and `fileSystem: false`, or a global board with `fileSystem: "workspace"` that still wants to run its own bundled script):

- `root: "workspace"` (default): the US-013 workspace grammar (`anchorBoardPath` with `scope: 'workspace'`): one folder = relative to it; several = first segment is the folder name; none open = `not-found`.
- `root: "board"`: relative to the board's own folder (`entry.folder`).

`cwd`, `script` and a relative `command` are all board paths **under that `root`** (not relative to each other). Absolute paths for `cwd` and `script` are `permission-denied` (the epic: "cwd must be inside the workspace or the board folder", even when the board's `fs` scope is `full`). Each goes through `PathGuard.resolve(input, { scope: root, mode: 'read' })`, so `..` escapes, absolute paths, symbolic links and junctions out of the root, dangling links and non-`file:` roots are refused by the same code that guards `fs`, and the **returned real path is what Node receives** (a link swapped after the check remains the documented US-013 check-to-use window).

- **Default `cwd`** (omitted): `root: "board"` -> the board folder. `root: "workspace"` -> the workspace folder when exactly one is open; **no folder: `not-found`** ("no workspace folder is open: use root: \"board\""); **several folders: `invalid-params`** with the folder names (US-013's no-guessing rule; running a command in the wrong repository is worse than an error). A board that works in both shapes reads `info().folders` / `multiRoot`.
- `cwd` must be an existing **directory** (`stat`: missing `not-found`, a file `wrong-type`); the check runs before spawn so the user does not get Node's `ENOENT` (which is ambiguous between "no such program" and "no such cwd").
- **`script` (runNode)** must be an existing **file** under `root` (same guard); the real path is passed to Node as the first argument. A script outside both roots is not expressible with `runNode`; use `run('node', [absolute path])` (a normal program, same trust level). This containment is **contract hygiene, not a security boundary**: a board holding `execute` can already run any program (Concerns 2).
- **`command` (run, `shell: false`)** has three forms, decided by pure `classifyCommand`:
  1. **Bare name** (no `/`, `\`, `:`, no control characters, <= 256): left to the OS `PATH` lookup. Windows resolves only `.exe`/`.com` (verified), and the lookup does not pick files from `cwd` (verified).
  2. **Absolute path** (`/usr/bin/git`, `C:/Program Files/x/y.exe`; forward slashes only, like every board path): used as given (the trust level already includes any program).
  3. **Relative path** (contains a separator, e.g. `scripts/build.sh`, `node_modules/.bin/tsc`): a board path under `root`, `PathGuard`-checked, must be an existing file; the real path is spawned.
  Windows `.cmd` / `.bat` (by extension, checked on the resolved name) with `shell: false` is `invalid-params`: "scripts (.cmd/.bat) cannot run without a shell; pass shell: true". An `ENOENT` for a bare name on win32 gets the extra hint "on Windows, programs such as npm are .cmd files: use shell: true". With `shell: true` none of this classification applies: the line goes to the shell, which finds programs itself (cmd.exe also finds `.cmd`/`.bat` by `PATHEXT`).

### Environment (pure `src/execute/childEnv.ts`)

`buildChildEnv(base, overrides, { kind, platform })`:

1. Start from the extension host's `process.env` (what a VS Code terminal does; a clean-env option is YAGNI).
2. **Drop inherited internals**: every name starting with `VSCODE_` or `ELECTRON_` (case-insensitive on Windows). This removes the inherited `ELECTRON_RUN_AS_NODE=1` (verified present), which would turn any **Electron-based program** the board runs (VS Code's `code`, other Electron apps) into a bare Node, and removes `VSCODE_IPC_HOOK`, `VSCODE_PID`, ... which belong to the host. Terminals strip the same family for the same reason.
3. Apply board `env` overrides: names must match `^[A-Za-z_][A-Za-z0-9_]{0,127}$`; values strings <= 8 KiB without NUL; <= 64 entries; **names starting with `VSCODE_`, `ELECTRON_` and `NODE_OPTIONS` are refused** (`invalid-params`). Windows names are case-insensitive, so an override of `path` replaces the inherited `Path` instead of creating a second variable (one pure helper, unit-tested with `platform: 'win32'` on any OS). This list is a foot-gun guard (it keeps the host-internal family out and keeps the runtime flag ours), **not a boundary**: a board with `execute` can run a program that sets anything.
4. `kind: 'node'`: set `ELECTRON_RUN_AS_NODE=1` **last** and unconditionally. A test pins it (without it `process.execPath` launches another VS Code window, verified).

Inherited secrets (`GITHUB_TOKEN` in the host env, ...) reach the child, as they do for any VS Code terminal; the grant prompt is the control (Concerns 6).

### Processes, caps and lifetime (`src/execute/`)

- **`ProcessRegistry`** (one per extension, created in `extension.ts`): every live run of every panel; global cap `MAX_RUNS_TOTAL = 32`; `killAll({ sync })`.
- **`ExecuteSession`** (one per panel, created lazily on the first `execute.*` call): its runs, per-panel cap `MAX_RUNS_PER_PANEL = 8` (`limit-exceeded`, "too many running processes (8)"), id uniqueness (duplicate live id = `invalid-params`), `cancel(id)`, `killAll()`, `dispose()`.
- **`ProcessRunner`** (one per run; imports `node:child_process` only, no `vscode`, spawn function injectable): spawn, stdin, the two stream captures, timeout timer, kill, exit result. `windowsHide: true`; `detached: true` on non-Windows only; `stdio: ['pipe','pipe','pipe']`; `cwd` the checked real path; `env` from `buildChildEnv`.
  - **stdin**: write `input` (or nothing) then `end()`; an `'error'` listener on `child.stdin` swallows EPIPE (child exited without reading). Same for `stdout`/`stderr` stream errors (logged at debug).
  - **Start result**: the host answers `execute.run` on `'spawn'`, or maps the spawn `'error'` (`ENOENT` -> `not-found` "program not found", `EACCES`/`EPERM` -> `io-error`, `EINVAL` -> `invalid-params`, `E2BIG`/`ENAMETOOLONG` -> `invalid-params` "command line too long", `EMFILE`/`EAGAIN` -> `limit-exceeded`, other `code` -> `io-error`; fixed messages that never embed an absolute path; the Node message goes to the log at `warn`). Pure `mapSpawnError`.
  - **Output cap**: per stream, count raw bytes; the chunk that crosses 4 MiB is cut at the byte limit (the streaming decoder holds a half character), later chunks are counted and dropped, `...Truncated` set, and the pipe keeps being **read** (the child must not block on a full pipe). The process is **not** killed for exceeding the cap (a chatty but useful long run stays useful; the timeout still ends it). Pure `StreamCapture`.
  - **Timeout**: our own timer (the Node `timeout` option kills only the direct child). Default 300 000 ms, max 86 400 000; `timeoutMs` must be a positive integer (no "infinite": a board that wants a server uses a long explicit value). On expiry: `timedOut = true`, tree kill.
  - **Tree kill** (pure `planKill(pid, platform, phase)`): Windows: `taskkill.exe /pid <pid> /T /F` by absolute path (`%SystemRoot%\System32`, fallback `C:\Windows\System32`; no PATH lookup, `windowsHide`), falling back to `child.kill()` if taskkill fails to start. POSIX: `process.kill(-pid, 'SIGTERM')` (the group the `detached` spawn created), then after `KILL_GRACE_MS = 3000` `process.kill(-pid, 'SIGKILL')` if the run has not ended. Only while the run is live (`exitCode`/`signalCode` still null, tracked by our own flag set in the `'exit'` handler) so a reused pid is never signalled. `ESRCH` is ignored.
  - **Result**: built once from `'close'`; `durationMs` from a monotonic clock; `exitCode`/`signal` from Node; flags as above. The result is posted as `execute.exit`.
- **Cancel**: `session.cancel(id)` sets `cancelled`, kills the tree and returns true; a `cancel` after the run ended is false. The run id is registered **synchronously at the start of `execute.run`** (before the first `await` of the cwd / script resolution), in state `starting`, so a `cancel` that arrives while paths are still being resolved flags the run and it never spawns. **A run cancelled before spawn is a normal outcome, not an error**: `execute.run` answers `{ pid: null }` and the run ends with `execute.exit` `{ exitCode: null, cancelled: true }`, so `done` always resolves for an accepted run.
- **Lifetime** (all of these call `killAll`):
  - panel disposed (the bridge's disposable: `attach` returns it together with the session's);
  - **page start**: `onPageStart` (a `hello`) kills every run of the panel: a new page has no handles, and an editor/tab reload would otherwise leave processes the board can no longer cancel. Composed with US-013's hook in `boardBridgeAttach.ts` (`onPageStart: () => { boardFs?.dropWatches(); execute?.killAll('page reload'); }`);
  - grant revoked: a **backstop** only (Reset also reloads the panel, which is a `hello`): the session checks `isAllowed()` (`grant.allows('execute')`) on every output flush and kills if false;
  - extension deactivation: `ProcessRegistry.killAll({ sync: true })` from the registry's `dispose` (in `context.subscriptions`); on Windows the sync path uses `spawnSync(taskkill, ..., { timeout: 5000 })` so the host does not exit before the kill command ran. A hard crash of the extension host leaves orphans (no Job Object is reachable from Node); stated in Concerns 5.
- **Panel with `retainContextWhenHidden`**: events keep flowing to a hidden board (bounded by 8 MiB per run).

### Logging and secrets (`src/execute/commandLog.ts`, pure)

All through the `Persephone Boards` `LogOutputChannel`, always prefixed with the board name and run id:

- `info`: `[Board Name] execute #r3 start (node script): <program> <args> cwd=<board path>` and `... exit #r3: code=0 signal=- 1243 ms stdout=812 B stderr=0 B [timed out] [cancelled] [stdout truncated]`; refused calls at `warn` with the denial reason.
- **The command line is logged, redacted and shortened**: auditability is the point (the user must be able to see what a board ran), but arguments can carry secrets (`--token abc`, `Authorization: Bearer ...`, `https://user:pass@host`). `redactCommandLine(args)`: a value is replaced with `***` when the preceding flag or the `name=` prefix matches `/(token|password|passwd|secret|api[-_]?key|auth|credential)/i`, when the argument matches `/^Bearer\s+\S+/i`, or when it contains `://user:pass@`; each argument is cut at 200 characters and the whole line at 1000 with an ellipsis. It is a heuristic and **says so in the code comment**: it cannot catch a secret in an arbitrary argument position. **Never logged**: `env` values (only the **names** of overrides), `input` content (only its byte count), the board's other params.
- Output is logged at **`debug`** (visible after "Developer: Set Log Level... > Persephone Boards > Debug"): line-split, `[Board Name] #r3 out| ...` / `err|`, at most 64 KiB per run, then one `output log truncated` line. The epic says output is logged; debug level keeps the default channel readable and keeps tool output (which may contain secrets) out of a log a user might paste into a bug report. See Concerns 3.
- `BridgeLog` gains an **optional** `debug?(message: string): void` (the real `LogOutputChannel` has it; fakes without it stay valid, so none of the 8 test fakes of `{info, warn}` change).

### Webview (`src/webview/boardApi.ts`)

`createExecute(client)`: allocates ids, keeps `Map<id, RunState>` and registers **one** `client.onEvent` demultiplexer per event name (lazily on the first run), validates payload shapes and ignores malformed or unknown-id events, `collect` accumulation, `done` settles on `execute.exit` or rejects on the `run` request's rejection (a rejected start removes the id), `cancel()` sends `execute.cancel` (errors ignored), result objects and the `execute` object frozen. If the page unloads nothing needs sending (the host kills on the next `hello` or on dispose). `createBoardApi` adds `execute` only when `features.includes('execute')`.

## Implementation plan

Order: protocol, pure modules (with tests), the runner, session and registry, bridge methods, attach and wiring, webview, integration tests, docs. **Implement only after US-013 is finished** (another agent is completing it). Before starting, re-read `PathGuard`, `anchorBoardPath`, the roots provider (`FsRootsProvider`) and the `onPageStart` composition in `boardBridgeAttach.ts` in the final US-013 code, and note any difference from this document in Notes; where they differ, follow the code.

### 1. Protocol (`src/bridge/protocol.ts`)
- [x] `BRIDGE_API_VERSION` stays `'0.3.0'` (no bump); `'execute'` appended to `BOARD_FEATURES`; `EXECUTE_OUTPUT_EVENT = 'execute.output'`, `EXECUTE_EXIT_EVENT = 'execute.exit'`.
- [x] Types `BoardExecute`, `BoardExecuteOptions`, `BoardExecuteRun`, `BoardExecuteResult`, `BoardExecuteInfo`, `BoardExecuteOutputChunk`; `BoardApi.execute?`. JSDoc carries the semantics above (this file is the API reference).

### 2. Pure modules (`src/execute/`, no `vscode` import)
- [x] `src/execute/executeLimits.ts`: `DEFAULT_TIMEOUT_MS = 300_000`, `MAX_TIMEOUT_MS = 86_400_000`, `MAX_OUTPUT_BYTES = 4 MiB`, `MAX_RUNS_PER_PANEL = 8`, `MAX_RUNS_TOTAL = 32`, `MAX_ARGS = 256`, `MAX_ARG_LENGTH = 8192`, `MAX_COMMAND_LINE_CHARS = 30_000` (Windows limit is 32 767 characters), `MAX_INPUT_BYTES = 1 MiB`, `MAX_ENV_ENTRIES = 64`, `MAX_ENV_VALUE_LENGTH = 8192`, `OUTPUT_FLUSH_MS = 25`, `MAX_BATCH_BYTES = 64 KiB`, `KILL_GRACE_MS = 3000`, `STREAM_CLOSE_GRACE_MS = 500`, `LOG_OUTPUT_BYTES = 64 KiB`.
- [x] `src/execute/executeRequest.ts`: `parseRunRequest(params, { platform })` -> validated `RunRequest` (id `^[A-Za-z0-9_.-]{1,64}$`; `kind`; `command` xor `script`; `args` array of strings <= caps, no NUL; `shell` boolean only with `kind: 'program'`, with `shell: true` non-empty `command` and **`args` must be absent or empty**; `root`; `cwd` string; `env` via `childEnv`; `input` string <= cap in UTF-8 bytes and well-formed; `timeoutMs` positive integer <= max; total command-line length), `classifyCommand(command)` (`bare | absolute | relative`, backslash rejected like every board path), `isWindowsScript(name)`.
- [x] `src/execute/childEnv.ts`: `buildChildEnv`, `validateEnvOverrides`, blocked-prefix rules, case-insensitive Windows merge.
- [x] `src/execute/streamCapture.ts`: `StreamCapture` (byte cap, streaming UTF-8 decode, `truncated`, `bytes`) and `OutputBatcher` (coalesce, size and stream-switch flush, injectable timer, `flush()`, `dispose()`).
- [x] `src/execute/killPlan.ts`: `planKill(pid, platform, systemRoot, phase) -> { kind: 'taskkill', file, args } | { kind: 'signal', target: number, signal }`, `taskkillPath(env)`.
- [x] `src/execute/spawnErrors.ts`: `mapSpawnError(error, { platform, shell, command })` -> `BridgeFailure` with fixed messages and the win32 hints.
- [x] `src/execute/commandLog.ts`: `describeRun(...)`, `redactCommandLine`, `formatExit`, `LineLogger` (line-splitting with the byte cap).

### 3. Runner, session, registry (`src/execute/`, `node:child_process` only)
- [x] `src/execute/processRunner.ts`: `ProcessRunner` as designed (injectable `spawn`, clock, timers; stdin and stream error listeners; `'spawn'`/`'error'` start result; close grace; timeout; cancel; tree kill with an injectable killer; result).
- [x] `src/execute/executeSession.ts`: per-panel session (`start(request, resolved)`, `cancel`, `killAll(reason)`, `dispose`, caps, early id registration in state `starting`, `isAllowed` backstop on flush, event posting through a `post(event, data)` callback, logging).
- [x] `src/execute/processRegistry.ts`: global cap, `track/untrack`, `killAll({ sync })`, `dispose`.
- [x] `src/execute/executePaths.ts`: `resolveRunPaths(request, { guard, roots, entry, platform, stat })` -> `{ cwd, program | script }` (anchor via `anchorBoardPath`-backed `PathGuard.resolve` with `scope: request.root`; `stat` for cwd directory / script file / relative command file; `mapFsError` for missing/wrong type; the default-cwd rules; absolute `cwd` / `script` refused). Takes the guard as a parameter, so it is unit-tested with the fake probe pattern of `pathGuard.test.ts`.

### 4. Bridge layer (`src/bridge/`)
- [x] `src/bridge/executeMethods.ts`: `BoardExecutePort { info(), run(request, grant-derived isAllowed), cancel(id) }` and `createExecuteMethods(port): BridgeMethod[]` (`execute.info`, `execute.run` with `requires: 'execute'`, `execute.cancel` without `requires`). Param parsing is `parseRunRequest`; the handler returns the port's result.
- [x] `src/bridge/boardBridge.ts`: add `debug?` to `BridgeLog`. Nothing else (the `onPageStart` hook exists).

### 5. Host wiring (`src/host/boardBridgeAttach.ts`, `src/extension.ts`)
- [x] `boardBridgeAttach.ts`: `ensureExecute()` creates the panel's `ExecuteSession` on first use (roots from the same `roots` provider, `PathGuard` over `node:fs/promises`, `isAllowed: () => services.permissions.effective(entry).allows('execute')`, `post: bridge.post`, `registry`); append `createExecuteMethods(executePort)` to `baseMethods`; extend the `hooks.onPageStart` to also `execute?.killAll('page reload')`; dispose the session in the returned disposable. `AttachOptions` gains `processes?: ProcessRegistry` (default: a private registry, so unit tests need no wiring) and `execute?: { spawn?, platform? }` test seam for fake spawn / platform where a test needs it. `extension.ts` passes only `processes`.
- [x] `src/extension.ts`: create the `ProcessRegistry`, pass it through `attachBoardBridge(..., { processes })`, push it to `context.subscriptions` (its `dispose` kills synchronously).

### 6. Webview (`src/webview/boardApi.ts`)
- [x] `createExecute(client)` and `createBoardApi` wiring as designed. Check `npm run typecheck` (types stay in `protocol.ts`, so `src/webview/tsconfig.json` needs nothing).

### 7. Version literals and follow-ups
- [x] **No version literals change** (`BRIDGE_API_VERSION` stays `0.3.0`). The only follow-up: the US-012 integration check that `has('execute')` stays false (it asserted "feature name not registered yet") now expects **true** for a granted board; the `perm` fixture's test-only `extraMethods` method stays valid.

### 8. Tests

**Pure unit tests** (the modules import no `vscode`; mocha runs them in the test host like all tests here):
- [x] `src/test/execute/executeRequest.test.ts`: every validation row (bad id, both/neither of `command`/`script`, `args` not strings / too many / NUL, `shell: true` with args -> `invalid-params`, `shell` with `runNode`, `timeoutMs` 0 / negative / fractional / over max, `input` over cap and lone surrogate, env rules); `classifyCommand` for bare, absolute POSIX/drive/UNC, relative, backslash rejected, `a:b`, empty; `isWindowsScript` (`.cmd`, `.BAT`, `.exe`, no extension); command-line length cap.
- [x] `src/test/execute/childEnv.test.ts`: `VSCODE_*` and `ELECTRON_*` dropped from the base (including the inherited `ELECTRON_RUN_AS_NODE`); `kind: 'node'` sets `ELECTRON_RUN_AS_NODE=1` **even if the base had `0` or an override tried to set it**; `kind: 'program'` never has it; override of blocked names refused; overrides applied; Windows case-insensitive merge (`path` replaces `Path`) tested with `platform: 'win32'` on any OS; limits.
- [x] `src/test/execute/streamCapture.test.ts`: decode a 3-byte and a 4-byte character split across chunks; invalid bytes -> U+FFFD; cap exactly at the limit, cut mid-character, `truncated` and later chunks dropped but counted; BOM at the start stripped once; `OutputBatcher`: coalescing with a fake timer, 64 KiB flush, stream switch flushes in order, `flush()` empties, disposed posts nothing.
- [x] `src/test/execute/killPlan.test.ts`: win32 -> `taskkill` absolute path with `/pid N /T /F` (`SystemRoot` set, unset fallback, never a bare `taskkill`); linux/darwin -> negative pid group, SIGTERM then SIGKILL; pid <= 1 refused (a bug guard: never `kill(-0)`, `kill(-1)`).
- [x] `src/test/execute/spawnErrors.test.ts`: each errno row; messages never contain the command's absolute path; win32 `ENOENT` for a bare name carries the `shell: true` hint, POSIX does not.
- [x] `src/test/execute/commandLog.test.ts`: `redactCommandLine` (`--token abc`, `--token=abc`, `password=x`, `Bearer abc`, `https://u:p@h`, a non-secret flag untouched, 200/1000 cuts); the `LineLogger` cap; env values and input never appear in the described line.
- [x] `src/test/execute/executePaths.test.ts` (fake probe and roots): default cwd for board / single / multi / none; absolute `cwd` and `script` refused; `..` escape; link out refused; cwd that is a file -> `wrong-type`; missing -> `not-found`; script file required; relative command resolved under root, bare and absolute untouched; multi-root needs the folder prefix.
- [x] `src/test/execute/processRunner.test.ts` (real processes through `process.execPath` with `ELECTRON_RUN_AS_NODE=1` via `buildChildEnv`; the host's `execPath` is the Electron binary, verified): exit codes 0 and 3; stdout/stderr text; `input` echoed; **stdin EPIPE** (child exits without reading, 1 MiB `input`) does not throw; output cap (a script writing 5 MiB: `stdoutTruncated`, process still exits 0, pipe drained, memory bounded); timeout (`timedOut`, short `timeoutMs` 300, run-time well under the script's sleep); cancel; **tree kill**: a fixture script spawns a grandchild that writes its pid to a file and sleeps; after cancel the grandchild pid is gone (checked with `process.kill(pid, 0)` throwing `ESRCH`, polled up to 5 s) on both Windows and POSIX; a grandchild that holds stdout open after the main process exits does not hang the result (close grace); missing program -> mapped `not-found`; a `.cmd` with `shell: false` on win32 -> mapped error (skipped elsewhere).
- [x] `src/test/execute/executeSession.test.ts` (fake runner via the injectable spawn): per-panel cap 8 and global cap 32 with `limit-exceeded`; duplicate id; `cancel` while `starting` (resolver delayed) -> exit event with `cancelled: true`, no spawn; `cancel` unknown id -> false; `killAll` empties and posts exits; `dispose` kills and later `post` is dropped; `isAllowed` flipping to false kills on the next flush.
- [x] `src/test/bridge/executeMethods.test.ts` (fake port through `BoardBridge` + `FakeWebview` + a fake grant): `execute.run` / `execute.info` refused without the grant (`permission-denied`, distinct messages for not requested / not granted / denied / restricted, from US-012), **`execute.cancel` allowed after revoke**, params errors map to `invalid-params`, `unknown-method` when not added, `hello` calls `onPageStart`.
- [x] `src/test/webview/boardApi.test.ts`: `execute` member only with the feature; ids unique; request shapes for `run` / `runNode`; `onOutput` receives chunks in order for the right id only; two concurrent runs demultiplexed; `done` resolves on `execute.exit` with the result; `collect` fills `stdout`/`stderr`; a rejected `execute.run` rejects `done` and cleans the id; `cancel()` sends `execute.cancel`; malformed and unknown-id events ignored; frozen.
- [x] `src/test/bridge/protocol.test.ts` / `bootContext.test.ts`: `'execute'` accepted by `isBoardFeature`, version stays `0.3.0`.

**Integration** (real `BoardBridge` over `FakeWebview`, real `ProcessRunner`, real child processes; the workspace is a temp folder created with `fs.mkdtempSync(os.tmpdir())` and injected through the existing `fsRoots` seam; a fake `permissions.effective` returns a chosen grant per test, as in US-013's tests):
- [x] Fixtures: `test-fixtures/boards/exec/` (`board-manifest.json` with `permissions: { "execute": true }`, `index.html`, `scripts/*.js`) and the scripts (plain CommonJS, no dependencies): `print.js` (prints argv, `cwd`, selected env vars, `process.versions.electron`, writes one line to stderr), `exit.js <code>`, `sleep.js <ms>` (prints `ready`, then waits), `stdin-echo.js`, `flood.js <bytes>`, `utf8-split.js` (writes the two halves of a multi-byte character 100 ms apart), `grandchild.js` (spawns `sleep.js` detached from its stdio, writes the child pid to the file named in `argv[2]`, then waits).
- [x] `src/test/execute/execute.integration.test.ts`:
      - **runNode**: `print.js` with args -> `execute.output` events carry the text, `execute.exit` result `exitCode: 0`; `process.versions.electron` present (it ran with the host binary) and no `VSCODE_*` / `ELECTRON_*` var visible except `ELECTRON_RUN_AS_NODE`; `exit.js 3` -> `exitCode: 3`, not an error; `cwd` is the temp workspace by default and the board folder with `root: "board"`.
      - **run** with `shell: false`: absolute `process.env.ComSpec` (win32) / `/bin/sh` (others) with `['/c', 'echo hi']` / `['-c', 'echo hi']` and forward-slash spelling; missing program -> `not-found` and the request (not `done`'s result) rejects; relative command under `root`; `stdin-echo` with `input`.
      - **`shell: true`** (portable): `echo hello && exit 3` -> output contains `hello`, `exitCode: 3` on win32 and POSIX; `shell: true` with `args` -> `invalid-params`; a verbatim-line probe: `echo one & echo two` runs as two commands under both cmd and sh, which pins "the line goes to the shell as written".
      - **Cancel and timeout**: `sleep.js 30000` cancelled after the `ready` output -> `cancelled: true` within a second or two; `timeoutMs: 400` -> `timedOut: true`; cancel twice and cancel after exit are idempotent; cancel sent immediately after `run` (before the host resolved paths) cancels.
      - **Tree**: `grandchild.js` cancelled -> the grandchild pid from the file is dead (poll up to 5 s).
      - **Panel dispose kills**: start `sleep.js 30000` and `grandchild.js`, dispose the bridge/attach disposable -> both dead, no events delivered after dispose; **`hello` kills** (simulated page reload) and the `execute.exit` event is not required to arrive at the dead page; `ProcessRegistry.killAll({sync:true})` kills the runs of two panels.
      - **Caps**: `flood.js 5242880` -> `stdoutTruncated: true`, collected text is exactly 4 MiB of bytes' worth, exit 0; 9th concurrent run in one panel -> `limit-exceeded`; output order interleaving of stdout/stderr preserved within the batcher rules; `utf8-split.js` decodes to the right character.
      - **Paths**: `cwd: '..'`, absolute `cwd`, `script` outside the root, a junction (`makeLink`, the US-013 helper; directory junction on win32) inside the workspace pointing out -> `permission-denied`; `cwd` that is a file -> `wrong-type`; multi-root (two injected folders): no prefix -> `invalid-params`, prefixed `cwd` works; no workspace -> `not-found` for `root: "workspace"`, works for `root: "board"`.
      - **Permission**: a board whose fake grant lacks `execute` gets `permission-denied` for `execute.run` and **no process is started** (a marker file written by the script does not exist); revoke mid-run (fake flips) -> the next flush kills the run; `execute.cancel` still answers.
      - **Env**: an override reaches the child; a blocked name (`ELECTRON_RUN_AS_NODE`, `VSCODE_X`, `NODE_OPTIONS`) is `invalid-params`.
      - **Log**: a recording `LogOutputChannel`-like fake receives the redacted start line with the board name (`--token abc` appears as `***`), the exit line, output only at `debug`.
- [x] win32-only (skipped elsewhere with the reason): a `.cmd` file with `shell: false` -> `invalid-params` (not a thrown `EINVAL`); the same file with `shell: true` runs; a bare name that exists only as a look-alike `.exe` in `cwd` is **not** run (the regression test of the verified no-cwd-hijack fact); `npm`-style bare name `ENOENT` carries the hint (use a made-up `.cmd`-only name).
- [x] `src/test/host/boardHost.integration.test.ts` style: a board opened through the real `BoardHost` with the `exec` fixture and a fake grant: `hello.features` and the boot meta contain `execute`; with `permissions: {}` neither does and a forced `execute.run` is `permission-denied`; closing the panel kills a running `sleep.js`.
- [x] Verify in the isolated test instance (main session): a throwaway board using `run`, `runNode`, streaming a 100-line output, Cancel on a long run, `shell: true` `npm --version` on Windows (the `.cmd` case the epic cares about), the trust prompt wording, closing the tab with a run in progress (Task Manager: no leftover `node`/`Code` child), the "Persephone Boards" channel lines (incl. debug output after raising the log level), CDP console clean. (see "Supervisor verification" below)

### 9. Docs
- [x] README: add the `boardApi.execute` rows to the `boardApi` table and a short section: paths (`root`, `cwd`, `script`), `shell: true` semantics (one command line, the board quotes), Node runtime, env rules, caps (5 min, 4 MiB per stream, 8 per board), kill-on-close, `exitCode` meaning after a kill, logging and redaction, "a board with `execute` can run any program: only grant it to boards you trust".
- [x] Update the epic task table and the dashboard line (`status: implementing` at start, `implemented` at end).

### Notes (implementation, 2026-11-27)

Differences from the plan, where the code or a measurement said otherwise:

- **US-013 code matched the plan** (`PathGuard.resolve`, `anchorBoardPath`, `FsRootsProvider`, the single `onPageStart` hook). `fakeGrant` / `MutableGrant` gained a third `execute` argument (default false), so every existing caller is unchanged.
- **Absolute commands on Windows are spelled with backslashes** before spawn (`executePaths.ts`): measured, `spawn('C:/WINDOWS/system32/cmd.exe', ['/c', 'echo hi'])` fails with "The syntax of the command is incorrect" while the backslash spelling works. Boards still write `C:/...` (board path grammar). Unit-tested for drive and UNC paths.
- **`mapSpawnError(error, { platform, shell, bare })`**: the caller passes `bare` (already classified) instead of the command string, so the module never sees a path.
- **Silent kill on page reload**: `ExecuteSession.killAll(reason, { silent })`. `onPageStart` kills with `silent: true`: no `execute.exit` is posted and the ids are free at once, because the new page restarts its ids at `r1` and a late exit of the old `r1` would settle the new run. Panel dispose is silent too.
- **`ProcessRegistry` tracks `TrackedRun` objects** (a run in state `starting` counts toward the caps), not runners; `ExecuteSession` registers each run synchronously, before the paths are resolved.
- **`ProcessRunner`** also has `killSync()` (deactivation) and a `hasSpawned` getter (the session reports no exit for a spawn that failed: `execute.run` rejects instead); one kill per run (`termSent`), POSIX escalates to SIGKILL after the grace period.
- **`ExecuteSession.resolve` is injected** (`attach` builds it from `resolveRunPaths` + `PathGuard`), so the session unit tests need no guard. `info()` is built in the session from an injected `folders()`.
- **Windows host without `cmd.exe` PATH lookup of the cwd**: this machine sets `NoDefaultCurrentDirectoryInExePath=1`, so a shell line must say `.\tool.cmd` to run a file from the cwd (the integration test does). Not a code issue.
- **Test layout**: the `execute` fixture board has two extra scripts beyond the plan (`ticker.js` for the revoke test, `holdpipe.js`/`epipe.js`/`marker.js`); real-process helpers live in `src/test/helpers/processProbe.ts`; `eslint.config.mjs` gained a block for `test-fixtures/**/scripts/*.js` (CommonJS + Node globals). The host-level test is `src/test/host/boardExec.host.integration.test.ts`.
- **Not exercised here**: macOS / Linux / remote hosts (the win32-only tests skip elsewhere; POSIX group kill follows the Node docs).

## Concerns / Open questions

1. **Synchronous handle with a webview-allocated id.** Different from `fs` (promises only) but the right shape for a run with stream and cancel; the id also lets `cancel` race `run` safely. Alternative: `Promise<handle>`. Recommend keeping the synchronous handle. *Accepted by supervisor 2026-11-27.*
2. **`runNode` and relative commands are confined to workspace / board folder, but `run` with a bare name or absolute path is not.** The epic confines `cwd`, and that is enforced; a script confinement for `runNode` is contract hygiene, since `run('node', ['C:/anywhere/x.js'])` reaches any file anyway. That is inherent to the `execute` trust level (also stated in US-013 Concerns 3). Recommend keeping, and saying so in the README. *Accepted by supervisor 2026-11-27.*
3. **Output is logged at `debug`, the command line at `info`.** The epic says output is logged to the channel; this reads as "available in the channel", not "by default". If you want output at `info` instead, it is a one-word change in `commandLog.ts`; the cost is a noisy channel and secrets in pasted logs. *Accepted by supervisor 2026-11-27.*
4. **Redaction is heuristic.** `redactCommandLine` catches the usual flag names, `Bearer` and URL credentials; a secret in a plain positional argument is logged. Logging nothing of the arguments would be safer but kills auditability. Recommend: keep, document it. *Accepted by supervisor 2026-11-27.*
5. **Orphans after a hard crash.** Panel close, page reload, deactivation and the grant backstop kill the tree; if the extension host is killed without running `deactivate` (crash, force quit), children survive (Node cannot create a Windows Job Object; POSIX children are in their own group on purpose). A very long `timeoutMs` makes this matter more. Accepted limit, documented. *Accepted by supervisor 2026-11-27.*
6. **Inherited environment may hold secrets** (tokens in the host env reach every child). Same as a VS Code terminal; the grant prompt is the control. A `cleanEnv` option is deferred until a board needs it. *Accepted by supervisor 2026-11-27.*
7. **A killed Windows process reports `exitCode: 1`** (taskkill), POSIX `null` + signal. The result documents "look at `cancelled` / `timedOut` first". Normalising it to `null` would hide a real code of a process that exited on its own just as the kill landed; recommend keeping the raw value. *Accepted by supervisor 2026-11-27.*
8. **Shell output on Windows is OEM-encoded** (`cmd.exe` builtins; `chcp` = 437 on the test machine) while we decode UTF-8, so non-ASCII text from builtins can come out garbled. Programs that write UTF-8 (Node, git, most tools) are fine. A per-call `encoding` is deferred; a board can prefix `chcp 65001 >nul &&`. Say if you want it now. *Accepted by supervisor 2026-11-27.*
9. **Multi-root without an explicit `cwd` is an error**, not "first folder" (US-013's no-guessing rule, and wrong-repo execution is worse than an error). Costs one `info().folders[0]` in boards that want the first. *Accepted by supervisor 2026-11-27.*
10. **No interactive stdin, no PTY.** `input` once. Programs that need a TTY (prompts, colour auto-detect) see pipes. Terminals are out of scope in the epic. *Accepted by supervisor 2026-11-27.*
11. **Output volume to a hidden board**: events flow even when the board tab is hidden (retained context); bounded by 8 MiB per run and 8 runs, batching keeps message counts low. Revisit if a board leaves many noisy runs in a background tab. *Accepted by supervisor 2026-11-27.*
12. **Remote and non-Windows hosts are not tested here.** `execPath` + `ELECTRON_RUN_AS_NODE` on macOS / Linux / remote and the POSIX group kill follow the documentation; the integration tests run on whatever OS runs them (CI is not set up here), the user's own F5 session on another OS is the check. The task keeps all platform branching in `platform`-parameterised pure functions so it is unit-tested everywhere. *Accepted by supervisor 2026-11-27.*
13. **Restricted Mode and the prompt wording need no work** (US-012 already withholds `execute` from workspace-source boards in Restricted Mode and lists "including shell commands" in the prompt); this task only adds the feature name. *Accepted by supervisor 2026-11-27.*
14. **Nothing is spawned by `execute.info`**, so a board can probe `platform` and `shell` before running anything; it still requires the grant (it describes the machine). *Accepted by supervisor 2026-11-27.*

## Acceptance criteria

- [x] `boardApi.execute` exists exactly when the board has an effective `execute` grant (`has("execute")`); `BRIDGE_API_VERSION` stays `0.3.0`; a board without the grant gets `permission-denied` for `execute.run` / `execute.info` and **no process starts**.
- [x] `run` runs programs without a shell by default; `shell: true` runs one command line through `ComSpec` / `/bin/sh` and rejects `args`; `.cmd` / `.bat` with `shell: false` is a clear `invalid-params`, not a thrown `EINVAL`; a missing program is `not-found`.
- [x] `runNode` runs a workspace or board script with VS Code's own Node (`ELECTRON_RUN_AS_NODE=1` forced, tested), with no Node installed on the machine required; no other process ever sees `VSCODE_*` / `ELECTRON_*` from the host.
- [x] `cwd`, `script` and relative commands are board paths under `root: "workspace" | "board"`, checked with `PathGuard` (`..`, absolute paths, symlinks / junctions, non-local folders refused); the default `cwd` rules hold for none / single / multi-root.
- [x] Output streams as ordered `execute.output` events (UTF-8 correct across chunk boundaries), `execute.exit` follows the last chunk; `collect` returns the text; stdout and stderr are capped at 4 MiB each with `...Truncated` flags and the process keeps running.
- [ ] Cancel (idempotent, also immediately after `run`), timeout (default 5 min, `timedOut`) and the per-panel (8) and global (32) caps work; a cancelled or timed-out run kills its **whole tree** on Windows and POSIX (grandchild gone). — not verified at completion: POSIX whole-tree kill not exercised (only a Windows machine was available); the Windows case is recorded in US-016 step 3b
- [x] Panel close, page reload (`hello`), grant revocation (backstop) and extension deactivation kill all of a board's processes; no event is delivered after dispose.
- [x] The "Persephone Boards" channel shows start and exit lines with the board name, redacted and shortened command lines, never env values or `input`; output at debug level, capped.
- [x] Pure modules import nothing from `vscode`; one module per job as listed; the stdin / stream error listeners exist (EPIPE cannot crash the host).
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass (win32-only cases skipped with a reason elsewhere); no extension-host errors or CSP violations in the isolated test instance; no leftover child processes after closing a board with a run in progress.
- [x] README and developer docs updated; epic table and dashboard kept in sync.

## Supervisor verification (test instance, 2026-11-27)

A workspace board with a granted `execute` (Windows 11, VS Code 1.146): `info()` returns platform `win32`, shell `cmd.exe`, the caps; `run('cmd.exe', ['/c', 'echo ...'])` streams `stdout>` chunks and resolves exit 0; `run('echo hi && ver', undefined, {shell: true, collect: true})` returns the collected stdout; a missing program gives `not-found` with the Windows `.cmd` hint; `cwd: '../..'` gives `permission-denied` "path leaves the allowed folder"; `ping -n 30` streams lines and Cancel ends it with `cancelled: true` (exit code 1, as documented); closing the board tab during a run kills the process (no `PING.EXE` left). The output channel shows start / exit lines with board name, run id, cwd, sizes and `[cancelled]`. `runNode`, timeout and page reload were covered by the integration tests only; the dev-tool sample (US-016) exercises `runNode` live.
