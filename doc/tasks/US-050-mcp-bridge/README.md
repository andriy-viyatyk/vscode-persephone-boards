---
id: US-050
kind: task
title: "Bridge persephone-vscode: stdio MCP server, window selection, relay"
status: done
epic: EPIC-009
priority: high
dependsOn: [US-048]
created: 2026-11-28
updated: 2026-11-29
completed: 2026-11-29
tags: [mcp, bridge, agent]
---

# US-050: Bridge persephone-vscode: stdio MCP server, window selection, relay

**Epic:** [EPIC-009](../../epics/EPIC-009.md). Uses the window server and the registry file of
[US-048](../US-048-mcp-window-server/README.md).

## Goal

Claude Code and Codex start MCP servers as subprocesses over stdio. The **bridge** is that subprocess: a plain Node script,
bundled by esbuild as a second entry, with no `vscode` import and no dependencies. It

1. speaks MCP over stdio (newline-delimited JSON-RPC),
2. answers `initialize`, `ping`, notifications and `tools/list` **locally**, so the server is always usable and the window
   choice can wait until a tool is called,
3. picks the right VS Code window **lazily, at the first `tools/call`**: `--workspace` / `PERSEPHONE_VSCODE_WORKSPACE`, then
   `process.cwd()`, then MCP `roots`, then the only live window; otherwise an error that lists the windows,
4. relays `tools/call` to the window's HTTP server with the bearer token, and re-reads the registry when the window goes away
   (a VS Code reload changes port and token),
5. logs its choice to stderr.

The extension copies the bundled script to the stable path `~/.persephone-vscode/bin/persephone-vscode-mcp.js` when MCP is
enabled, only when the content differs, so an MCP config survives extension updates.

## Background

Verified against the source and the MCP spec 2025-06-18.

### Existing code

- `esbuild.js`: an array `builds` of `{ ...shared, entryPoints, outfile, platform, format, target }`; `shared` sets
  `bundle: true`, `sourcemap: !production`, `minify: production`, `plugins: [problemMatcher]`; the extension build has
  `platform: 'node'`, `format: 'cjs'`, `target: 'node22'`, `external: ['vscode']`. The bridge is a third node entry:
  `src/mcp/bridge/bridgeMain.ts` to `dist/mcp/persephone-vscode-mcp.js`.
- `.vscodeignore` does not exclude `dist/`, so the bundled bridge ships in the `.vsix`; `npm test` compiles first
  (`pretest`), so `dist/mcp/...` exists for tests.
- US-048 modules reused (all without `vscode`): `src/mcp/jsonRpc.ts`, `src/mcp/serverInstructions.ts`, the tool definition
  (this task asks US-048 to put it in `src/mcp/callToolDefinition.ts`, separate from the adapter mapping, so the bridge
  bundle does not pull `callAdapter` or `ai-vision`), `src/mcp/processAlive.ts`, and the `WindowEntry` /
  `parseWindowEntry` / `registryDir()` of `src/mcp/windowRegistry.ts` (writer functions are tree-shaken or live in a
  second file; the bridge only reads).
- Registry entry (US-048): `{ port, token, pid, workspaceFolders: string[], vscodeVersion? }` in
  `~/.persephone-vscode/windows/<pid>.json`.
- `src/execute/childEnv.ts` documents that the extension host runs with `ELECTRON_RUN_AS_NODE=1` and that
  `process.execPath` is the VS Code (Electron) binary: running a script with it needs `ELECTRON_RUN_AS_NODE=1`. The
  bridge must therefore run unchanged under both plain `node` and Electron-as-node.
- Tests run in VS Code's mocha (`.vscode-test.mjs`); a test can spawn `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, which
  is exactly the production fallback path.

### MCP facts

- **stdio** (basic/transports): messages are newline-delimited and MUST NOT contain embedded newlines; the server MUST NOT
  write anything but valid MCP messages to stdout; logging goes to stderr; shutdown: the client closes stdin, the server
  exits.
