---
id: US-020
kind: task
title: "Network permission (CSP and host `fetch`)"
status: done
epic: EPIC-004
priority: medium
dependsOn: [US-012, US-014]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [bridge, network, security, csp]
---

# US-020: Network permission (CSP and host `fetch`)

**Epic:** [EPIC-004](../../epics/EPIC-004.md) (its "Network" decision is binding)
**Depends on:** [US-012](../US-012-permission-grants/README.md) (grant model, trust prompt, `requires`),
[US-014](../US-014-execute-bridge/README.md) (the pattern for a privileged, per-panel, cancellable feature).
US-017 (views) and US-018 (settings, bridge 0.4.0) land first and also touch `protocol.ts`, `boardApi.ts`,
`boardBridgeAttach.ts` and `extension.ts`: see "Merge plan".

## Goal

A board whose manifest says `permissions.network: "internet"` or `"full"` and whose user granted it:

1. gets a **wider CSP**: under `"internet"` only display loads (`img-src`, `media-src`, `font-src`) widen and page
   `fetch` / XHR / `WebSocket` stay blocked; under `"full"` `connect-src` widens too, and
2. gets **`boardApi.network.fetch(url, init)`**: a request made by the extension host (no CORS), with
   method/headers/text body passthrough, timeout, response size cap, cancellation and, for `"internet"`,
   refusal of loopback / private / link-local addresses **after DNS resolution**, on every redirect hop (so under `"internet"`
   `network.fetch` is the only data path and it is address-checked),
   with the checked address being the one the socket connects to (no DNS-rebinding gap).

The trust prompt names the network access in plain words. A board without the grant keeps today's CSP
and has no `network` feature.

Out of scope (epic): binary bodies, WebSocket proxying, a cookie jar, proxy settings support, remote
`<script>` / stylesheet loading, per-host allow lists.

## Background (verified findings)

### What exists

- `src/board/boardPermissions.ts`: `network: false | 'internet' | 'full'` is parsed (`normalizePermissions`,
  `BoardPermissionQuery.networkMode()`), but it is **not part of the grant model**: `PrivilegedRequest` is
  `{ fileSystem, fileSystemWrite, execute }`; `requestFromFlags`, `isPrivileged`, `canonicalRequestKey` and
  `describeRequest` all ignore `network`. Today a board with `network` set gets no prompt, no hash change and
  nothing in the trust text. **This task must extend `PrivilegedRequest`.**
- `PermissionNeed` is `'fs.read' | 'fs.write' | 'execute'`; `requestAllows` switches on it (exhaustive).
  `computeEffectiveGrant` (`src/permissions/effectiveGrant.ts`) sets `effective` to the whole request when
  `granted`, else `unprivilegedPart`; `features()` returns `fs` / `execute`; `boardFeatures()`
  (`src/bridge/bootContext.ts`) filters through `isBoardFeature`, so a new feature appears the moment its name is
  in `BOARD_FEATURES`.
- Grant hash = sha256 of `canonicalRequestKey(request)` (`src/permissions/grantStore.ts`). Appending `net=<mode>`
  **only when network is set** leaves every existing hash unchanged (existing grants stay valid) and makes a board
  that adds `network` later ask again.
- `src/permissions/trustPromptText.ts` builds the prompt from `describeRequest(request)` (one plain line per
  permission). New lines go in `describeRequest`; the prompt builder needs no change.
- CSP: `buildBoardCsp(cspSource)` in `src/host/boardHtml.ts` is a pure builder: `default-src 'none'`,
  `img-src ${cspSource} data: blob:`, `font-src ${cspSource} data:`, `media-src ${cspSource} blob:`,
  `connect-src ${cspSource}`. `buildBoardDocument(options)` calls it with only `cspSource`. It is called from
  `loadBoardHtml` (`src/host/boardLoader.ts`), which has `entry`, `host` and `context.hooks`. `BoardPanelHooks`
  (`src/host/boardPanelHooks.ts`) has `headFragments(entry, host)`, which `extension.ts` fills from
  `permissions.effective(entry)`. The CSP is built per page build, so it always reflects the grant at that moment.
