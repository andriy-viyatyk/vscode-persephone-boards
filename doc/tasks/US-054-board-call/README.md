---
id: US-054
kind: task
title: "Board `persephone.call(path, options?)` over the agent call tree"
status: done
priority: medium
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [bridge, permissions, agent, boards-api]
---

# US-054: Board `persephone.call(path, options?)` over the agent call tree

<!-- Standalone task (no epic). Reverses the EPIC-008 "absent" decision for `call`: allowed because Persephone has the member. -->

## Goal

A board gets `persephone.call(path, options?)`, the member Persephone has, resolved against this extension's agent `call` tree
(the one `persephone_call` and the MCP `call` tool use). Examples:

```js
await persephone.call("commands.execute", { args: ["workbench.action.toggleSidebarVisibility"] });
const size = await persephone.call('settings["editor.fontSize"]');
const node = await persephone.call("commands.$describe");
```

It is gated by the manifest flag `permissions.appScripting: true` plus the user's grant (the existing permission prompt) and returns the
bounded value itself, not the agent's text blocks. No board-facing member is added that Persephone lacks (CLAUDE.md rule); the tree behind
it is ours, so path portability is per path (documented).

## Background

### What Persephone does (verified in `C:\projects\persephone`)

| Item | Finding (file) |
|---|---|
| Page member | `call(path: string, options?: { args?: unknown[]; value?: unknown; maxLength?: number; timeoutMs?: number }): Promise<unknown>` = `mainPort.call(path, options)` (`src/board-shim/bridge-actions-api.ts:36-38`). |
| Page-side validation (plain `Error`, always a rejected promise; `src/board-shim/main-port-channel.ts:54-73`) | disposed port: `"The board page closed or navigated away."`; empty / non-string path: `"persephone.call() needs a non-empty path."`; `args` present and not an array: `"persephone.call() options.args must be an array."`; `timeoutMs` present and not a positive integer: `"persephone.call() options.timeoutMs must be a positive integer."`. `maxLength` is **not** validated on the page. Forwarded request: `{ path, args?, value? (only when the own property exists), maxLength?, timeoutMs? }`. |
| Dead-port guard | `rpc("call")` uses its own pending timeout `BOARD_CALL_DEAD_PORT_GUARD_MS = 2_147_000_000` ms (`main-port-channel.ts:15,38`); on expiry `"persephone.call() timed out."` (`:23`); a failed post becomes `errMessage(error, "Persephone host is unavailable.")` (`:48`). The page never times out by itself for about 24.8 days; the real deadline is the host's. |
| Host validation (`src/main/board-host/rpc/app.ts:34-58`, `runBoardCall`) | non-object request: `"Invalid board call request."`; empty path: `"persephone.call() needs a non-empty path."`; non-array `args`: `"persephone.call() options.args must be an array."`; bad `timeoutMs`: `"Board call timeoutMs must be a positive integer."`. The result goes through `jsonSafe`: `JSON.stringify(...) === undefined` throws `"Board call returned a non-serializable value."`, else `JSON.parse(JSON.stringify(result))`. Every failure is rethrown as `BoardRpcError("error", message)`: **no stable `.code`**, the board sees a plain error. |
| Timeout policy | `resolveBoardCallTimeout(perCall, undefined, runtimeSetting)`: per-call `timeoutMs`, then `boards.callTimeoutMs`, then built-in **30 s** (`src/shared/ai-vision-timeout.ts`). It is the main-to-renderer request timeout (`requestRenderer`, `src/main/renderer-rpc.ts`); expiry text is `PendingRequests`' default `"Request timed out."` (`src/shared/pending-requests.ts:41`); the renderer request is cancelled via `sendCancel`. **Verified (Open question 12d):** `hostRequest` (`board-host/rpc/context.ts`) rethrows `new Error(errMessage(error), { cause })` and `requestRenderer` rethrows the pending-request error unchanged, so the board sees `Request timed out.` as is. |
| Renderer resolution (`src/renderer/api/boards/board-host-rpc.ts:125-163`, `handleBoardCall`) | re-validates path / args / `timeoutMs` (`"Board call needs ..."`); builds `{ path, hints: "never", args?, value?, maxLength: typeof maxLength === "number" ? maxLength : UNBOUNDED_CALL_MAX_LENGTH, timeoutMs? }`. `UNBOUNDED_CALL_MAX_LENGTH = Number.MAX_SAFE_INTEGER` (`src/shared/ai-vision-call-limits.ts`): board calls are **unbounded by default**; an explicit `maxLength` bounds shaped strings or structured results (structured truncation keeps whole values). Gate: `boardRegistry.grant(boardRoot)?.allows("appScripting")`, else `Error(BoardGrant.deny("appScripting").message)` = `permission-denied: "appScripting" is not enabled in board-manifest.json` (`src/shared/board/board-grant.ts`, `BoardGrantDeniedError`). Then `resolveAiCall(context, request, undefined, { page, restricted: () => boardRegistry.isPermitted(boardRoot) ? undefined : "This Board is not permitted to use persephone.call().", callContext })`: **trust is re-checked at resolve time**, so revoking trust blocks an already-mounted board. `result.error` becomes `throw new Error(result.error)`; on success `result.result` is returned (no `shown`/`total`/`truncated`, no hints). Errors are wrapped `new Error(errMessage(error, "Board call failed."), { cause })`. |
| Root | `ScriptContext({ page: contextEditor, origin: "board" })`: the renderer-side, page-scoped tree rooted at **the page hosting this Board**, found from the Board editor's owner id (not the active tab). `main.*` and `windows[i].*` (MCP-only routing) are not reachable; `boards` (inventory and lifecycle) and `tools` are. Examples `page.grouped.content`, `page.editor.$describe` (`assets/guides/agents/boards/files-and-app-access.md:123-174`). |
| `$describe` | Resolver feature of `ai-vision` 1.5.x (`dist/core/resolver.js:42-46`, `dist/core/hint.js buildDescription`): a final `.$describe` returns `{ path, kind, summary, members[], children[] (each with an absolute `path`), overview?, help?, identity?, restricted? }`, answered before the node's `restricted()` gate; on a node without a descriptor it returns the error `"<path>" has no AiVision descriptor; nothing to describe. Its value is shown instead.` Our dependency is `ai-vision ~1.5.1` (`package.json:467`), so it works here with no code. |
| Permission wording | `assets/guides/agents/boards/permissions.md:30`: "Control Persephone: run app scripts, open and change pages, use agent tools." marked **Full access**. Denial row (`:50`): "The bridge call rejects with `permission-denied`". |
| Version | `bridge-versions.md` has no entry for the version that introduced `call`; the member is already documented in the 1.57.0 entry (`openRawLink inPlace` works "without an `appScripting` grant") and in 1.59.0 (`$help` / `$describe` through `persephone.call()`). Persephone's bridge is 1.68.0 (`src/shared/board-bridge-version.ts`); ours is pinned **1.67.0** (`src/bridge/persephoneVersion.ts:11`). So the member is inside the mirrored contract. **Resolved (Open question 12a):** Persephone's git history only shows `call` inside the shim split of 2026-11-11 (it moved with `mainPort.call`) and the guides never date it, so the exact introduction stays unknown; the sample declares `minBridgeVersion: "1.59.0"` (the first version whose guide documents `$help` / `$describe` through `persephone.call()`), and `portableBoards.test.ts` pins `call: '1.59.0'`. |
| Root `kind` (Open question 12b, resolved) | Persephone's root descriptor is `kind: "Persephone"` (`src/renderer/scripting/ai-vision/root.ts:294`); ours is `"VsCode"` (`agentTree.ts`). The portable host probe is `(await persephone.call("$describe")).kind`, documented in the guides and `doc/persephone-subset.md` section 2.7. |
| Resolver, `args` + `value` (Open question 12c, resolved) | `ai-vision` 1.5.1 `resolveCall` answers `error: "\"args\" and \"value\" are mutually exclusive: call a method, or assign a property, not both."` (`dist/core/resolver.js:22-23`). The host handler rejects the combination up front with that exact text. The resolver also turns `undefined` (also nested) into `null`, so the `Board call returned a non-serializable value.` guard is only a backstop. |
| Persephone-tree-only features (not reproduced) | `events.wait()` cursor per board frame; `boardThemeMethodOf` routing of `themes.*` paths to `boardThemes`; `page.*` and `tools.*` nodes. |

