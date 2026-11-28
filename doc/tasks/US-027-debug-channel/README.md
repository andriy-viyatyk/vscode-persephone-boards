---
id: US-027
kind: task
title: Debug channel and live page registry
status: done
epic: EPIC-006
priority: high
created: 2026-11-27
updated: 2026-11-28
completed: 2026-11-28
tags: [debug, webview, registry]
---

# US-027: Debug channel and live page registry

**Epic:** [EPIC-006](../../epics/EPIC-006.md) (its "Decisions" are binding: the `board-debug` channel, the
buffer, page identity, module layout). Roadmap: [Phase 5](../../roadmap.md). Followed by US-028 (page
commands over this channel) and US-029 (the `boards` agent node that wraps the API built here).

## Goal

Every live board page (tab, file editor, sidebar/panel view) reports what goes wrong inside it, and the
host can answer "which pages are live and what did they log" without any agent tree:

- **Page side (inside the bootstrap):** console at all levels, uncaught errors, unhandled rejections,
  CSP violations, failed resource loads, captured from the first instruction of the bootstrap, batched
  and rate limited, sent on a new message channel `board-debug`.
- **Host side (`src/debug/`):** a bounded buffer per live page (about 500 entries, oldest dropped with a
  dropped count, cleared on reload with a "page reloaded" marker), read filtered by level and `since`.
  Bridge errors (permission denied and every other failed bridge call) are recorded into the same buffer.
- **Live page registry:** a plain TypeScript API (`PageRegistry` / `LivePage`) with short session ids
  `p1`, `p2`, ..., each page carrying its board entry, kind (`tab` / `editor` / `view`), file (editors),
  visibility, the buffer and a handle to send requests to the page and await one answer with a timeout.
  US-029 wraps it; no agent tree node here.
- The bridge protocol, the `board` channel and `BRIDGE_API_VERSION` (`0.4.0`) do not change.

## Background

### Verified findings (2026-11-27, against the source)

Page side:

1. `src/webview/bootstrap.ts` is a classic script injected as the **last** element of the `<head>`
   fragment: `buildBoardDocument` (`src/host/boardHtml.ts`) emits CSP meta, `<base>`, the `extra`
   fragments (`board-key`, `board-id`, boot meta), then `<script src=bootstrap>`, via `injectHead`
   right after `<head>`. So the bootstrap runs before every board script. Capture must start at the top of
   `main()` (before `installBridge()`, which fires the bridge `hello`), so a failing `hello`, a bad boot
   context warning (`console.warn('boardApi: ...')`) and anything the board does are all seen.
2. The CSP (`buildBoardCsp`) has `script-src ${cspSource} 'unsafe-inline' 'wasm-unsafe-eval'`: inline
   scripts work, `eval` / `new Function` do not. Capture needs neither. The existing fixture
   `test-fixtures/boards/api/index.html` already listens to `securitypolicyviolation` in a real webview
   and records `violations`, so the event does fire in VS Code webviews of this CSP.
3. `src/webview/vscodeApi.ts` + `acquireGuard.ts`: the bootstrap acquires the VS Code API once and locks
   `acquireVsCodeApi` to a throwing stub. The debug capture posts with that same `vscodeApi` object; board
   code cannot post on any channel.
4. `BridgeClient.handleMessage` (`src/webview/bridgeClient.ts`) and the host `isRequest` / `isResponse` /
   `isEvent` (`src/bridge/protocol.ts`, private `isEnvelope`) only accept `channel === 'board'` and
   `v === 1`. A message on `board-debug` is therefore ignored by both bridge ends, and a bridge message is
   ignored by the debug channel, with no change to either.
5. `src/webview/tsconfig.json` (the `tsc --noEmit -p src/webview` half of `npm run typecheck`) compiles
   `./**/*.ts` with `lib: DOM`. The **root** `tsconfig.json` has no DOM lib and excludes exactly four
   webview files (`bootstrap.ts`, `vscodeApi.ts`, `themeWatcher.ts`, `settingsPage.ts`). So a webview module
   that avoids DOM globals (structural "env" interfaces, duck typing) compiles in both projects and can be
   unit-tested from `src/test/`, as `bridgeClient.ts` and `boardApi.ts` are (`src/test/webview/`). Only
   `bootstrap.ts` may touch `window` / `document` / `console` directly. A shared file imported by both bundles
   must be pure, like `src/bridge/protocol.ts`; add the new shared file to the `include` of
   `src/webview/tsconfig.json` next to the other shared files.
6. `esbuild.js` bundles `src/webview/bootstrap.ts` into one IIFE `dist/webview/bootstrap.js`
   (`target: es2022`); imports are followed, so new webview modules need no config change.

Host side:

