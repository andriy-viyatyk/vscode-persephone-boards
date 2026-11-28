---
id: US-039
kind: task
title: "`window.persephone` core, settings, storage and `--p-*` theme"
status: done
epic: EPIC-008
priority: high
dependsOn: [US-038]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [bridge, compat, webview, theme, i18n]
---

# US-039: `window.persephone` core, settings, storage and `--p-*` theme

**Epic:** [EPIC-008](../../epics/EPIC-008.md). **Contract (binding):** [persephone-subset.md](../../persephone-subset.md)
sections 0, 1, 2.1, 2.6, 3, 5, 7 and 9. This task is the first implementation task: it creates the page-side
`window.persephone` object and the host half of every member of section 2.1. US-040 to US-043 only add fragments.

## Goal

Every board page gets `window.persephone`, a plain, non-frozen object composed from one fragment per file (Persephone's
`composeApi`: getters kept, a duplicate key throws), next to the old `window.boardApi` until US-044 removes it. It carries
exactly the section 2.1 members, each matching Persephone in name, signature, sync/async, replay, error class and `.code`:

`version`, `view`, `locale`, `i18n.t/has`, `storage.get/set/delete/keys`, `pageState.get/set/remove`,
`settings.get/onChange`, `var.get/set/list/keys/delete` (no `var.show`, decision 9.11), `notify`, `clipboard.writeText`
(no `writeImage`), and the theme group `theme`, `getTheme()`, `tokens`, `getTokens()`, `onThemeChange()`; plus the
`--p-*` stylesheet defined at parse time so the first paint is themed.

Out of scope (other tasks): `getFilePath`, `host`, `page` (US-040), files/dialogs/`openRawLink`/`openContent` and the
`<a href>` click behaviour (US-041; `notify` lives in the same `actions` fragment, which US-041 extends), `execute`/`fetch`
(US-042), `aiVision` (US-043), removing `boardApi` and migrating boards (US-044). The CSP change (remove widening,
`frame-src`, workers, contract section 6) is US-038 per the epic note; this task only **measures** the frame and worker
questions (step 0.2) and records the result.

## Background (verified, `file:line`)

Persephone (`C:\projects\persephone\src`, bridge 1.67.0):

- Composition: `board-shim.ts:105-124` (`composeApi` of fragments), `board-shim/primitives.ts:24-64` (`Listeners`: `add` returns
  unsubscribe, optional synchronous replay inside `add`, throwing callbacks caught with `console.error(label, error)`, emit iterates a
  snapshot) and `:66-79` (`composeApi`, duplicate key throws `Duplicate board API member <key>.`).
- i18n: `board-shim/i18n-api.ts:9-24` (locale frozen, `t` looks up three tables in order, `has`), `shared/i18n/format-message.ts:3-18`,
  `renderer/api/boards/board-i18n.ts:24-69` (codes loaded: active, base before first `-`, default; a missing default pack warns),
  `shared/i18n/board-pack.ts:15-91` (pack parsing, `manifest.*` rules, non-default packs lose unknown/placeholder-mismatched keys).
  No size limit anywhere: the pack file is read whole (`board-i18n.ts:129-141`).
- storage: `board-shim/storage-api.ts:11-16` (RPC), `main/board-storage.ts:50-107` (validation and messages), `:164-168`
  (limit on `JSON.stringify(state, null, 2)`). pageState: `storage-api.ts:17-31` + `shared/board/page-state-validation.ts:1-15`
  (validation in the **page**, `TypeError`/`RangeError`).
- settings: `board-shim/settings-api.ts:7-24`; vars: `board-shim/shared-state-api.ts:34-40`,
  `renderer/api/board-vars/board-vars-bridge.ts:59-70,86-89` (`String(x ?? "")` coercion, coded failures, profile `env || "default"`,
  `Object.keys` order); notify: `board-shim/bridge-actions-api.ts:39-42` + `main/board-host/rpc/events.ts:117-123` (host drop rules);
  clipboard: `main/board-host/rpc/app.ts:177-180`.
- theme: `board-shim/themes-api.ts:53-107` (`withGraphPalette`, `theme` getter, `tokens` frozen copy vs `getTokens()` backing object,
  `onThemeChange` replays, inline `setProperty` on `<html>` on every change), `main/board-protocol-service.ts:91-100`
  (`<style id="persephone-theme-init">` at parse time), `renderer/editors/board/board-theme.ts:27-62`.
- Error transport: a host error with a string `.code` (not `"error"`) arrives coded, anything else is a plain `Error`
  (`shared/wire-error.ts:16-35`, `board-shim/board-host-frame-channel.ts:90-99`).

This extension (current code the task builds on):

