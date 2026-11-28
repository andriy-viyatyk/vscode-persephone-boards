---
id: US-042
kind: task
title: "Processes and network: `persephone.execute`, `executeNode`, `getJobs`, `fetch`"
status: done
epic: EPIC-008
priority: high
dependsOn: [US-039]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [bridge, compat, execute, network, webview]
---

# US-042: Processes and network: `persephone.execute`, `executeNode`, `getJobs`, `fetch`

**Epic:** [EPIC-008](../../epics/EPIC-008.md). **Contract (binding):** [persephone-subset.md](../../persephone-subset.md)
sections 0, 2.4, 3, 4.6, 7 and 9 (decisions 12 and 13). Page layout and wire conventions come from
[US-039](../US-039-persephone-core/README.md) (D1: `src/webview/persephone/`, `FRAGMENTS`, `PersephoneDeps`; D2: the `persephone.`
wire prefix, `boardCode`, `BridgeClient.fire`). This task adds two fragments and their host halves; it changes nothing else in the page object.

## Goal

A board page gets four more `window.persephone` members, matching Persephone in name, signature, return shape, event order, gate and
error form:

- `execute(commandLine, { cwd?, env?, shell?: boolean | string, name? }): IExecuteHandle` and
  `executeNode(scriptPath, args?, opts?): IExecuteHandle` (synchronous; the handle is Persephone's state machine copied, so `on`,
  `getText`, `getJson`, `getBytes`, `write`, `endStdin`, `kill` and the one-shot/streaming mixing rule are identical by construction).
- `getJobs()`: the board's live jobs as control-only entries (`jobId`, `command`, `name?`, `kill`, `write`, `endStdin`). Ungated.
- `fetch(url, init?): Promise<Response>` returning a real `Response` (status, statusText, headers, binary body; `url` `""`, `redirected` `false`,
  as Persephone).

Gates: `execute` / `executeNode` need `permissions.execute`; the denial arrives as the handle's `error` event, never a throw.
`fetch` needs `permissions.network` (`"internet"` refuses non-public addresses); the denial is a **plain** `Error` with Persephone's text.

`window.boardApi.execute` / `.network` keep working untouched until US-044 (their wire methods `execute.*` / `network.*`, session classes and
tests are not edited except where a shared module gains an additive option, listed per step).

Out of scope: `setBoardBusy` / `getBoardBusy` (absent, contract section 3: nothing survives a reload), `tor`, `proxy`,
`rejectUnauthorized: false`, streaming response bodies (decision 13: buffered up to 16 MiB, streaming later), agent guides (US-044), the
`persephone_call` agent surface (unchanged).

## Background (verified, `file:line`)

### Persephone (`C:\projects\persephone\src`, bridge 1.67.0)

- **Page side.** `board-shim/execute-api.ts:9-45`: `createHandle` builds `jobId = b_${++idCounter}_${Date.now()}` (`:18`), calls the shared
  `createExecuteHandle` with a transport whose `send` posts a frame event on the board port (`:21`) and whose `subscribe` registers a per-job
  handler in a map fed by four port listeners (`:10-14`, `:22-25`). `executeNode` strips `shell` (`:31-34`). `getJobs` is an RPC returning
  `{ jobId, command, name }`; each entry gets `kill`/`write`/`endStdin` that post events (`:35-43`).
- **Handle state machine.** `shared/execute-handle.ts:85-287`: dependency-free, subscribes before sending `start` (`:144-167`), modes
  `idle|buffered|streaming` (`:79,135-142`). `on("stdout"|"stderr")` throws in buffered mode (`:176-180`) and replays chunks that arrived earlier
  (`:185-188`); `exit` and `error` replay synchronously when already finished (`:195-218`); `getBytes/getText/getJson` are `async`, so the
  streaming-mode error is a **rejection**, not a synchronous throw (`:135-142`, `:223-266`); `getJson` rejects `RunnerError` (`:33-43`) with the
  rules at `:238-265`; `write/endStdin/kill` are no-ops after finish (`:270-283`). Idle mode buffers chunks without bound (`:151`).
- **Host side.** `main/board-host/rpc/events.ts:49-72`: `start` checks the grant (`:51-59`; denial = `error` event carrying
  `BoardGrant.deny("execute").message`), default `cwd` = board root (`:61`), node scripts resolve against the board root and a missing file
  fires `error` `Node script not found: <abs>` (`:62-68`), everything else goes to `startJobTo`. `stdin`, `endStdin`, `kill` are dropped without the
  grant (`:73-89`). A start payload without a string `command` is dropped silently (`:30-36`), so a bad call hangs the handle.
- **Runner.** `main/command-runner.ts:221-291`: `spawn(command, args ?? [], { shell: opts.shell ?? true, cwd, env, windowsHide: true, detached: !win32 })`
  (`:229-244`); on Linux with `shell === false` and no `args` the line is split by `parseLinuxDirectCommand` (`:227-229`, `main/command-line-linux.ts:2-50`);
  sync spawn failure and async `error` both become the `error` message (`:246-251`, `:280-284`); output is coalesced then sent (`:197-201`, `:269-276`); the
  exit message is sent on `close` (`:286-290`), so a grandchild holding the pipes delays it. `treeKill` is `taskkill /PID n /T /F` on Windows and
  `process.kill(-pid, signal || "SIGTERM")` on POSIX (`:112-132`); there is no escalation. `getJobsBySinkIds` lists `{ jobId, command, name }` (`:393-401`).
  Stdin/kill messages carry only a `jobId` (no owner check).
- **Env.** `main/board-process-environment.ts:30-37`: inherited `process.env`, plus the caller's `env`, then `PERSEPHONE_BOARD_DATA` set by the host (a
  caller value is deleted first), then the test sandbox hook. No validation of names or values, no stripping of any family.
- **Lifetime.** `main/board-host/BoardJobRetention.ts:35-74`: jobs are reaped when the board unloads unless `setBoardBusy(true)`; `disposeSink` returns
  early only for busy owners (`:55-59`). No timeout and no output cap exist anywhere on the path.