7. One page = one `BoardWebviewSession` for tabs and views (`src/host/boardWebviewSession.ts`: constructor
   calls `hooks.attach(...)` and `livePanels.register(entry, reload)`, `reload()` assigns `webview.html`,
   `dispose()` disposes both). `BoardPanel` creates one for a tab (`host: kind 'tab'`); `BoardSlot.render`
   creates one per resolved view (`kind: 'view', slot`). **File editors do not use the session**:
   `BoardEditorProvider.resolveCustomTextEditor` does its own `hooks.attach`, `livePanels.register(entry,
   loadInto)` and dispose-on-`panel.onDidDispose`, with `kind: 'editor', document`. There are therefore
   exactly three registration sites, two code paths.
8. `LivePanelRegistry` (`src/host/livePanelRegistry.ts`) has one job: a set of `{ entry, reload }` and
   `reloadWhere(predicate, mode)`. Consumers: `extension.ts` (permission change), `SettingsPageController`
   (`Pick<LivePanelRegistry, 'reloadWhere'>`), `BoardWebviewSession`, `BoardEditorProvider`, `BoardHost`
   (passes it through `BoardPanelContext`), tests `livePanelRegistry.test.ts`, `boardWebviewSession.test.ts`,
   `boardSlot.test.ts`, `settingsPageController.test.ts`. It has no id, kind, file or visibility.
9. `BoardBridge` (`src/bridge/boardBridge.ts`) funnels every failure through one place:
   `handle()` catches the rejection of `dispatch()` and calls `toBridgeError(request, error)`, which maps
   `BridgeFailure` to `{ code, message }` and everything else to `{ code: 'internal' }` (logging the stack to
   the output channel). `dispatch()` throws `BridgeFailure('permission-denied', ...)` from the
   `method.requires` check, `unknown-method` for an unknown name, and handlers throw `invalid-params`,
   `not-found`, `limit-exceeded`, ... The catch in `handle()` is the single hook point. `BoardBridgeHooks`
   already exists (`onPageStart`), built in `attachBoardBridge` as the `hooks` literal.
10. VS Code API (`node_modules/@types/vscode/index.d.ts`): `Webview.onDidReceiveMessage` (line 9931),
    `Webview.postMessage(): Thenable<boolean>`, which "resolves true if the message was posted", only to live
    webviews (visible, or hidden with `retainContextWhenHidden`), and "true does not mean the message was
    received" (lines 9937-9963). `WebviewPanel.visible` (10073), `onDidChangeViewState` (10078),
    `WebviewView.visible` (10216), `onDidChangeVisibility` (10228). All board pages retain context when hidden
    (`RETAIN_CONTEXT_WHEN_HIDDEN = true`, `boardLoader.ts`; panel create, editor `webviewOptions`, view
    provider `webviewOptions`), so a hidden page still answers. Reading `visible` on a disposed panel throws
    ("Webview is disposed"), so the registry must read it defensively.
11. A failing `postMessage` is already treated as non-fatal in the bridge (`send()` swallows). The debug
    channel does the same.
12. Reload semantics today: `session.reload()` shows the waiting page on the **first** load, awaits
    `beforeLoad` (the trust prompt, possibly long), then `webview.html = html`. On a later reload the old page
    stays on screen during `beforeLoad`. The right instant to say "page reloaded" is therefore the html
    assignment, not the `reload()` call. Editors do the same inside `loadInto`.
13. Test layout (`.vscode-test.mjs`): the `main` launch runs every `out/test/**/*.test.js` except
    `fsworkspace` and `tasksworkspace`, mocha `tdd`, so a new `src/test/debug/` directory is picked up with
    no config change. Integration tests open real boards through `BoardHost` / `BoardEditorProvider` with
    fixtures from `test-fixtures/boards/` (`basic`, `api`, `state`, `editor-text`, ...) and a
    `BoardRegistry` over `fixtureEnvironment(...)`. `src/test/agent/fakeTimers.ts` is an existing fake
    `Timers` (`setTimeout` / `clearTimeout` / `fireAll`) to copy the shape of. No existing fixture logs to the
    console or throws, so one new fixture board is needed.

### Design decisions (made in this plan; the epic's Decisions stay binding)

**D1. One host module per job, registry beside `LivePanelRegistry`.** New modules in `src/debug/`;
`LivePanelRegistry` is **not changed** (its one job, reload on permission change, stays, and the five consumers
and four test files keep compiling). `PageRegistry` is a second, parallel registration at the same three sites.
Alternative considered: merge both (`PageRegistry.reloadWhere`, delete `LivePanelRegistry`): one registration
instead of two, but it touches `SettingsPageController`, `BoardHost`, the slot context, `extension.ts` and four
test files for no new behaviour. Rejected for this task; recorded as a cleanup candidate in Concerns.

**D2. The page needs no page id.** The host knows which webview a message came from, because each webview has its
own `onDidReceiveMessage` and the channel subscribes per page. The page only has a **load id**: a random string
generated when the bootstrap runs, sent with every message. It lets the host tell a new document from the old
one (stale batches after a reload, a board that reloads itself).

