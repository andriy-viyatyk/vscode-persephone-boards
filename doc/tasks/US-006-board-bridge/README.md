---
id: US-006
kind: task
title: Minimal BoardBridge — RPC, theme, persisted state, `window.boardApi`
status: done
epic: EPIC-001
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-006: Minimal BoardBridge — RPC, theme, persisted state, `window.boardApi`

## Context

**Epic:** [EPIC-001](../../epics/EPIC-001.md)

## Goal

A small, versioned board API on a global of our own, `window.boardApi`, backed by a `postMessage` RPC between
the webview bootstrap and the extension host. Phase 1 surface:

1. **Theme**: the current theme kind (light / dark / high-contrast / high-contrast-light) synchronously, plus
   change events. Boards style themselves with `--vscode-*` variables directly.
2. **State**: persisted per-board JSON key/value storage, kept host-side so it survives closing the panel and
   reloading the window (not just `vscode.getState()`, which only lives while the panel exists).
3. **Version + feature detection**: `boardApi.version`, `boardApi.has(name)`, `boardApi.features`; absent capabilities
   are visible, not silent.

This task is **RPC + theme + state + bootstrap API**. Panel lifecycle, HTML, CSP and serializer are
[US-005](../US-005-board-host/README.md); US-006 plugs into its two hooks (`headFragments`, `attach`).

## Background

### Direction (decided by the user, 2026-11-27)

No Persephone compatibility goal. The bridge is **not** a port/subset of `window.persephone` and does **not**
map Persephone's `--p-*` variables. Boards here are VS Code boards (file viewers, reports, dev tools, later
script/shell runners through the host). Persephone's bridge is only inspiration for the API shape.

### Persephone, as inspiration (verified in `C:\projects\persephone\src`)

- Boards get one global assembled from fragments: `board-shim.ts:105-125` (`composeApi(coreFragment, …)`,
  `composeApi` rejects duplicate members, `board-shim/primitives.ts:67`); the core fragment is just
  `{ version: BOARD_BRIDGE_VERSION }` (`board-shim.ts:84`, value `"1.63.0"`, `shared/board-bridge-version.ts:2`).
  Absent features in Persephone are simply absent members.
- Initial context is baked into the served HTML before author scripts (`window.__persephoneBoot`,
  `main/board-protocol-service.ts:106-118`, injected in `:333-343`) so the first read is synchronous.
- Theme: `getTheme()` / `theme` getter plus `onThemeChange(cb)` that **replays the current value on
  subscribe** (`board-shim/themes-api.ts:66`, `:102-106`). Worth copying.
- Storage: `storage.get/set/delete/keys` over a per-board JSON store with key length 256, depth 32 and 1 MiB total
  (`main/board-storage.ts:15-17`, `:167-168`; shim `board-shim/storage-api.ts:10-13`; host handlers
  `main/board-host/rpc/storage.ts:12-16`). Persephone's separate page-level `state.*` (restorable keys,
  `BoardEditorModel.ts:393`) is not needed here.
- Its transport is a `MessagePort` handed over a frame handshake; ours is the webview's own
  `acquireVsCodeApi().postMessage`, so none of that machinery applies.

### What VS Code gives us (d.ts `@types/vscode` 1.101; measured on 1.146 in the US-005 spike)

- Webview to host: `acquireVsCodeApi().postMessage(json)`; host receives on `webview.onDidReceiveMessage`
  (d.ts:9930-9935 area). Host to webview: `webview.postMessage(json)`; "messages are only delivered if the
  webview is live" and `true` does not prove receipt (d.ts:9937-9960). With US-005's
  `retainContextWhenHidden: true` a hidden panel stays live; events are still not queued across a reload, so
  the webview must **pull** initial data after load (handshake), never rely on a pushed message.
- Theme: `<body>` carries the class `vscode-dark` (measured); VS Code sets 961 `--vscode-*` properties inline on
  `<html>` (measured). `window.activeColorTheme.kind` / `onDidChangeActiveColorTheme` give the kind in the host
  (`ColorThemeKind`: Light 1, Dark 2, HighContrast 3, HighContrastLight 4; d.ts:8618-8634). Switching the
  theme while a panel is open is not yet measured: acceptance requires it.