- **Lifecycle**: the client sends `initialize` (with `protocolVersion`, `capabilities`, `clientInfo`); the server answers
  with the same version if supported, else its latest; then the client sends `notifications/initialized`. `ping` any time.
- **Roots** (client/roots): a client that supports roots declares `capabilities.roots` (optional `listChanged`) in
  `initialize`. The **server** sends `{ "jsonrpc": "2.0", "id": 1, "method": "roots/list" }`; the client answers
  `{ result: { roots: [{ uri: "file:///home/user/projects/myproject", name? }] } }`. The URI MUST be a `file://` URI. A
  client without roots answers `-32601`. `notifications/roots/list_changed` announces a change.
- **tools/call result**: `{ content, isError? }`; an unreachable window is a tool execution error, so it is returned with
  `isError: true` (visible to the model), not as a JSON-RPC error.
- Spec-level `tools/list` is a plain request; the tool list is static in this server, so answering it locally is equivalent.

### Design decisions

**Initialize and tools/list are local.** The window choice needs the client's roots, which can only be requested after
`notifications/initialized`, and a window may not exist yet when the client starts the bridge (VS Code still starting, MCP
not enabled). Answering locally means the client always sees `persephone-vscode` and its `call` tool; the failure, if any,
shows up on the first call with an actionable message. The local answer uses the same constants as the window server
(`SERVER_NAME`, `instructions`, the tool definition), imported, not copied; the bridge is shipped with the extension so they
match its version.

**Relay only `tools/call`.** Every other request method gets its normal local answer (`-32601` for an unknown method, as the
window server would) and every notification is consumed locally (`notifications/cancelled` is not forwarded: the window
server has no cancellation).

**Selection order** (decided in the epic, applied lazily and cached):

1. Explicit: `--workspace <path>` argument, else env `PERSEPHONE_VSCODE_WORKSPACE`. If given and **no** live window contains
   it, that is an error (it names the path and lists the windows); it does not fall through, because a wrong explicit choice
   would silently drive another project.
2. `process.cwd()`.
3. MCP `roots`, only when the client declared the `roots` capability: send `roots/list`, wait up to 3 s, convert each
   `file://` URI with `url.fileURLToPath`, try them in order.
4. The single live window, when exactly one is registered.
5. Otherwise an error listing every live window (`pid`, folders, VS Code version) and the two ways to choose
   (`--workspace`, `PERSEPHONE_VSCODE_WORKSPACE`); with no live window the error says to enable MCP
   (`Persephone Boards: Set up MCP for Agents`).

Matching a path to a window: a window matches when one of its `workspaceFolders` **contains** the path (equal, or an ancestor
folder); compare after `path.resolve` and, where possible, `fs.realpathSync.native` (symlinks, `subst` drives), case-insensitively
on Windows and macOS-style drives (`process.platform === 'win32'`), using `path.relative` (no `..`, not absolute) instead of
string prefixes so `C:\proj2` does not match `C:\proj`. When several folders or windows match, prefer the window with the
**deepest** matching folder; on a tie, the window whose registry file is **newest** (mtime), with a stderr warning that
names the other pids. A window with no folders matches nothing (it can still be the single window).

A **tier that finds nothing falls through to the next tier**, except explicit (tier 1). A tier that finds a match stops.

**Window liveness**: entries whose `pid` is not alive (`isProcessAlive`) are skipped; the bridge never deletes files
(the window server does, US-048). A malformed or unreadable file is skipped with a stderr note.

**Re-selection**: the chosen entry is cached with its pid. Before each relay the bridge checks the cached pid is alive and
its file still exists with the same `port` and `token`; any HTTP failure that means "the window is gone or changed"
(connection refused / reset, `401`, `403`, `404`) triggers **one** re-read of the registry and re-selection with the same
inputs (explicit, cwd, the cached roots, single), then one retry of the same request. Roots are asked once and cached;
`notifications/roots/list_changed` clears that cache. If the retry fails, the call returns an `isError` tool result with
the reason. A `tools/call` already sent is **not** retried after the window answered (only transport failures before a
response are retried): a non-read must not run twice.