**D3. Wire (`src/debug/debugProtocol.ts`, pure, shared by both bundles).**
`DEBUG_CHANNEL = 'board-debug'`, `DEBUG_PROTOCOL_VERSION = 1`. Every message `{ channel, v, ... }`.

- page -> host `{ type: 'hello', load }` first, then `{ type: 'entries', load, entries: WireEntry[], suppressed?: number }`
  and `{ type: 'answer', load, id, ok: true, result } | { ..., ok: false, error: { code, message } }`.
- host -> page `{ type: 'command', id, command, args }`.
- `WireEntry = { t, kind, level, text, stack?, source?, repeat? }`: `t` epoch ms from the page, `kind` one of
  `console | error | rejection | csp | resource`, `level` one of `debug | log | info | warn | error`
  (errors, rejections, CSP and resource entries are `error`), `source = { url, line, col }` when the browser
  gives it, `repeat` the coalesced duplicate count.
- Built-in command in this task: **`ping`** only (answers `{ load, readyState, visibility }`); an unknown
  command answers `{ ok: false, error: { code: 'unknown-command' } }`. US-028 adds the real ones.
- A pure validator `parsePageMessage(raw): PageMessage | undefined` checks shape and caps (see D6).

**D4. Request / answer plumbing is built here, but small.** The registry API shape needs `LivePage.request(...)`
(US-028's `snapshot` and US-029 depend on its signature), and the only way to prove the host -> page path and
that hidden pages answer is a round trip, so the pending map with timeout (`DebugRequestTracker`, pure,
injectable timers) and the page-side command listener (with `ping`) are in. No snapshot / click / type / eval /
waitFor code: that is US-028. If review prefers to leave the seam empty, drop `ping` and the listener and keep
only the types and `LivePage.request` rejecting `not-supported`; nothing else changes.

**D5. Entry shape and `since`.** Host entry: `{ seq, time, kind, level, text, stack?, source?, repeat, }` plus
host-only kinds `bridge` (bridge errors) and `marker` (page reloaded). `seq` is a per-page counter that **keeps
counting across reloads**, so `since` is "the `nextSeq` from my last read" and never repeats or skips after a
reload. `read({ minLevel?, sinceSeq?, kinds?, limit? })` returns
`{ entries, nextSeq, dropped, suppressed, reloads, loaded }`. Level order for `minLevel`: `debug` < `log` =
`info` < `warn` < `error` (the DevTools grouping). The `marker` and `bridge` entries are included whatever
`minLevel` unless filtered by `kinds`. `dropped` = evicted from the 500-entry ring since the last clear;
`suppressed` = refused by rate limits (page or host) since the last clear; `reloads` = number of reloads seen,
so an agent can tell "the marker scrolled out" from "never reloaded".

**D6. Batching, rate limiting, size caps (answers "a spamming page cannot flood the host").** Three independent
guards, the host trusting none of the page's limits:

| Guard | Where | Rule |
|---|---|---|
| Coalescing | page batcher | an entry equal (kind, level, text) to the **last queued, unsent** entry increments its `repeat` instead of queueing; a `console.log('x')` loop becomes one entry per flush |
| Flush cadence | page batcher | trailing flush 100 ms after the first queued entry; an `error`-level entry flushes with a 0 ms timer (the page may be about to navigate); best-effort flush on `pagehide`; at most 50 entries and about 64 KB of text per message, the rest stays queued for the next tick |
| Token bucket | page batcher | capacity 200, refill 100 per second; an entry without a token is counted in `suppressed` (reported with the next message and as one synthetic `warn` entry "N messages suppressed by the rate limit"), never queued; queue hard cap 1000 |
| Per-entry caps | serializer + host | `text` at most 4000 chars, `stack` at most 4000, `source.url` at most 500, each cut with `... (+N chars)`; the host re-applies the same caps |
| Host gate | `PageDebugChannel` | `parsePageMessage` rejects wrong shape / unknown `v` / more than 100 entries per message; at most 500 accepted entries per second per page (excess counted as `suppressed`); a message whose `load` is not the current one (and is not a `hello`) is dropped |
| Ring | `DebugBuffer` | 500 entries, oldest evicted, `dropped++`; worst case about 8 KB x 500 = 4 MB per page |

**D7. Serialising console arguments (`src/webview/debugSerialize.ts`, DOM-free, duck-typed).** One function
`formatArgs(args, limits): string` plus `describeError(error)`. Rules: top-level strings raw, joined with a
space; nested strings JSON-quoted and cut at 200; numbers keep `NaN`, `-0`, `Infinity`; `bigint` as `123n`;
`symbol` as `Symbol(desc)`; `undefined`, `null`; functions as `[Function name]` (never the source);
`Error` as `Name: message` + stack (+ `Caused by:` for `cause`, depth 2); DOM elements (`nodeType === 1`) as an
opening tag with `id` / `class` only, `<div id="x" class="a b">`; other nodes as `#text`, `#document`,
`#comment`; `Date` as ISO (`Invalid Date` kept); `RegExp` via `String`; arrays at most 20 items then `+N more`;
`Map` / `Set` at most 20 entries; plain objects at most 20 own enumerable keys, depth 3, class-name prefix for
non-plain objects (`Foo { ... }`), `[Circular]` for cycles via a `WeakSet` of the current path, getters never
invoked (read the descriptor, print `[Getter]`), every property access inside try/catch so a throwing getter or
a revoked proxy prints `[Unserializable]` instead of throwing out of `console.log`. Not done (recorded as a known
gap): `%s` / `%d` / `%o` / `%c` format specifiers (printed literally), `console.table` / `dir` / `group` /
`time` (pass-through, not captured).

**D8. Capture surface (`src/webview/debugPage.ts`, `installDebugPage(env)`, DOM-free).** `env` is a structural
object: `{ target (addEventListener), console, post, timers, now, random, location? }`; `bootstrap.ts` builds it
from the real globals. It installs:

- `console.log/info/warn/error/debug` wrappers that format, enqueue and then call the **original** (DevTools
  keeps working), with a reentrancy guard; `console.assert(false, ...)` as `error` "Assertion failed: ...";
  `console.trace` as `debug` with `stack`.
- `error` (capture phase, one listener for both cases): a window error (`event.message`, `filename`, `lineno`,
  `colno`, `event.error`) becomes kind `error`; an event whose `target` is an element (`tagName` string) becomes
  kind `resource` with `<tag src|href>`: this is how failed `<img>`, `<script src>`, `<link>` loads surface (they
  do not bubble, so only the capture phase sees them).
- `unhandledrejection`: kind `rejection`, text from the reason through `describeError` / `formatArgs`.
- `securitypolicyviolation` (on `document`): kind `csp`, text `Blocked by <effectiveDirective>: <blockedURI>
  (policy: <violatedDirective>)` with `sourceFile:line:col`. When a `resource` entry and a `csp` entry in the same
  flush name the same URL, the `resource` one is dropped (a CSP-blocked script fires both).
- A `message` listener for host `command`s (`ping` only here).

It does not wrap `fetch` / `XMLHttpRequest` (a failed `fetch` surfaces as the board's own rejection or error).

**D9. Reload, dispose and registry removal.**

- `LivePage.noteReload()` is called by the owner **immediately before** `webview.html = html` (session) /
  `panel.webview.html = html` (editor `loadInto`): it clears the buffer, pushes the `marker` "page reloaded",
  forgets the current load id and rejects pending requests with `page-reloaded`. The first-ever load, or a load
  before any `hello` was seen, pushes no marker.
- A `hello` with a load id different from the current one while a load **is** current (the board did
  `location.reload()`, or "Developer: Reload Webviews") does the same marker + clear (marker text
  "page reloaded (the page restarted itself)"). A `hello` right after `noteReload()` adopts the new load silently.
- Entries / answers whose `load` is not the current load are dropped (stale document).
- `LivePage.dispose()` (from `session.dispose()` / editor `onDidDispose`): removes the page from the registry,
  stops the channel subscription, rejects pending requests with `page-closed`, fires the registry change event.
  The buffer is discarded with the page (see Concerns). Ids are never reused within an activation; the registry
  keeps the last 20 closed ids so US-029 can say "p3 was closed" instead of "unknown page".
- A slot view that VS Code disposes and resolves again (`BoardSlot.resolveWebviewView`) gets a **new** session and
  therefore a new page id; the guide (US-030) must say ids are per page instance.

**D10. Visibility.** `LivePage.visible` is computed on read from the owner's `{ readonly visible: boolean }`
(`WebviewPanel` and `WebviewView` both have it, so the owner passes the panel / view itself), wrapped in try/catch
(false when the webview is disposed). No subscription, no event: US-029 reads it when listing.

**D11. Bridge errors.** `BoardBridgeHooks` gets `onError?(info: { method: string; code: BridgeErrorCode;
message: string }): void`, called in `handle()`'s catch with the same `BridgeError` it sends. `attachBoardBridge`
puts it in its `hooks` literal from a new `AttachOptions.onBridgeError`. `BoardPanelHooks.attach` gets an
optional 4th parameter, the page (`Pick<LivePage, 'recordBridgeError'>`, named `BridgeErrorSink` in
`boardPanelHooks.ts`), which the sites pass; `extension.ts` forwards it. Entry: kind `bridge`, level `error` for
`permission-denied`, `unknown-method`, `invalid-params`, `internal` (board bugs or missing permissions) and `warn`
for the rest (`not-found`, `wrong-type`, `not-text`, `limit-exceeded`, `io-error`: a board may probe on purpose),
text `boardApi <method>: <code>: <message>`. **Params and results are never recorded** (file content, secrets).
The page also sees the rejection as its own console / rejection entry, which is fine: the bridge entry has the
code.

## Review decisions (main session, 2026-11-27)

- **D1 approved:** `PageRegistry` beside an unchanged `LivePanelRegistry`.
- **D4 approved:** keep `ping` and the page-side command listener; US-028 adds the real commands on top.
- **Concern 1:** do not change the board HTML (`crossorigin` or anything else) in this task. Test it first; if
  external-script errors arrive sanitised, keep the entry and append to its text: " (details hidden by the browser
  for errors in external script files; the stack is missing)". Record the verified result in Notes so US-030's guide
  can say it.
- **Scope note:** only board pages register (tabs, editors, views). The Board Settings page and the waiting / error
  pages are not board pages: no capture, no registration.

## Implementation plan

Module layout: `src/debug/` (host, pure where possible), `src/webview/` (page side, DOM-free except
`bootstrap.ts`), tests in `src/test/debug/` and the existing files named below. Three new files are shared
between the bundles only through `debugProtocol.ts`.

### 1. Shared wire (`src/debug/debugProtocol.ts`)

- [x] Constants (`DEBUG_CHANNEL`, `DEBUG_PROTOCOL_VERSION`, entry kinds, levels, level ranks, the caps of D6 as
      named exports), types `WireEntry`, `PageMessage`, `HostCommand`, `DebugAnswer`.
- [x] `parsePageMessage(raw)` and `clampText(text, max)` (shared with the serializer), pure, no `vscode` import.
- [x] Add the file to `include` in `src/webview/tsconfig.json`.

### 2. Page side (`src/webview/`)

- [x] `debugSerialize.ts`: `formatArgs`, `describeError`, limits object (D7).
- [x] `debugBatcher.ts`: `DebugBatcher` with injected `{ timers, now, send }`: coalescing, token bucket, flush
      rules, `suppressed`, queue cap, `flushNow()` (D6).
- [x] `debugPage.ts`: `installDebugPage(env)` (D8): load id, `hello` first, console wrappers, `error` /
      `unhandledrejection` / `securitypolicyviolation` listeners, `message` listener with `ping`, `pagehide` flush;
      returns `{ loadId, dispose }`.
- [x] `bootstrap.ts`: build the real `env` from `window` / `document` / `console` / `vscodeApi` and call
      `installDebugPage` as the **first statement of `main()`**, before `vscodeApi.setState` and `installBridge()`
      (item 1). Wrap in try/catch so a capture failure can never stop the bridge from installing.

### 3. Host buffer, requests, channel (`src/debug/`)

- [x] `debugBuffer.ts`: `DebugBuffer(capacity = 500)`: `push(entry)` (assigns `seq`, evicts, `dropped`), `clear()`,
      `markReload(text)` (clear + marker, `reloads++`), `addSuppressed(n)`, `read(options)` (D5).
- [x] `debugRequests.ts`: `DebugRequestTracker` with injected timers: `start(id, timeoutMs)` returns a promise,
      `resolve(id, answer)`, `rejectAll(code)`, default timeout 10 s, ids from a counter.
- [x] `pageDebugChannel.ts`: `PageDebugChannel(webview, buffer, tracker, options)`: subscribes
      `webview.onDidReceiveMessage`, runs `parsePageMessage`, the load-id rules and the host gate (D6, D9), feeds
      the buffer, resolves answers; `request(command, args, timeoutMs)` posts the `command` message and treats
      `postMessage` resolving `false` as `page-unavailable`; `dispose()`.

### 4. Registry (`src/debug/`)

- [x] `livePage.ts`: `LivePage` (`id`, `entry`, `kind`, `file?`, `slot?`, `visible`, `loaded`, `read(...)`,
      `request(...)`, `reload(mode?)`, `noteReload()`, `recordBridgeError(info)`, `dispose()`), built from a
      `PageRegistration` (`{ entry, kind, file?, slot?, webview, visibility?, reload }`).
- [x] `pageRegistry.ts`: `PageRegistry`: `register(registration): LivePage`, `list()` (registration order),
      `get(id)`, `forBoard(entryKey)`, `wasClosed(id)`, `onDidChange`, `dispose()` (disposes pages); ids `p1`, `p2`
      from a never-reset counter.

### 5. Wiring

- [x] `src/bridge/boardBridge.ts`: `BoardBridgeHooks.onError`, called in `handle()`'s catch (D11).
- [x] `src/host/boardBridgeAttach.ts`: `AttachOptions.onBridgeError`, forwarded in the `hooks` literal.
- [x] `src/host/boardPanelHooks.ts`: `attach` optional 4th parameter `page?: BridgeErrorSink`.
- [x] `src/host/boardLoader.ts`: `BoardPanelContext.pages?: PageRegistry`.
- [x] `src/host/boardWebviewSession.ts`: option `visibility?: { readonly visible: boolean }`; in the constructor
      register the page (kind / slot / file from the `host(mode)` context it already builds for `attach`), pass it as
      `attach`'s 4th argument, call `page.noteReload()` right before `this.webview.html = html`, dispose it in
      `dispose()`.
- [x] `src/host/boardPanel.ts` passes `visibility: panel`; `src/slots/boardSlot.ts` passes `visibility: view`.
- [x] `src/host/boardEditorProvider.ts`: option `pages?`; register with `kind: 'editor'`, `file: document.uri`,
      `visibility: panel`, reload = `loadInto`; `noteReload()` before the html assignment inside `loadInto`; dispose in
      the existing `onDidDispose`.
- [x] `src/host/boardHost.ts`: trailing constructor parameter `pages?: PageRegistry` into `BoardPanelContext`
      (trailing, like `livePanels`, to keep the existing call sites).
- [x] `src/extension.ts`: create `PageRegistry`, push it to `context.subscriptions`, pass it to `BoardHost`,
      `BoardEditorProvider`, the slot context, and `attach: (panel, entry, host, page) => attachBoardBridge(...,
      { ..., onBridgeError: page ? (info) => page.recordBridgeError(info) : undefined })`.
- [x] No `package.json` change, no agent tree change, no change to `src/bridge/protocol.ts`.

### 6. Tests

Unit (pure; `src/test/debug/` and `src/test/webview/`):

- [x] `src/test/debug/debugBuffer.test.ts`: eviction at capacity and `dropped`; `seq` continues across `clear`; marker
      survives its own clear and `reloads` counts; `read` by `minLevel` (rank rules), `sinceSeq`, `kinds`, `limit`;
      `marker` / `bridge` kept under `minLevel`.
- [x] `src/test/debug/debugProtocol.test.ts`: `parsePageMessage` accepts good messages; rejects wrong channel,
      version, missing `load`, over-long arrays, non-string text; `clampText`; asserts `DEBUG_CHANNEL !== 'board'`.
- [x] `src/test/debug/debugRequests.test.ts` (fake timers): resolve, timeout code, `rejectAll`, late answer ignored.
- [x] `src/test/webview/debugSerialize.test.ts`: every row of D7 with plain fakes (a node-like object, a cyclic
      graph, a throwing getter, a revoked `Proxy`, a 1 MB string, a 10k-item array, an `Error` with `cause`).
- [x] `src/test/webview/debugBatcher.test.ts` (fake timers): coalescing, 100 ms flush, 0 ms flush for errors, the
      50-entry / size split, bucket exhaustion and recovery with the synthetic summary entry, queue cap, `flushNow`.
- [x] `src/test/webview/debugPage.test.ts`: fake `env` (a tiny `EventTarget`-like, fake console, recording `post`):
      `hello` is the first post; each console method forwards to the original and enqueues; window error, element
      error (`tagName`), rejection, CSP event become the right kinds; CSP + resource de-duplication; a throwing
      original or serializer never throws into the page; `ping` answers; unknown command answers `unknown-command`;
      `dispose` restores `console`.
- [x] `src/test/debug/pageDebugChannel.test.ts` (a fake webview with `onDidReceiveMessage` / `postMessage`; extend
      `src/test/helpers/fakeBridgeWebview.ts` or add `fakeDebugWebview.ts`): entries reach the buffer; stale `load`
      dropped; self-reload `hello` marks and clears; `noteReload` marks, clears, rejects pending; host gate (101
      entries rejected, 600 entries/second capped with `suppressed`); `request` round trip, timeout,
      `postMessage -> false` gives `page-unavailable`; a `board` channel message is ignored; `dispose` stops listening.
- [x] `src/test/debug/pageRegistry.test.ts`: ids `p1`, `p2` never reused after dispose, `wasClosed`, `list` order,
      `forBoard`, `onDidChange` on register / dispose, `visible` follows the owner and is `false` when the owner
      throws, `dispose()` of the registry disposes pages.

Extend existing tests:

- [x] `src/test/bridge/boardBridge.test.ts`: `onError` receives `permission-denied`, `unknown-method`,
      `invalid-params`, `internal` with method and message and **no params**; not called on success; `hello` ordering
      with `onPageStart` unchanged.
- [x] `src/test/bridge/protocol.test.ts`: already asserts `BRIDGE_API_VERSION === '0.4.0'`; keep as the guard and add a
      line that `BRIDGE_CHANNEL` is still `'board'`.
- [x] `src/test/host/boardWebviewSession.test.ts`: the session registers a page of the `host(...)` kind with slot and
      the `visibility` it was given; `noteReload` is called on `reload()` only at the html assignment (not during a
      pending `beforeLoad`); `dispose` removes the page; the `attach` call receives the page as 4th argument.
- [x] `src/test/slots/boardSlot.test.ts`: a resolved view registers a `view` page; hiding (`FakeWebviewView.hide()`)
      removes it; resolving again yields a new id.
- [x] `src/test/host/boardEditorProvider.integration.test.ts`: an editor registers an `editor` page with the
      document URI; closing the editor removes it.
- [x] `src/test/host/boardHost.integration.test.ts` (or the new integration test below): a tab registers a `tab` page.

Integration with a real page:

- [x] New fixture `test-fixtures/boards/debug/` (`board-manifest.json` + `index.html`, no permissions): at load it
      calls `console.debug/log/info/warn/error`, logs an object with a cycle, a DOM element and an `Error`, adds
      `<img src="missing.png">` and `<script src="https://example.invalid/x.js">` (CSP-blocked), throws from a
      `setTimeout` (one inline, one from an external `error.js`, see Concern 1), leaves a promise rejected and makes a
      denied `boardApi` call. A **second** fixture `test-fixtures/boards/debug-spam/` (same shape) only runs two loops:
      `console.log('spam')` 5000 times and `console.log('n' + i)` 5000 times. Mirror the `api` fixture's style.
- [x] `src/test/debug/debugChannel.integration.test.ts` (`BoardHost` + `BoardRegistry` + `PageRegistry`, like
      `boardBridge.integration.test.ts`, with `attach` forwarding `onBridgeError` to the page): open `debug`;
      wait until `page.read()` has the expected kinds (all five console levels, an `error`, a `rejection`, a `csp`,
      a `resource`, a `bridge` entry with code `permission-denied`); the cyclic object and element text match D7;
      `page.request('ping')` answers; `board.reload()` leaves exactly one `marker` and no old entries and
      `reloads === 1`; open `debug-spam`: the buffer holds at most 500 entries, `dropped > 0` or
      `suppressed > 0`, the extension host stays responsive (a `ping` still answers within the timeout); disposing
      the panel empties `pages.list()` and a pending request rejects with `page-closed`.
- [x] Real-page timing check, same file: the first `read()` after open contains the bootstrap-time entries
      (capture before the bridge `hello`): the `debug` fixture's first inline script logs `early`, and the test
      asserts `early` is not preceded by a `hello failed` warning and is present.

### 7. Docs and checks

- [x] `npm run typecheck`, `npm run lint`, `npm test` all pass.
- [x] Roadmap architecture table: nothing to change (`BoardDebugChannel` row already exists); EPIC-006 table row stays.
- [ ] On completion: mention the debug channel in a developer-docs note only if a developer doc exists for the
      bridge by then (US-030 owns the guides and README section).

## Concerns / Open questions

1. **Cross-origin script errors may be sanitised (unverified).** Board scripts load from the webview resource origin
   while the document origin is the webview's own. If the browser treats `<script src="app.js">` as cross-origin
   (no CORS attribute), `window.onerror` reports `"Script error."` with empty file / line / stack for exceptions
   thrown in **external** scripts (inline scripts are same-origin and unaffected). I could not verify this offline.
   Check it first in the integration test with a second error thrown from an external script file in the `debug`
   fixture. If sanitised, options: record the entry as "Script error. (details hidden by the browser for external
   scripts)" and tell boards in the guide to prefer inline scripts for development, or add `crossorigin` to the
   `<script src>` tags the board loads via `buildBoardDocument` (more invasive; a decision for the user). The
   `unhandledrejection` and `console` paths are not affected.