- **Bootstrap** `src/webview/bootstrap.ts:88-97`: debug capture, then `vscodeApi.setState({ boardKey, boardId })` (line 92,
  **overwrites the whole webview state**), anchor fix, then `installBridge()` (`:36-56`) builds `window.boardApi` with `createBoardApi`
  and fires `hello` (the host treats `hello` as "a new page load", `src/bridge/boardBridge.ts:92-95` -> `onPageStart`, which kills the
  old page's processes and watchers, `src/host/boardBridgeAttach.ts:159-166`). The boot context is a `<meta name="board-boot">`
  (`src/bridge/bootContext.ts:29-37`, injected through `hooks.headFragments`, `src/extension.ts:85-87`, `src/host/boardLoader.ts:66-72`).
- **Transport** `src/webview/bridgeClient.ts:32-87`: request/response with ids and a 30 s timeout (`:10,46-49`), host events by name
  (`onEvent`); there is **no webview -> host event**, only requests. `BoardBridge.handle` answers only `isRequest` messages
  (`src/bridge/boardBridge.ts:72-90`); errors become `{ code, message }` with the closed `BridgeErrorCode` union
  (`src/bridge/protocol.ts:40-54`, mapping `boardBridge.ts:107-115`; unknown throws become `internal`).
- **State store** `src/bridge/boardStateStore.ts:12-73` (Memento `persephoneBoards.state.<boardId>`, serial queue) with
  `src/bridge/jsonLimits.ts:4-71`. Deltas from Persephone (contract 2.1 storage): `keys()` unsorted (`:51-53`), empty key rejected
  (`jsonLimits.ts:9-11`), size measured on compact JSON (`:63-70`), `BridgeFailure` codes and different messages, no object-key length
  rule (`:53-55`).
- **Settings** `src/settings/boardSettingsService.ts:96-103` (`get` throws `BridgeFailure('not-found'|'invalid-params')`), event
  `settings.change` with batches (`src/bridge/protocol.ts:27-28`, posted by `boardBridgeAttach.ts:186-194`, only when the board declares
  settings). US-038 (assumed landed) adds enum/multiselect, the identity precondition and `PERSEPHONE_BRIDGE_VERSION`.
- **Secrets** exist only per setting (`src/settings/boardSettingsStore.ts:91-127`, key hashed from the grant key). `ExtensionContext.secrets`
  is already passed to `BoardSettingsService` (`src/extension.ts:66`).
- **Theme today** `src/webview/themeKind.ts:4-19` (kind from body classes, HC-light tested first), `src/webview/themeWatcher.ts:5-36`
  (observes only `<body class>`; waits for `<body>` because the bootstrap runs in `<head>`, `:20-28`). There is no concrete colour code.
- **Page identity** for pageState: tab panels are one per board (`src/host/boardHost.ts:57-61`, restored through the panel serializer,
  `:38-41`); file editors are one webview per `(document, editor)`; sidebar/panel views are one webview per slot. All three keep the
  webview state through `vscodeApi.getState/setState` (`src/webview/vscodeApi.ts`, `acquireGuard.ts:5-6`), which the bootstrap already uses
  to survive a window reload. **Bug found:** `waitingPage` also calls `setState({ boardKey, boardId })`
  (`src/host/boardHtml.ts:104`) on the first load of every panel, and the bootstrap does it on every load: both replace the state, so any
  value stored there would be wiped at the next load. Both must merge.
- **Build/tests:** the webview bundle is `esbuild.js` entry `src/webview/bootstrap.ts` -> `dist/webview/bootstrap.js` (IIFE, es2022; no
  new entry needed, new modules are pulled in by imports). Root `tsconfig.json` has `lib: ES2022` without DOM and **excludes** the DOM-bound
  webview files (`bootstrap.ts`, `vscodeApi.ts`, `themeWatcher.ts`, `settingsPage.ts`, `pageDomEnv.ts`, lines 21-28); `src/webview/tsconfig.json`
  type-checks `src/webview/**` with DOM. So everything unit-tested must be DOM-free and every new DOM-bound file goes on the exclude list. The
  real-webview pattern is a fixture board (`test-fixtures/boards/*`) that reports through its bridge into a store the test reads
  (`src/test/bridge/boardBridge.integration.test.ts:75-104`).

## Design

### D1. Module layout (page side) and how later tasks add fragments

New folder `src/webview/persephone/`, one fragment per file named after Persephone's `src/board-shim/*-api.ts`:

| File | Content | DOM-free? |
|---|---|---|
| `primitives.ts` | `Listeners` (verbatim behaviour, label arg), `composeApi` | yes |
| `errors.ts` | `plainError(failure)`, `codedError(code, message)`, `toBoardError(failure, { coded })`, constants for timeouts | yes |
| `core-api.ts` | `version` (= `PERSEPHONE_BRIDGE_VERSION`), `view` (`"main"`) | yes |
| `i18n-api.ts` | `locale`, `i18n.t/has`, `formatMessage` port | yes |
| `storage-api.ts` | `storage.*`, `pageState.*`, `clipboard.writeText` (same grouping as Persephone's file) | yes |
| `settings-api.ts` | `settings.get/onChange` | yes |
| `vars-api.ts` | `var.*` (in Persephone this sits in `shared-state-api.ts`, which is absent here, so a file of its own) | yes |
| `actions-api.ts` | `notify` now; US-041 adds `openRawLink`, `openContent` | yes |
| `themes-api.ts` | `theme`, `getTheme`, `tokens`, `getTokens`, `onThemeChange`; takes a `ThemeResolver` port | yes |
| `themeDom.ts` | the `ThemeResolver` over the DOM: probe element + canvas, observers, inline `<html>` writes | no (excluded from root tsc) |
| `pageStateDom.ts` | webview-state port over `vscodeApi` (merge-safe) | no (excluded) |
| `composePersephone.ts` | `createPersephoneApi(deps)`: ordered `FRAGMENTS` list, calls each factory, `composeApi` | yes |
| `installPersephone.ts` | reads the boot block, builds `deps`, assigns `window.persephone`, wraps composition in try/catch | no (excluded) |

`PersephoneDeps = { client: BridgeClient; boot: PersephoneBoot; state: PageStatePort; theme: ThemeResolver; log: Pick<Console,'error'|'warn'> }`.
A fragment is `(deps) => { api: object }` (Persephone returns `{ api, ...extras }`; extras are allowed). **Adding a member group later = one new
`<name>-api.ts` + one entry in `FRAGMENTS`** (+ host methods). Each top-level key has exactly one owning fragment, so `composeApi`'s duplicate
check is the guard: US-040 owns `page`, `host`, `getFilePath`, `onSaveRequest` is absent; US-041 owns the file members and extends
`actions-api.ts`; US-042 `execute`, `executeNode`, `getJobs`, `fetch`; US-043 `aiVision`. US-040 also needs a host handshake: it adds a
`persephone.init` request and a `whenHandshake` dep; US-039 adds neither (nothing here needs it) and does not stub it.
`installPersephone` must never stop the rest of the bootstrap: a throw (including a duplicate-key `Error`) is caught, logged with
`console.error`, and `window.persephone` is then left undefined.

### D2. Wire protocol additions (reuse transport and debug channel)

No new transport. All new wire methods go through `BoardBridge.dispatch` (so they are covered by `hooks.onError`, the debug buffer and the
live permission check); none has `requires` (contract: no gate). Names are prefixed `persephone.` so they do not clash with the `boardApi`
methods that stay until US-044:

| Wire method | Params | Result | Host module |
|---|---|---|---|
| `state.get/set/delete/keys` | unchanged (reused by `persephone.storage`) | unchanged | `boardStateStore.ts` (parity fixes, step 1.2) |
| `persephone.settings.get` | `{ id }` | `{ value }` | `persephoneSettingsMethods.ts` |
| `persephone.var.get/set/list/keys/delete` | `{ name?, value?, env? }` | `{ value }` / `{}` / `{ names }` | `varsMethods.ts` -> `boardVarsStore.ts` |
| `persephone.notify` | `{ message, type?, persistent? }` | `{}` (page ignores it) | `appMethods.ts` -> `boardNotifier.ts` |
| `persephone.clipboard.writeText` | `{ text }` | `{}` | `appMethods.ts` |

Events: reuse host -> page `settings.change` (`{ changes: [{id,value}] }`, `protocol.ts:27-28`) and unbatch in the page. Nothing else new.

- **Fire-and-forget** (`notify`): `BridgeClient.fire(method, params)` posts a normal request envelope and registers no pending entry/timer; the
  host's response is dropped by `handleMessage` (no pending id). Cost: one tiny response message per notify. Chosen over adding a second
  webview -> host message kind (a new envelope type would touch `isRequest/isResponse/isEvent`, `debugPage`, every fake webview in tests).
- **Error vocabulary** (`protocol.ts:40-54`): `BridgeError` gains optional `boardCode?: string` and `BridgeFailure` an optional third constructor
  argument `boardCode`. `BoardBridge.toBridgeError` copies it. The `code` field keeps its closed union (the `boardApi` layer and the debug buffer
  still read it); `boardCode` is the Persephone `.code` (`board-vars-declined`, ...). `BoardBridgeError` (page) keeps `code` and gains `boardCode`.
- **Persephone's error model (contract 0/7) in the shim** (`errors.ts`): a failure whose `boardCode` is a string becomes
  `Object.assign(new Error(message), { code: boardCode })` (coded); every other failure (any `BridgeErrorCode`, timeout, `internal`) becomes
  `new Error(message)` with no `.code` (plain). The host therefore throws `BridgeFailure` with **Persephone's exact message text**. Page-side
  rejections (pageState validation) are real `TypeError`/`RangeError`. A bridge timeout becomes plain `Error("Persephone host is unavailable.")`
  (Persephone's own text for a post failure, `board-host-frame-channel.ts:80-82`).
- **Page start**: today `hello` is both the boardApi handshake and the host's page-start signal. The bootstrap gets a small
  `announcePage()` (sends `hello`, independent of `createBoardApi`) so that deleting `boardApi` in US-044 does not lose the signal.

### D3. Boot context for the persephone shim

A second, separate boot block (so `boardApi`'s `board-boot` meta and `parseBootContext` are untouched and US-044 just deletes the old one):
`<script type="application/json" id="persephone-boot">` written with the safe-JSON rule `JSON.stringify(x).replace(/</g, "\\u003c")`
(as Persephone's `safeJson`, `board-protocol-service.ts:101-105`). A JSON data block is not executed, so it is outside `script-src`, avoids the
attribute-escaping blow-up of a `<meta content>` for large language packs, and is readable synchronously by the bootstrap (it precedes it in
`<head>`; measured in step 0.2, M10). Content:

```
{ "locale": "pt-BR", "tables": [ {...current}, {...base}, {...default} ], "themeKind": "dark" }
```

- `locale`: `vscode.env.language` normalised with Persephone's rule (`shared/i18n/validate-pack.ts:31-35`: primary subtag lower-case, 2-letter
  region upper-case, others lower-case, `_` -> `-`). New pure `src/i18n/localeCode.ts`.
- `tables`: **who reads the packs: the host, at page build** (the same time `index.html` is read, `src/host/boardLoader.ts:50-58`; `t()` must be
  synchronous at first script, so a later request cannot serve it). Persephone does the same at registration (`board-i18n.ts:24-69`).
  New `src/i18n/boardLanguagePack.ts` (pure port of `normalizeBoardLanguages`, `parseBoardLanguagePack`, `validateBoardTranslationPack`,
  `messagePlaceholders`, `hasSamePlaceholders`, `parsePackMessage`; no `en-XA`) and `src/host/boardI18nLoader.ts` (reads
  `<folder>/<code>.json` with `vscode.workspace.fs`, selects `[code, base, default]` with the same dedup rule, returns `{ locale, tables, warnings }`).
  `languages` is already carried untyped in the manifest (`src/board/boardManifest.ts:34-35`); this task normalises it (if US-038 has not).
  Load warnings go to the output log (`log.warn`) and, as a `console.warn` line, to the page so they reach the board's debug buffer
  (Persephone writes them to `ui.log`).
- **Size:** Persephone has no limit. Here the three tables are embedded in the page HTML that crosses IPC on every build, so the loader caps the
  **combined JSON size of the tables at 1 MiB**; above it the largest non-default table is dropped with a warning (a VS Code difference, listed in
  the guide by US-044). Single pack file read limit 2 MiB. Open question 3.
- `themeKind`: the kind at build time (existing `themeKindName`, `src/bridge/bootContext.ts:15-26`), used for `isDark` and fallbacks before `<body>` exists.
- Not in the boot block: `version`/`view` (compiled in), tokens (constants in `src/theme/pThemeContract.ts`), the theme colours (resolved page-side).

### D4. pageState: where it lives

Persephone semantics (contract 2.1): per **page**, survives restart, duplicates start independently, closing the page removes it, up to 10 MiB per value.

- **Primary (recommended): the webview's own state** (`vscodeApi.getState/setState`), key `pageState` inside a state object that also keeps
  `boardKey`/`boardId`. This is the only store whose lifetime is exactly "this page": a new webview (second editor, reopened tab) starts empty, a closed
  page's state is discarded by VS Code, and it is restored after a window reload for tab panels (serializer), custom editors and views (verified in step
  0.2, M7). No host code, no clean-up, no key to invent. Cost: `setState` re-serialises the whole state every call, so many 10 MiB writes are slow; the
  budget is measured (M7) and documented.
- **Fallback (only if M7 shows state is not restored, or 10 MiB is unusable): host store** `src/host/boardPageStateStore.ts` over `workspaceState`, keyed
  `persephoneBoards.pageState.<boardId>.<pageId>` where `pageId` is a random id the page keeps in its webview state, with a last-used timestamp and
  pruning after 30 days; wire methods `persephone.pageState.get/set/remove`. Same `PageStatePort` interface, so the swap touches only `pageStateDom.ts`.
- Both: the merge-safe state helper `readPageStateRoot()`/`writePageStateRoot()` is the **only** code calling `setState`; `bootstrap.ts:92` and
  `waitingPage` (`boardHtml.ts:104`) are changed to merge (`Object.assign({}, getState(), { boardKey, boardId })`).

### D5. Theme (contract section 5)

New pure, shared data/builder `src/theme/pThemeContract.ts`: for each of the 37 `--p-*` names a record `{ name, source: { dark, light, highContrast }, fallback: { dark, light } }`
(source = the `--vscode-*` expression or fixed value from contract 5.2, kind rules from 5.3: `--p-text-strong` mix 67% towards white for dark, `#000` light,
same as text for high-contrast; graph family fixed per kind), the metric `TOKENS` table (32 names, contract 5.5) and `expressionFor(name, kind)`.
`src/theme/pThemeStyle.ts` builds `<style id="persephone-theme-init">:root{--p-bg:var(--vscode-editor-background,#1f1f1f);...;--p-space-xs:2px;...}</style>` for the
kind known at build time.

- **Parse-time:** `buildBoardDocument` always injects the style right after the CSP and `<base>` and before every other fragment and the bootstrap
  (`src/host/boardHtml.ts:62-73`), with the kind passed by `boardLoader` (new hook `themeKind?()`, default dark). It is always on, so hosts built
  without hooks (tests) get it. Because the colours are `var(--vscode-*)` references they follow a theme switch by themselves; only the kind-dependent
  entries (`--p-text-strong`, `--p-overlay`, `--p-hover` fallback, scrollbar, graph) are fixed per build kind, and the JS write below corrects them.
- **Concrete values** (`theme.vars`, `getTheme().graph`): resolved page-side by `ThemeResolver`. A hidden probe `<div>` is appended to
  `document.documentElement` (works in `<head>` time, `<body>` may not exist); per name `probe.style.color = ""; probe.style.color = <source expression for the
  current kind>`, read `getComputedStyle(probe).color`, then normalise through a 2D canvas (`ctx.fillStyle = "#000"; ctx.fillStyle = value; ctx.fillStyle`
  gives `#rrggbb` or `rgba(r, g, b, a)`; this is also what turns `color-mix()` results and `transparent` into plain strings). **Resolve from the source
  expressions, never through `var(--p-*)`**: after the shim writes the concrete `--p-*` inline on `<html>` (contract 5.4, as Persephone does), a read through
  `--p-*` would return the shim's own stale value and never notice a VS Code change. Cached per revision.
- **Change detection** (beyond the body class): one `MutationObserver` on `<html>` (`attributes: style, class`) and on `<body>` (`attributes`: class,
  `data-vscode-theme-id`, `data-vscode-theme-name`, `data-vscode-theme-kind`), plus a re-resolve on `visibilitychange` (a hidden retained page may only
  see the new theme when shown, M4). On each trigger bump the revision, re-resolve, and emit `onThemeChange` **only when the id, `isDark` or any colour
  changed** (the shim's own `--p-*` writes also trigger the `<html>` observer; the compare makes that a no-op). Observer waits for `<body>` like
  `themeWatcher.ts:17-28`; `document.documentElement` always exists.
- **Timing:** `getTheme()` before `--vscode-*` exists (M1 decides if this happens) returns the by-kind fallbacks and marks the palette provisional; a
  re-resolve is scheduled at `DOMContentLoaded` and `load` and on the first observer hit; `onThemeChange` fires when the real values differ. The
  shim writes the concrete values to `<html>` as inline style on every change (contract 5.4).
- `isDark`: from the body class once `<body>` exists (`themeKindFromClasses`, existing, HC-light first), else `boot.themeKind`: dark and high-contrast -> true.
  `id`: `body.dataset.vscodeThemeId` if present (M2), else the id the host posts with a `theme.changed` event (`{ kind, id }` from
  `window.onDidChangeActiveColorTheme` + `workbench.colorTheme`; **implement the event only if M2 shows the attribute is missing**), else `""`.
- `theme` is a getter, `getTheme()` the same object, a **new object per change**; `tokens = Object.freeze({ ...TOKENS })`, `getTokens()` returns the
  non-frozen backing object; `onThemeChange` replays synchronously inside `add` (Persephone `Listeners` with `replay`).

### D6. Members: behaviour summary

| Member | Page side | Host side |
|---|---|---|
| `version` | `PERSEPHONE_BRIDGE_VERSION` string (US-038's constant) | none |
| `view` | `"main"` | none |
| `locale` | `Object.freeze({ code })` from boot | none |
| `i18n.t/has` | port of `translate`/`has` (three tables, own-property lookup, plural objects via `Intl.PluralRules(locale)` with `en` fallback, `{name}` placeholders, missing -> key) | tables built at page build (D3) |
| `storage.*` | validates like Persephone (below), then `state.*`; rejects plain `Error` | `boardStateStore` + `jsonLimits` parity |
| `pageState.*` | key/value validation in the page; webview state (D4) | none (or fallback store) |
| `settings.get` | `persephone.settings.get`; reply must be string/number/boolean else `Error("Malformed persephone.settings.get() response.")` | exact messages (below) |
| `settings.onChange` | `Listeners`; unbatches `settings.change`; drops items whose `id` is blank or `value` not scalar; no replay | existing event (US-038 makes values enum/multiselect-aware) |
| `var.*` | args shaped as Persephone (`env` only when given); coded errors | `boardVarsStore` over SecretStorage |
| `notify` | `console.error("[board]", message)` for `"error"`; `client.fire(...)`; never throws | drop rules + `showInformationMessage`/`Warning`/`Error`, warn/error appended to the board log |
| `clipboard.writeText` | forwards `{ text }` | `vscode.env.clipboard.writeText`; non-string -> `Error("clipboard.writeText needs a string.")` |

**Why page-side validation for `storage`:** VS Code carries webview messages to the extension host as JSON-like data, so the host would see `NaN`/`Infinity`
as `null`, `undefined` as missing and a `Date` as a string, and could never raise Persephone's "numbers must be finite" / "objects must be plain objects"
errors (M8 confirms). The shim runs the **same pure validator** (`src/bridge/jsonLimits.ts` is already shared with the webview bundle,
`src/webview/tsconfig.json`) and rejects with a **plain** `Error` carrying Persephone's exact message (Persephone's `TypeError`/`RangeError` lose their class on
the wire, contract 2.1). The host validates again (the webview is untrusted).

Persephone messages to reproduce (all plain `Error`): `Board storage keys must be strings.`; `Board storage keys cannot exceed 256 characters.`;
`Invalid board storage value: <reason>.` with `<reason>` one of `numbers must be finite`, `only JSON values are supported`, `objects must be plain objects`,
`nesting cannot exceed 32 levels`, `cyclic values are not supported`, `object keys cannot exceed 256 characters`; `Board storage exceeds the 1048576-byte limit.`
(measured on `JSON.stringify(record, null, 2)` UTF-8). Keep our extra `__proto__` key ban (plain `Error`).

Settings messages (plain `Error`, in this order): `Board setting id must be a non-empty string.` (id trimmed first); `Board settings require a stable board
identity; missing author and name.` (or `missing author` / `missing name`); `Unknown or malformed board setting "<id>".`;
`Value for board setting "<id>" does not match type <type>.`. Vars: coded `board-vars-unavailable` for any store failure (SecretStorage rejects, size cap,
corrupt JSON), `board-vars-declined`/`cancelled` are not produced here (no dialog, no cancellation); `untrusted` is produced when the live grant says the
board is not allowed to run (Restricted Mode), as Persephone does for a no-longer-trusted board.

## Implementation plan

### Phase 0. Preconditions and measurement (main session)

- [ ] 0.1 Confirm US-038 is in the tree: `PERSEPHONE_BRIDGE_VERSION`, enum/multiselect declarations, the identity precondition (and its message helper), the
      manifest `languages` field. If `languages` is still untyped, step 1.5 normalises it. Reconcile names used below with what landed.
- [ ] 0.2 **Measure in the isolated test instance** (`node scripts/dev-instance/index.mjs start`, `doc/dev-instance.md`; a throwaway board under `samples/` or a
      temp folder; read results with `boards.pages["pN"].eval(...)`/console or CDP). Record each result in the "Measurements" section below and in
      `doc/persephone-subset.md` (5.3, 5.4, 6, open questions 9 and 14):
  - **M1** Are `--vscode-*` variables defined at the first script? Temporary `console.log` at the top of `bootstrap.ts` and in an inline script at the top of the
    board's `<head>`: `getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-background')`, `document.body`, `document.readyState`,
    `document.documentElement.getAttribute('style')?.length`. Decides whether `getTheme()` is provisional at boot.
  - **M2** `data-vscode-theme-id` / `-name` / `-kind` on `<body>` (or `<html>`): present, when (before first script?), value format, does it change on a theme switch.
    Decides whether the `theme.changed` host event is needed.
  - **M3** `color-mix()` serialisation: `getComputedStyle(probe).color` for `color-mix(in srgb, var(--vscode-editor-foreground) 67%, #fff)`; the canvas
    `fillStyle` round trip of that, of `rgba(0, 0, 0, 0.6)`, `transparent`, `color(srgb ...)`. Confirms the exact strings `getTheme().vars` will hold.
  - **M4** Theme switch: which mutations fire (html `style`, body class, body data attributes) when switching **between two themes of the same kind**
    (Dark Modern -> Dark+) and between kinds; what a **hidden** retained page sees and when (on show?); whether the inline `--p-*` writes freeze values if a
    trigger is missed. Decides the observer set and the `visibilitychange` fallback.
  - **M5** Nested same-origin frame (decision 9.14): `<iframe src="inner.html">` with `frame-src <cspSource>` added; does it load, does it get `--vscode-*`, does
    it have `acquireVsCodeApi`/the bootstrap (expected: no), can the parent script reach `contentWindow`. Record for US-038's CSP and the guide.
  - **M6** Workers: `new Worker('w.js')` (file worker, relative to `<base>`) vs `new Worker(blobUrl)` under `worker-src blob:` and `worker-src 'self' blob:`.
  - **M7** Webview state persistence (decides D4): write a marker plus a 10 MiB string through `setState`; read back after (a) a board reload (`webview.html`
    reassign), (b) hide/show with `retainContextWhenHidden`, (c) `dev:restart` window reload, for a tab panel, a custom editor and a view slot; time one 10 MiB
    `setState`; split an editor to confirm the second webview starts empty; close and reopen the tab to confirm it starts empty.
  - **M8** What the host receives for a `postMessage` of `NaN`, `undefined` property, `Date`, a cycle (does the page-side `postMessage` throw?): confirms D6's
    page-side validation.
  - **M9** First paint: a board with `body{background:var(--p-bg)}` and a blocking script at the end of `<head>`; screenshot a cold open to see whether a dark/light
    flash precedes the parse-time style (timing risk of contract 5.4).
  - **M10** A `<script type="application/json" id="persephone-boot">` before the bootstrap is readable at bootstrap time under the board CSP.
- [ ] 0.3 Adjust D3/D4/D5 to the results (fallback branches are marked in the design); note the changes in the Measurements section.

### Phase 1. Host and shared contract

- [x] 1.1 `src/bridge/protocol.ts`: `BridgeError.boardCode?`, `BridgeFailure` third argument, `PERSEPHONE_METHODS` name constants; `src/bridge/boardBridge.ts`
      `toBridgeError` copies `boardCode`. `src/webview/bridgeClient.ts`: `BoardBridgeError.boardCode`, `fire(method, params)`.
- [x] 1.2 Storage parity in place (the `boardApi` layer stays working): `src/bridge/jsonLimits.ts` (empty key allowed, `__proto__` ban kept, Persephone messages,
      object-key length rule, `serializedSize` for the pretty-printed limit `JSON.stringify(record, null, 2)`), `src/bridge/boardStateStore.ts` (`keys()` sorted
      with the default sort, same limit check). `BridgeFailure` codes unchanged (`invalid-params`, `limit-exceeded`), only messages change.
- [x] 1.3 `src/theme/pThemeContract.ts` (37 colour records + 32 tokens + `expressionFor`) and `src/theme/pThemeStyle.ts` (`buildPThemeStyle(kind)`), values exactly
      from contract 5.2/5.3/5.5.
- [x] 1.4 `src/host/boardHtml.ts`: `BoardDocumentOptions.themeStyle`, injected after CSP/base and before `extra`; `src/host/boardLoader.ts`: pass
      `buildPThemeStyle(kind)`, and `await` fragments (`headFragments` may return `string[] | Promise<string[]>`, update `src/host/boardPanelHooks.ts`); fix
      `waitingPage` to merge into the existing state.
- [x] 1.5 i18n host: `src/i18n/localeCode.ts`, `src/i18n/boardLanguagePack.ts`, `src/host/boardI18nLoader.ts` (size caps of D3), `src/board/boardManifest.ts`
      `languages` normalisation (only if US-038 has not done it); `src/host/persephoneBoot.ts` (`buildPersephoneBootBlock(...)`, safe JSON); hook it from
      `extension.ts` `headFragments` (async) with `vscode.env.language`, the loader and `themeKindName`.
- [x] 1.6 Vars: `src/vars/boardVarsStore.ts` (one SecretStorage secret per namespace `persephoneBoards.vars.<entry.id>`, JSON `{ [profile]: { [name]: string } }` with
      prototype-safe objects, profile `env || "default"`, insertion-ordered `list`, per-namespace serial queue, 1 MiB cap, failures -> coded
      `board-vars-unavailable`), `src/bridge/varsMethods.ts` (`String(x ?? "")` coercion like Persephone; `untrusted` from the live grant).
- [x] 1.7 `src/bridge/persephoneSettingsMethods.ts` (exact messages and order, effective value through `BoardSettingsService`, scalar only);
      `src/bridge/appMethods.ts` (`notify` drop rules, `clipboard.writeText`); `src/host/boardNotifier.ts` (`vscode.window.show*Message`, board log for warning and
      error, a small flood cap, see open question 6).
- [x] 1.8 Wiring: `src/bridge/bridgeMethods.ts` `BridgeServices` (vars store, notifier, clipboard port), `src/host/boardBridgeAttach.ts` (ports, methods appended to `baseMethods`,
      `onPageStart` unchanged), `src/extension.ts` (construct `BoardVarsStore(context.secrets)`, notifier, the boot hook).

### Phase 2. Page side

- [x] 2.1 `src/webview/persephone/primitives.ts` and `errors.ts`; `composePersephone.ts` with the `FRAGMENTS` list.
- [x] 2.2 `core-api.ts`, `i18n-api.ts` (port `formatMessage`, `translate`, `has`; invalid locale falls back to `en` plural rules), `storage-api.ts`, `settings-api.ts`,
      `vars-api.ts`, `actions-api.ts`, `themes-api.ts` (pure, over `ThemeResolver`).
- [x] 2.3 `themeDom.ts` (probe, canvas normaliser with a pure parse-free helper kept DOM-free where possible, observers, inline writes, provisional palette),
      `pageStateDom.ts`, `installPersephone.ts`.
- [x] 2.4 `src/webview/bootstrap.ts`: call `installPersephone()` after `installBridge()` (both coexist), `announcePage()` extracted, merge-safe `setState`
      (line 92). `tsconfig.json` exclude list gains `themeDom.ts`, `pageStateDom.ts`, `installPersephone.ts`; check `eslint.config.mjs` globals for the new browser files.
- [x] 2.5 `npm run typecheck && npm run compile` (bundle contains the shim; check `dist/webview/bootstrap.js` size delta in the notes).

### Phase 3. Tests

Unit (root mocha, DOM-free; fakes: `FakeMemento`, a fake `SecretsPort`, `BridgeClient` over a recording sink as in `src/test/webview/boardApi.test.ts`):

- [x] `src/test/webview/persephone/primitives.test.ts`: `Listeners` (unsubscribe, replay inside `add`, throwing callback logged and others still run, snapshot iteration),
      `composeApi` (getter kept, duplicate key throws with Persephone's text, result not frozen).
- [x] `.../compose.test.ts`: `createPersephoneApi` own keys exactly the section 2.1 set (and none of the absent list: `var.show`, `state`, `clipboard.writeImage`, `themes`, `call`,
      `toolbar`); not frozen; a second fragment claiming a key throws.
- [x] `.../i18n.test.ts`: lookup order (current, base, default), key returned when missing, `has`, plural by `count`, `{name}` replacement incl. dotted names, missing
      param keeps the placeholder, invalid locale code, locale object frozen.
- [x] `.../storageApi.test.ts`: every Persephone message above (plain `Error`, no `.code`), empty key accepted, sorted `keys`, validation before any request,
      `get` returns `undefined` for a missing key, host failure -> plain `Error`.
- [x] `.../pageState.test.ts`: key regex incl. trailing newline rejected (`(?![\s\S])`), exact messages with U+2013, 10 MiB UTF-8 boundary, non-string, `get` malformed
      response, merge-safe state (never drops `boardKey`/`boardId`), `remove` of an absent key resolves.
- [x] `.../settingsApi.test.ts`: `get` forwards trimmed-free id, malformed reply error, `onChange` unbatches, drops malformed items, no replay, unsubscribe.
- [x] `.../varsApi.test.ts`: argument shapes (`env` omitted vs given), coded error from `boardCode`, plain error without it, absence of `show`.
- [x] `.../actionsApi.test.ts`: `notify` never throws or returns a promise, `console.error("[board]", ...)` for `error`, fire-and-forget (no pending entry).
- [x] `.../themesApi.test.ts` (fake `ThemeResolver`): `graph` derived and camel-cased (`--p-graph-node-default` -> `nodeDefault`), `theme === getTheme()`, new object per change,
      `onThemeChange` replays then fires, `tokens` frozen vs `getTokens()` same content, emit only on change.
- [x] `src/test/theme/pThemeContract.test.ts`: 23 + 14 colour names and 32 tokens, every colour has a source per kind and both fallbacks, token values equal the contract
      table, `expressionFor` per kind (text-strong rule), `buildPThemeStyle` snapshot (starts `<style id="persephone-theme-init">:root{`, every name once).
- [x] `src/test/i18n/localeCode.test.ts`, `src/test/i18n/boardLanguagePack.test.ts` (`manifest.*` rules, plural objects, placeholder mismatch, unknown key dropped in non-default pack,
      table selection and dedup), `src/test/host/boardI18nLoader.test.ts` (fake fs: missing default warns, size cap).
- [x] `src/test/vars/boardVarsStore.test.ts` (namespacing, profiles, insertion order, `__proto__`/`constructor` names, serial queue, cap, secrets failure -> coded),
      `src/test/bridge/varsMethods.test.ts`, `persephoneSettingsMethods.test.ts` (exact messages and order, multiselect string), `appMethods.test.ts` (drop rules, clipboard
      message), `src/test/host/boardNotifier.test.ts`.
- [x] Updated existing tests: `src/test/bridge/jsonLimits.test.ts`, `boardStateStore.test.ts` (sorted keys, empty key, pretty-limit, messages), `protocol.test.ts` (`boardCode`),
      `boardBridge.test.ts` (`boardCode` passes through), `bootContext.test.ts`, and a `boardHtml` test (style position: CSP, base, style, extra, bootstrap; waiting page merges state).

Integration (real webview, `src/test/bridge/persephoneCore.integration.test.ts`, fixture `test-fixtures/boards/persephone-core/`): the fixture reports through
`persephone.storage.set('__report', ...)` and checks: `typeof window.persephone`, own keys, `boardApi` still present, `version`, `view`, `locale.code`, `i18n.t` with a `lang/` pack,
`getTheme()` has 37 vars and 14 graph keys of the right shape and `getComputedStyle(body).backgroundColor` equals `vars['--p-bg']`, `getTokens()`, `notify` does not throw,
`clipboard.writeText(1)` rejects with the exact message, pageState round trip, `settings.get`, `var.set/get/list/delete`, absent members undefined.

### Phase 4. Verification (main session, not delegated)

- [ ] `npm test` passes (compile, lint, smoke, all suites).
- [ ] In the test instance: sample board shows concrete `--p-*` colours in both a dark and a light theme; a same-kind theme switch fires `onThemeChange` once; a hidden-page switch
      updates on show; no flash (M9 re-check); `dev:logs` clean; page debug buffer clean (no `persephone` errors).
- [ ] Edit `doc/persephone-subset.md` with the measured results (5.3, 5.4, 6, open questions 9/14) and the pageState and notify decisions.

## Concerns / Open questions

1. **pageState store** (D4): webview state vs host store. Recommendation: webview state (exact lifecycle, no clean-up), host store only if M7 fails. Decided after M7.
2. **Inline concrete writes can freeze the live `var()` chain.** Contract 5.4 requires writing the resolved `--p-*` on `<html>` (Persephone does). After that write the
   stylesheet's `var(--vscode-*)` tracking is overridden for those names until the next change event, so a missed event leaves stale colours. Mitigations in D5 (observe
   html/body, `visibilitychange`, resolve from source expressions). If M4 shows missed events, deviate for the colour vars the stylesheet already tracks (skip the inline write
   and keep `theme.vars` correct) and record the deviation in the contract.
3. **Language pack size** (no limit in Persephone): 1 MiB combined cap proposed because the tables ride in the page HTML. A larger pack would work in Persephone and lose a table here.
   Alternative: deliver tables through a post-load request (breaks synchronous `t()` at first script). Confirm the cap.
4. **`var.*` limits and timeouts.** Persephone documents none. Proposed: 1 MiB per namespace secret; a longer request timeout for `persephone.var.*` (60 s, a keychain can prompt)
   than the default 30 s. Confirm. Also `untrusted` when the grant is `none` in Restricted Mode: confirm this matches the intent of "board no longer trusted".
5. **Storage parity changes `boardApi.state` too** (empty key now accepted, messages differ, keys sorted). Accepted: `boardApi` is removed in US-044; the old tests are updated.
   The old `boardApi.state` set of errors keeps its `BridgeFailure` codes.
6. **`notify` flood.** Persephone shows every valid call; VS Code stacks notifications. Proposed host cap: ignore beyond 20 per 10 s per page with one log line, not observable to
   the board (a deliberate VS Code difference, add to the guide). `persistent` is accepted and ignored; `success` maps to information; warning/error also go to the board log (contract 2.1).
7. **`manifest.*` message keys** (localising `name`, `description`, `editorName`, settings labels in the tree and settings page): the loader exposes the table, but wiring the
   labels is not in this task (touches US-038's settings page and the tree). Proposed follow-up, backlog.
8. **Nested frames carry no shim.** Persephone injects the shim into every served HTML document; a same-origin nested frame here is a raw resource without the bootstrap (M5 confirms).
   Contract says `pageState` is "shared by all frames of the page": with webview state it is, only for the main frame. Documented limitation, no work here.
9. **`hello` as page-start.** Kept alive by `announcePage()`; US-044 must not delete it with `boardApi`. Noted for that task.
10. **`theme.id` source** depends on M2; the host `theme.changed` event is built only if the attribute is missing.
11. **Locale normalisation of `vscode.env.language`** gives `en`, `de`, `pt-BR`, `zh-CN`, `zh-TW`; VS Code never gives `en-XA`. Persephone's `getActiveLocale` is the app's own setting, so the
    same board can see a different code in each host: expected.
12. **High-contrast kinds.** Contract 5.3 gives rules for `--p-text-strong` only; the other HC fallbacks follow the dark or light set of the kind. Confirm visually in step 4.

## Acceptance criteria

- [ ] `window.persephone` exists in every board page (tab, editor, view) at the first board script, is a plain non-frozen object, and its own keys are exactly the section 2.1 members
      (no `var.show`, no `clipboard.writeImage`, none of the section 3 absent list); a duplicate fragment key throws at composition and the rest of the bootstrap still runs.
- [ ] `persephone.version === PERSEPHONE_BRIDGE_VERSION`; `view === "main"`; `locale` is a frozen `{ code }` normalised like Persephone.
- [ ] `i18n.t/has` behave per contract 2.1 for packs in the board's `languages` folder (current, base, default tables; plural; placeholders; missing -> key); load warnings are logged.
- [ ] `storage.*` match Persephone: sorted keys, empty key allowed, exact plain-`Error` messages, 1,048,576-byte limit on the pretty-printed store, validation in the page.
- [ ] `pageState.*` match Persephone (keys, values, messages, page-scoped lifetime) and survive a board reload and a window reload; the webview state is never overwritten by `boardKey`/`boardId` writes.
- [ ] `settings.get/onChange` follow Persephone semantics, including exact error messages and the multiselect string.
- [ ] `var.*` store per identity namespace and profile in SecretStorage, `list` in insertion order, failures coded `board-vars-unavailable`; no `var.show`.
- [ ] `notify` never throws and follows the host drop rules; `clipboard.writeText` rejects non-strings with the exact message.
- [ ] Theme: `--p-*` colours and metric tokens are defined at parse time; `getTheme()` returns concrete colours, the `graph` map with camel-cased keys, a new object per change, `isDark` per the body class;
      `onThemeChange` replays and fires on a same-kind theme switch; `tokens` frozen, `getTokens()` not.
- [ ] M1 to M10 are measured and recorded in the Measurements section and in `doc/persephone-subset.md`; D3/D4/D5 branches resolved accordingly.
- [ ] `window.boardApi` still works unchanged for existing boards; `npm test` passes; documentation (`doc/persephone-subset.md` measurements; dashboard) updated.

## Review (main session, 2026-11-28)

Approved. Answers:
- Concern 3: 1 MiB combined table cap accepted. Concern 4: 1 MiB per namespace and a 60 s `var.*` timeout accepted; `untrusted` in
  Restricted Mode accepted.
- Concern 5: accepted. Concern 6: the flood cap is accepted (20 per 10 s per page). Concern 7: backlog. Concerns 8–12: accepted as written.
- Concerns 1, 2 and 10 are settled by the measurements below (main session, before implementation).

## Measurements

Measured 2026-11-28 by the main session in the dev instance (VS Code 1.148, a throwaway probe board outside the repo, current build after US-038).

- **M1** `--vscode-*` variables are **already defined at the first `<head>` script** (`--vscode-editor-background` = `#121314`,
  `readyState: loading`, `<body>` absent, `<html style>` 51 298 chars). **Decision:** `getTheme()` at boot returns real values; the provisional
  palette and fallbacks are kept only as a safety net (no `DOMContentLoaded`/`load` re-resolve needed beyond the observer).
- **M2** `<body>` carries `class=vscode-dark`, `data-vscode-theme-kind=vscode-dark`, `data-vscode-theme-name=Dark 2026` and
  `data-vscode-theme-id=Dark 2026` (the id equals the display name). They update on a switch. **Decision:** `id` = `body.dataset.vscodeThemeId`;
  the host `theme.changed` event is **not** built. `<body>` exists only after the head scripts, so a head-time `getTheme().id` is `""` until the
  observer sees `<body>` (acceptable; the id is opaque).
- **M3** `getComputedStyle(probe).color` gives `rgb(18, 19, 20)` and `rgba(255, 255, 255, 0.08)` for plain colours, `rgba(0, 0, 0, 0)` for
  `transparent`, but **`color(srgb 0.821333 0.829216 0.831843)` for every `color-mix()`**, and the canvas `fillStyle` round trip **keeps the
  `color(srgb …)` string** (it does not convert). **Decision:** the normaliser parses `color(srgb r g b [/ a])` itself (0–1 floats → 0–255,
  rounded) and emits `#rrggbb` or `rgba(r, g, b, a)`; canvas is used only for `rgb()`/named colours (or replace canvas by one pure parser for
  `rgb()`/`rgba()`/`color(srgb)`; implementer's choice, unit-tested).
- **M4** A theme switch (same kind: Dark 2026 → Dark Modern; and kind change → Light Modern) produces **~1 900 `<html style>` attribute
  mutations** (one per variable), then `body class` (twice), `data-vscode-theme-kind`, `-name`, and **`data-vscode-theme-id` last**.
  **Decision:** observe `<body>` attributes (class + `data-vscode-theme-*`) as the trigger; do **not** re-resolve per `<html style>` mutation.
  Keep a coalesced fallback: `<html style>` mutations schedule one re-resolve 100 ms after the last one (covers a colour customisation
  that changes no body attribute), and `visibilitychange` → visible re-resolves. The shim's own inline `--p-*` writes on `<html>` must not
  re-trigger (compare, as designed). Hidden-page behaviour not measured separately: the `visibilitychange` re-resolve covers it.
- **M5** Not measured: the board CSP has no `frame-src` (falls back to `default-src 'none'`). **Decision:** nested frames are **unsupported**
  in this epic (documented in the guide by US-044); no `frame-src` change.
- **M6** `new Worker('w.js')` → `SecurityError … cannot be accessed from origin 'vscode-webview://…'` (file workers are cross-origin in a
  webview); a `blob:` worker runs. Confirms contract decision 7.
- **M7** Not measurable from a board (`acquireVsCodeApi` is reserved by the host). **Decision:** implement D4's primary (webview state);
  the main session verifies persistence after a board reload and a window reload in Phase 4 and switches to the host store only if it fails.
- **M8** Not measured; page-side validation is required in any case (the webview is untrusted and VS Code serialises messages), as designed.
- **M9** Checked in Phase 4 (the parse-time style precedes every board script, and M1 shows the variables exist at that time, so no flash is expected).
- **M10** Checked in Phase 4 through the integration test (the JSON block precedes the bootstrap).

## Verification (main session, 2026-11-28, dev instance, probe board)

- `window.persephone` is defined at the first `<head>` script (`version` 1.67.0, `getTheme().vars['--p-bg']` already concrete `#121314`).
- Own keys are exactly the 2.1 set (clipboard, getTheme, getTokens, i18n, locale, notify, onThemeChange, pageState, settings, storage, theme,
  tokens, var, version, view). The object is not frozen. `var.show`, `toolbar`, `state`, `call`, `themes` and `fetch` are absent.
- Theme: id `Dark 2026`, `isDark` true, 37 vars and 14 graph keys. `--p-link` and `--p-text-strong` are converted from `color(srgb …)` to hex.
  `body{background:var(--p-bg)}` computes to `rgb(18, 19, 20)` (= `#121314`). Tokens are correct and frozen.
- A theme switch to Light Modern fired **exactly one** `onThemeChange` (`Light Modern`, false, `#ffffff`) after the replay.
- `pageState` survived a board `reload()` (n: undefined → 1) and a **window reload** (→ 2): D4's primary (webview state) is confirmed.
- Errors: NaN → plain `Invalid board storage value: numbers must be finite.` (no code); empty storage key accepted;
  `clipboard.writeText(1)` → `clipboard.writeText needs a string.`; `i18n.t('missing.key')` returns the key; locale `en`.

## Notes

- 2026-11-28: document written from source (contract sections 0, 1, 2.1, 2.6, 3, 5, 7, 9; Persephone `board-shim`, `board-i18n`, `board-storage`, `board-vars-bridge`, `board-theme`).
  Assumes US-038 landed (identity precondition, enum/multiselect settings, `PERSEPHONE_BRIDGE_VERSION`, CSP).

- 2026-11-28: Phases 1-3 implemented by a Sonnet agent; `npm run typecheck`, `lint` and `npm test` pass. Deviations from the design:
  `src/bridge/persephoneBoot.ts` (shared build/parse of the boot block) instead of `src/host/persephoneBoot.ts`, the host glue is
  `src/host/persephoneBootFragment.ts` (fs pack reader) and `src/host/persephonePorts.ts` (vars/clipboard/window ports); `normalizeBoardLanguages`
  lives in `src/board/boardLanguages.ts` (the manifest keeps `languages` raw); `src/i18n/formatMessage.ts` holds the shared table types and formatter;
  a pure `themeColor.ts` parser replaces the canvas (M3); pageState logic is `pageStateStore.ts` (DOM-free) behind `pageStateDom.ts`;
  `BridgeServices.persephone` is optional (vars, notify and clipboard methods are offered only when present); a missing boot block is silent
  (only an unreadable one warns); `Listeners` and the fragments log through `deps.log` (testable). `waitingPage` now escapes `<` in its state JSON correctly.
  `persephone.settings.get` throws "does not match type" for a stale stored value (Persephone behaviour) while `boardApi.settings` keeps
  its default fallback. `dist/webview/bootstrap.js` grew from 83,316 to 116,358 bytes (unminified, with the shim).

## Related

- Epic: [EPIC-008](../../epics/EPIC-008.md); contract: [persephone-subset.md](../../persephone-subset.md); research: [persephone-compat.md](../../research/persephone-compat.md).
- Depends on: US-038 (manifest, permissions, settings model, version constant, CSP). Followed by US-040, US-041, US-042, US-043 (each adds a fragment), US-044 (removes `boardApi`).