- `ExtensionContext.globalState` / `workspaceState` are `Memento`s; `update` returns a `Thenable`.
- The webview `acquireVsCodeApi()` may be called **once per document**; the bootstrap owns it (US-005 adds a
  `src/webview/vscodeApi.ts` module that everything else imports).

## Design

### Global and versioning

`window.boardApi` is created by the bootstrap before any board script (US-005 loads the bootstrap as a synchronous
classic script at the top of `<head>`). It is a frozen object defined with a non-writable, non-configurable
property, so a board cannot clobber it by accident.

```ts
interface Board {
  readonly version: string;                    // bridge API semver, "0.1.0" in this task
  readonly host: "vscode";
  readonly features: readonly string[];        // e.g. ["state", "theme"]
  has(feature: string): boolean;               // boardApi.has("state") === true; boardApi.has("fs") === false
  readonly theme: BoardTheme;                  // present iff has("theme")
  readonly state: BoardState;                  // present iff has("state")
}
interface BoardTheme {
  readonly kind: "light" | "dark" | "high-contrast" | "high-contrast-light";   // always current
  onChange(cb: (kind: BoardTheme["kind"]) => void): () => void;                // replays current on subscribe; returns unsubscribe
}
interface BoardState {
  get(key: string): Promise<JsonValue | undefined>;
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<boolean>;
  keys(): Promise<string[]>;
}
```

- **Feature detection rule:** a capability that is not implemented has no member **and** `has(name)` is `false`
  (and is absent from `features`). Never a throwing or no-op stub. A board that calls `boardApi.fs.read(...)` on a
  host without it gets an immediate `TypeError` in its own console; a careful board checks `boardApi.has("fs")`.
  Feature names are flat lowercase identifiers matching the member name; documented in `boardApi.has` `$help`-style
  JSDoc in the agent guide (Phase 5). Later phases add members (`files`, `exec`, `settings`, …) and bump the
  minor of `version`.
- **Version** is the board API contract, independent of the extension version and of Persephone's. Start at
  `0.1.0`; minor bump on each addition, major on a breaking change. A future manifest field
  (`minBoardApiVersion`) lets the registry refuse boards that need more. That is a **later addition to US-003's
  parser**: today US-003 keeps unknown manifest keys silently in `ParsedManifest.raw` (no `issues`), so nothing
  reads such a field now.
- Pre-first-message synchronous data: `kind`, `version`, `features` come from the boot context (below), so
  `boardApi.theme.kind` is correct on the first script line with no async hop.

### Message envelope

One channel, JSON only. Every message carries `channel: "board"` and protocol revision `v: 1`; both sides
ignore anything without them (VS Code itself, other extensions' scripts, and the board author's own
`window.postMessage` traffic must not be mistaken for bridge traffic).

```ts
type Request  = { channel: "board"; v: 1; id: number; method: string; params?: unknown };      // webview -> host
type Response = { channel: "board"; v: 1; id: number; result?: unknown; error?: BridgeError };   // host -> webview
type Event    = { channel: "board"; v: 1; event: string; data?: unknown };                       // host -> webview, no id
type BridgeError = { code: "unknown-method" | "invalid-params" | "permission-denied" | "limit-exceeded" | "internal"; message: string };
```

- Webview side: `id` is a monotonically increasing integer; a pending-map resolves/rejects by id; rejected with
  `Error` whose `name` is `BoardBridgeError` and `.code` is the code. Requests have a 30 s default timeout
  (rejects with code `internal`, message "host did not answer"), because host messages can be dropped when the
  webview or host is not live (d.ts:9937-9960).
- Host side: validates the envelope (object, `channel`, `v`, integer `id`, string `method`), ignores
  malformed messages (debug log, no response because there is no id to answer), and replies exactly once per
  request. The webview is untrusted: **all** params are re-validated host-side.
- Phase 1 events: none needed by the surface (theme is derived in the webview, see below). The `Event`
  shape is defined and implemented in the client now so later features (file changes, settings) do not change
  the protocol.

### Methods (Phase 1)

