---
id: US-025
kind: task
title: "`terminals`, `tasks` and `diagnostics` nodes"
status: done
epic: EPIC-005
priority: high
dependsOn: [US-022, US-023]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [agent, ai-vision, terminals, tasks, diagnostics]
---

# US-025: `terminals`, `tasks` and `diagnostics` nodes

**Epic:** [EPIC-005](../../epics/EPIC-005.md) (its "Decisions" are binding: confirmation, Restricted Mode, module layout).
Builds on [US-022](../US-022-chat-tool-skeleton/README.md) (adapter, `agentTree.ts`, `AgentMember`, target-aware classification)
and reuses the helpers planned in [US-023](../US-023-commands-settings-extensions/README.md) (`jsonSafe.ts`, `reviveArgs.ts`,
`textSearch.ts`, `argChecks.ts`; its Decisions are binding here too). Roadmap: [Phase 4](../../roadmap.md).

## Goal

After this task an agent in VS Code chat, starting from `call` with no path, can:

- **run a task** from `.vscode/tasks.json` (or an extension's task provider) and learn whether it succeeded:
  `tasks.search("build")`, `tasks.run("build")` returns `{ state: "finished", exitCode }`; stop a running one (`tasks.stop`).
  This is the epic exit check item "runs a task".
- **run a shell command in a terminal and get its output**: `terminals.run("npm test")` returns exit code and a capped,
  ANSI-free output when the terminal has shell integration, and says plainly when output is not available.
- **list and control terminals** (`terminals.list`, `create`, `sendText`, `show`, `interrupt`, `dispose`).
- **read problems**: `diagnostics.summary`, `diagnostics.query({ severity, file, source, text, limit })`, `diagnostics["src/a.ts"]`.

Three node modules, their ports and three lines in `src/agent/agentTree.ts`; nothing in the adapter changes.

Out of scope: debug sessions; reading a terminal's existing scrollback (impossible, see Background); a child-process `shell` member
(Concerns 1); `folder`-scoped task creation from JSON (tasks are only run, not authored); the MCP transport (Phase 5).

## Background (verified findings)

Sources: `node_modules/@types/vscode/index.d.ts` (1.101; cited `d.ts:LINE`), the repo (`src/agent/*`, `src/execute/*`, `.vscode-test.mjs`),
ai-vision (`C:\projects\ai-vision\src\core\{types,path-parser}.ts`). Nothing below was run in a host yet: where behaviour is only
inferred, it is marked "(unverified)" and the first plan step is a spike that settles it before the nodes are written.

### Terminals: what the API gives

- **List and state.** `window.terminals` (d.ts:11100), `window.activeTerminal` (d.ts:11106), events `onDidOpenTerminal`,
  `onDidCloseTerminal`, `onDidChangeTerminalState`, `onDidChangeActiveTerminal` (d.ts:11109-11130). `Terminal` has `name`,
  `processId: Thenable<number | undefined>`, `creationOptions: Readonly<TerminalOptions | ExtensionTerminalOptions>`, `exitStatus`
  (`undefined` while alive), `state: TerminalState { isInteractedWith, shell }`, `shellIntegration | undefined` (d.ts:7620-7670,
  7747-7775). `TerminalState.shell` is one of `bash, cmd, csh, fish, gitbash, julia, ksh, node, nu, pwsh, python, sh, wsl, zsh` or
  `undefined` (d.ts:7766-7775). **A `Terminal` has no id; names are not unique** -> the node assigns its own ids (below).
- **Create.** `window.createTerminal(options: TerminalOptions)` (d.ts:11611); `TerminalOptions` has `name, shellPath, shellArgs,
  cwd (string | Uri), env, strictEnv, hideFromUser, message, iconPath, color, location, isTransient` (d.ts:12399+). It throws "when
  running in an environment where a new process cannot be started" (d.ts:11609). The node exposes only `name`, `cwd`, `env`
  (no `shellPath`/`shellArgs`: the default shell profile is the user's choice).
- **Send / show / dispose.** `sendText(text, shouldExecute = true)` writes to the pty's stdin (d.ts:7681-7690), `show(preserveFocus?)`,
  `hide()`, `dispose()` (d.ts:7692-7706).
- **No API reads the existing buffer or any past output.** There is no `Terminal.buffer`/`read` member in `Terminal` (d.ts:7620-7706) and
  `window.onDidWriteTerminalData` is not in the stable d.ts (grep for `onDidWriteTerminalData` / `TerminalDataWriteEvent` in
  `index.d.ts`: no match; it exists only as a proposed API). Output can only be observed **from now on**, and only through shell
  integration.
- **Shell integration (output + exit code).** `Terminal.shellIntegration` "will always be `undefined` immediately after the terminal
  is created"; listen to `onDidChangeTerminalShellIntegration` (d.ts:7660-7670, 11134); it "may remain undefined if shell integration
  never activates. For example Command Prompt does not support shell integration" (d.ts:7666-7669).
  `TerminalShellIntegration` has `cwd` and `executeCommand(commandLine: string): TerminalShellExecution` and an overload
  `executeCommand(executable, args)` (d.ts:7780-7890); both "send ^C as necessary to interrupt any running command". 
  `TerminalShellExecution` has `commandLine`, `cwd` and **`read(): AsyncIterable<string>`**, "raw data (including escape sequences)",
  which "will only include data that was written after `read` was called for the first time, ie. you must call `read` immediately
  after the command is executed" (d.ts:7894-7943). The exit code is **not** on the execution in 1.101: it comes from
  `window.onDidEndTerminalShellExecution` -> `{ terminal, shellIntegration, execution, exitCode: number | undefined }` (d.ts:11148,
  8046-8091); `undefined` means unknown/cancelled/no code, "best to treat as a failure" (d.ts:8066-8078). `onDidStartTerminalShellExecution`
  (d.ts:11141) also fires for commands the user types, and `read()` may be called from it.
  (The d.ts examples at d.ts:7853-7880 use `await command.exitCode`, which does not exist on the 1.101 interface: do not copy them.)
- **Spike findings (2026-11-27, host 1.101.0, Windows, PowerShell default shell; throwaway tests, removed). This replaces the earlier "not verified" list; the design is unchanged.**
  - Shell integration **activates** in the test host for `createTerminal({ name })`: undefined right after creation, defined ~740 ms later (`onDidChangeTerminalShellIntegration` fired); `state.shell` stayed `undefined`. The 5 s wait is ample.
  - `executeCommand('echo hi-spike')` then `read()`: raw is `ESC]633;C BEL hi-spike CRLF` (one OSC 633 marker, no prompt). The iterable **ends by itself** at about the end event. A failing PowerShell command gives SGR colours plus a multi-line error and exit code 1.
  - `onDidEndTerminalShellExecution`: `event.execution === execution` (identity matches) and `event.terminal === terminal`; exit code 0 for echo.
  - Tasks (`process` type): `executeTask` resolves in ~1 ms and the events fire after it (the buffering design is still right); order: start, startProcess, endProcess, end; all four match the `TaskExecution` by identity; `exit 3` gives `exitCode: 3`; `terminate()` gives `exitCode: undefined`; `taskExecutions` is empty after the end.
  - A task's terminal exposes shell integration, but attaching task output stays out of scope.
  - `fetchTasks()` for the fixture: `source: 'Workspace'`, scope a WorkspaceFolder, `definition` is `{ type, id }` (a synthesized `id`, not the label), `group` only on `ok` (test), `isBackground` true for `slow`.
- **Reuse of `src/execute/`?** That module runs board processes (`ProcessRunner`, `StreamCapture`, `executeLimits.ts`), but its session,
  paths and request types are tied to board permissions and the bridge protocol (`executeSession.ts` imports `bridge/protocol`,
  `executePaths`). A terminal is a different thing (user-visible, persistent, shell state, the user's shell profile), so the
  terminals node does **not** use it. `ProcessRunner`/`StreamCapture` are pure and could back a future child-process `shell` member
  (Concerns 1); not in this task.

### Tasks

- `tasks.fetchTasks(filter?: TaskFilter { version?, type? }): Thenable<Task[]>` returns tasks from `tasks.json` and from extension task
  providers (d.ts:9276-9311); `tasks.executeTask(task): Thenable<TaskExecution>` (d.ts:9324), throws "when running a ShellExecution or a
  ProcessExecution task in an environment where a new process cannot be started"; `tasks.taskExecutions: readonly TaskExecution[]`
  (d.ts:9329); events `onDidStartTask`, `onDidEndTask` (fire for every task), `onDidStartTaskProcess` (`processId`),
  `onDidEndTaskProcess` (`exitCode: number | undefined`, "undefined when the task is terminated"), and the process events "will not fire
  for tasks that don't execute an underlying process" (d.ts:9334-9353, 9260-9270).
- `TaskExecution { task: Task; terminate(): void }` (d.ts:9203-9212). **There is no API to read a task's output** (no `read`, no
  stream on `TaskExecution`). A task's result is its exit code (and the problems its problem matcher adds to `diagnostics`).
- `Task`: `definition: TaskDefinition { type, [name]: any }` (d.ts:8785-8815), `scope: TaskScope.Global | Workspace | WorkspaceFolder |
  undefined` (d.ts:9046-9110), `name`, `detail?`, `execution?: ProcessExecution | ShellExecution | CustomExecution`, `isBackground`,
  `source` (e.g. `Workspace`, `npm`), `group?: TaskGroup { id, isDefault }` (ids `clean`, `build`, `rebuild`, `test`), `problemMatchers: string[]`,
  `presentationOptions`, `runOptions` (d.ts:9071-9170). A `Task` has no id: the node builds a key from `source`, scope folder and `name`.
  Tasks must be taken from `fetchTasks` (a hand-made `Task` would not carry what `tasks.json` resolution adds).
- A background task (`isBackground`, watch tasks) never ends by itself: the wait needs a timeout and a `stop`.
- **Restricted Mode / untrusted workspaces:** VS Code itself restricts running workspace tasks when the workspace is not trusted
  (unverified in 1.101: to be checked with a trust-off launch if possible; the manifest declares `untrustedWorkspaces: limited`,
  package.json:19-24). Our adapter rule already refuses `run`/`stop` there (EPIC-005 Decisions "Security"); reads (`search`, `running`)
  are allowed and may return fewer tasks.
- `fetchTasks` can be slow (providers such as npm scan the workspace) and is not side-effect-free in the strict sense (it asks every
  provider); it does not change user state, so `search` stays `readOnly`, with a result limit and a `note`. No caching in this task.

### Diagnostics

- `languages.getDiagnostics(): [Uri, Diagnostic[]][]` and `getDiagnostics(resource: Uri): Diagnostic[]` (d.ts:14651-14658),
  `languages.onDidChangeDiagnostics` (d.ts:14643, `uris`). `Diagnostic` has `range`, `message`, `severity`, `source?`, `code?`
  (`string | number | { value, target: Uri }`), `relatedInformation?`, `tags?` (d.ts:7051-7110). `DiagnosticSeverity`: `Error = 0, Warning = 1,
  Information = 2, Hint = 3` (d.ts:6973-6995); `DiagnosticTag`: `Unnecessary = 1, Deprecated = 2` (d.ts:7015-7035).
- `Range`/`Position` are classes with getters, `Uri` has `toJSON` (see US-023 Background on serialization) -> the node shapes
  everything explicitly. Reading is synchronous and side-effect free: all three members are reads.
- Diagnostics are produced by language servers and tasks' problem matchers **asynchronously and often only for open files**
  (a TypeScript server reports project-wide errors only for open files unless a `tsc` task with a problem matcher ran): the `$help` and the
  result `note` say "empty means none reported, not none exist".

### Existing code and fixtures

- `src/agent/` (US-022): `agentTree.ts` (`NODE_ENTRIES`, entries `{ name, summary, example?, create }`), `agentMember.ts`
  (`AgentMember { readOnly?: boolean }`), `callClassifier.ts` (final member: `readOnly` method = `read`, other method = `method`; a
  **property is always `read`**: so a property getter must never do real work), `callAdapter.ts` (refuses non-read in Restricted Mode),
  `nodes/guidesNode.ts` (style reference). The ai-vision index grammar allows `x["key"]` and `x[2]` (`path-parser.ts:6-18`: key is
  `string | number`); descriptors implement `index?(key: string | number): unknown` (`types.ts:98`).
- The adapter passes **no cancellation token** to node methods (`persephoneCallTool.ts` only checks `token.isCancellationRequested` before
  and after the call): a long wait cannot be stopped by the chat Stop button, hence the hard wait cap below (Concerns 2).
- Test hosts (`.vscode-test.mjs`): `main` (no folder) and `fsworkspace` (`test-fixtures/ws-open`, only `readme.md`), both
  `--disable-extensions --disable-workspace-trust`. The `fsworkspace` tests list and stat files in that folder
  (`boardFs.integration.test.ts`, `vscodeFsBehavior.integration.test.ts`): **do not add `.vscode/tasks.json` to `ws-open`**
  (it would change directory listings those tests assert). Use a new fixture folder and a third launch (Design, "Test fixture").

## Design

### Principles (from the epic and US-023)

1. **Reads need no confirmation, mutations do.** Properties, index reads and `readOnly` methods have no side effects and run in
   Restricted Mode. `terminals.create/run/sendText/show/interrupt/dispose` and `tasks.run/stop` are plain methods with a `caution`.
2. **Ports, not `vscode` in logic.** Node logic over small ports; the only files importing `vscode` are the `vscode/*Port.ts`
   implementations. Time is injectable (`setTimeout`/`now`) so timeouts are unit-tested without waiting.
3. **Small, plain-JSON results with caps** (`toJsonSafe`); lists default to 25-50 items, hard cap 200, with `total`, `shown`, `note`.
4. **Wait limits are hard caps.** Any wait (shell integration, command, task) has a default and a maximum of 120 s; on timeout the
   call returns a result with `timedOut: true` and what it has. Nothing is cancelled silently: the note says how to stop it.

### Module layout (one job per module)

| Module | Job |
|---|---|
| `src/agent/nodes/terminalsNode.ts` | `terminals` descriptor: `list`, `active`, index, `create`, `run`, `output`, `sendText`, `show`, `interrupt`, `dispose`. Logic over `TerminalsPort`. |
| `src/agent/nodes/tasksNode.ts` | `tasks` descriptor: `search`, `running`, index, `run`, `stop`. Logic over `TasksPort`. |
| `src/agent/nodes/diagnosticsNode.ts` | `diagnostics` descriptor: `summary`, `query`, index by file. Logic over `DiagnosticsPort`. |
| `src/agent/terminalOutput.ts` | Pure: `stripTerminalControl(raw)` (CSI, OSC incl. 633 and title, other ESC sequences, `\r` overwrite handling, BEL), `OutputTail` (bounded head+tail buffer with `droppedChars`). |
| `src/agent/diagnosticsFilter.ts` | Pure: severity names, `filterDiagnostics`, `summarizeDiagnostics`, ordering and caps. |
| `src/agent/waitFor.ts` | Pure helper: `waitWithTimeout(promise, ms, timers)` returning `{ value } | { timedOut: true }`, injectable timers. |
| `src/agent/vscode/terminalsPort.ts` | `TerminalsPort` over `window.terminals`, `createTerminal`, shell integration events, and the execution log (below). |
| `src/agent/vscode/tasksPort.ts` | `TasksPort` over `tasks.fetchTasks/executeTask/taskExecutions` and the start/end events. |
| `src/agent/vscode/diagnosticsPort.ts` | `DiagnosticsPort` over `languages.getDiagnostics`, workspace folders (relative paths), URI parsing. |

`agentTree.ts` gets three entries (`terminals`, `tasks`, `diagnostics`) with example paths; `src/extension.ts` passes the real ports (and
disposes the port subscriptions) through the tree deps the same way US-023 does (check US-022/US-023's final `createAgentTree` signature
before editing).

### `terminals` node (kind `Terminals`)

**Identity.** `TerminalsPort` keeps a `WeakMap<Terminal, string>` and assigns ids `t1`, `t2`, ... on first sight (also for terminals the
user opened). A terminal argument everywhere (`terminal`) is `"t2"` (id), or a name (a unique case-insensitive match; ambiguous or unknown
throws with the list of ids and names), or omitted where a default is documented.

Members:

| Member | Kind | Summary |
|---|---|---|
| `list` | property | `{ total, activeId, items: [ { id, name, shell, shellIntegration, exited, exitCode?, interactedWith, cwd?, agent } ] }`. |
| `active` | property | The active terminal's item, or `null`. |
| `output` | method, `readOnly` | `output(terminal?, count = 1, maxChars = 8000)`: the last recorded command executions of an agent-used terminal (see "Execution log"). |
| `create` | method | `create(options?: { name?, cwd?, env?, show? })`: open a terminal (default shell profile). |
| `run` | method | `run(command: string, options?: { terminal?, timeoutMs?, maxOutputChars? })`: run a command, wait for it, return exit code and output. |
| `sendText` | method | `sendText(terminal, text, execute = true)`: type into a terminal (no output capture, no wait). |
| `interrupt` | method | `interrupt(terminal)`: send Ctrl+C (`sendText("\u0003", false)`). |
| `show` | method | `show(terminal?, preserveFocus = true)`. |
| `dispose` | method | `dispose(terminal)`: close the terminal (kills its shell and what runs in it). |

Index `terminals["t2"]` / `terminals["pwsh"]` / `terminals[0]` (a number is the position in `window.terminals`): detail = item +
`processId` (awaited with a 500 ms cap, `null` when unknown), `creationOptions` reduced to `{ name, cwd (fsPath), shellPath, shellArgs
(cut), env: <keys only>, hideFromUser, isTransient }` (**env values are never shown**: they may hold secrets), `shellIntegrationCwd`,
`exitStatus { code, reason }`, `executions: <count recorded>`. Unknown key: "No item" with the id list through the resolver.
`list` is a property, so it must stay cheap and side-effect free: it reads `window.terminals` and `state` only (no awaiting
`processId`).

**Execution log (what `output` reads).** `TerminalsPort` subscribes once (at extension activation) to
`window.onDidStartTerminalShellExecution` and `onDidEndTerminalShellExecution`. For an execution in a terminal in the **agent-used set**
(a terminal the node created, or any terminal where `run` was used) it calls `execution.read()` immediately in the start handler (d.ts:7933
requirement) and feeds an `OutputTail`; on end it stores `{ command, startedAt, endedAt, exitCode, output, droppedChars }`. Keep the last
10 executions per terminal and 200 KB total (oldest dropped). **Terminals the user types in are never recorded** unless the agent used
`run` in them (privacy; Concerns 3). `output(terminal?, count, maxChars)` is `readOnly` (in-memory read). There is no way to get output of
commands that ran before the extension recorded them (no API: Background).

**`run(command, options)`** pipeline (all in `terminalsNode.ts` over the port; the port hides `vscode`):

1. `requireString(command)` (non-empty, <= 8192 chars, no more than one line: a multi-line paste is refused with a message to call `run`
   per line, because shell integration reports one command); `timeoutMs` integer default 60 000, max 120 000; `maxOutputChars` default 8000,
   max 30 000.
2. **Pick the terminal.** `options.terminal` given: that terminal (must be alive; `exited` throws). Omitted: the **agent terminal**
   (`name: "Persephone Agent"`, created on demand, cwd = first workspace folder, reused while alive), then `show(true)` so the user sees
   what runs. Running in a user's terminal is possible only when the agent names it, and the `caution` says `run` sends Ctrl+C to
   whatever is running there (the API does: d.ts:7826-7830).
3. **Shell integration.** If `terminal.shellIntegration` is defined use it; else wait for it with `onDidChangeTerminalShellIntegration`
   for that terminal, at most `SHELL_INTEGRATION_WAIT_MS = 5000` (constant, injectable). Not available -> **fallback**:
   `sendText(command, true)` and return `{ mode: "sendText", started: true, outputAvailable: false, terminal, note: "Shell integration is
   not active in this terminal (shell: <shell|unknown>), so VS Code gives no output or exit code. The command was typed into the terminal.
   Use tasks.run for an exit code, or look at the terminal." }`. No error.
4. **Execute and capture.** `execution = integration.executeCommand(command)`; **`read()` is called synchronously on the next line** and
   consumed by a background `for await` loop into an `OutputTail` (cap `maxOutputChars`, keeps head 25% + tail 75%, counts dropped).
   The end is `onDidEndTerminalShellExecution` with `event.execution === execution` (subscribed **before** `executeCommand` so a fast
   command cannot be missed), raced against the timeout; after the end event wait at most 300 ms for the stream loop to drain (the d.ts
   does not promise the iterable completes: spike), then take the output.
5. Result `{ mode: "shellIntegration", terminal: "t3", command, exitCode: number | null, succeeded: boolean | null (exitCode === 0; null when
   unknown), timedOut, durationMs, output (ANSI/OSC stripped, `\r` progress lines collapsed, <= maxOutputChars), outputTruncated,
   droppedChars, note? }`. `exitCode: null` + note "unknown (cancelled or not reported)" when `event.exitCode` is `undefined`.
   On `timedOut`: `{ timedOut: true, output: <so far>, note: "still running in terminal t3; terminals.interrupt('t3') sends Ctrl+C, or
   terminals.output('t3') later" }`. The run is also stored in the execution log.
6. Errors: terminal creation errors (no process allowed) propagate with context.

`create`: `name` string <= 60 chars, `cwd` string path (absolute, or relative to the first workspace folder; must exist: `workspace.fs.stat`
in the port, an Error otherwise), `env` plain object of string values (<= 32 entries, values <= 2000 chars, keys `^[A-Za-z_][A-Za-z0-9_]*$`),
`show` default `true`. Returns the new item. `sendText`: `text` <= 8192 chars; `execute` boolean. `show`/`interrupt`/`dispose` return the
item (dispose: `{ id, disposed: true }`). The `caution` of `sendText`/`run`/`create`: runs commands with the user's rights in the user's
shell; **the user's confirmation shows the command** (the adapter's argument preview).

`summarize()`: `{ total, agentTerminals, activeId }` (reads only).

### `tasks` node (kind `Tasks`)

**Identity.** Key = `<source>: <name>` plus ` (<folder name>)` when the task has a workspace-folder scope and more than one folder is open,
e.g. `Workspace: build`, `npm: test (api)`. A task argument is the key, or a bare `name` when unique (case-insensitive); ambiguous or unknown
throws with the matching keys ("Did you mean ...").

Members:

| Member | Kind | Summary |
|---|---|---|
| `search` | method, `readOnly` | `search(query?: string, limit = 25)`: tasks (tokens AND-match on key, detail, definition type, group; `source:<x>`, `group:build|test|clean|rebuild`, `type:<x>`, `background` filters); no query = all (up to the limit). |
| `running` | property | The currently running executions (from `tasks.taskExecutions`): `{ total, items: [ { key, startedAtMs? , isBackground } ] }`. |
| `run` | method | `run(task: string, options?: { waitMs? })`: start a task, wait for it to end (or `waitMs`, default 60 000, max 120 000, `0` = start only), return its exit code. |
| `stop` | method | `stop(task: string)`: terminate a running task (`TaskExecution.terminate()`). |

Index `tasks["<key or name>"]` (a read; resolves through `fetchTasks`): detail
`{ key, name, source, detail?, definition: toJsonSafe(task.definition) (cut), scope: "workspace" | "global" | "folder:<name>" | null,
group?: "build" | "test" | ..., isDefaultOfGroup?: boolean, isBackground, problemMatchers, execution: { type: "shell" | "process" | "custom",
commandLine | command + args, cwd? (from ShellExecution.commandLine/options when present) }, running: boolean }`. Index on a name that
matches several: `{ ambiguous: true, matches: [keys] }`; none: undefined ("No item").

**`search`**: `fetchTasks()` once per call; items `{ key, name, source, type, group?, isDefaultOfGroup?, isBackground, folder?, detail? (cut 120) }`;
`total`, `shown`, `note` ("task list comes from tasks.json and task providers; 'npm' tasks need the npm extension"). Ordering: a default
task of a group first, then `Workspace` source, then alphabetical.

**`run(task, options)`** pipeline:

1. `requireString(task)`; `waitMs` integer 0..120 000, default 60 000.
2. Resolve from a fresh `fetchTasks()`; ambiguous or unknown throws with keys. If that task is already in `taskExecutions` return
   `{ state: "alreadyRunning", ... }` without starting a second copy (VS Code would otherwise show a dialog).
3. **Subscribe before starting**: `onDidEndTaskProcess` and `onDidEndTask` and `onDidStartTaskProcess` are subscribed first and their events
   buffered, because the `TaskExecution` is only known after `executeTask` resolves; then `execution = await executeTask(task)`, and events are
   matched with `event.execution === execution` (identity; fallback match `execution.task.name === task.name && execution.task.source ===
   task.source` for hosts where the proxy objects differ: the spike checks which is needed). A quick task whose end event arrived before
   `executeTask` resolved is therefore not lost.
4. Wait: a task with a process ends with `onDidEndTaskProcess` (carries `exitCode`; `undefined` when terminated); a task without a process
   (`CustomExecution`) or one that never reports a process ends with `onDidEndTask` (no exit code). After the process event wait at most
   500 ms for `onDidEndTask` (so `running` is already false when we answer), then answer.
5. Result: finished `{ state: "finished", key, exitCode: number | null, succeeded: boolean | null, durationMs, outputAvailable: false, note }`
   (note: "VS Code gives no task output; the problems a problem matcher found are in diagnostics (call `diagnostics`); the task's terminal
   is visible in the panel"); background or timeout `{ state: "running", key, timedOut: true, note: "still running; tasks.stop(...) ends it" }`;
   `terminated` when the process exit code is `undefined` and `stop` was not ours: `{ state: "terminated", exitCode: null }`.
   `waitMs = 0` -> `{ state: "started" }`.
6. `executeTask` errors (no process allowed, trust) propagate as `Could not run task <key>: <message>`.

**`stop(task)`**: finds the execution in `taskExecutions` by key; none -> `{ stopped: false, note: "not running" }`; else
`execution.terminate()` and `{ stopped: true }` (the end event confirms asynchronously; the result does not wait).

Optional enhancement (spike decides, **not in the acceptance criteria**): if task terminals expose shell integration and the terminal can be
matched to the task, `run` could attach recorded output (`outputAvailable: true`). If the spike shows it is unreliable the note stays as designed.

`summarize()`: `{ running }` only (no `fetchTasks` in a summary: it is not free).

### `diagnostics` node (kind `Diagnostics`)

Members:

| Member | Kind | Summary |
|---|---|---|
| `summary` | property | `{ errors, warnings, information, hints, files, filesWithErrors, topFiles: [ { file, errors, warnings } ] (<= 10), note }`. |
| `query` | method, `readOnly` | `query(options?: { severity?, file?, source?, text?, code?, limit? })`: matching problems, grouped by file. |

Index `diagnostics["<file>"]`: all problems of one file (all severities), shape below, up to 100, `total`. `file` is a workspace-relative path
(`src/a.ts`; with several folders `<folderName>/src/a.ts`), an absolute path, or a URI string; resolved in the port with `Uri.file` /
`Uri.parse`, then `getDiagnostics(uri)`. No diagnostics: `{ file, total: 0, items: [], note }` (never "No item": an empty list is the answer).

- **Filters** (`query`): `severity`: `"error" | "warning" | "information" | "hint"`, an array of them, or `"all"`; **default
  `["error","warning"]`** (hints and information are noisy; the result says how many were left out: `omittedBySeverity`). `file`: case-insensitive
  substring of the relative path or a `*`/`**` glob (tiny local matcher, pure, tested), `source`: case-insensitive equals (`typescript`, `eslint`),
  `code`: equals string, `text`: case-insensitive substring of the message. `limit` integer, default 50, clamp 200. Unknown option keys throw
  with the valid list (ai-vision error style) so a typo is not silently ignored.
- **Diagnostic shape** (plain JSON, `toJsonSafe` for `code.target`): `{ severity: "error" | "warning" | "information" | "hint", message (cut 400),
  source?, code? (string | number; `code.value` when an object), range: [startLine, startChar, endLine, endChar] (0-based like the VS Code API and the
  `$range` form of `reviveArgs`, so it can be passed to `commands.execute` unchanged), tags?: ["unnecessary" | "deprecated"], related?: [ { file,
  range, message } ] (<= 3) }`. Result `{ total, shown, items: [ { file, uri?, problems: [...] } ] , omittedBySeverity?, note }`; files ordered by error
  count desc then path; problems within a file by severity, then line. `uri` only for non-`file` schemes (`untitled:`, `vscode-notebook-cell:`).
- `summary` and `query` read `getDiagnostics()` (all) once per call; `getDiagnostics` is synchronous and cheap. They do not wait for pending
  language-server results; `generatedAt` (ISO) is in the result and the note says empty may mean "not reported yet" (Background). Nodes may call
  `diagnostics.query` after `tasks.run` of a build task with a problem matcher to see the build's problems.
- `summarize()`: the counts of `summary` without `topFiles`.

### `$help` and overview text

Each node: `kind`, one-sentence `summary`, members with `signature` and `caution` where mutating, a long `$help` with 3 example paths and the limits
(no scrollback, no task output, shell integration requirement, caps). Root overview lines (entries in `agentTree.ts`):
`terminals: list terminals, run a command and read its output, e.g. terminals.run("npm test")` (the example path in the overview is
`terminals.list`: reads must be copy-pasteable);
`tasks: list and run VS Code tasks, e.g. tasks.search("build")`; `diagnostics: errors and warnings (Problems panel), e.g. diagnostics.summary`.
The `$help` states which members are read-only and which are confirmed.

### Test fixture (tasks)

A new folder `test-fixtures/ws-tasks/` with `.vscode/tasks.json` (version `2.0.0`), and a **third launch** in `.vscode-test.mjs`:
`{ label: 'tasksworkspace', files: 'out/test/tasksworkspace/**/*.test.js', workspaceFolder: './test-fixtures/ws-tasks', launchArgs:
['--disable-extensions', '--disable-workspace-trust'] }`. The `main` glob `out/test/!(fsworkspace)/**/*.test.js` must also exclude
`tasksworkspace` (change to `!(fsworkspace|tasksworkspace)`). Tasks (type `process`, `command: "node"`, args with `-e`: no shell quoting, no
terminal-shell dependency): `ok` (prints a line, exit 0, `group: { kind: "test" }`), `fail` (exit 3), `slow` (a `setInterval`, `isBackground:
true` with a problem matcher-free background flag, for `stop`), and `echo-shell` (`type: shell`, `echo hello`, proves the `shell` type is listed). Rationale:
a separate folder keeps `ws-open` untouched (the fsworkspace suites assert directory listings) and `main` free of a folder-level task list.
If a spike shows a task provider (`registerTaskProvider`) works without a `taskDefinitions` contribution, an in-test provider is the alternative,
but it needs no package.json change only if undeclared types are accepted (unverified: the fixture avoids the question).

## Implementation plan

- [x] **Spike (step 1; if shell integration never activates in the test host, host tests of `terminals.run` cover only the fallback and the main session checks the shell-integration path in the isolated instance) (main session or a short Sonnet pass, throwaway, not in the repo)** in the 1.101 host used by the tests, to settle the "not
      verified" items: (a) does `terminal.shellIntegration` activate for `window.createTerminal({ name })` in the test host on this OS, and
      after how many ms; what `execution.read()` yields for `echo hi` (OSC 633 noise, prompt), does the iterable end on its own; (b) does
      `onDidEndTerminalShellExecution` match `execution` by identity; (c) `tasks.executeTask` of a `process` task: do
      `onDidEndTaskProcess`/`onDidEndTask` events match by identity, ordering of the two, exit code of `exit 3`, `terminate()` exit code
      `undefined`; (d) does a task's terminal expose shell integration (enhancement only); (e) `fetchTasks()` result for the fixture (source,
      definition, scope, group). Record the findings in this document's Background and adjust the design before writing the nodes.
- [x] **Pure helpers (no `vscode`)**
  - [x] `src/agent/terminalOutput.ts`: `stripTerminalControl`, `OutputTail`.
  - [x] `src/agent/waitFor.ts`: `waitWithTimeout` with injectable timers.
  - [x] `src/agent/diagnosticsFilter.ts`: filters, glob matcher, summary, ordering and caps.
  - [x] Depend on US-023's `argChecks.ts` (`requireString`, `optionalEnum`, plus a new `requireOptions(obj, allowedKeys)` for unknown-key errors),
        `textSearch.ts` (tasks search tokens and `source:`/`group:` filters) and `jsonSafe.ts`. If US-023 has not landed, implement them as designed in
        US-023 first (same signatures), not a private copy.
- [x] **Ports (the only `vscode` imports)**
  - [x] `src/agent/vscode/terminalsPort.ts`: id registry, `list()`, `create`, `findByRef`, `ensureShellIntegration(terminal, ms)`, `execute(terminal, command)`
        (returns `{ end: Promise<{ exitCode }>, output stream }`), `sendText/show/dispose`, execution log subscriptions and agent-used set, disposal.
  - [x] `src/agent/vscode/tasksPort.ts`: `fetch()` to plain task records (keeping the real `Task` in a private map keyed by `key`), `running()`,
        `execute(key)` with subscribe-before-start event buffering, `terminate(key)`.
  - [x] `src/agent/vscode/diagnosticsPort.ts`: `all()` to plain records with relative file paths, `forFile(ref)`.
- [x] **Nodes**: `src/agent/nodes/{terminalsNode,tasksNode,diagnosticsNode}.ts` (descriptors typed `AgentMember`, `readOnly` flags as above, `caution`s,
      `$help`, `summarize()`).
- [x] **Wire** `src/agent/agentTree.ts` (three entries) and `src/extension.ts` (real ports, dispose).
- [x] **Fixture**: `test-fixtures/ws-tasks/.vscode/tasks.json`, `.vscode-test.mjs` third launch and the glob exclusion.
- [x] **Unit tests** (`src/test/agent/`, pure TS, fakes):
  - [x] `terminalOutput.test.ts`: CSI colors, OSC 633/0/8 (BEL and ST terminated), cursor movement, `\r` progress collapse, CRLF, partial escape at chunk
        boundary, `OutputTail` head/tail and `droppedChars`.
  - [x] `waitFor.test.ts` and `diagnosticsFilter.test.ts` (severity default and `all`, file substring and glob, source, code, text, limit clamp, ordering,
        `omittedBySeverity`, unknown option key error, summary top files).
  - [x] `terminalsNode.test.ts` (fake port): list and ids, name resolution and ambiguity error, `run` happy path (exit 0 and output), non-zero exit,
        `exitCode undefined` -> null + note, shell-integration wait success after a delay and **timeout -> sendText fallback result**, command timeout ->
        `timedOut` with partial output, multi-line command refused, option validation, `create` option checks (env keys/values, cwd missing), env values not
        in detail, `output` reads only recorded executions, user terminals not recorded, Ctrl+C `interrupt`, dispose.
  - [x] `tasksNode.test.ts` (fake port): search filters and cap, key and ambiguity, `run` finished with exit code, fast-end event buffered before
        `executeTask` resolves, process-less task ends by `onDidEndTask`, background -> `running` at `waitMs`, `alreadyRunning`, terminated, `waitMs = 0`,
        `stop` running and not running, `executeTask` error wrapped.
  - [x] `diagnosticsNode.test.ts` (fake port): `summary`, `query` shapes, `diagnostics["a.ts"]` relative/absolute/URI, empty file result, non-file scheme.
  - [x] Tree-level cases in `agentTree.test.ts` (depends on US-022 follow-up): every node has a non-empty `$help`; `diagnostics.summary`,
        `diagnostics.query(...)`, `diagnostics["x"]`, `tasks.search(...)`, `tasks.running`, `terminals.list`, `terminals.output(...)` classify as `read` (also with
        fake `isTrusted() === false`); `terminals.run/create/sendText/interrupt/show/dispose` and `tasks.run/stop` classify as `method` and are refused in Restricted Mode;
        a test that every `readOnly` member is exactly one of `search`, `output`, `query`.
- [x] **Extension-host tests** (real ports; no mutating call through `lm.invokeTool`):
  - [x] `src/test/agent/diagnosticsNode.integration.test.ts` (`main`): a test `DiagnosticCollection` for a fixture file (all four severities, a code with
        target, a related info) -> `summary` counts, `query` filters, `diagnostics["..."]`; dispose the collection in teardown (diagnostics are global state).
  - [x] `src/test/agent/terminalsNode.integration.test.ts` (`main`): `create` then `list` shows it; `run("echo persephone-test")`: if shell integration
        activates, asserts `exitCode === 0` and output contains the text; **if it does not within the wait, asserts the documented fallback shape** (so the test is not
        flaky by environment; the spike decides whether the strict path is reliable enough to make it mandatory); `interrupt`, `dispose`; teardown disposes every
        terminal the test created.
  - [x] `src/test/tasksworkspace/tasksNode.integration.test.ts` (new `tasksworkspace` launch): `search` finds `ok`, `fail`, `slow`, `echo-shell` with
        sources, types and group; `run("ok")` -> `finished`, exit 0; `run("fail")` -> exit 3, `succeeded: false`; `run("slow", { waitMs: 500 })` -> `running`, then `running`
        property lists it, `stop` -> gone; `run` with an unknown name throws with suggestions; teardown terminates anything left.
  - [x] Existing suites still pass (`main` and `fsworkspace` unchanged by the new fixture).
- [ ] **Verify (main session, isolated test instance):** `npm run typecheck`, `lint`, `compile`, `npm test`; drive the adapter by a script: `tasks.run` of a fixture task,
      `terminals.run("echo hi")` (screenshot the terminal panel), `diagnostics.query` with a deliberately broken file open; confirm no extension-host errors and
      that no read changed state.
- [x] **Docs:** node `$help` texts are the documentation (README section is US-026); update the dashboard line and the epic table when the status changes.

## Decisions (reviewer, 2026-11-27)

1. **No child-process `shell.run` in this epic.** VS Code chat agents already have their own terminal tool; a Backlog entry exists in `doc/tasks/backlog.md`. (Replaces Concerns 1.)
2. **Execution log scope accepted:** in memory only, only executions the agent started (`run`, or in a terminal the agent created); caps: 10 executions per terminal, 200 KB in total, oldest dropped; cleared when the terminal closes and at deactivation; never persisted; env values never shown. (Replaces Concerns 3.)
3. **Coordinates are 0-based everywhere** (VS Code API, US-023 `$range`/`$position`); every node's `$help` states it and notes that editors display line + 1. US-024 follows the same rule. (Replaces Concerns 9.)
4. **Waits: 120 s hard cap accepted.** Follow-up (not now): pass the chat tool's cancellation token through the adapter to node methods. (Replaces Concerns 2.)
5. **Spike stays step 1.** If it shows shell integration never activates in the test host, the host tests for `terminals.run` cover the fallback path only, and the main session checks the shell-integration path in the isolated instance. (Concerns 7 is subject to this.)

## Concerns / Open questions

1. *(decided: Decisions 1)*
2. *(decided: Decisions 4)*
3. *(decided: Decisions 2)*
4. **`run` interrupts a busy terminal** (API sends ^C, d.ts:7826-7830). The default is the agent's own terminal; naming a user terminal carries the `caution`.
5. **Task output is impossible** (no API) and tasks cannot be created from JSON by the agent (it would have to edit `tasks.json`, which `editors`/`workspace` can do).
   The agent is told in the result `note` and `$help`; problem matchers feed `diagnostics`.
6. **Restricted Mode for tasks** (VS Code's own restriction) is not verified in a host; the adapter refusal covers our side. Add a trust-off test only if the
   test harness can start an untrusted launch cheaply (the current launches pass `--disable-workspace-trust`).
7. **Test environment dependence:** terminals and shell integration in a headless test host may behave differently on CI/other OS; the strict assertion is
   gated by the spike result, the fallback shape is always asserted. Task fixtures use `node` from PATH (present under `npm test`).
8. **`fetchTasks` cost** (providers scan the workspace) on every `search`/`run` resolve; no cache now. Revisit if measured slow.
9. *(decided: Decisions 3)*
10. **Shell injection is the user's confirmation, not ours:** `run`/`sendText` execute arbitrary text; the adapter's confirmation previews the command (US-022). No
    allow-list (epic decision).

## Acceptance criteria

- [ ] `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test` pass (three launches: `main`, `fsworkspace`, `tasksworkspace`); no extension-host errors.
- [ ] `terminals`, `tasks`, `diagnostics` appear in the root overview with example paths; each has a non-empty `$help`, `summary`, members with signatures and
      `caution` on every mutating member.
- [ ] Classification through the adapter: `terminals.list/active/output`, index reads, `tasks.search/running`, `diagnostics.summary/query` and index are `read`
      (no confirmation, work in Restricted Mode); `terminals.create/run/sendText/interrupt/show/dispose` and `tasks.run/stop` are `method` and refused in Restricted Mode.
- [ ] `tasks.run("ok")` in the fixture workspace returns `finished` with `exitCode: 0`; `fail` returns `exitCode: 3`; a background task returns `running` after `waitMs`
      and `tasks.stop` ends it; ambiguous/unknown names list candidates.
- [ ] `terminals.run("echo ...")` returns exit code and ANSI-free capped output when shell integration is active; otherwise the documented `sendText` fallback with
      `outputAvailable: false`; a timeout returns partial output and `timedOut: true`; env values never appear in results.
- [ ] `diagnostics.summary` and `query` report the four severities, apply the default `error`+`warning` filter and say what was omitted; filters by file, source,
      code and text work; results are capped (default 50, max 200) with `total`.
- [ ] `ws-open` is unchanged and the existing suites pass; test terminals, collections and tasks are cleaned up in teardown.
- [ ] Spike findings recorded in Background; dashboard and epic table current.

## Files to modify or create

- Modify: `src/agent/agentTree.ts`, `src/extension.ts`, `.vscode-test.mjs`, `doc/active-work.md`, this document's status.
- Create: `src/agent/{terminalOutput,waitFor,diagnosticsFilter}.ts`, `src/agent/nodes/{terminalsNode,tasksNode,diagnosticsNode}.ts`,
  `src/agent/vscode/{terminalsPort,tasksPort,diagnosticsPort}.ts`, `test-fixtures/ws-tasks/.vscode/tasks.json`, `src/test/agent/*.test.ts`,
  `src/test/agent/*.integration.test.ts`, `src/test/tasksworkspace/tasksNode.integration.test.ts`.
- Reuses (US-023): `src/agent/{jsonSafe,reviveArgs,textSearch,argChecks}.ts`.

## Related

- Epic: [EPIC-005](../../epics/EPIC-005.md); previous: [US-023](../US-023-commands-settings-extensions/README.md); next: US-026 (guides, README, exit check).
- ai-vision: `C:\projects\ai-vision\src\core\{types,path-parser}.ts`; Persephone style reference: `C:\projects\persephone\src\main\mcp\ai-vision\`.