- **fetch, page.** `board-shim/fetch-api.ts:35-85`: `url` not a string -> **page-side** `TypeError "persephone.fetch() requires a URL string."` (`:36`);
  `signal` already aborted -> `DOMException AbortError` (`:21,38`); body string/Blob/ArrayBuffer/view converted, **any other body type is silently dropped**
  (`:39-44`); request id from `requestWithId` (`:45`); abort emits `fetch.abort`, cancels the pending request and fails the stream (`:46-51`);
  `head.hasBody === false` -> `new Response(null, { status, statusText, headers })` (`:55-58`); otherwise a pull-based `ReadableStream` (`:70-83`).
  `Response.url` is `""`, `redirected` false (no override anywhere).
- **fetch, host.** `renderer/editors/board/board-fetch.ts:29-70`: `validateInit` runs on the **host** (`:55-70`), so unknown keys, non-string headers and a
  bad `tor`/`proxy` type reach the board as **plain `Error`** (the class is lost on the wire: `shared/wire-error.ts:28-35`). Contract 2.4 says
  `TypeError` for these; the observable class is `Error` (this task follows the source). Permission: `grant.networkMode() === false` ->
  `BoardGrant.deny("network")` (`:33-34`). Headers go out as `[...response.headers.entries()]` (`:45`): lower-cased, sorted, duplicates joined by `, `
  (a `Headers` object), which is the shape our host already produces.
- **fetch, network layer.** `renderer/api/node-fetch.ts:52-66,190-217,395-398`: `timeout` default 30000 is a **socket idle timeout** (`req.on("timeout")`)
  with message `Request timeout [<ms>ms]: <url>`; `maxRedirects` default 10, `<= 0` rejects `Too many redirects` at the first redirect; a 3xx without
  `Location` rejects `Redirect <status> without Location header`; `Authorization` is **kept** across origins; no default request headers.

### This extension (current code)

- **Page transport** `src/webview/bridgeClient.ts:32-87`: `request(method, params, { timeoutMs })` with a 30 s default (`:11,39,46-49`), `fire` (`:58`),
  host events by name (`:63-69,88-92`). Webview -> host is request-only. `BoardBridge.dispatch` checks `method.requires` against the live grant and throws
  `BridgeFailure('permission-denied', ...)` with our own wording (`src/bridge/boardBridge.ts:100-103`), so a Persephone-exact denial must be raised **inside the
  handler**, not through `requires`. A thrown non-`BridgeFailure` becomes `internal` (`:107-117`). `post(event, data)` is host -> page (`:62-65`).
- **Process stack.** `src/execute/executeLimits.ts:3-8` (300 s default, 24 h max, 4 MiB per stream dropped, 8 per panel, 32 total);
  `executeRequest.ts:138-144,152-154` (`shell` boolean only, args forbidden with shell), `:159` (`classifyCommand`: no backslash, no `:`);
  `executePaths.ts:116-146` (cwd and script must pass `PathGuard` under `workspace|board`); `childEnv.ts:9-11,36-38` (reserved names `VSCODE_*`, `ELECTRON_*`,
  `NODE_OPTIONS` refused as overrides), `:47-52` (inherited `VSCODE_*`/`ELECTRON_*` stripped), `:78-80` (`ELECTRON_RUN_AS_NODE=1` last for node);
  `processRunner.ts:116-119` (`.cmd`/`.bat` without shell rejected), `:131-135,145` (spawn failures become fixed texts via `spawnErrors.ts:214-242`),
  `:150-160` (timeout timer), `:166-170` (500 ms grace after `exit`, then the pipes are destroyed), `:180-184` (stdin ended at once: `input` only, no `write`),
  `:230-236` and `streamCapture.ts:321-357` (capped, **text-decoded** output); `executeSession.ts:162-167` (caps), `:219-223` (live grant check on every flush,
  kill when gone), `:312-322` (`killAll` with `silent`), `:324-327` (`dispose`); `processRegistry.ts:45-80` (global cap, `killAll({sync})` on deactivation);
  `killPlan.ts:171-202` (taskkill by absolute path on Windows; POSIX group signal, SIGTERM then SIGKILL after 3 s, `pid <= 1` refused; `signal` type is
  only `SIGTERM|SIGKILL`).
- **Wiring** `src/host/boardBridgeAttach.ts:102-141` (lazy `ExecuteSession`, `processes` registry from `extension.ts:64,90`), `:158-166` (`hello` ->
  `onPageStart` -> `killAll('page reload', { silent: true })`), `:168-173` (panel dispose kills everything), `:195-201` (method table).
  `RETAIN_CONTEXT_WHEN_HIDDEN = true` (`src/host/boardLoader.ts:11`): a hidden page keeps running, so page acknowledgements keep flowing.
- **Network stack.** `networkLimits.ts:2-11` (30 s default, 120 s max, 4 MiB response, 1 MiB request, 5 redirects, 6 concurrent);
  `fetchRequest.ts:82-101` (method whitelist, refused headers incl. `host`, `cookie`, `origin`, `accept-encoding`, `sec-*`), `:173-175` (no URL credentials),
  `:186-193` (no GET/HEAD body, 1 MiB), `:200` (timeout bounded); `fetchRunner.ts:62-121` (one timer over all hops, `MAX_REDIRECTS` constant `:86`, redirect without
  `location` is treated as a normal response `:85`, **body decoded to text** `:110`); `httpClient.ts:189` (`user-agent` default, `accept-encoding: identity`),
  `:157` (`set-cookie` dropped), `:238-262` (size cap); `fetchErrors.ts:23-79` (raw Node messages discarded for fixed class texts), `checkedLookup.ts:21-60` (every
  resolved address and every IP-literal host classified under `internet`, every hop re-checked); `networkPolicy.ts:37-55` (`Authorization` dropped across origins);
  `fetchSession.ts:346-354` (id registry, 6 concurrent), `:371-374` (revoke backstop), `:446-454` (`killAll` silent). `networkMethods.ts:480-498` (`requires: 'network'`,
  mode from the effective grant).