2. **`ping` and the command listener are scope the epic gives to US-028** (D4). They are the minimum that makes the
   registry API shape testable. Cheap to drop if the user wants a strictly seam-only task.
3. **Two registrations per page (D1).** `LivePanelRegistry` and `PageRegistry` hold the same pages. Acceptable now;
   a later cleanup can fold `reloadWhere` into `PageRegistry`. The editor path duplicates what
   `BoardWebviewSession` does; moving editors onto the session is a separate refactor.
4. **Buffer is lost when the page goes away.** A board that crashes and is closed leaves nothing to read. Keeping
   the last N entries of closed pages (a tombstone buffer) is easy to add behind `wasClosed` if the exit check
   shows agents need it; not built now.
5. **Extension host restart (not a window reload).** If the extension host restarts while a webview page lives, the
   page keeps its old load id and never sends a new `hello`, so its messages are dropped until the page reloads.
   Acceptable (the host re-assigns html on every registration, which always starts a fresh page); noted so nobody is
   surprised.
6. **Memory.** Worst case about 4 MB per live page (500 x 8 KB). Fine for a handful of pages; if boards multiply,
   lower the per-entry cap rather than the entry count.
7. **Privacy of recorded content.** Console text and DOM text are page-controlled and may contain anything the board
   prints. They stay in host memory and reach only the agent through US-029, which marks them as page output
   (epic Decisions). Bridge entries never include params or results (D11).