**Relay**: `http.request` (no `fetch`, to run on old Node versions) `POST http://127.0.0.1:<port>/mcp` with
`Authorization: Bearer <token>`, `Content-Type: application/json`, `Accept: application/json, text/event-stream`,
`MCP-Protocol-Version: <negotiated>`; `agent: false` (a fresh connection per request, so a reload cannot leave a dead
keep-alive socket). The body is the client's `tools/call` request unchanged (same `id`). `200` with JSON: write the JSON
object to stdout (one line). `202`: ignore. Anything else: a tool error. **No request timeout**: a confirmation dialog
(US-049) can wait up to 10 minutes; the client's own tool timeout is the limit. If the client sends several requests at once
they are relayed concurrently; stdout writes are one `write` per line so lines never interleave.

**Version**: the bridge answers `initialize` with the same negotiation as the server (`2025-06-18`, `2025-03-26`,
`2024-11-05`); the negotiated version goes into the relay's `MCP-Protocol-Version`.

**Install** (`src/mcp/bridgeInstaller.ts`, no `vscode`): `installBridge({ sourcePath, targetPath })` reads the source
(`<extensionPath>/dist/mcp/persephone-vscode-mcp.js`), compares with the target (`Buffer.equals`), writes only if different
or missing: temp file next to the target and `rename` (atomic; if the rename fails with `EBUSY` / `EPERM` because a running
bridge holds it, log and keep the old copy). Creates `~/.persephone-vscode/bin` (`mode: 0o755`). Returns
`{ path, changed }`. `bridgeInstallPath()` returns `path.join(os.homedir(), '.persephone-vscode', 'bin',
'persephone-vscode-mcp.js')`. Called by the controller (US-048) when MCP is enabled (activation and setting change) and by
the setup command (US-051). It also writes nothing when the source file is missing (a development run before `compile`) and
logs that.

### Module split

| Module | Job |
|---|---|
| `src/mcp/bridge/bridgeMain.ts` | `process` wiring only: argv, env, cwd, stdin/stdout/stderr, exit |
| `src/mcp/bridge/stdioTransport.ts` | Split stdin into lines, parse JSON, write a message as one line; handles `end` |
| `src/mcp/bridge/bridgeCore.ts` | `createBridge(deps)`: local answers, request routing, pending `roots/list`, lazy selection, relay with retry |
| `src/mcp/bridge/windowSelection.ts` | Pure: `selectWindow({ entries, explicit, cwd, roots, platform })` returning a window or an error text; path matching helpers |
| `src/mcp/bridge/registryReader.ts` | Read `windows/*.json`, parse, drop dead pids, attach file mtime |
| `src/mcp/bridge/httpRelay.ts` | POST one JSON-RPC request to a window; classify failures as `gone` / `http` / `ok` |
| `src/mcp/bridgeInstaller.ts` | Copy the bundle to the stable path |

`createBridge` takes injected `{ readRegistry, relay, send, askRoots?, log, cwd, explicitWorkspace, now }`, so the tests need
no process, no real directory and no real socket for the logic tests.

## Implementation plan

- [x] US-048 follow-up: move the tool definition constant to `src/mcp/callToolDefinition.ts` (pure); confirm `windowRegistry.ts`
      has a read-only part importable without the writer (split `windowRegistryFile.ts` if needed).
- [x] `src/mcp/bridge/windowSelection.ts`: path matching (resolve, realpath attempt, case rule, `path.relative`), tiers, ties,
      error texts.
- [x] `src/mcp/bridge/registryReader.ts`: read directory, `parseWindowEntry`, `isProcessAlive`, mtime.
- [x] `src/mcp/bridge/httpRelay.ts`: `relayToWindow(entry, request, version)`; failure classes.
- [x] `src/mcp/bridge/stdioTransport.ts`: line framing (handles chunks split mid-line and several lines per chunk; ignores empty
      lines; a JSON parse failure answers `-32700` with `id: null`; an array answers `-32600`).