- **Permission text** `src/permissions/effectiveGrant.ts:39-41` already exports `permissionDeniedMessage(flag)` (Persephone's exact string).
- **Boards `boardApi`** (`src/webview/boardApi.ts:437-439,506`) holds its own answer-timeout constants; the new fragment must not import from it (US-044 deletes it).

## Design

### D1. Wire (all names prefixed `persephone.`, all through `BoardBridge.dispatch`, none with `requires`)

| Wire method (page -> host) | Params | Result | Notes |
|---|---|---|---|
| `persephone.execute.start` | `{ jobId, command, args?, node?, opts?: { cwd?, env?, shell?, name? } }` via `client.request` | `{}` once the process exists | A rejection **is** the handle's `error` event (page maps `message`). Permission denial, validation, missing script, spawn failure and caps all reject this one call. No timeout concern: the host answers at spawn. |
| `persephone.execute.stdin` / `.endStdin` / `.kill` | `{ jobId, data? \| signal? }` via `fire` | ignored | stdin/endStdin dropped without the grant; kill has no gate (cleanup of the board's own jobs must survive a revoke, same rule as `execute.cancel`) |
| `persephone.execute.ack` | `{ jobId, bytes }` via `fire` | ignored | flow control, D4 |
| `persephone.execute.jobs` | `{}` via `request` | `{ jobs: [{ jobId, command, name? }] }` | ungated; the panel's live jobs |
| `persephone.fetch` | `{ id, url, init: { method?, headers?, body?: string \| Uint8Array, timeout?, maxRedirects? } }` via `request` with `timeoutMs = clampedTimeout + 5000` | `{ status, statusText, headers: Record<string,string>, body: Uint8Array \| null }` | gate and every failure reject with a message only (no `boardCode`), so the page raises plain `Error` (US-039 D2 `toBoardError`) |
| `persephone.fetch.abort` | `{ id }` via `fire` | ignored | `FetchSession.cancel(id)` |

| Host event (host -> page) | Payload |
|---|---|
| `persephone.execute.event` | `{ jobId, kind: "stdout" \| "stderr", chunk: Uint8Array }` or `{ jobId, kind: "exit", code, signal }` (an `error` is never an event: it is the `start` rejection) |

One global `client.onEvent('persephone.execute.event', ...)` dispatches by `jobId` through a `Map` (Persephone's `runnerHandlers`, `execute-api.ts:10-25`); it is registered when
the fragment is created, not per job. The transport object passed to the copied `createExecuteHandle` is:
`send(start)` -> `client.request('persephone.execute.start', ...)` whose rejection calls `deliver('error', { jobId, message })`; `send(stdin|endStdin|kill)` -> `fire`;
`subscribe` -> register/unregister in the map (also drives the ack, D4).

**Binary on the wire.** `Uint8Array` payloads rely on `Webview.postMessage` carrying typed arrays in both directions. VS Code has documented this since 1.57 but
nothing in this repo has measured it, so step 0.1 measures it first; the fallback is a base64 string codec behind the same `encodeBytes/decodeBytes` pair (one file,
`src/bridge/wireBytes.ts`), chosen before any other work depends on it.

### D2. Host: process jobs (a new collaborator, `JobSession`)

New per-panel `src/execute/jobSession.ts` (allocated lazily like `ExecuteSession`, same shared `ProcessRegistry`), pure of `vscode`. It owns: the id map, caps, grant checks,
env/cwd/command resolution, the runner, the chunk batcher and the in-flight window, events, logging. `ExecuteSession` is not modified.

- **Start validation** (`src/execute/jobRequest.ts`, pure): `jobId` matches `^[A-Za-z0-9_.-]{1,64}$` and is unused; `command` is a non-empty string (Persephone silently drops
  anything else and hangs the handle; here it is an `error` event `persephone.execute() requires a command string.`, a deliberate fix listed in the guide);
  `args` an array of strings (node only); `opts` an object; `cwd`/`name` strings; `shell` boolean or string; `env` an object of string values (names without `=` or NUL).
  No other validation: no `classifyCommand`, no `PathGuard`, no 8192/30000 character limits, no reserved-name refusal (Persephone has none). The grant is the boundary.
- **Cwd.** Default the board folder (`entry.folder.fsPath`; a board folder that is not a `file:` URI -> `error` `Processes need a board folder on the local disk.`).
  `cwd` as given when absolute; a **relative `cwd` resolves against the board folder** (Persephone resolves it against the host process: undefined for a portable board, so this
  only makes an unusable form usable; documented). Not confined to any scope; a nonexistent folder is the OS spawn error.
- **Command.** `execute`: `spawn(command, [], { shell: opts.shell ?? true })`, i.e. Persephone's `spawn(command, [], { shell })` (Windows `cmd.exe /d /s /c`, else `/bin/sh -c`,
  a string picks the shell). `shell === false` on **Linux only**: split with a port of `parseLinuxDirectCommand` (`src/execute/linuxCommandLine.ts`, same quoting subset, same two
  throws -> `error` events); on other platforms the whole string is the executable (so `.cmd` without a shell is the OS error, e.g. `spawn EINVAL`, surfaced raw).
  `executeNode`: `file = process.execPath` (the extension host's Electron), `args = [absoluteScript, ...args]`, `shell` ignored, `ELECTRON_RUN_AS_NODE=1`, `NODE_NO_WARNINGS=1`;
  the script is `path.resolve(boardFolder, script)` (absolute kept); a missing file -> `error` `Node script not found: <absolute path>` (`fs.stat` file check).
  `getJobs().command` for a node job is the absolute script path (Persephone `command-runner.ts:301,335` stores the resolved script).
- **Env** (new `buildJobEnv` in `src/execute/childEnv.ts`, next to the old builder, which is untouched): inherited `process.env` minus the `VSCODE_*`/`ELECTRON_*` families
  (kept: correctness, an inherited `ELECTRON_RUN_AS_NODE=1` would turn every Electron program the board runs into a bare Node, `childEnv.ts:47-52`), then the board's `env` verbatim
  (including `NODE_OPTIONS` and explicit `VSCODE_*`), then for node jobs `ELECTRON_RUN_AS_NODE=1`/`NODE_NO_WARNINGS=1`, then `PERSEPHONE_BOARD_DATA` last (a caller value is deleted
  first; `main/board-process-environment.ts:30-37`). Windows keeps the case-folding rule of `buildChildEnv`.
- **`PERSEPHONE_BOARD_DATA`.** `path.join(globalStorageUri.fsPath, 'board-data', sha256(entry.id).slice(0, 16))` (`src/execute/boardDataPath.ts`, pure), not created. `attachBoardBridge` gets
  `boardDataRoot?: string` in `AttachOptions`, passed by `extension.ts` from `context.globalStorageUri.fsPath` (no root -> variable not set).
- **Runner.** Reuse `ProcessRunner` with an additive **interactive mode** (every existing code path unchanged when it is off, `processRunner.test.ts` stays green):
  `SpawnSpec.shell: boolean | string`; `SpawnSpec.interactive?: true` which (a) arms **no timeout timer** (`:150-155`), (b) leaves stdin **open** (`:180-184`), writable through new
  `write(data)` / `endStdin()` (EPIPE already swallowed, `:178`), (c) skips the `.cmd` pre-check (`:116-119`), (d) rejects `start()` with `new Error(error.message)` (raw OS text) instead of
  `mapSpawnError`, (e) hands raw `Buffer` chunks to a new `deps.onChunk(stream, buffer)` and never decodes or caps (`:230-236`; `StreamCapture` unused), (f) re-arms the 500 ms
  post-`exit` grace timer on every chunk and does not run it while the streams are paused by flow control (otherwise paused data would be destroyed, `:166-170`).
  Board-initiated `kill(signal?)` is **one** tree signal as in Persephone (`killPlan.ts` gains a `custom` phase: POSIX `process.kill(-pid, validSignal ?? 'SIGTERM')` where the name must be a
  key of `os.constants.signals`, an unknown name is ignored and logged; Windows ignores the signal, `taskkill /T /F`), **without** the 3 s SIGKILL escalation. Host-initiated cleanup
  (reload, panel close, grant gone, deactivation) keeps `cancel()` / `killSync()` with the escalation.
- **Output.** New `src/execute/chunkBatcher.ts` (bytes twin of `OutputBatcher`, `streamCapture.ts:374-436`): per-stream `Buffer` concatenation, flush on stream switch, after 16 ms, or at 64 KiB
  (Persephone coalesces at about 16 ms). Chunks are posted as `Uint8Array` copies (no shared pool memory). Stdout/stderr text is also fed to `LineLogger` for the debug log through one streaming
  `TextDecoder` per stream, only when `log.debug` exists.
- **Caps kept as documented VS Code differences:** 8 running jobs per panel and 32 total (`executeLimits.ts:7-8`, `ProcessRegistry`), over the cap -> `error` event
  `Too many running processes (8) in this board (VS Code limit).` / `... in VS Code (VS Code limit).`. The 300 s default and the 4 MiB drop are **not** applied (decision 12).
- **Grant.** Checked at start and at stdin/endStdin; denied -> `BridgeFailure('permission-denied', permissionDeniedMessage('execute'))` (no `boardCode`; the page turns the rejection into the `error`
  event). Restricted Workspace Trust / ungranted / session-denied all produce the same text (contract 2.4); `JobSession` logs the precise `grant.explainDenial('execute')` to the output channel.
  The existing live backstop is kept: every flush re-checks the grant and kills the job when it is gone (`executeSession.ts:219-223`).
- **Lifetime table** (no `setBoardBusy`: nothing survives):

  | Event | Result |
  |---|---|
  | page reload / `hello` | `jobs.killAll('page reload', { silent: true })` appended to the `onPageStart` hook (`boardBridgeAttach.ts:161-165`); no events for the old ids |
  | tab/view/editor closed | `executeDisposable` disposes the session (`:168-173`) |
  | webview hidden | nothing (`retainContextWhenHidden`), acknowledgements keep flowing |
  | extension deactivate / window close | `ProcessRegistry.dispose()` kills synchronously (`processRegistry.ts:77-79`) |
  | grant revoked | killed at the next output flush; `kill`/`getJobs` still work |
  | child exits | batcher flushed, then `exit { code, signal }` (`signal` null for node jobs, as Persephone `command-runner.ts:329`) |

### D3. Host: `getJobs`, `write`, `kill` ownership

`persephone.execute.jobs` lists only this panel's `JobSession` map (so the "no owner check" of Persephone's global `jobId` space cannot be reproduced and is not wanted). `kill`/`stdin`/
`endStdin` for an unknown id are silent no-ops.

### D4. Backpressure: bounded host queue without dropping

Persephone has no limit on the host (`scheduleFlush` accumulates, `command-runner.ts:197-201`) and the contract asks for a bounded queue instead of a drop. `JobSession` keeps `inFlight`
bytes per job (bytes posted, not yet acknowledged). Above 4 MiB it calls `pause()` on the child's stdout and stderr (the OS pipe then blocks the child: lossless), below 1 MiB it resumes.
The page acknowledges each delivered event with `persephone.execute.ack { jobId, bytes }` (fire, sent from the transport's `deliver` wrapper, before the board's callback runs, so a slow
callback cannot stall the host). A page that is gone is handled by the lifetime table (the job is killed), so a stalled job cannot outlive its page. Constants live in `executeLimits.ts`
(`JOB_FLUSH_MS 16`, `JOB_BATCH_BYTES 64 KiB`, `JOB_WINDOW_HIGH 4 MiB`, `JOB_WINDOW_LOW 1 MiB`).

### D5. Page: the handle, the buffer cap and `getJobs`

- `src/webview/persephone/executeHandle.ts` is a **copy** of `shared/execute-handle.ts` (same exports, `RunnerError` included) with `executeTypes.ts` carrying the `RunnerChannel` names,
  message types, `IExecuteHandle`/`IExecuteOptions`/`IExitInfo`/`IExecuteError` (`ipc/runner-channels.ts:17-98,104-186`), `concatChunks` and `errMessage` (`shared/utils.ts:12-36`). The **one
  deliberate edit** (marked `// VS Code:`) is a `maxBufferedBytes` option for decision 12's 64 MiB cap, applied per stream to chunks the machine would retain (idle or buffered mode):
  - **buffered mode** (a one-shot getter was called) over the cap: stop retaining, kill the job (`transport.send(kill)`), and make `getText`/`getBytes`/`getJson` reject with plain
    `Error("Output of <stdout|stderr> is larger than 67108864 bytes (VS Code limit of getText/getBytes/getJson); use on(\"stdout\") to stream.")`;
  - **idle mode** (nobody chose yet) over the cap: release the held chunks, remember "overflowed", keep the job running; a later getter rejects with the same message, a later listener gets live
    chunks only. (Killing an unobserved long-running job, for example a dev server whose board only listens for `exit`, would be a worse surprise than losing replay.)
  Everything else in the file stays byte-identical so a diff against Persephone shows only that edit.
- `execute-api.ts` exports the fragment: `execute`, `executeNode` (strips `shell`), `getJobs`. `jobId = b_${++n}_${Date.now()}` (Persephone's form). `getJobs` calls `persephone.execute.jobs` and maps
  entries to control-only objects (`kill`/`write`/`endStdin` through `fire`); a transport failure rejects with the plain `Error` form.
- A non-string `command`/`script` is **not** rejected page-side: it is sent and answered by the `error` event (Persephone's page sends it too).

### D6. Page and host: `fetch`

- **Page** (`fetch-api.ts` + DOM-free `fetchWire.ts`; DOM objects injected: `createResponse(head, body)`, `createAbortError()`, `readBlob(blob)`; `installPersephone.ts` supplies the real `Response`/`DOMException`
  so everything stays unit-testable without DOM typings):
  1. `typeof url !== "string"` -> **page-side `TypeError`** `persephone.fetch() requires a URL string.` (rejected promise, `fetch-api.ts:36`).
  2. `init` keys: `method`, `headers`, `body`, `timeout`, `maxRedirects`, `rejectUnauthorized`, `tor`, `proxy`, `signal`; any other key -> plain `Error` `persephone.fetch() does not support init.<key>.`;
     headers not a string record -> plain `Error` `persephone.fetch() init.headers must be a string record.`; `tor` not boolean / `proxy` not string -> plain `Error` with Persephone's texts
     (`board-fetch.ts:59-60`).
  3. **Unsupported in VS Code** (page-side `TypeError`, contract 2.4): `tor: true`, a non-empty `proxy`, `rejectUnauthorized: false` -> `persephone.fetch() init.<key> is not supported in VS Code.`
     (`tor: false`, `rejectUnauthorized: true|undefined` are accepted and ignored).
  4. `signal` already aborted -> `AbortError` (`DOMException("The fetch was aborted.", "AbortError")`); body conversion as Persephone (`fetch-api.ts:39-44`): string stays, `Blob` -> `arrayBuffer()`,
     `ArrayBuffer`, views copied by `byteOffset/byteLength`; any other type is dropped silently (parity, see Concerns); abort re-checked after the async conversion.
  5. Send `persephone.fetch` with `timeoutMs = clamp(timeout) + 5000` as the **answer** timeout (the 30 s default would fire before a 120 s fetch); `signal` abort -> `fire('persephone.fetch.abort')`, reject
     `AbortError` at once, swallow the late answer.
  6. Answer -> `new Response(body, { status, statusText, headers })` with `body = null` iff the status is 101/204/205/304 (the constructor throws on a body for these), `ArrayBuffer` otherwise
     (an empty one is a legal body). No `url`/`redirected` override. `headers` is the host record (already lower-cased, sorted by `Object.entries` order, duplicates joined, no `set-cookie`).
- **Host** (`src/bridge/persephoneFetchMethods.ts` over `BoardNetworkPort`; no `requires`): the effective `network` mode `false` -> `BridgeFailure('permission-denied', permissionDeniedMessage('network'))`;
  `parsePersephoneFetchRequest` (new, `src/network/persephoneFetchRequest.ts`) reuses `parseHeaders`/the whitelists of `fetchRequest.ts:82-101` but with **plain, named-limit messages** prefixed
  `persephone.fetch(): ` and takes `timeout` (finite number, clamped to 1..120000, anything else -> 30000), `maxRedirects` (integer 0..5; larger clamped to 5, negative/other -> 5), body as
  `string | Uint8Array` (string utf8; 1 MiB request cap kept, `fetchRequest.ts:190`; GET/HEAD body refused as today). The runner gets `maxRedirects` (new `FetchRequest.maxRedirects`, default `MAX_REDIRECTS`
  so `network.fetch` is unchanged, `fetchRunner.ts:86`) and, in Persephone mode only, `Redirect <status> without Location header` for a 3xx without `Location`.
- **Response size.** `PERSEPHONE_MAX_RESPONSE_BYTES = 16 MiB` (decision 13) passed as `maxBytes` (`httpClient.ts:238-262`); over it -> `Response body is larger than 16777216 bytes (VS Code limit).`
  The legacy 4 MiB constant stays for `network.fetch`. `FetchResult` gains `raw: Buffer` (body undecoded) and `runFetch` an option to skip the text decode (`fetchRunner.ts:110`);
  `FetchSession` gets `fetchBinary(request, mode)` sharing one private `run` with `fetch` (caps, revoke backstop, silent kill, log lines unchanged).
- **Errors to text** (`src/network/persephoneFetchErrors.ts`, pure): policy refusal under `internet` -> `permissionDeniedMessage('network')`; our timeout -> `Request timeout [<ms>ms]: <url>`; too many redirects ->
  `Too many redirects`; response cap and request cap as above; per-panel concurrency -> `Too many network requests at once (6) (VS Code limit).`; every other network error -> the **raw Node message**
  (`FetchFailure` gets a `detail` carrying `error.message`; `classifyNetworkError` keeps its fixed class for logs, `fetchErrors.ts:46-79`), with the existing proxy hint appended
  (`fetchSession.ts:430-432`); cancel is silent (page already rejected). Raw messages are safe here: the URL is the board's own and `internet` refuses private targets before connecting.
- **Documented VS Code differences** (US-044 guide input): method whitelist; refused request headers (`host`, `cookie`, `origin`, `accept-encoding`, `sec-*`, ...); no URL credentials; request body <= 1 MiB;
  response <= 16 MiB; `maxRedirects` <= 5; `timeout` <= 120 s and **total** (one timer over all hops, `fetchRunner.ts:64`) where Persephone's is a socket idle timeout; default `user-agent`
  `PersephoneBoards/<version>` (a board's own wins); `Authorization` dropped across origins (`networkPolicy.ts:41-45`); `set-cookie` never visible; 6 concurrent requests per panel; no `tor`/`proxy`/`rejectUnauthorized:false`.

## Implementation plan

### Phase 0. Measurement (main session, isolated test instance, before Phase 1)

- [ ] 0.1 Binary on the wire (`doc/dev-instance.md`, throwaway board): host -> page and page -> host `Uint8Array` of 1 byte, 64 KiB and 4 MiB round trip intact under
  `vscodeApi.postMessage` / `webview.postMessage`; record the cost of a 4 MiB message. Pass -> typed arrays (default). Fail -> base64 codec (`src/bridge/wireBytes.ts`) before step 1.
- [ ] 0.2 Confirm US-039 is in the tree (`src/webview/persephone/`: `primitives.ts`, `errors.ts` with `toBoardError`, `composePersephone.ts` `FRAGMENTS`, `PersephoneDeps`, `BridgeClient.fire`, `boardCode`).
  If a name differs, adapt this plan's file names, not the structure.
- [ ] 0.3 Measure flow control: a child printing 200 MiB (`node -e`) with a page that acknowledges: memory of the extension host stays flat and the run completes; a page that never acknowledges stalls the child
  without dropping bytes. Record the window sizes chosen (D4) in the Notes.

### Phase 1. Host: process jobs

- [x] 1.1 `src/execute/executeLimits.ts`: `JOB_FLUSH_MS`, `JOB_BATCH_BYTES`, `JOB_WINDOW_HIGH`, `JOB_WINDOW_LOW`, `MAX_JOBS_PER_PANEL` (= 8), `PAGE_BUFFER_CAP_BYTES` (= 64 MiB, imported by the page).
- [x] 1.2 `src/execute/linuxCommandLine.ts` (port of `parseLinuxDirectCommand`), `src/execute/boardDataPath.ts`, `src/execute/jobRequest.ts`, `buildJobEnv` in `src/execute/childEnv.ts`.
- [x] 1.3 `src/execute/killPlan.ts` (`custom` phase, signal validated), `src/execute/processRunner.ts` (interactive mode: items a-f of D2; `write`, `endStdin`, `signalTree(signal?)`).
- [x] 1.4 `src/execute/chunkBatcher.ts` and the in-flight window (`src/execute/flowWindow.ts`, pure, timers injectable).
- [x] 1.5 `src/execute/jobSession.ts` (caps, ids, grant, start/stdin/endStdin/kill/ack/jobs/killAll/dispose, logging through `commandLog.ts`; a sink `post(event, data)` and the runner/spawn/killer seams like `ExecuteSession`).
- [x] 1.6 `src/bridge/protocol.ts`: `PERSEPHONE_METHODS` entries (`executeStart`, `executeStdin`, `executeEndStdin`, `executeKill`, `executeAck`, `executeJobs`, `fetch`, `fetchAbort`) and `PERSEPHONE_EXECUTE_EVENT` with payload types;
  `src/bridge/persephoneExecuteMethods.ts` (port interface, never throws a non-`BridgeFailure`).
- [x] 1.7 `src/host/boardBridgeAttach.ts`: lazy `JobSession`, methods appended to `baseMethods`, `jobs?.killAll('page reload', { silent: true })` in `onPageStart`, dispose in `executeDisposable`, `AttachOptions.boardDataRoot` and the
  `execute` test seams reused for the job runner; `src/extension.ts`: pass `boardDataRoot: context.globalStorageUri.fsPath`.

### Phase 2. Host: network

- [x] 2.1 `src/network/networkLimits.ts`: `PERSEPHONE_MAX_RESPONSE_BYTES`; `src/network/fetchRequest.ts`: `FetchRequest.maxRedirects` (default constant, `network.fetch` behaviour unchanged).
- [x] 2.2 `src/network/persephoneFetchRequest.ts` and `src/network/persephoneFetchErrors.ts`; `src/network/fetchErrors.ts` (`detail`), `src/network/fetchRunner.ts` (`maxRedirects`, `raw`, no-decode option, Persephone-mode 3xx-without-Location),
  `src/network/fetchSession.ts` (`fetchBinary` over a shared private run).
- [x] 2.3 `src/bridge/persephoneFetchMethods.ts`; wire in `boardBridgeAttach.ts` (same lazy `FetchSession`, so reload and dispose already abort it).

### Phase 3. Page side (plugs into US-039's layout)

- [x] 3.1 `src/webview/persephone/executeTypes.ts` and `executeHandle.ts` (copy plus the `maxBufferedBytes` edit), `src/webview/persephone/execute-api.ts` (D1/D5).
- [x] 3.2 `src/webview/persephone/fetchWire.ts` (DOM-free) and `fetch-api.ts` (D6), DOM objects injected from `installPersephone.ts`.
- [x] 3.3 `src/webview/persephone/composePersephone.ts`: add the two fragments to `FRAGMENTS`; `installPersephone.ts`: supply `createResponse`, `createAbortError`, `readBlob`.
- [x] 3.4 `tsconfig.json` exclude list: add any new file that touches DOM types (only `installPersephone.ts` additions are expected). `npm run typecheck && npm run compile`.

### Phase 4. Tests

Unit (`src/test/...`, DOM-free):
- [x] `execute/linuxCommandLine.test.ts`: the quoting subset (spaces, tabs, `"` groups, `\"`, backslash runs, empty quoted arg), both throws.
- [x] `execute/jobRequest.test.ts`: every accepted/rejected shape; `shell` boolean/string; env names with `=`/NUL; non-string `command` -> the documented error text.
- [x] `execute/childEnv.test.ts` (extend): `buildJobEnv` strips inherited `VSCODE_*`/`ELECTRON_*`, keeps explicit board values (`NODE_OPTIONS`, `VSCODE_X`), node flags, `PERSEPHONE_BOARD_DATA` wins over a caller value, Windows case folding.
- [x] `execute/killPlan.test.ts` (extend): `custom` phase, unknown signal ignored, `pid <= 1` refused, Windows ignores signal.
- [x] `execute/processRunner.test.ts` (extend, fake spawn): interactive mode has no timer, stdin open until `endStdin`, `write` string/bytes, raw errors, raw chunks uncapped, grace timer re-armed per chunk and not run while paused; **non-interactive tests unchanged and green**.
- [x] `execute/chunkBatcher.test.ts`, `execute/flowWindow.test.ts` (high/low water, ack accounting, injectable timers).
- [x] `execute/jobSession.test.ts` (fake runner): caps and messages, duplicate id, grant denial text, grant gone kills at flush, `killAll` silent frees ids, `dispose`, `jobs()` content (node job command is the script path), `kill` after exit is a no-op, ack resumes streams.
- [x] `bridge/persephoneExecuteMethods.test.ts`: no method has `requires`; a thrown non-`BridgeFailure` never leaks; `jobs` ungated.
- [x] `webview/persephone/executeHandle.test.ts`: the copied machine's rules (streaming/buffered messages, replay, `exit`/`error` replay, `getJson` pattern last match / clone with `g` / `RunnerError` props and messages, getters are rejections, `write/endStdin/kill` no-ops after finish, throwing callback logged) **plus** the 64 MiB cap in both modes (small cap injected).
- [x] `webview/persephone/executeApi.test.ts` (fake client): `jobId` form; `start` rejection -> `error` event (permission text, spawn text) exactly once; stdin/kill via `fire`; one `ack` per delivered chunk; `executeNode` drops `shell`; `getJobs` entries are control-only; events of other ids ignored; unsubscribe on finish.
- [x] `network/persephoneFetchRequest.test.ts`: init mapping, clamps (`timeout`, `maxRedirects` 0/10/-1), headers rules with plain messages, body string/bytes, GET body refusal, 1 MiB cap.
- [x] `network/persephoneFetchErrors.test.ts`; `network/fetchRunner.test.ts` (extend): `maxRedirects` 0 and 2, 3xx without Location (both modes), `raw` bytes equal the response (binary, gzip), 16 MiB cap boundary (small cap injected); `network/fetchSession.test.ts` (extend): `fetchBinary` shares caps, revoke and silent kill.
- [x] `bridge/persephoneFetchMethods.test.ts`: gate raised inside the handler with Persephone's text and **no** `boardCode`; mode `internet`/`full` forwarded.
- [x] `webview/persephone/fetchWire.test.ts` (injected DOM objects, real `globalThis.Response` where available): each `init` rule and message, class of each error (`TypeError` for non-string url and the three unsupported keys, plain `Error` for the rest, `AbortError`), body conversion (view with offset, `Blob`, dropped types), answer timeout formula, abort before/during/after, 204/205/304 with `null` body, binary round trip into `arrayBuffer()`, headers/`status`/`statusText`, `url === ""`, `redirected === false`.

Integration (VS Code test host, same fake-webview pattern as `src/test/execute/execute.integration.test.ts:36-60`):
- [x] `src/test/execute/persephoneJobs.integration.test.ts`: real children (`test-fixtures/boards/exec/scripts`): `shell:true` pipeline, `shell:false`, `shell:"<path to node>"`, stdin write/endStdin round trip, binary output byte-exact, 40 MiB of output with a slow acknowledger (lossless, host memory bounded), no timeout (a job outliving 300 s is not simulated: assert no timer is armed), `kill()` kills the tree (grandchild gone), `kill("SIGINT")` on POSIX, page reload kills silently, panel dispose kills, grant revoked mid-run kills, denied start -> rejection with the Persephone text and no process, missing node script text, `PERSEPHONE_BOARD_DATA` visible and caller value overridden, `ELECTRON_*` inherited names absent, relative `cwd`, default `cwd` = board folder.
- [x] `src/test/network/persephoneFetch.integration.test.ts`: a local `http` server (loopback) under `"full"`: GET/POST bytes round trip, gzip body, 204/304, redirect chain with `maxRedirects` 0/1, 3xx without Location, 16 MiB boundary, header duplicates, abort mid-flight; the same server under `"internet"` -> plain `Error` with the `"network"` text (loopback refused, redirect to loopback refused); `network: false` -> same text.
- [x] Test fixtures: `test-fixtures/boards/persephone-exec/` and `.../persephone-fetch/` (manifest with `execute: true` / `network: "full"`, a page that exercises the members and reports through its bridge into a store the test reads, pattern `src/test/bridge/boardBridge.integration.test.ts:75-104`).
- [x] `window.boardApi.execute/network` regression: the existing `execute.integration.test.ts`, `executeSession`, `fetchSession`, `boardApi.test.ts` suites pass unmodified (additive options only).

### Phase 5. Verification (main session, not delegated)

- [ ] `npm test` passes. In the test instance, with the persephone fixtures: run the members in a tab board, an editor board and a view; screenshot/console check; denial paths with an ungranted board; then copy a fixture board
  unchanged to Persephone only if the user asks (epic exit).
- [ ] Edit `doc/persephone-subset.md`: the measurements (M-series of this task), the `TypeError`->plain `Error` correction of 2.4, the idle-mode cap behaviour, the `command`-string fix, the cwd rule, and the difference list above (US-044 input).

## Concerns / Open questions

1. **Contract correction.** 2.4 says unknown `init` keys, bad `headers` and bad `body` are `TypeError`. In Persephone they are validated on the host and arrive as plain `Error` (`board-fetch.ts:55-70`, `wire-error.ts:28-35`); a non-string body is not an error at all, it is dropped (`fetch-api.ts:39-44`). This task follows the source and fixes the contract text in Phase 5. Dropping a wrong-typed body silently is a footgun kept for exact parity; say so if you would rather throw (a board that works there would then fail here).
2. **64 MiB cap behaviour** (decision 12 fixed the number, not the action). Proposed: buffered mode kills the job and rejects the getter; idle mode releases memory and keeps running (D5). Alternative: reject only, never kill. Needs a yes.
3. **Host flow control.** The ack/pause window (D4) is more machinery than a plain post-and-forget, but it is the only way to honour "bounded queue, no dropping" with a request/event transport; the cost is one tiny message per output batch and a stalled child if the page stops acknowledging (it cannot while alive: `retainContextWhenHidden`). Simpler alternative: no window, unbounded VS Code message queue, risk of memory growth on a fast producer. Recommended: the window.
4. **Per-panel/total caps** (8 / 32, kept per the contract) are low for a board that spawns a worker pool; they are documented, not raised here. Raising `MAX_JOBS_PER_PANEL` is a one-constant change if you want it.
5. **Exit timing with orphaned pipe holders.** Persephone's `exit` waits for `close`, so `cmd /c start ...` or a daemonising grandchild delays it indefinitely; we keep the existing 500 ms grace after the real `exit` (D2 item f), so `exit` can arrive earlier than in Persephone for such trees. Judged harmless and an improvement.
6. **`executeNode` runtime** is the extension host's Electron Node, not Node 24 (decision 12). `process.versions.node` goes in the guide; `node:sqlite` boards are Persephone-first. A `process.execPath` that is not a Node-capable Electron (a future host) is not handled.
7. **Request body cap 1 MiB** (kept) against a symmetrical 16 MiB response cap: uploads of binary files through `fetch` fail here. Raising it is one constant plus the page-visible message; not done because the contract says keep request caps.
8. **Header and error text exactness.** Raw Node error messages are forwarded (parity with Persephone, which forwards its own Node text); the old fixed-class texts stay for `network.fetch` and the log. The text of the network errors can differ between Node versions of the two hosts; boards must not parse them.
9. **Non-`file:` board folders** (virtual workspaces) cannot run processes; the `error` text is ours. Board sources are `file:` today (`fs/workspaceRoots.ts:17-22` leaves `fsPath` undefined otherwise).
10. **Wire binary support** may force the base64 fallback (step 0.1), which costs a third more bytes on the wire and CPU for 4 MiB messages; decided by measurement, no design change.

## Acceptance criteria

- [ ] `persephone.execute`, `executeNode`, `getJobs`, `fetch` exist at the first board script of every page kind and are absent when the corresponding fragment fails to build (US-039's guard), never stubbed.
- [ ] `execute` follows Persephone: default shell run, `shell:false` direct (Linux split), `shell:"<shell>"`, default cwd = board folder, merged env with `PERSEPHONE_BOARD_DATA` forced, `name` shown by `getJobs`, no default timeout, no output drop, raw `Uint8Array` chunks, `exit {code, signal}`, `error` events for spawn failures and permission denial (`permission-denied: "execute" is not enabled in board-manifest.json`), never a synchronous throw.
- [ ] The handle is the copied state machine: streaming/buffered mixing rules, replay, `getJson` rules and `RunnerError` props identical; the only edit is the documented 64 MiB cap, tested in both modes.
- [ ] `executeNode` runs the script on the extension host's Node with `NODE_NO_WARNINGS=1`, `shell` ignored, missing script -> `Node script not found: <abs>` as an `error` event.
- [ ] `getJobs()` lists only this page's live jobs with control-only entries; `kill` ends the whole tree; board `kill(signal)` sends one signal on POSIX without escalation; reload, panel close, grant revocation and extension deactivation kill the jobs without events for dead ids.
- [ ] Output is lossless under a slow page (flow control), bounded on the host, byte-exact for binary.
- [ ] `fetch` returns a real `Response`: `status`, `statusText`, `headers`, binary body, `url === ""`, `redirected === false`, `null` body for 204/205/304; request bodies string/ArrayBuffer/view/Blob; `signal` aborts as `AbortError`; `timeout`/`maxRedirects` clamped; `tor`, `proxy`, `rejectUnauthorized:false` rejected with the documented `TypeError`.
- [ ] Gate: `network:false` and `"internet"` refusals (loopback, private, link-local, redirect hops) reject a **plain** `Error` with `permission-denied: "network" is not enabled in board-manifest.json`; `network` never widens the page CSP.
- [ ] Every VS Code limit fails with a plain `Error` whose message names the limit; the difference list is recorded in `doc/persephone-subset.md`.
- [ ] `window.boardApi.execute` / `.network` and their existing test suites are unchanged and green; `npm test` passes; documentation (`doc/persephone-subset.md`, dashboard by the main session) updated.

## Notes

### 2026-11-28
- Written against the tree after US-038 and the first part of US-039 (`permissionDeniedMessage`, `BridgeClient.fire/request({timeoutMs})`, `BridgeFailure.boardCode`, `PERSEPHONE_METHODS`).
  `src/webview/persephone/` did not exist yet when this was written; Phase 0.2 re-checks.

- 2026-11-28 (implementation, Sonnet): Phases 1 to 4 done as written, with these deltas. (1) **Binary on the wire**: host -> page output chunks and response bodies are `Uint8Array` (`HOST_BYTES_AS_BASE64 = false`, `src/bridge/protocol.ts`); page -> host binary (stdin, request bodies) is always base64 (`bytes.ts`, US-041: webview messages are JSON only), as `{ text }` / `{ base64 }` on stdin and `body` / `bodyBase64` in the fetch init. No separate `wireBytes.ts`: the one flag is the fallback. The real-webview test (`src/test/bridge/persephoneProcessesNetwork.integration.test.ts`, fixtures `persephone-exec` and `persephone-fetch`) asserts byte-exact binary output (70000 bytes), 24 MiB streamed through the acknowledging page and a 3 MiB response body; its result is recorded below. (2) **64 MiB cap, review decision**: in buffered mode the job is killed and the handle ends with an `error` event carrying the named text (getters reject with it); idle mode releases and keeps running; streaming is uncapped. (3) `FetchFailure` gained a 5th constructor argument `detail` (the page text) and `responseTooLarge()`; `FailureClass` gained `response too large` and `too many requests`; `FetchResult.raw`; `RunnerDeps.binary`. `PersephoneDeps.fetchDom` (required) carries `Response`/`DOMException`/`Blob` from `installPersephone.ts`; `helpers.ts` has a fake. (4) Test files: the interactive runner tests are `processRunnerInteractive.test.ts`, the fetch runner / session additions are `fetchRunnerPersephone.test.ts` and `fetchSessionBinary.test.ts` (new files, the existing suites are untouched except `fetchSession.test.ts`'s `RESULT` fixture gaining `raw`). The "no timer armed" integration assertion is covered by the unit test (a 1 ms `timeoutMs` does not end the run) plus a 1.2 s job that ends by itself. (5) The persephone-core and compose key lists gained `execute`, `executeNode`, `fetch`, `getJobs`. Not done (main session): Phase 0.1 to 0.3 and Phase 5 (test-instance screenshots, `doc/persephone-subset.md` edits, dashboard).

## Review (main session, 2026-11-28)

Approved. Decisions on the concerns:
- 64 MiB cap: as proposed. In buffered mode (`getText`/`getJson`/`getBytes`) the job is killed and an `error` event is emitted with a
  clear message. In streaming mode nothing is buffered, so there is no cap.
- Ack-based flow control (pause at 4 MiB in flight, resume at 1 MiB): build it. It is what keeps the webview's memory bounded without dropping output.
- The 8/32 job caps and the 1 MiB request cap stay (documented VS Code limits). Persephone's silent drop of a wrong-typed `fetch` body: keep it (match the source).
- The contract correction (host-validated `init` errors are plain `Error`): apply it in Phase 5.
- Phase 0 binary `postMessage`: the implementer verifies it in the integration test (`Uint8Array`/`ArrayBuffer` both ways) and falls back to
  base64 only if it fails. No separate main-session measurement.
- Implement only after US-039 has landed. Reconcile the file and deps names with the landed `src/webview/persephone/` first.