8. **Console formatting gap (D7):** `%s` / `%o` / `%c` specifiers are printed literally and `console.table` is not
   captured. Revisit if agent boards rely on them.
9. **A page that overrides `console.*` after the bootstrap** bypasses capture for those calls. Not defended against
   (the board owns its page); errors, rejections, CSP and resource events are unaffected.
10. **Visible vs active.** Only `visible` is recorded; whether the page has focus is not (not needed by the epic).

## Acceptance criteria

- [x] A board that logs at every level, throws, rejects a promise, loads a missing image and a CSP-blocked script,
      and makes a denied bridge call shows all of them in `page.read()`, with the right kind and level, in a real VS Code
      webview (integration test), with the cycle / `Error` / element formatting of D7.
- [x] Capture starts before the bridge `hello`: entries logged by the bootstrap and the first board script are present.
- [x] A page that logs 10,000 messages in a loop cannot grow the host buffer beyond 500 entries, reports `dropped` or
      `suppressed`, and the extension host keeps answering (a `ping` request still resolves).
- [x] `read` filters by `minLevel`, `sinceSeq`, `kinds` and `limit`; `nextSeq` continues across a reload.
- [x] Reload (host `reload()`, permission-change reload, or the page reloading itself) clears the buffer and leaves one
      "page reloaded" marker; stale batches of the old document are ignored.