- [x] `src/mcp/bridge/bridgeCore.ts`: `initialize` (version negotiation, `capabilities: { tools: {} }`, `serverInfo`,
      `instructions`, remembers `roots` capability), `ping`, notifications (`roots/list_changed` clears the roots cache),
      `tools/list` (local), `tools/call` (select, relay, retry, error results), unknown method `-32601`, responses to its own
      `roots/list` request routed by id.
- [x] `src/mcp/bridge/bridgeMain.ts`: parse `--workspace <path>` and `--workspace=<path>`, env fallback, stdio loop, stderr
      log lines (`[persephone-vscode] using window pid 4242 (C:\proj) selected by cwd`), exit when stdin ends.
- [x] `src/mcp/bridgeInstaller.ts`: `installBridge`, `bridgeInstallPath`.
- [x] `esbuild.js`: add the bridge entry (`platform: 'node'`, `format: 'cjs'`, `target: 'node18'` so an older user `node` runs
      it, `sourcemap: false`, `banner: { js: '#!/usr/bin/env node' }`, no `external`).
- [x] `src/mcp/mcpServerController.ts` (US-048): call `installBridge` when enabled (log only on `changed`).
- [x] Tests in `src/test/mcp/bridge/`:
  - [x] `windowSelection.test.ts`: cwd inside a folder; cwd equal to a folder; `C:\proj2` does not match `C:\proj`; case-insensitive
        on win32 only; deepest folder wins; tie goes to the newest file and warns; explicit wins over cwd; explicit with no
        match is an error and does not fall through; roots tried in order; a tier with no match falls through; single window
        fallback; two windows and no match gives the error listing both with `pid` and folders; no windows gives the enable hint;
        a window without folders is only reachable as the single window; dead pids skipped.
  - [x] `stdioTransport.test.ts`: chunked and multi-line input, empty lines, invalid JSON, array body, one write per line.
  - [x] `bridgeCore.test.ts` (fakes): `initialize` answered with no registry read; version negotiation; `tools/list` local with the
        shared definition; `tools/call` selects lazily once and caches; roots asked only when declared and only when cwd
        failed; roots timeout falls through; a relay `gone` failure re-reads the registry and retries once with the new
        port and token; a failure after a response is not retried; no window gives an `isError` result; notifications produce
        no output; unknown method `-32601`; every stdout line is valid JSON with no embedded newline; the choice is logged
        to stderr only.
  - [x] `httpRelay.test.ts` (fake HTTP server on `127.0.0.1:0`): sends the bearer token, `Content-Type`, version header;
        `200` JSON returned; `202`; `401` and refused connection classified `gone`; `500` classified `http`.
  - [x] `bridgeInstaller.test.ts` (temp dir): first install copies; second with equal content reports `changed: false` and does
        not touch mtime; changed source overwrites; missing source writes nothing.
  - [x] `bridgeProcess.test.ts` (smoke): spawn `process.execPath dist/mcp/persephone-vscode-mcp.js` with
        `ELECTRON_RUN_AS_NODE=1`, `PERSEPHONE_VSCODE_WORKSPACE` and a temp `HOME` / `USERPROFILE` holding a registry file that
        points at a fake HTTP window; send `initialize`, `notifications/initialized`, `tools/list`, `tools/call`; assert
        the replies, that stdout holds only JSON lines, and that exiting stdin ends the process. The bundle contains no
        `require("vscode")` and no `ai-vision` (read the file and assert).
- [x] `npm run typecheck`, `npm run lint`, `npm run compile` (the new file exists), `npm test`.

## Concerns / Open questions