### What this extension has today (verified)

- `permissions.appScripting` is **parsed and ignored**: `src/board/boardPermissions.ts` has it in `BoardPermissionFlags`, `normalizePermissions` and
  `IGNORED_FLAGS`, so `permissionIssues` warns `"appScripting" has no effect in VS Code.` It is not in `PrivilegedRequest` (the four granted flags:
  `fileSystem`, `execute`, `network`, `openExternal`), so a board asking only `appScripting` is `state: 'none'` and gets no prompt.
- Grant plumbing: `src/permissions/effectiveGrant.ts` (`computeEffectiveGrant`: manifest request + stored grant hash + Workspace Trust + session deny;
  `permissionDeniedMessage(flag)` already returns Persephone's exact `permission-denied: "<flag>" is not enabled in board-manifest.json`),
  `src/permissions/grantStore.ts` (`requestHash` = sha256 of `canonicalRequestKey`), `src/permissions/trustPromptText.ts` (uses `describeRequest`),
  `src/board/boardPermissions.ts` (`PermissionNeed`, `requestAllows`, `isPrivileged`, `canonicalRequestKey`, `describeRequest`).
  `BoardBridge.dispatch` (`src/bridge/boardBridge.ts`) reads the grant **live** per call, so a Reset or deny applies at once.
- Bridge errors: a handler throwing anything but `BridgeFailure` is answered `{ code: 'internal', message: 'internal error' }` (`boardBridge.ts toBridgeError`),
  so the call handler must throw `BridgeFailure` carrying Persephone's text. The page maps it with `toBoardError` (`src/webview/persephone/errors.ts`): no `boardCode`
  gives a plain `Error(message)`, which is Persephone's shape. `HOST_UNAVAILABLE_MESSAGE` (`"Persephone host is unavailable."`) exists there already.
- Page side: `src/webview/persephone/actions-api.ts` ports Persephone's `bridge-actions-api.ts` (`call` belongs there); wire names are in `PERSEPHONE_METHODS`
  (`src/bridge/protocol.ts`); `BridgeClient.request(method, params, { timeoutMs })` (`src/webview/bridgeClient.ts`) takes a per-call answer timeout (default 30 s);
  `NO_TIMEOUT_MS = 2_147_483_647` exists in `protocol.ts`.
- Method tables are assembled in `attachBoardBridge` (`src/host/boardBridgeAttach.ts`, `baseMethods`); extension-wide services arrive through `AttachOptions` from
  `extension.ts` (`hooks.attach`). Its `page` argument (the live page record) gives the board's own page id.
- The agent root is built in `extension.ts` (`createAgentTree`, ~line 169) **after** `host`/`hooks` (it needs `host`, `pages`, `slots`), so the board call port must be
  late-bound (a holder assigned after the tree exists).
- `src/agent/callAdapter.ts` `createCallAdapter.invoke`: `parseCallInput`, `classifyCall` (`src/agent/callClassifier.ts`: read / method / assign), the Restricted Mode refusal for
  non-reads (`restrictedModeRefusal`, `deps.isTrusted()`), `resolveCall` from ai-vision with `maxLength` clamped to `MAX_REQUEST_LENGTH = 50_000`, `markAppResult`, image splitting,
  `capBlocks` (`MAX_RESULT_CHARS = 60_000`). It returns `CallOutcome { blocks, images, isError }`: text for an agent, not a value.
  ai-vision's `ICallRequest` is `{ path, args, value, hints, maxLength }` (**no** `timeoutMs`); `ICallResult` carries `result`, `error`, `code`, `resolvedUpTo`, `warning`, `hint`,
  `truncated`, `totalLength`, `shown`, `total`, `pending`, `attention`, `events`.
- User confirmation lives in the chat tool (`src/chatTool/`) and the MCP layer, **not** in the adapter, so the board path adds none (as Persephone).
- Places that say `call` is absent: `doc/persephone-subset.md:999` (absent table row), `:952` ("`call` is the agent's, not the board's"), `:1088` (`appScripting` parsed and ignored),
  `:820` (the `network` note mentioning `appScripting`, a pointer only); `src/agent/guides/guidePages.ts:244-248` (`guides["boards-api"]` absent list) and `:150-168` (permissions list);
  `src/test/webview/persephone/compose.test.ts:27` (asserts `call` absent).
- Node surface relevant to blocking: `boards` (`src/agent/nodes/boardsNode.ts`): `list`, `search`, `templates`, `create`, `pages`, per board `files`, `open`, `reload`,
  `associate`, `dissociate`, `pages`; `extensions`: `search`, `count`, `activate`; `commands`: `search`, `count`, `execute`; `settings`: `search`, `update`, `reset`;
  `testInstance` and `screen` drive a second VS Code window.

## Design decisions

> **Reversed by US-073 (2026-11-30):** decision 3's blocked branches (`testInstance`, `screen`, `boards.pages`, `boards.create`, `associate`, `dissociate`) and the image rejection of decision 4 were removed for Persephone parity: a board with `appScripting` reaches the whole tree and gets images as plain values. Only the protected settings writes remain refused.

1. **Gate (binding).** `permissions.appScripting: true` becomes an acted-on flag.
   - `src/board/boardPermissions.ts`: add `appScripting` to `PrivilegedRequest`, `NO_REQUEST`, `requestFromFlags`, `isPrivileged`, `requestAllows` (new `PermissionNeed` `'appScripting'`);
     remove it from `IGNORED_FLAGS`; `canonicalRequestKey` appends an `app` part (keys of boards without the flag stay byte-identical, so stored grants stay valid; a board that now asks
     `appScripting` gets a prompt because its hash differs). Do **not** bump the `v2|` prefix.
   - `describeRequest` line: **"Control VS Code: run commands, change settings, use terminals and tasks."** (at least as strong as Persephone's). Mark it Full access wherever the other lines
     carry that mark. Check every consumer of `describeRequest` / `PrivilegedRequest`: `src/permissions/trustPromptText.ts`, `src/settingsPage/pageModel.ts`,
     `src/agent/vscode/boardsPort.ts:53`, `src/agent/nodes/boardsNode.ts:28,159` (`requestedFlags` / `grantedFlags` gain `appScripting`), and the fakes (`src/test/helpers/fakeGrant.ts`, `src/test/agent/fakeBoardPorts.ts`).
   - Runtime gate inside the new handler (not `method.requires`: the denial text must be Persephone's exact text, as `persephoneOpenMethods.ts` does for `openExternal`):
     manifest does not request it: reject `permissionDeniedMessage('appScripting')`; requested but not effective (`ungranted`, `denied`, `restricted`): reject
     `This Board is not permitted to use persephone.call().` (Persephone's trust-revoked text). Evaluated **per call from the live grant**.
   - No per-call confirmation. Restricted Mode: the adapter's rule is reused (a non-read is refused when the workspace is untrusted), for every board source: reads work, commands do not.
     Reuse `classifyCall` and the refusal text; do not copy the logic.
2. **Root: this extension's tree, no `page` node in v1 (decision).** Persephone roots at the hosting page because its tree is page-scoped and scripting the own page is the main use
   (`page.grouped.content`). Our tree is the window-global VS Code tree, the board's page already owns its DOM, and what a `page` node would add (console, errors, snapshot, click, eval of itself)
   is agent debugging, done through `boards[x].pages[pN]`. A `page` node would be a new node with no Persephone-compatible members and no consumer. So `page` is an unknown path (the resolver's own
   unknown-member error with candidates). Host detection: `persephone.call("$describe")` returns our root descriptor with `kind: "VsCode"` (`aiVision.kind` in `agentTree.ts`). Before documenting a
   portable recipe, verify Persephone's root `kind` (Open question 12); until then document the VS Code probe and "wrap host-specific paths in try/catch". See Open question 3.
3. **Blocked branches for board callers (decision).** A filter on the path, using the resolver's own `parsePath` (via `loadAiVision()`), so filter and resolver cannot disagree on syntax. It runs in
   the board-call module **before** classification and resolution. Blocked calls reject a plain `Error`: `persephone.call() cannot reach "<branch>" from a board.`
   - top level: `testInstance`, `screen` (they drive another VS Code window and take screenshots);
   - `boards.pages` and `boards[...].pages` at any depth, including the board's own page and other boards' `app` models (eval / click / type / snapshot / console: the one route to script another board);
   - `boards.create`, `boards[...].associate`, `boards[...].dissociate` (write board files that later ask for permissions; rewrite editor associations: persistence and hijack vectors).
   - Allowed: `boards.list/search/templates` reads, `boards[x]` summaries, `open` and `reload` (lifecycle only; opening still shows that board's own prompt; Persephone's `boards` is reachable too),
     and `extensions` (`search`, `count`, `activate` are harmless).
   - Recommended extra (decide at review, Open question 2): refuse `settings.update` / `settings.reset` / assignment for keys starting `persephoneBoards.` or `security.workspace.trust.`.
   - Defense in depth: the board root is a thin wrapper over the agent root that does not list `testInstance` / `screen` in `members` or `provide`, so a missed syntax form still cannot reach them.
     The blocked table lives in one place with one test row per entry plus syntax variants (`boards . pages`, `boards["x"]["pages"]`, quoted/escaped forms, `$help` / `$describe` suffix, inline `()`).
4. **Results as values (decision).** Persephone returns the value; the adapter returns text. Add a board-facing function beside `CallAdapter` that runs the same prefix as
   `createCallAdapter.invoke` up to `resolveCall` with `hints: 'never'`, then returns the plain value: `error` rejects `Error(result.error)` (resolver text; `code` / `resolvedUpTo` dropped, as Persephone);
   success returns `result.result`; `$describe` / `$help` results unchanged. To avoid duplicating the adapter, extract the shared prefix (parse, seen-kinds, classify, Restricted Mode refusal, request build,
   `resolveCall`) from `callAdapter.ts` into one exported function used by both; the adapter keeps `markAppResult`, image splitting and text blocks.
   - Bounding (differs from Persephone's unbounded default, documented): default `maxLength` = `BOARD_CALL_MAX_LENGTH` (propose 1,000,000 characters), explicit `options.maxLength` clamps to it; the
     serialized result is capped at `BOARD_CALL_MAX_BYTES` (propose 1 MiB) and over it rejects `Board call result is too large; narrow the path or lower maxLength.`
     The value becomes clone-safe by Persephone's rule (`JSON.stringify` of `undefined` throws `Board call returned a non-serializable value.`, then `JSON.parse(JSON.stringify(v))`) after `toJsonSafe`
     (`src/agent/jsonSafe.ts`, for Uri / Position / Range). Image results: reject `Board call returned an image; not supported.` in v1.
   - Warnings, hints, `events`, `attention` are dropped (Persephone returns only the value). `pending: true` (a dialog is open) rejects with a clear text (Open question 4).
5. **Transport (decision).** Page -> `client.request('persephone.call', { request }, { timeoutMs })` -> `BoardBridge` -> new module `src/bridge/persephoneCallMethods.ts` (one job: validate the untrusted
   params, gate, delegate to a port). The tree and every VS Code call run only in the extension host; the page holds no tree.
   - `BoardCallPort` (new `src/agent/boardCall.ts`, no `vscode` import): `call(entry, request): Promise<unknown>` over the board root wrapper, the path filter, the shared resolve step and the trust state.
     Created in `extension.ts` after `createAgentTree`, passed through `AttachOptions.boardCall` (late-bound holder). No port (tests) rejects `Persephone host is unavailable.`
   - Handler validation (all params untrusted): `params.request` an object (`"Invalid board call request."`); `path` non-empty string (`"persephone.call() needs a non-empty path."`); `args` an array
     (`"persephone.call() options.args must be an array."`); `maxLength` a positive safe integer (`"persephone.call() options.maxLength must be a positive integer."`, stricter than Persephone, documented);
     `timeoutMs` a positive integer (`"Board call timeoutMs must be a positive integer."`); caps on path length (propose 4,096) and `args` JSON size (propose 256 KiB; `src/bridge/jsonLimits.ts`);
     reject `args` + `value` together (`"persephone.call() options.args and options.value cannot be combined."`; Persephone only documents it: match the resolver's own behaviour if it errors).
   - Timeouts: the page requests with Persephone's guard 2_147_000_000 ms and, on expiry, `persephone.call() timed out.`; the host deadline is per-call `timeoutMs`, else 30 s (no `boards.callTimeoutMs`
     equivalent), via `raceTimeout` (`src/agent/withTimeout.ts`). Expiry rejects `Request timed out.` The VS Code work is **not cancelled** (a command that opened a dialog cannot be); document it.
   - Error shape: `new BridgeFailure('permission-denied' | 'invalid-params' | 'internal', message)` so the message survives; the board sees a plain `Error` without `.code`.
   - Page-side checks run first in `actions-api.ts` (the four Persephone texts, same order) so a bad call never leaves the page.
   - Never log `args` (may carry secrets); the existing `onError` hook records only code and message.
   - Concurrency cap per board (propose 8 in flight, `Too many persephone.call() requests in flight.`); Open question 7.
6. **Docs.** `doc/persephone-subset.md` (move `call` from the absent list to the supported members with this contract, VS Code differences: our tree, no `page`, blocked branches, bounded results, 30 s default,
   portability per path, host detection; fix `:952`, `:1088`, the section 4 permission mapping), a one-line "reversed by US-054" pointer in `doc/epics/EPIC-008.md` (do not rewrite history),
   `src/agent/guides/guidePages.ts` (`guides["boards-api"]` absent list `:244-248` and member list; `guides["boards"]` permission list `:150-168`), `README.md` (board API summary ~line 21 and the Permissions
   section ~line 119), `skills/persephone-boards/SKILL.md` (permission advice at step 4). Security note: `appScripting` together with `execute` equals the user's full rights; viewer boards that open untrusted
   documents must never request it.
7. **Sample.** New small board `samples/workspace/.boards/app-call-board` (the dev-tool board is already permission-heavy; keep this one isolated): `permissions: { "appScripting": true }`,
   `minBridgeVersion: "1.59.0"`, a "Toggle sidebar" button (`commands.execute`, `workbench.action.toggleSidebarVisibility`), a button reading `settings["editor.fontSize"]`, a line showing the root `$describe` kind,
   a button calling a blocked path to show the error; errors printed with `catch (e) { out.textContent = e.message }`. Copy `board-base.css` (a drift test compares it with `templates/_shared`) and use `--p-*` variables only.

## Implementation plan

- [x] Close the unverified items listed in Open question 12 (introduction version, Persephone root `kind`, resolver behaviour for `args` + `value`, end-to-end timeout text) and amend the Background table.
- [x] `src/board/boardPermissions.ts`: act on `appScripting` (types, `NO_REQUEST`, `requestFromFlags`, `isPrivileged`, `requestAllows`, `PermissionNeed`, `canonicalRequestKey`, `describeRequest`, `IGNORED_FLAGS`);
      then `src/permissions/effectiveGrant.ts` (`features()`, `explainDenial`), `src/permissions/grantStore.ts`, `src/permissions/permissionService.ts` (prompt / toast triggers use `isPrivileged`),
      `src/permissions/trustPromptText.ts`, `src/settingsPage/pageModel.ts`, `src/agent/vscode/boardsPort.ts`, `src/agent/nodes/boardsNode.ts` and the fakes.
- [x] `src/agent/boardCallFilter.ts` (new, no `vscode`): the blocked table, `checkBoardPath(path)` via `parsePath`, and the root wrapper hiding `testInstance` / `screen`.
- [x] `src/agent/callAdapter.ts`: extract the shared prefix into one exported function; `src/test/agent/callAdapter.test.ts` stays green unchanged.
- [x] `src/agent/boardCall.ts` (new): `createBoardCallPort(...)` returning the bounded value; constants `BOARD_CALL_MAX_LENGTH`, `BOARD_CALL_MAX_BYTES`, `BOARD_CALL_DEFAULT_TIMEOUT_MS = 30_000`; timeout via `raceTimeout`; concurrency cap.
- [x] `src/bridge/protocol.ts`: `PERSEPHONE_METHODS.call = 'persephone.call'` and `PERSEPHONE_CALL_GUARD_MS = 2_147_000_000`.
- [x] `src/bridge/persephoneCallMethods.ts` (new): validation, grant gate with Persephone's texts, delegate, `BridgeFailure` mapping.
- [x] `src/host/boardBridgeAttach.ts` and `src/extension.ts`: `AttachOptions.boardCall` (late-bound holder), add the methods to `baseMethods`, build the port after `createAgentTree`.
- [x] `src/webview/persephone/actions-api.ts`: `call(path, options?)` with the page-side validation, guard timeout and `toBoardError`; check the webview bundle builds (`npm run compile`).
- [x] Tests (below); update `src/test/webview/persephone/compose.test.ts:27` (`call` is no longer absent), `src/test/board/boardPermissions.test.ts`, `src/test/permissions/*`, `src/test/settingsPage/pageModel.test.ts`, `src/test/agent/boardsNode.test.ts` for the new flag.
- [x] Sample board `samples/workspace/.boards/app-call-board` (Design 7).
- [x] Docs (Design 6); run `src/test/agent/guides.test.ts`.
- [x] `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test` (1945 passing, 0 failing), `npm run package` done.
- [ ] Verify in the isolated test instance (CDP): the sample's buttons, the prompt wording, a board without the flag, a blocked path, Restricted Mode (left to the main session; not run by the implementer).

## Implementation notes (deviations and review decisions)

- **Review decisions applied:** Open question 2 adopted (`settings.update` / `settings.reset` and assignments of keys starting `persephoneBoards.` or `security.workspace.trust.`, case-insensitive, inline and `args` forms, tested in `boardCallFilter.test.ts` and `boardCall.test.ts`); no `page` node; a pending answer rejects with the proposed text; caps 1,000,000 characters / 1 MiB and 8 in flight; existing grants stay valid (canonical key only gains `;app`, tested through `canonicalRequestKey`, `requestHash` and `computeEffectiveGrant`).
- **Shared prefix:** extracted into `src/agent/callResolve.ts` (`resolveCallRequest`, `restrictedModeRefusal`, re-exported from `callAdapter.ts`); `callAdapter.test.ts` is unchanged and green.
- **Pending:** the resolver never sets `ICallResult.pending`; the nodes answer `{ pending: true, note }` inside the result, so the port rejects on either.
- **Uri / Position:** the resolver's shaper turns a raw class instance into `{ kind, note }` before the port sees it; nodes already return plain data (`toJsonSafe`), which passes through. The port applies `toJsonSafe` with the board limits as a second pass; the acceptance wording "Uri / Position values come back plain" holds for what the nodes return.
- **In-flight slots** are released when the work settles, not at the board's deadline, so a hung command keeps its slot.
- **Port keyed by board id** (`call(boardId, request)`), not by the entry object, so `src/agent/boardCall.ts` needs no board types.
- `describeRequest` has no "Full access" marker for any flag today, so the new line is plain text.
- `persephoneCore.integration` fixture and `compose.test.ts`: `call` moved from the absent probes to the own members.
- Not done here: the isolated-test-instance verification (screenshots, console, prompt wording), `doc/active-work.md` ticks, and commit.

## Concerns / Open questions

1. **Blast radius.** `appScripting` is full control of VS Code: `commands.execute` runs any command, `terminals.run` runs shell text, `settings.update` changes any setting. A board holding only this flag can do what
   `execute` does. The prompt must say so, marked Full access, and must not read as lighter than `execute`.
2. **Self-escalation through settings.** A board could change `persephoneBoards.*` (turn the MCP server on, editor associations) or `security.workspace.trust.*`. Recommendation: block those keys for board callers
   (needs argument inspection of `settings.update` / `reset` and assignments; read the arg shape in `settingsNode.ts`). Included in the plan unless the review drops it.
3. **No `page` node.** Persephone boards use `page.*` heavily; a ported board calling `page.grouped.content` fails with an unknown-member error. Revisit only for a real case; if added, a read-only `page` limited to the
   board's own record.
4. **Pending dialogs.** A command that opens a dialog does not resolve until the user acts; nodes answer `pending` after `UI_TIMEOUT_MS` (10 s). The board gets a rejection (proposed text: `persephone.call() is still waiting
   for a dialog; it was not cancelled.`) while the dialog stays open. Confirm the mapping for `pending` results of other nodes (`boards.open`).
5. **Bounds differ from Persephone** (unbounded there). 1,000,000 characters / 1 MiB are guesses; check against real sizes (`editors.active` text, `diagnostics`, terminal output).
6. **Untrusted data in results.** `editors`, `terminals` and `diagnostics` results can hold file text or terminal output; it is data the board asked for. Guides must say a board must not eval it.
7. **Load.** A board can loop on `call`; each call is classified and resolved in the shared extension host. A per-board in-flight cap is recommended (Persephone has none).
8. **Classifier reuse.** `classifyCall` falls back to `method` when the walk cannot follow a path, so the worst case is an unnecessary Restricted Mode refusal, never an allowed unsafe call. The filter must run before
   classification so blocked paths never reach the resolver.
9. **Mounted-board revocation.** The grant is read live per call; a call already running when trust is revoked finishes (Persephone has the same window). Document it.
10. **Bridge pin.** Documenting `call` under 1.67.0 is valid (the member is documented by 1.57.0), but the exact introduction version is not recorded in Persephone's guides; the sample's `minBridgeVersion` is conservative.
11. **Portability.** `persephone.call("commands.execute", ...)` works only here; `persephone.call("page...")` only in Persephone. The guides must tell a portable board to detect the host first.
12. **Items this document could not fully pin (resolve first in the plan).** (a) The bridge version that introduced `call`. (b) Persephone's root `$describe` `kind` for a portable detection recipe. (c) What the ai-vision resolver
    does when both `args` and `value` are sent. (d) Whether `"Request timed out."` reaches the board unchanged (the renderer RPC path in `src/main/board-host/rpc/context.ts` / `src/main/renderer-rpc.ts` was read only for the timeout
    argument).

## Acceptance criteria

- [ ] `persephone.call` is a function on `window.persephone`; every "`call` is absent" statement in docs, guides and `compose.test.ts` is updated.
- [ ] A board with `permissions: { appScripting: true }`, granted through the existing prompt (wording "Control VS Code: run commands, change settings, use terminals and tasks."), runs `commands.execute` with
      `workbench.action.toggleSidebarVisibility` from a button and reads `settings["editor.fontSize"]` as a plain value; the sample shows both.
- [ ] Without the flag the call rejects with exactly `permission-denied: "appScripting" is not enabled in board-manifest.json`; requested but not granted, denied this session, and Restricted Mode (workspace board) reject with
      `This Board is not permitted to use persephone.call().`; revoking a grant blocks an open board's next call. Tests: `src/test/bridge/persephoneCallMethods.test.ts`, `src/test/permissions/*`.
- [ ] Restricted Mode: reads work, method calls and assignments are refused with the adapter's refusal text for every board source, through the shared function (no duplicated logic).
- [ ] Blocked paths (`testInstance*`, `screen*`, `boards.pages*`, `boards[...].pages*`, `boards.create`, `boards[...].associate` / `dissociate`, and the settings keys of Open question 2 if adopted) reject with the documented error
      for every syntax variant in the test table, including `$help` / `$describe` on them; allowed neighbours (`boards.list()`, `boards["x"].open()`, `extensions.search(...)`) still pass. `src/test/agent/boardCallFilter.test.ts`.
- [ ] The result is the bounded JSON value, not text blocks: `settings["editor.fontSize"]` resolves a number; an over-long string is cut at `maxLength`; a result over the byte cap rejects with the documented text; an
      `undefined` result rejects `Board call returned a non-serializable value.`; Uri / Position values come back plain. `src/test/agent/boardCall.test.ts`.
- [ ] `persephone.call("$describe")` and `persephone.call("commands.$describe")` resolve descriptor objects (`path`, `kind`, `summary`, `members`, `children`).
- [ ] Error texts equal Persephone's (Background) for the four page-side cases, `"Invalid board call request."`, the guard, and the timeout (`Request timed out.` after `timeoutMs` or 30 s; work not cancelled); a malformed
      bridge message (wrong types, huge path or args, `args` + `value`) never reaches the tree and never yields `internal error`. Tests with a fake `BoardCallPort` and the real `BoardBridge` envelope.
- [ ] No privileged work in the webview: the page holds no tree and no path logic beyond Persephone's four checks.
- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass; the sample is verified in the isolated test instance (screenshot, console), including a blocked-path error shown in the board.
- [ ] Docs updated: `doc/persephone-subset.md`, `guides["boards-api"]`, `guides["boards"]`, `README.md`, `skills/persephone-boards/SKILL.md`, the EPIC-008 pointer; `doc/active-work.md` and this frontmatter updated at each status change.