- [x] Closing a tab, an editor, or a view session removes its page from `PageRegistry`, rejects pending requests with
      `page-closed`; ids `p1`, `p2`, ... are not reused in the session.
- [x] `PageRegistry.list()` shows for each page: id, board entry, kind, file (editors), slot (views), visibility,
      loaded state; `request('ping')` answers for a visible and for a hidden page, and times out cleanly for a dead one.
- [x] Bridge errors (`permission-denied`, `unknown-method`, `invalid-params`, `internal`, and the warn-level codes) appear
      in the buffer with the method and code and without params.
- [x] `BRIDGE_API_VERSION` is still `0.4.0`, `BRIDGE_CHANNEL` is still `'board'`, `src/bridge/protocol.ts` is unchanged;
      no new agent tree node; `LivePanelRegistry` is unchanged.
- [x] `npm run typecheck`, `npm run lint` and `npm test` pass (new unit tests for buffer, protocol, requests,
      serializer, batcher, page capture, channel, registry; the integration test with the `debug` fixtures).
- [ ] No extension-host errors in the output channel during the integration run.

## Notes (implementation, 2026-11-27)

**Concern 1 (verified, real VS Code 1.101 webview): external-script errors are NOT sanitised.** The `debug` fixture
throws `new Error('external-boom')` from `error.js`, loaded with a plain `<script src="./error.js">` (no `crossorigin`).
The window `error` event arrived with the full message, `filename`, `lineno` / `colno` and `event.error`, and the entry was
`{ kind: 'error', text: 'Uncaught Error: external-boom', stack: 'Error: external-boom
    at https://file+.vscode-resource.vscode-cdn.net/.../error.js:1:32', source: { url: '.../error.js', line: 1, col: 26 } }`.