1. **Does the client start the bridge in the project folder?** Assumed (epic decision 2) for Claude Code and Codex; verified at
   the exit check (US-052) through the stderr log line. Fallbacks: roots, the single window, `--workspace`. If a client
   starts servers in its own install directory, tier 2 finds nothing and falls through harmlessly (a stray match is only
   possible if the client's cwd lies inside some open workspace folder).
2. **`roots` from Claude Code.** Claude Code's MCP docs say it supports roots and answers `roots/list` with the session's launch directory plus directories added with `--add-dir`, `/add-dir` or `additionalDirectories`, and sends `notifications/roots/list_changed` (read from code.claude.com/docs/en/mcp; not yet tested here). The same docs say Claude Code sets `CLAUDE_PROJECT_DIR` in a stdio server's environment. The epic fixes the order explicit, cwd, roots, single, so this task does not use `CLAUDE_PROJECT_DIR`; if the exit check shows the cwd is wrong under Claude Code for VS Code, adding it as a second candidate of the cwd tier is a one-line change to propose to the user. Codex's docs do not say which directory it starts a stdio server in (only that `cwd` can be set), so for Codex the cwd tier may find nothing and the single-window rule or `--workspace` applies. The code path is built on the spec and degrades to the next tier on a missing
   capability, an error, or the 3 s timeout.
3. **Electron-as-node and old `node`.** The bundle targets Node 18 syntax and uses only `http`, `fs`, `path`, `url`, `os`; the
   VS Code fallback runs it with `ELECTRON_RUN_AS_NODE=1`, which the smoke test exercises with the test VS Code's binary
   (on macOS `process.execPath` in the extension host may be a helper binary rather than the main executable; US-051 decides
   which path it writes into the config and says so).
4. **Two extension versions, one bridge file.** Two different VS Code installs (stable and insiders) with different extension
   versions overwrite the same `bin` file in turn. The window protocol is the stable surface (registry shape + MCP), so
   either copy works; if the shape ever changes, add a `version` to the registry entry and a rule here.
5. **Tool list drift.** `tools/list` comes from the bridge's bundled definition, not the window. They match for the same
   extension version; a stale bridge after a downgrade could advertise a different description. Accepted.
6. **Retry vs double run.** Only failures before any response are retried. A connection reset after the request was sent but
   before the response may mean the call ran; it is reported as an error and **not** retried.
7. **stdout hygiene.** Any `console.log` in shared modules would corrupt the stream; the bundle test and a lint rule
   (`no-console` is not enough as `console.error` is allowed) are covered by the smoke test asserting that stdout is only JSON.
8. **Windows path normalization of `workspaceFolders`.** The window records `uri.fsPath` (drive letter case may differ from the
   agent's cwd); the case-insensitive win32 compare handles that.

## Acceptance criteria

- [ ] `npm run compile` produces `dist/mcp/persephone-vscode-mcp.js`, runnable with `node` and with
      `ELECTRON_RUN_AS_NODE=1 <VS Code binary>`, with no dependency and no `vscode` import.
- [ ] `initialize` and `tools/list` are answered with no window running; the first `tools/call` without a window returns an
      `isError` result that says how to enable MCP.
- [ ] With two windows on two folders, a bridge started with cwd inside window B's folder drives window B; the same with
      `--workspace` and with `PERSEPHONE_VSCODE_WORKSPACE`; `--workspace` outranks cwd.
- [ ] With one window and an unrelated cwd, that window is used; with two windows and no match, the error lists both with their
      folders.
- [ ] A client that advertises `roots` gets a `roots/list` request only when explicit and cwd found nothing, and its roots
      are used.
- [ ] Reloading the window (new port and token) does not break the next call.
- [ ] Dead-pid registry files are ignored; the choice and the reason are logged on stderr; stdout carries only JSON-RPC lines.
- [ ] The extension copies the bridge to `~/.persephone-vscode/bin/persephone-vscode-mcp.js` on activation when MCP is enabled,
      and only when the content differs.
- [ ] Unit and smoke tests pass in `npm test`.