| Method | Params | Result | Notes |
|---|---|---|---|
| `hello` | `{ clientVersion: string }` | `{ version, features, themeKind }` | Pull-based handshake after load; also what makes the bridge usable after a panel restore. Idempotent. |
| `state.get` | `{ key }` | exactly `{ found: true, value: JsonValue } \| { found: false }` | A stored `null` is `{ found: true, value: null }`; the webview client maps `found: false` to `undefined`. |
| `state.set` | `{ key, value }` | `{}` | Validated: key string 1-256 chars, value JSON (no `undefined`, functions, cycles), depth <= 32, total store for the board <= 1 MiB serialized (limits taken from Persephone `board-storage.ts:15-17`). Persisted before the response. |
| `state.delete` | `{ key }` | `{ existed: boolean }` | |
| `state.keys` | `{}` | `{ keys: string[] }` | |

Each method is registered as `{ name, permission?: keyof BoardPermissionFlags, handler }`. The dispatcher checks
`permission` against the plain flags `entry.manifest.manifest.permissions.flags` (`BoardPermissionFlags` in
`src/board/boardPermissions.ts`; a flag is granted when truthy). US-003 has no legacy/unrestricted mode: absent
permissions mean every flag is false, so the check never consults `declared`/`isDeclared` before invoking
the handler and answers `permission-denied` on failure. Phase 1 methods declare no permission, but the
check exists and has a unit test, so the later `fs`/`exec`/`network` methods only add a table row.

### Theme

Boards use `--vscode-*` variables directly (VS Code injects them; measured). The API only adds the **kind**, for
boards that pick asset variants or canvas colours and cannot use CSS variables.

- **Source of truth in the webview:** the `<body>` class (`vscode-light`, `vscode-dark`, `vscode-high-contrast`,
  `vscode-high-contrast-light`; `vscode-dark` measured, the other three to be verified in the test instance).
  A `MutationObserver` on `body` class changes drives `onChange`. Reason: no host round trip, and the event fires
  when VS Code has actually updated the CSS variables, so a callback that reads `getComputedStyle` sees the new
  colours (a host-pushed event could arrive before the variables update, and `postMessage` to a non-live webview
  is dropped).
- **Seed:** the host puts the current `window.activeColorTheme.kind` in the boot context so `boardApi.theme.kind` is
  correct before `<body>` exists. After `DOMContentLoaded` the body class takes over. If the classes ever
  disagree with the seed the body class wins.
- No host-side theme listener in Phase 1. If a later feature needs the host to know (agent reads
  `boards.<id>.theme`), add `onDidChangeActiveColorTheme` then; the `Event` envelope is ready.

### Boot context

US-005's `headFragments(entry)` hook returns one element placed before the bootstrap script:

```html
<meta name="board-boot" content="{&quot;v&quot;:1,&quot;version&quot;:&quot;0.1.0&quot;,&quot;features&quot;:[&quot;state&quot;,&quot;theme&quot;],&quot;themeKind&quot;:&quot;dark&quot;}">
```

A `<meta>` with an attribute-escaped JSON string needs no inline script and works under any CSP; the
bootstrap parses it once and removes nothing. Missing or invalid boot meta: the bootstrap falls back to
`features: []`, kind from the body class, and logs `console.warn`. Built by `buildBootMeta(context)` in
`src/bridge/bootContext.ts` (pure, unit-tested for escaping `<`, `&`, quotes).

### Where state lives (decision)