So no `crossorigin` change is needed and US-030's guide can say stack and source are available for external scripts too.
The fallback is still in the code (`SANITISED_ERROR_HINT` in `debugPage.ts`, covered by a unit test): a `Script error.` event
with empty filename and no `event.error` gets the review decision's suffix. It did not occur in the real run.

Deviations and findings:

- **VS Code ignores an assignment of identical `webview.html`** (the page does not restart). Fix at the source: `loadBoardHtml`
  adds `<meta name="board-load" content="<random>">` to every build, so each assignment differs and every `reload()` (host, agent,
  permission change) restarts the page. `noteReload()` is therefore called unconditionally right before the assignment (session and
  editor `loadInto`). Unit test: `boardLoader.test.ts`; the integration test uses a plain `host.reload()` on the unchanged fixture.
- **Denied bridge call in the real page:** a board cannot call an arbitrary bridge method (`boardApi` only exposes granted members),
  so the `debug` fixture produces a real bridge error with `boardApi.state.get(123)` (`invalid-params`). `permission-denied`,
  `unknown-method` and `internal` are covered in `boardBridge.test.ts` (`onError`, no params recorded) and `pageRegistry.test.ts` (levels).
- `DebugRequestTracker.start(send, timeoutMs)` takes a `send(id)` callback and allocates the id itself (the plan said `start(id, timeoutMs)`).
- CSP/resource de-duplication lives in `DebugBatcher.add(entry, url)` and works across flushes (a `csp` entry remembers its URL; a later
  `resource` entry for it is dropped, an earlier queued one is removed), because the CSP event flushes with the 0 ms error timer before the
  `resource` error event of the same load arrives. Verified in the real page: no `resource` entry for the blocked `example.invalid` script.
- `read({ limit })` returns the most recent N, or the oldest N after `sinceSeq` when that is given (then `nextSeq` is the last returned `seq + 1`).
- Test infrastructure: `FakeWebview` (helpers) got a no-op `onDidReceiveMessage` / `postMessage` so pages can register on it;
  `eslint.config.mjs` got an override for browser scripts in `test-fixtures/boards/*/*.js` (`setTimeout` global).
- Results: `npm run typecheck`, `npm run lint` clean; `npm test`: main launch 937 passing, 0 failing (plus 31 and 4 passing in the two workspace launches).
- Not checked by an automated assertion: "no extension-host errors in the output channel during the integration run" (left unticked).