- **CSP rebuild on grant change (verified in source):** `BoardPanel.reload` and `BoardEditorProvider`'s `loadInto`
  both go through `loadBoardHtml`; `LivePanelRegistry.reloadWhere` is driven by `permissions.onDidChange` in
  `extension.ts`, only when `change.reloadMode` is set. `reset(...)` fires `reloadMode: 'silent'` (revoke -> reload ->
  CSP and feature drop together); trust granted fires `'toast'`; the toast "Review..." path fires `'silent'` after a
  grant. `ask()` itself fires without `reloadMode`, which is fine: it runs inside `beforeLoad`, before the page is
  built. **No new reload plumbing is needed.** A revoke must reload anyway, because a loaded page's CSP cannot shrink
  (US-019's "Revoke" must go through `permissions.reset`, which already does this).
- Bridge: `BridgeMethod { name, requires?: PermissionNeed, handler }`; `BoardBridge.dispatch` checks `requires` against
  the live grant on each call. `src/bridge/executeMethods.ts` is the port pattern (`BoardExecutePort`; `execute.cancel`
  has no `requires` so cleanup works after a revoke). `src/host/boardBridgeAttach.ts` allocates per-panel resources
  lazily (`ensureExecute`), `hooks.onPageStart` kills a reloaded page's runs, and the returned `Disposable` disposes them.
- `src/webview/bridgeClient.ts`: `REQUEST_TIMEOUT_MS = 30_000`, fixed per client; `request(method, params)` has no
  per-call timeout. A `network.fetch` that may legitimately wait longer than 30 s needs a per-call override.
- `src/bridge/jsonLimits.ts` only validates **state** keys and values (`MAX_STATE_BYTES` 1 MiB); there is no size
  guard on host -> webview results. `fs.readText` already returns up to `MAX_FS_TEXT_BYTES` (8 MiB) over the bridge, so a
  4 MiB text body is within precedent.
- `src/webview/tsconfig.json` includes only `../bridge/protocol.ts` and `../bridge/jsonLimits.ts`: wire types go in
  `protocol.ts`.
- Logging: `BridgeLog {info, warn}`; execute logs through `src/execute/commandLog.ts` (redaction heuristics, byte caps).

### Runtime facts (checked on the test instance's own binary, VS Code 1.101.0)

Run with `ELECTRON_RUN_AS_NODE=1 Code.exe -e ...` from `.vscode-test/vscode-win32-x64-archive-1.101.0`:

- Node `v22.15.1` (Electron 35.5.1). Global `fetch` exists; `net.BlockList` exists.
- `net.BlockList.check('::ffff:127.0.0.1', 'ipv6')` and `check('::ffff:7f00:1', 'ipv6')` are both `true` after
  `addSubnet('127.0.0.0', 8, 'ipv4')`: IPv4-mapped IPv6 is matched by IPv4 rules. `addSubnet('fc00::', 7, 'ipv6')`
  matches `fd12::1`. IPv4 and IPv6 rules coexist in one list.
- `http.request({ host, port, lookup })` calls the custom `lookup(hostname, { hints: 0, all: true }, cb)` (Node 20+
  `autoSelectFamily` is on by default, hence `all: true`) and **accepts the array form**
  `cb(null, [{ address, family }])`; the request connects to that address, sends `Host: <original host:port>` and does
  not resolve again. The non-`all` form `cb(null, address, family)` must also be supported. Node does not call `lookup`
  for an IP-literal host, so literals are classified before connecting.
- `dns.lookup('localhost', { all: true })` returns both `::1` and `127.0.0.1`: classify **every** returned address and
  refuse if any is disallowed (a mixed answer is a rebinding attempt); connect only to the checked set.

### Approach decision: `node:http` / `node:https` with a checking `lookup`, not global `fetch`

| Option | Verdict |
|---|---|
| Global `fetch`, resolve-then-check | Rejected: fetch resolves again, so check and connect can differ (DNS rebinding). |
| Global `fetch` + undici `dispatcher` with `connect.lookup` | Needs the `undici` package bundled by esbuild (the extension has no runtime dependencies; `vsce package --no-dependencies`), and its version would drift from the Node one. More weight for the same result. |
| **`http` / `https` request with `lookup` option, `agent: false`, manual redirects** | **Chosen.** Built in and verified above: the socket connects to exactly the address the check approved; TLS still validates the certificate against the hostname (SNI comes from the URL host, not the IP). No dependency. |

Cost: we implement redirects, decompression and header handling ourselves (small, unit-testable). `agent: false` gives
one connection per request, so no keep-alive pool outlives a check.

**Remaining risks, stated honestly** (copy into the README at completion):

1. Under `"internet"` the page cannot read network data directly (`connect-src` is not widened); `img-src` / `media-src` /
   `font-src` `https:` loads can still reach any HTTPS host, **including private ones**, because CSP cannot filter by address:
   they are display-only (script cannot read the response bytes) but a request is still sent (a blind GET with the
   board's chosen query string). Accepted (Decision 1).
2. `http`/`https` ignore VS Code's proxy settings and the system proxy: behind a corporate proxy the host `fetch` fails
   with a connection error (plus a hint, Decision 5). Under `internet` the page has no other data path.
3. The DNS answer is classified once per connection and the socket uses that answer, so the check-to-connect gap is
   closed; anything else on the machine resolving the same name differently is not our concern.
4. A hostname the `hosts` file or a VPN maps to a private-looking address is refused under `"internet"` (correct; the user
   can pick `"full"`).
5. IPv6 transition forms are refused conservatively instead of decoded (list below); a NAT64-only network will fail
   under `"internet"`.

## Design

### Permission model (`src/board/boardPermissions.ts`, `src/permissions/effectiveGrant.ts`)

- `PrivilegedRequest` gains `network: false | 'internet' | 'full'`; `NO_REQUEST` gets `false`.
- `requestFromFlags`: `network: flags.network`. `isPrivileged`: `|| request.network !== false`.
  `unprivilegedPart`: `network: false`. `PermissionNeed` gains `'network'`; `requestAllows`: `request.network !== false`.
- `canonicalRequestKey`: append `net=internet` / `net=full` when set (after `exec`). Absent -> hashes unchanged.
- `describeRequest` lines (plain words, no flag names; wording is Decision 2):
  - `internet`: `Load data from the internet (not from this computer or your local network)`
  - `full`: `Connect to any network address, including this computer and your local network`
- `features()` adds `network` when `granted.network !== false`. Callers read `grant.effective.network` for the mode.
- Restricted Mode (untrusted workspace board): `effective` stays `unprivilegedPart`, so no network CSP and no feature.
  Falls out of the existing logic; covered by a test.

### CSP (`src/host/boardHtml.ts`)

`buildBoardCsp(cspSource, network: false | 'internet' | 'full' = false)`. Granted additions:

| Directive | `internet` | `full` |
|---|---|---|
| `connect-src` | **not widened** (page `fetch` / XHR / `WebSocket` blocked; data goes through `network.fetch`) | `https: http: wss: ws:` |
| `img-src` | `https:` | `https: http:` |
| `media-src` | `https:` | `https: http:` |
| `font-src` | `https:` | `https: http:` |

Rationale (Decision 1): CSP cannot filter by address, so any widened `connect-src` would let script read local services.
Under `internet` only display-only loads widen (the page cannot read their bytes).

Deliberately not widened: `script-src` and `style-src` (remote code or CSS would let a CDN change what a board does and
widens exfiltration channels; boards bundle their libraries; remote stylesheets such as Google Fonts therefore stay
unavailable, only direct font files work), `worker-src`, `default-src`, and frame sources (stay `'none'`).
`buildBoardDocument` gets `network?` and passes it through. `BoardPanelHooks` gets
`networkAccess?(entry, host): false | 'internet' | 'full'`; `loadBoardHtml` passes it (default `false`); `extension.ts`
implements it as `permissions.effective(entry).effective.network`, the same call `headFragments` uses, so CSP and the boot
meta `features` come from one grant and cannot drift.

### Host fetch (`src/network/`, new folder; every module pure, no `vscode` import)

| Module | Job |
|---|---|
| `networkLimits.ts` | Caps: `DEFAULT_TIMEOUT_MS = 30_000`, `MAX_TIMEOUT_MS = 120_000`, `MAX_RESPONSE_BYTES = 4 MiB` (default and ceiling; a call may only lower it), `MAX_REQUEST_BODY_BYTES = 1 MiB`, `MAX_REDIRECTS = 5`, `MAX_HEADERS = 64`, `MAX_HEADER_VALUE = 8192`, `MAX_URL_LENGTH = 8192`, `MAX_CONCURRENT_PER_PANEL = 6`. |
| `addressClass.ts` | `classifyAddress(ip): 'public' \| <reason class>`, built on `net.BlockList` with the ranges below (mapped IPv6 handled by BlockList, verified). The WHATWG `URL` parser already normalises hosts (`http://2130706433/` -> `127.0.0.1`, `[::1]`), so classify `url.hostname` without brackets; no hand-rolled literal parsing. |
| `fetchRequest.ts` | `parseFetchRequest(params, mode)`: `new URL`, `http:`/`https:` only, no credentials in the URL, length cap; method allowlist (`GET HEAD POST PUT PATCH DELETE OPTIONS`, upper-cased); headers (rules below); `body` string (UTF-8 bytes <= cap; refused for GET/HEAD); `timeoutMs` 1..max; `maxBytes` 1..cap; `id` string. Throws `BridgeFailure('invalid-params')`. |
| `networkPolicy.ts` | `schemeAllowed(mode, protocol)` (both modes allow `http:` and `https:`; the address, not the scheme, is the boundary, Decision 3) and `checkRedirect(mode, from, to, request)`: a redirect to another origin (a scheme change counts) drops `authorization` and `proxy-authorization`; 303, and 301/302 after POST, become GET without body (Fetch spec); 307/308 keep method and body. Pure functions over `URL`. |
| `checkedLookup.ts` | `createCheckedLookup(mode, resolve = dns.lookup)` returns a `lookup` for `http.request`. Always resolves with `{ all: true }`, classifies **every** address (under `internet`), fails with a `NetworkRefusal` if any is disallowed, otherwise answers in the form the caller asked for (array when `all`, single otherwise). `checkLiteral(mode, hostname)` covers IP-literal URLs (Node skips `lookup` for those). |
| `httpClient.ts` | `performRequest(spec, { mode, signal, transport?, lookup? })`: one hop with `http`/`https.request` (`agent: false`, `lookup`, `signal`), streamed read with the size cap, `content-encoding` decode (gzip/deflate/br via `zlib`, cap applied to decompressed bytes), returns `{ status, statusText, headers, location?, bytes }`. `transport` is the test seam. |
| `fetchRunner.ts` | `runFetch(request, deps)`: the redirect loop (each hop re-parsed, re-checked with `checkLiteral` + the checked `lookup`, `checkRedirect`), one total timeout via one `AbortController`, builds the response. |
| `fetchSession.ts` | Per panel: id registry, concurrency cap, `cancel(id)`, `killAll(reason, { silent })`, `dispose()`, logging, grant backstop (`isAllowed()` checked before the request and after the body is read: a revoke mid-flight drops the result). Mirrors `ExecuteSession`'s shape. |
| `fetchLog.ts` | Log text and redaction (below). |
| `src/bridge/networkMethods.ts` | `network.info` / `network.fetch` (`requires: 'network'`), `network.cancel` (no `requires`). Port interface like `BoardExecutePort`. |

Address ranges refused under `"internet"` (checked **after** resolution; IPv4-mapped IPv6 inherits the IPv4 rules):

- IPv4: `0.0.0.0/8` (unspecified), `10.0.0.0/8`, `100.64.0.0/10` (CGNAT), `127.0.0.0/8`, `169.254.0.0/16` (link-local, cloud
  metadata), `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`,
  `203.0.113.0/24`, `224.0.0.0/4` (multicast), `240.0.0.0/4` (reserved, includes broadcast).
- IPv6: `::/128`, `::1/128`, `::/96` (IPv4-compatible, deprecated), `fc00::/7` (unique local), `fe80::/10` (link-local),
  `fec0::/10` (site-local, deprecated), `ff00::/8` (multicast), `2001:db8::/32` (documentation), `100::/64` (discard), and
  the IPv4-embedding transition forms refused whole rather than decoded: `64:ff9b::/96`, `64:ff9b:1::/48` (NAT64),
  `2002::/16` (6to4), `2001::/32` (Teredo). `::ffff:0:0/96` needs no entry; a unit test pins this.
- A hostname that resolves to nothing, or any other lookup error, is a normal `io-error`.

Headers (`fetchRequest.ts`):

- **Refused with `invalid-params` naming the header** (not silently dropped, so a board sees why): `host`,
  `content-length`, `connection`, `transfer-encoding`, `te`, `trailer`, `upgrade`, `expect`, `keep-alive`,
  `proxy-authorization`, `proxy-connection`, `accept-encoding` (we send `identity` and decode if a server ignores it),
  `cookie`, `cookie2`, `origin`, `referer`, `date`, and any name starting with `sec-`. Names must match the HTTP token
  grammar; values must have no CR/LF/NUL and be <= `MAX_HEADER_VALUE`; at most `MAX_HEADERS`; names are lower-cased and
  duplicates by case are `invalid-params`.
- `authorization` and custom headers pass through (API tokens are the point).
- Defaults we add: `accept-encoding: identity`, `user-agent: PersephoneBoards/<extension version>` (no user, machine,
  VS Code or OS information; the board may override it), and `content-length` from the body.
- Response headers are returned lower-cased with duplicates joined by `, `; `set-cookie` is **dropped** (no cookie jar,
  and it would be a channel for moving credentials into board state).

Response (`BoardNetworkResponse` in `protocol.ts`): `{ status, statusText, headers, url, redirected, body }` where `url`
is the final URL (credentials never present) and `body` is UTF-8 text (BOM stripped, invalid sequences replaced, no charset
sniffing; documented). **A body over the cap is an error** (`limit-exceeded`, message states the cap), not silent
truncation (truncated JSON is a trap). The declared `content-length` is checked first and the stream is aborted as soon as
the running total exceeds the cap; the decompressed size is what counts, so a gzip bomb is capped too. Non-2xx statuses are
**not** errors: the board gets the response (`ok` is computed by the wrapper).

Errors map to `BridgeFailure`: bad input `invalid-params`; mode/address refusal `permission-denied` with a fixed message
(`"internet" access does not reach this address (loopback, private or link-local)`; the **resolved address is not echoed**
to the board, which would make the call a local-network probe oracle); cap `limit-exceeded`; timeout, connection, TLS and
DNS failures `io-error` with a short fixed class text (`timed out`, `connection refused`, `name not found`, `certificate
error`, `too many redirects`, `cancelled`), the original Node error logged at warn. Policy refusal is decided before any
connection, so distinguishing it from "connection refused" leaks nothing.

Cancellation and lifetime: one `AbortController` per request, its `signal` given to `http.request` and the redirect loop.
Cancelled by `network.cancel {id}`, a page reload (`hooks.onPageStart` -> `killAll('page reload', { silent: true })`), panel
disposal (the attach `Disposable`), and extension deactivation (panel disposal covers it; no child process to leak). The
webview wrapper maps `init.signal` to `network.cancel` and rejects with an error named `AbortError`.

Concurrency: `MAX_CONCURRENT_PER_PANEL` requests per panel; beyond it `limit-exceeded`. No global cap (bounded by the panels
the user opens).

Logging (`fetchLog.ts`, "Persephone Boards" output channel, like execute): one line per request and one per result,
`[<board>] network #<n> GET https://host/path?...`. **Decision: log scheme, host, port and path; replace the query string by
`?...` (length only); URL credentials are never present; header values are never logged (names only); the body only as a
byte count.** Query strings carry API keys often enough that dropping them beats the heuristics in `redactCommandLine`, and
host plus path is enough to audit. The result line has status, duration, bytes and flags (`[redirected]`, `[timed out]`,
`[cancelled]`, `[refused: <reason class>]`); redirect hops log the host only; path capped at 200 characters.

### Bridge API (`src/bridge/protocol.ts`, `src/webview/boardApi.ts`)

```ts
interface BoardNetwork {
  /** What this board can do: mode ('internet' | 'full'), caps. Starts nothing. */
  info(): Promise<BoardNetworkInfo>;
  fetch(url: string, init?: BoardNetworkFetchInit): Promise<BoardNetworkResponse>;
}
interface BoardNetworkFetchInit {
  method?: string;                 // default GET
  headers?: Record<string, string>;
  body?: string | object;          // object -> JSON.stringify, content-type application/json unless set
  timeoutMs?: number;              // default 30 000, max 120 000
  maxBytes?: number;               // default and max 4 MiB
  signal?: AbortSignal;
}
interface BoardNetworkResponse {   // host fields + wrapper additions
  ok: boolean; status: number; statusText: string; headers: Record<string, string>;
  url: string; redirected: boolean; body: string;
  text(): string; json(): unknown; // wrapper-side; json() throws SyntaxError on bad JSON
}
```

- `BOARD_FEATURES` gains `'network'`. `boardApi.network` is present iff `has("network")`. No events.
- **Bridge version: no bump.** Precedent: `execute` landed in US-014 without leaving 0.3.0; the **feature list is the
  capability signal** (`has("network")`) and this feature is purely additive. US-018's 0.4.0 stands. If US-017/018 turn out to
  have set a "bump per feature" convention, follow it and say so in Notes.
- Wire methods: `network.info`, `network.fetch { id, url, method?, headers?, body?, timeoutMs?, maxBytes? }`,
  `network.cancel { id }`. The wrapper generates `id` (counter, as execute does).
- **Per-call request timeout:** `BridgeClient.request(method, params, options?: { timeoutMs?: number })` (new optional third
  argument; default unchanged). The wrapper passes `timeoutMs + 5000` so the host's own timeout answers first with a proper
  `io-error`; without this a fetch longer than 30 s fails with "host did not answer".
- Wire types `BoardNetworkInfo`, `BoardNetworkFetchParams`, `BoardNetworkResponse` and `BoardApi.network?` live in
  `protocol.ts`.

## Merge plan (US-017 and US-018 land first)

- `protocol.ts` / `boardApi.ts`: purely additive (constants, interfaces, one `if (features.includes('network'))` next to
  `execute`). Re-read both files before editing; do not trust line numbers or member order from this document.
- `boardBridgeAttach.ts`: add `ensureNetwork()` beside `ensureExecute()`, one more entry in `baseMethods`, one more line in
  `hooks.onPageStart`, one more `Disposable`. US-017 will have changed `BoardHostContext` (a `view` kind) and probably
  `extension.ts` wiring. The network code depends only on `entry`, `services.permissions` and `log` (no events, no host
  kind), so it works for every host kind. Confirm `loadBoardHtml` is still the single place pages are built for views (the
  `networkAccess` hook is called there); if views build HTML elsewhere, route them through `loadBoardHtml` instead of
  duplicating the CSP call.
- `extension.ts`: one new hook line (`networkAccess`).
- US-019 (Board Settings page) lists permissions through `describeRequest`: the network lines appear there for free.

## Implementation plan

- [x] **Permission model.** `src/board/boardPermissions.ts`: `network` in `PrivilegedRequest`, `NO_REQUEST`,
  `requestFromFlags`, `isPrivileged`, `unprivilegedPart`, `PermissionNeed`, `requestAllows`, `canonicalRequestKey`,
  `describeRequest`. `src/permissions/effectiveGrant.ts`: `features()` adds `network`. Fix every `PrivilegedRequest` literal
  in tests (`src/test/helpers/fakeGrant.ts`, `permissionService.test.ts`, `grantStore.test.ts`, ...).
- [x] **Feature name and wire types.** `src/bridge/protocol.ts`: `'network'` in `BOARD_FEATURES`, wire types, `BoardApi.network?`.
- [x] **CSP.** `src/host/boardHtml.ts` (`buildBoardCsp`, `BoardDocumentOptions.network`), `src/host/boardPanelHooks.ts`
  (`networkAccess?`), `src/host/boardLoader.ts` (pass it), `src/extension.ts` (implement it).
- [x] **`src/network/`**: the nine modules in the table, in order: limits, addressClass, networkPolicy, fetchRequest,
  checkedLookup, httpClient, fetchRunner, fetchLog, fetchSession.
- [x] **Bridge.** `src/bridge/networkMethods.ts`; `src/host/boardBridgeAttach.ts`: lazy `ensureNetwork()`, `onPageStart` kill,
  dispose, `AttachOptions.network` test seam (`transport`, `resolve`).
- [x] **Proxy hint** (Decision 5): `proxyHint()` in the attach layer, injected into `FetchSession`; message suffix on connect failures.
- [x] **Webview.** `src/webview/bridgeClient.ts` (per-call timeout); `src/webview/boardApi.ts`: `createNetwork(client)` (id
  counter, object body -> JSON, `signal` -> `network.cancel`, `ok` / `text()` / `json()`), `api.network`.
- [x] **Docs** (at completion, per CLAUDE.md): README / developer docs for the permission, the CSP table, the risk list, the
  no-proxy limit and the `boardApi.network` reference.
- [ ] No sample here: US-021 owns the network sample; this task provides the API.

## Tests

Unit (no VS Code), mostly under `src/test/network/`, deterministic; local `http.createServer` on `127.0.0.1` where a real
socket is needed.

- `addressClass.test.ts`: every refused range with its first, last and one inside address; public neighbours
  (`100.63.255.255`, `100.128.0.0`, `172.15.255.255`, `172.32.0.0`, `169.253.255.255`, `8.8.8.8`, `2606:4700:4700::1111`);
  IPv4-mapped IPv6 in both spellings (`::ffff:127.0.0.1`, `::ffff:7f00:1`, `::ffff:10.0.0.1`; a mapped public address stays
  public); NAT64 / 6to4 / Teredo refused.
- `fetchRequest.test.ts`: schemes (`ftp:`, `file:`, `data:`, `javascript:` refused; both `http:` and `https:` accepted under `internet`), URL
  credentials refused, URL normalisation reaches the classifier as loopback (`http://2130706433/`, `http://0x7f.1/`,
  `http://[::1]/`, `http://localhost./`), method allowlist and case, the header refusal list including the `sec-` prefix and
  CRLF injection, duplicate-by-case, body on GET, body cap in bytes (a multi-byte string), `timeoutMs` / `maxBytes` bounds.
- `networkPolicy.test.ts`: both schemes allowed in both modes; an https -> http redirect strips `authorization` (different origin); cross-origin redirect strips `authorization` and
  `proxy-authorization`, same-origin keeps them; 303 and 301/302-after-POST become GET without body; 307/308 keep method and
  body; relative `Location` resolved against the current URL; a 3xx without `Location` is returned as the response.
- `checkedLookup.test.ts` (injected `resolve`): all-public passes in array and single form; one private among several is a
  refusal; mapped and unique-local refusal; `full` passes private; resolver error is `io-error`; the returned addresses are
  exactly the checked ones (rebinding test: a resolver answering public the first time and private the second is called
  **once**, and the connection uses the first answer).
- `httpClient.test.ts`: method/headers/body passthrough, default `user-agent` and `accept-encoding: identity`, custom
  `user-agent` wins, status and status text, `set-cookie` dropped, duplicate headers joined, gzip/deflate/br decoded, unknown
  encoding is `io-error`, **size cap** by `content-length` and by streaming without it (chunked; server writes past the cap and
  the test asserts the connection was destroyed), decompressed-size cap (small gzip body inflating past the cap), exact-cap OK
  and cap + 1 fails, BOM stripped, invalid UTF-8 replaced, timeout (server never answers), abort mid-body, early server close.
  `internet` with a refused address: the local server records **zero connections**.
- `fetchRunner.test.ts` (server routes `/r1 -> /r2 -> /ok`): follows redirects, `redirected` and final `url`,
  **`MAX_REDIRECTS` exceeded** is `io-error` "too many redirects", a redirect to a refused address under `internet` is refused
  **at that hop** (injected resolver: `a.test` public, `b.test` private; and a redirect to a literal `127.0.0.1` under
  `internet` vs `full`), redirect loop, the total timeout spans hops.
- `fetchSession.test.ts`: concurrency cap, duplicate id, `cancel(id)`, silent `killAll` on reload, dispose cancels in-flight
  requests, grant revoked mid-flight drops the result, log lines contain no query, header values or credentials.
- `fetchLog.test.ts`: query replaced by `?...`, credentials absent, long path cut, refusal shows the reason class only.
- `networkMethods.test.ts`: `requires: 'network'` on `info` and `fetch`, none on `cancel`; param validation errors.
- `boardHtml.test.ts` (existing): `buildBoardCsp(source, false)` equals today's string exactly (regression); `internet` leaves
  `connect-src` exactly as today and widens only `img-src` / `media-src` / `font-src` with `https:`; `full` matches the table
  (assert each directive's tokens; `script-src` / `style-src` unchanged); still one attribute-escaped
  `<meta>`.
- `boardPermissions.test.ts`, `effectiveGrant.test.ts`, `grantStore.test.ts`, `trustPromptText.test.ts`,
  `permissionService.test.ts`: network participates in the request; the hash of a request **without** network equals the
  pre-change hash (pin a literal sha256 of `fs=workspace;write;exec` captured before the change); a granted board that adds
  `network` becomes `ungranted`; `"internet"` and `"full"` differ in hash and prompt text; network alone is `isPrivileged`;
  Restricted Mode gives no `network` feature; `features()` lists `network` only when granted.
- `boardApi.test.ts` and the bridge client test: `api.network` present iff in the boot list; `fetch` sends the right wire
  params; object body -> JSON + content-type (explicit content-type respected); `ok` / `text()` / `json()`; abort sends
  `network.cancel` and rejects `AbortError`; per-call timeout override works and the default is unchanged.

Integration (`@vscode/test-electron`, existing style): a panel with a granted `network: "full"` calls `network.fetch`
against a local server and gets the body; a panel with `"internet"` calling `http://127.0.0.1:<port>/` gets
`permission-denied` (and its CSP `connect-src` has no network sources); a panel with no grant gets `permission-denied` from the `requires` check and no `network` in the `hello`
features; after `permissions.reset` the panel reloads and its new document's CSP no longer contains `https:` in `img-src` (inspect the HTML
`loadBoardHtml` produces).

Exit-check items belong to US-021 (EPIC-004 item 6): a board with `network: "internet"` loads data from a public HTTPS API both
by page `fetch` and by `boardApi.network.fetch`; `network.fetch('http://localhost:...')` is refused; a board without `network`
shows a CSP violation for the same page `fetch` and has no `network` feature.

## Decisions (reviewer, 2026-11-27)

1. **Stricter `internet` CSP (was Concern 1, option b).** Under `"internet"` the page CSP does not widen `connect-src`: no page
   `fetch` / XHR / `WebSocket` to the network; data goes only through the address-checked `network.fetch`. `img-src`, `media-src`
   and `font-src` widen to `https:` (display-only; script cannot read the responses). Under `"full"`: `connect-src` `https: http:
   wss: ws:`, and `img-src` / `media-src` / `font-src` `https: http:`; `network.fetch` allows any address. The epic's decision and
   exit check step 6 are updated by the main session.
2. **Prompt wording.** `internet`: "Load data from the internet (not from this computer or your local network)"; `full`: "Connect
   to any network address, including this computer and your local network".
3. **`internet` and `http:`.** The host fetch allows `http:` and `https:` to public addresses (each hop address-checked); the
   address is the security boundary, not the scheme. `full` is unchanged.
4. **Accepted as written:** large responses (4 MiB cap, within the 8 MiB `fs.readText` precedent; re-measured with a real 4 MiB
   response during supervisor verification); no cookie jar and `cookie` refused; `maxBytes` is an error, not truncation; text bodies
   only, no guessed `Content-Type`; no quota; bridge version stays at US-018's 0.4.0.
5. **Proxy.** Not supported in this version. Cheap hint included: when a request fails to connect (connection / DNS / timeout
   class) and a proxy looks configured (`http.proxy` setting non-empty, or `HTTP_PROXY` / `HTTPS_PROXY` / `http_proxy` /
   `https_proxy` in the environment), the `io-error` message appends "(a proxy is configured; proxies are not supported by board
   network requests yet)". The check needs `vscode` for the setting, so it lives in the attach layer and is injected into
   `FetchSession` as `proxyHint(): boolean`, keeping `src/network/` `vscode`-free; one unit test with a fake hint. If it proves
   awkward during implementation, drop it and note why.
6. **Existing manifests that already say `network`** were never prompted for it. After this task their request hash includes
   `net=...`, so each such board asks once more (a board with no other privileged request becomes `ungranted` and prompts).
   Correct and expected; keep the release note.

## Notes

- Reviewed by main session; decisions applied (2026-11-27).
- Implemented (2026-11-27). Deviations and facts:
  - Added `src/network/fetchErrors.ts` (`NetworkMode`, `NetworkRefusal`, `FetchFailure` with a fixed failure class, `classifyNetworkError`): a tenth module the plan did not list, to keep the error mapping out of the runner and client.
  - `httpClient.performRequest` has no `transport` seam: tests use real local `http` servers, and the redirect/rebinding tests inject only the `lookup` (the check is the production one, only the connect target is moved to the local server). Errors are classified inside the client, the runner maps aborts (timeout / cancelled win over the socket errors they cause).
  - `src/webview/bridgeClient.ts` `request()` got the optional `{ timeoutMs }` third argument; the wrapper passes `timeoutMs + 5000` (default 35 000).
  - A request killed by a page reload (`killAll(..., { silent: true })`) and by panel disposal never answers (its promise stays pending and is collected), because the new page restarts its request ids and a stale response could resolve the wrong call.
  - `AttachOptions` gained `extensionVersion` (for `PersephoneBoards/<version>`; `extension.ts` passes `context.extension.packageJSON.version`) and `network: { lookup?, proxyHint? }` (test seam). `proxyLooksConfigured()` (setting `http.proxy` or `HTTP(S)_PROXY` / `http(s)_proxy`) lives in `boardBridgeAttach.ts` and is injected into `FetchSession`.
  - Views build their page through `loadBoardHtml` too, so the single `networkAccess` hook covers tab, editor and view hosts.
  - `src/permissions/resetPermissionsCommand.ts` (`describeGrant`) rebuilt a `PrivilegedRequest` from the canonical key; it now parses `net=<mode>` so the reset picker describes network grants.
  - Bridge version stays 0.4.0 (US-018's); `network` is signalled by the feature list. The Board Settings page shows the network lines through `describeRequest` (test added in `pageModel.test.ts`).
  - `network.fetch` response `url` is `URL.href` of the final hop; the 3xx-without-`Location` response is returned as is.
  - Tests: `src/test/network/*` (addressClass, fetchRequest, networkPolicy, checkedLookup, httpClient, fetchRunner, fetchLog, fetchSession), `src/test/bridge/networkMethods.test.ts`, `src/test/host/boardNetwork.host.integration.test.ts` (fixtures `test-fixtures/boards/net-internet`, `net-full`), plus additions to the boardHtml, boardPermissions, effectiveGrant, grantStore, trustPromptText, permissionService, pageModel, protocol and boardApi tests.
  - The host-integration test shows a page `fetch` works under `full` (local server sends CORS) and is a `TypeError` under `internet` (CSP).

## Acceptance criteria

- [ ] `network: "internet"` / `"full"` is part of the grant: it triggers the trust prompt, shows in the prompt text in plain
  words (two distinct texts), changes the hash only for boards that request it, and a granted board that adds it asks again.
  Restricted Mode gives no network CSP and no feature.
- [ ] A granted board's CSP has exactly the table's additions (under `internet` `connect-src` is unchanged, so a page `fetch` to the network is a CSP violation); a board
  without the grant has exactly today's CSP; a revoke reloads the board and both the CSP additions and the `network` feature
  are gone.
- [ ] `boardApi.network` exists iff granted and `has("network")` is true; `info()` and `fetch()` work; `fetch` passes method,
  headers and a text/JSON body and returns `{status, statusText, headers, url, redirected, body}` plus `ok` / `text()` / `json()`.
- [ ] Timeout, response cap (declared, streamed and decompressed), request-body cap, redirect bound (5) and concurrency cap work
  and are tested; a cap breach is `limit-exceeded`, a timeout is `io-error`, neither crashes the host.
- [ ] `"internet"` refuses every listed range, IPv4-mapped IPv6 and the transition forms, after DNS resolution, on every redirect
  hop, with no second resolution (the connection uses the checked address); `"full"` allows them; both modes allow only `http:` / `https:`;
  refusal happens before any connection (a local server records none); the resolved address is not returned to the board.
- [ ] Forbidden headers are refused with the header named; `user-agent` defaults to `PersephoneBoards/<version>` with no user
  data; `set-cookie` is not returned; credentials in URLs are refused.
- [ ] Requests are logged to the "Persephone Boards" channel (host, path, no query, no header values) with status and size.
- [ ] Closing the panel, reloading the page, `network.cancel` and an `AbortSignal` abort in-flight requests; a revoke mid-flight
  drops the result.
- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass; the new modules are `vscode`-free and unit-tested as listed.
- [x] README / developer docs describe the permission, the CSP, the API and the stated limits (page-level `internet` is not
  address-filtered; no proxy support). No regressions in the state, theme, document, fs and execute features.

## Supervisor verification (2026-11-27, isolated test instance)

Code review: `addressClass.ts` probed with real literals (8.8.8.8, 1.1.1.1, 2606:4700:4700::1111 public;
`::ffff:127.0.0.1`, `::ffff:7f00:1`, `::ffff:10.0.0.1`, `169.254.169.254`, `100.64.0.1`, `fd00::1`, `::`,
`0.0.0.0` refused); `checkedLookup.ts` connects to the classified answer only; `httpClient.ts` uses
`agent: false` and the checked `lookup`; the User-Agent is the generic `PersephoneBoards/<version>`.
Live results are in [US-021 Notes](../US-021-samples-exit-check/README.md#exit-check-results-2026-11-27)
(step 6). The extension host prints one Node `DEP0169 url.parse()` deprecation warning on the first request:
it comes from VS Code's own http patching in `extensionHostProcess.js`, not from our code.