**`ExtensionContext.globalState`**, one key per board: `persephoneBoards.state.<entry.id>` holding
`Record<string, JsonValue>`. Reasons:
- "closing and reopening keeps state" (EPIC-001 exit check) and reload both work; `Memento` is durable.
- Keyed by `entry.id` (stable identity: the manifest's identity, else the folder key, from US-003), so a board
  keeps its state when it is edited or moved with an unchanged identity.
- `workspaceState` rejected for Phase 1: boards can come from the user folder / `globalStorage` and be opened in any
  window; per-workspace state would make the same board look reset in every workspace. A per-workspace scope
  (`scope: "workspace"` as a manifest hint) can be added later without changing the API.
- A file store under `globalStorageUri` was considered (Persephone uses files). `Memento` is simpler, atomic per
  `update`, and the 1 MiB per-board cap keeps it small; revisit if boards need larger data (then add a
  `blob`/files feature rather than raising the cap).
- Writes for one board are serialized through a per-board promise chain (read-modify-write on the whole record),
  responding after `update()` resolves.

Module `src/bridge/boardStateStore.ts` (one job: validate + persist); takes a `vscode.Memento`, not the context,
so it is unit-testable with a fake memento.

## Implementation plan

All paths relative to the repo root. **One agent implements US-005, then US-006, in sequence** (then US-004). Prerequisites:
US-001 (second esbuild entry), US-003 (`BoardEntry`; `entry.manifest.manifest.permissions.flags`), US-005 (`BoardHost`,
hooks, `vscodeApi.ts`, bootstrap skeleton). US-006 extends US-005's bootstrap by adding calls in its marked
extension point; it does not rewrite the file.

Shared (pure, no `vscode` import, imported by both bundles):
- [x] `src/bridge/protocol.ts`: `Request`/`Response`/`Event`/`BridgeError`/`JsonValue` types,
      `isRequest(msg)`/`isResponse(msg)`/`isEvent(msg)` guards, `BRIDGE_API_VERSION`, `BRIDGE_PROTOCOL_VERSION`,
      `BoardFeature` union (`"state" | "theme"`), `THEME_KINDS`.
- [x] `src/bridge/jsonLimits.ts`: `validateStateKey`, `validateStateValue` (JSON-only, depth, size), constants.

Host (`vscode` allowed):
- [x] `src/bridge/boardStateStore.ts`: `BoardStateStore(memento)`: `get/set/delete/keys(boardId, …)`, per-board write queue,
      1 MiB check on the resulting record.
- [x] `src/bridge/bridgeMethods.ts`: the method table (`hello`, `state.*`) as `{ name, permission?, handler }`;
      handlers receive `{ entry, params, services }`.
- [x] `src/bridge/boardBridge.ts`: `BoardBridge implements vscode.Disposable`, one per panel:
      `constructor(webview, entry, methods, services, log)`; `onDidReceiveMessage` -> envelope check -> lookup ->
      permission check -> param validation -> handler -> exactly one response; maps thrown `BridgeError`s
      to error responses and anything else to `internal` (message sanitised, details to the OutputChannel);
      `post(event, data)`; `dispose()`. Its one job is dispatch.
- [x] `src/bridge/bootContext.ts`: `buildBootMeta({ features, themeKind })`, `themeKindName(ColorThemeKind)`.
- [x] `src/extension.ts`: create `BoardStateStore(context.globalState)`, pass `BoardPanelHooks` to `BoardHost`:
      `headFragments: entry => [buildBootMeta(...)]`, `attach: (panel, entry) => new BoardBridge(...)`.

Webview (`src/webview/`, browser only, no `vscode` import):
- [x] `src/webview/bridgeClient.ts`: `BridgeClient(vscodeApi)`: `request(method, params)` with pending map and
      timeout, event dispatch by name, message filter by `channel`/`v`.
- [x] `src/webview/boardApi.ts`: builds `window.boardApi` from the boot context + client: `version`, `host`,
      `features`, `has`, `theme` (body-class `MutationObserver`, replay on subscribe), `state`; members are added only
      for features in the boot list; `Object.freeze` + non-writable `window.boardApi`.
- [x] `src/webview/bootstrap.ts`: (extends US-005) create the `BridgeClient`, install `window.boardApi`, call
      `hello` in the background (non-blocking) and `console.warn` if the host's feature list differs from the boot meta.

Tests and docs:
- [x] Unit (`src/test/`): `protocol` guards; `jsonLimits` (depth 33, 1 MiB + 1, key 257, non-JSON, cyclic);
      `BoardStateStore` with a fake memento (isolation per board id, queueing, persistence across instances);
      dispatcher: unknown method, bad params, permission-denied, one response per request, thrown error mapping;
      `buildBootMeta` escaping.
- [x] Integration (`@vscode/test-electron`): open a fixture board whose script does
      `await boardApi.state.set("k", 1)` and stores the read-back under `__result`; assert through `BoardStateStore`
      that the store holds both; close and reopen; assert `boardApi.state.get("k")` still returns `1`
      (second fixture write).
- [x] Agent check in the isolated test instance: switch `workbench.colorTheme` (settings API) from a dark to a
      light theme while the board tab is open; the board's `boardApi.theme.onChange` fires with `light` and
      `--vscode-editor-background` changed; repeat with a high-contrast theme to confirm the class names.
- [x] `doc/` note: the API reference is the JSDoc in `src/bridge/protocol.ts` for now; the agent guide is Phase 5.
      Short entry in the repo README (board API table) only when US-007 ships the sample board.

## Concerns / Open questions

Decisions (accepted 2026-11-27, no longer open):

- **D1. Global name `window.boardApi`** (not `board`: a board script's top-level `const board` would throw "already
  declared" against a non-configurable window property, and chess-style boards name variables `board`). Defined
  non-writable, non-configurable, frozen. One constant in `src/webview/boardApi.ts`.
- **D2. State API is key/value** (`get/set/delete/keys`); a board that wants one document stores it under one key.
- **D3. State lives in `globalState`**, keyed by `entry.id`.
- **D4. Boards with the same identity (`entry.id`) share state** (copies of one board see the same data).

Open:

1. **Theme from body classes.** Only `vscode-dark` is measured. The high-contrast class names and the
   change-while-open behaviour are verified in the acceptance check; fallback is a host-pushed `theme` `Event`
   (envelope ready) with a re-read of computed styles after a frame.
2. **Dropped messages.** A host message to a non-live webview is dropped (d.ts:9937-9960): clients time out and
   handshake by pulling. Requests in flight when a panel is disposed are simply never answered.
3. **Not trust-gated yet.** Phase 1 methods only touch the board's own state. Methods that act on the machine are
   Phase 3 and need the permission check (present) plus a trust prompt (not in scope).
4. **Payload size.** A `state.set` near 1 MiB is a large `postMessage`; acceptable for Phase 1. Binary data is not
   supported (JSON only); later features use `ArrayBuffer` transfer (supported with `engines` >= 1.57).
5. **Version in manifest compatibility.** Persephone boards declare `minBridgeVersion` against Persephone's
   `1.x` line; our `0.1.0` is unrelated and no compatibility is promised (direction decision).

## Acceptance criteria

- [x] `window.boardApi` exists before the first board script, is frozen, and `boardApi.version === "0.1.0"`,
      `boardApi.host === "vscode"`, `boardApi.features` equals `["state", "theme"]`.
- [x] `boardApi.has("state")` and `boardApi.has("theme")` are true; `boardApi.has("fs")` is false and `boardApi.fs` is `undefined`.
- [x] `boardApi.theme.kind` is correct synchronously on load; switching the VS Code theme while the board is open fires
      `onChange` with the new kind; `onChange` replays the current kind on subscribe; the unsubscribe function works.
- [x] A board styled only with `--vscode-*` variables follows theme switches with no code (verified by screenshot).
- [x] `boardApi.state.set/get/delete/keys` round-trip; a stored `null` is distinguishable from absence; the state
      survives closing and reopening the panel and "Developer: Reload Window"; two different boards do not see each
      other's state.
- [x] Invalid input (non-JSON, key > 256, depth > 32, record > 1 MiB) rejects with `BoardBridgeError` code
      `invalid-params` or `limit-exceeded` and nothing is stored.
- [x] Unknown method yields `unknown-method`; a malformed message is ignored without a response or an exception;
      a method flagged with a permission the board lacks yields `permission-denied` (unit test).
- [x] The host never trusts the webview: every param is validated host-side (unit tests with hostile payloads).
- [x] The bridge is disposed with the panel; no leaked listeners (`dispose` called, checked in an integration test).
- [x] Unit and integration tests pass; lint/typecheck clean; `protocol.ts` and `jsonLimits.ts` import nothing from `vscode`.
- [x] No `--p-*` variables, no `window.persephone` anywhere.

## Implementation progress

Implemented; completed 2026-11-27 (EPIC-001 exit check, see US-007 Notes).

## Related

- [US-005 Board host](../US-005-board-host/README.md) (hooks, bootstrap, CSP), [US-003 Board registry](../US-003-board-registry/README.md) (`BoardEntry`, permissions), [EPIC-001](../../epics/EPIC-001.md)
- Persephone, inspiration only: `src/board-shim.ts:84,105-125`, `src/board-shim/themes-api.ts:66,102-106`,
  `src/board-shim/storage-api.ts:10-13`, `src/main/board-storage.ts:15-17,167-168`,
  `src/main/board-protocol-service.ts:106-118`.
