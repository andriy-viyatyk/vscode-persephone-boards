---
id: US-018
kind: task
title: "Board settings (declarations, store, `settings` bridge feature)"
status: done
epic: EPIC-004
priority: high
dependsOn: [US-017]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [bridge, settings, manifest]
---

# US-018: Board settings (declarations, store, `settings` bridge feature)

**Epic:** [EPIC-004](../../epics/EPIC-004.md). Depends on US-017 only for ordering (both touch
`protocol.ts`, `boardApi.ts` and `extension.ts`); no code of US-017 is needed. US-019 (the Board
Settings page) builds on the service API defined here.

## Goal

A board can declare settings in its manifest, read and change them through a `settings` bridge
feature, and be told when they change, from any live panel or view of the same board. The extension
gets one host-side **settings service** that US-019's page will call: list declarations with values,
set, reset, change event. Bridge API version goes 0.3.0 to 0.4.0.

Not in this task: the Board Settings page UI (US-019), board views (US-017), network (US-020).

## Background

Binding decisions: [EPIC-004 "Board settings declarations", "Settings storage" and "`settings`
bridge feature"](../../epics/EPIC-004.md). Boards are VS Code boards, not Persephone-compatible
(CLAUDE.md); the Persephone declarations file
(`persephone/src/shared/board/board-settings-declarations.ts`) is a reference only.

### Verified findings (source read 2026-11-27)

- **Manifest.** `src/board/boardManifest.ts:36` has `settings?: unknown`; line 137 copies
  `source.settings` untyped when the key exists. `src/test/board/boardManifest.test.ts:80` only
  asserts it is not undefined. No other code reads `manifest.settings`.
- **Issues.** `BoardIssue` is `{ level: 'warning'; field?: string; message: string }`
  (`src/board/boardEntry.ts`). `parseBoardManifest` collects them through a local `warn(field, msg)`;
  `src/board/boardPermissions.ts` shows the pattern for a separate normalizer that returns its issues
  (`permissionIssues`), which the parser then forwards with `warn`. Both modules are pure (no `vscode`).
- **Persephone reference.** Its normalizer drops an entry (and reports `id` plus a reason) for a
  non-object, empty id, unsupported type, or a default that does not match the type; it trims
  `options` and drops empty/duplicate ones; an `enum` default must be one of its options. Its extras
  (`enum` type, `format: "multiselect"`, option objects with labels, identity gate) are not adopted.
  Real examples in `persephone-boards/boards/*/board-manifest.json` use ids like `showCost`,
  `claude-executable`, `default-voice` (camelCase and hyphens), `label` always present.
- **Board identity.** `BoardEntry.id` is `boardStableIdentity(manifest) ?? key` (`author/name` or the
  normalized folder key; `boardRegistry.ts:218`, `:241`). The registry rejects a second board with the
  same identity in one scan (`boardRegistry.ts:106`, "first wins"), so ids are unique inside a
  session but **not across time or machines**: a different clone can declare the same `author/name`.
  `GrantStore` therefore keys grants by `grantKeyFor(entry) = "${id}|${key}"` (id plus folder key,
  `grantStore.ts:36`), while `BoardStateStore` keys by `entry.id` only
  (`persephoneBoards.state.<id>`, `boardStateStore.ts`).
- **Memento pattern.** `BoardStateStore` and `GrantStore` take `Pick<vscode.Memento, 'get' | 'update'>`
  and serialize writes with a promise queue (per board / global); tests use
  `src/test/helpers/fakeMemento.ts` (`FakeMemento`, 2 ms async `update`, structured clone). `extension.ts`
  passes `context.globalState`. Grants are never added to `setKeysForSync`; state is not either.
- **SecretStorage** (`node_modules/@types/vscode/index.d.ts:8587`): `get(key): Thenable<string | undefined>`,
  `store(key, value): Thenable<void>`, `delete(key): Thenable<void>`,
  `onDidChange: Event<{ key }>`. Encrypted, per machine, not synced. Exposed as `context.secrets`.
  There is no key enumeration, so the extension must know the keys itself (it does: declarations).
- **Bridge.** `BRIDGE_API_VERSION = '0.3.0'`, `BOARD_FEATURES = ['state','theme','document','fs','execute']`,
  `BASE_FEATURES = ['state','theme']` (`protocol.ts`); `src/test/bridge/protocol.test.ts:25` and
  `bootContext.test.ts:14,25-32` assert those literals and the version, so they change with this task.
  A method is `{ name, requires?, handler(context) }`; `MethodContext` gives `entry`, `params`,
  `services`, `grant`. Feature method tables live in their own file (`fsMethods.ts`,
  `executeMethods.ts`) behind a narrow port; `attachBoardBridge` (`src/host/boardBridgeAttach.ts`)
  builds ports per panel and passes `post(event, data)` to feature classes; host -> webview events are
  `bridge.post(name, data)` with names exported from `protocol.ts` (`FS_CHANGE_EVENT`, ...).
  Page side: `createBoardApi` adds a member only when the boot feature list has it; events come through
  `client.onEvent(name, cb)` (`bridgeClient.ts:54`), as `document.onChange` does.
- **Features per panel.** `boardFeatures(kind, grant)` (`bootContext.ts`) is used by both the boot meta
  (`extension.ts` `headFragments`) and `hello` (`panelServices.features` in `boardBridgeAttach.ts`).
  It does not receive the entry today.
- **Live panels.** `LivePanelRegistry` (entry + reload) exists for permission reloads. Every panel
  already gets its own `attachBoardBridge(...)` disposable, so each panel can subscribe to a settings
  event in `attach` and dispose it with the panel. This also works for US-017 views (they will go
  through the same `attach`).
- **Restricted Mode.** `computeEffectiveGrant` only turns the *privileged* part (`fs` beyond `board`,
  `execute`) into `restricted` for workspace-source boards. `state` and `theme` are always available.

## Decisions

### Declaration shape and normalization (`src/board/boardSettings.ts`, pure)

`BoardSettingDeclaration`:

```ts
type BoardSettingValue = boolean | string | number;
interface BoardSettingDeclaration {
  id: string;
  type: 'boolean' | 'string' | 'number';
  default: BoardSettingValue;
  label: string;                       // never empty (falls back to id)
  description?: string;
  options?: readonly (string | number)[]; // string or number settings only
  secret?: true;                       // string settings only
}
```

`normalizeBoardSettings(raw): { declarations: BoardSettingDeclaration[]; issues: { field: string; message: string }[] }`.
Never throws. Behaviour, all reported as manifest warnings (`field: "settings"` or
`"settings.<id>"`), never errors:

| Case | Result |
|---|---|
| `settings` not an array | `[]`, warning "should be an array; ignored" |
| entry not a plain object | entry dropped, warning "settings[N] is not an object" |
| `id` not a string, or fails `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` after `trim()` | entry dropped, warning. The pattern excludes `__proto__`, `|`, `::` and whitespace (the id is part of storage keys and event payloads). Both camelCase and hyphen ids from real boards pass. |
| duplicate `id` | first wins, later dropped, warning |
| `type` not `boolean`/`string`/`number` | entry dropped, warning (Persephone's `enum` is not supported: use `string` + `options`) |
| `default` does not match `type` (a non-finite number counts as mismatch) | entry dropped, warning. Required; there is no implicit default. |
| `label` missing / empty / not a string | falls back to `id`, no warning; trimmed, max 200 chars (cut) |
| `description` not a non-empty string | omitted; trimmed, max 1000 chars (cut) |
| `options` on a `boolean` | ignored, warning |
| `options` not an array, or entries of the wrong type | wrong-typed, empty, non-finite and duplicate entries dropped (strings trimmed), warning if any dropped; if none remain, `options` omitted with a warning; max 100 entries (rest dropped, warning) |
| `options` present and `default` not in them | entry dropped, warning |
| `secret: true` on a non-string | `secret` ignored, warning |
| `secret: true` with `options` | `options` ignored, warning (a dropdown of secrets makes no sense) |
| `secret: true` with a non-empty `default` | `default` becomes `""`, warning ("a secret must not have a default; manifests are plaintext") |
| string `default` longer than 4096 chars | entry dropped, warning |
| more than 50 valid entries | the rest dropped, warning |

`parseBoardManifest` calls it and forwards the issues through `warn`. `BoardManifest.settings`
changes from `unknown` to `BoardSettingDeclaration[]` (always present, `[]` when absent or all
invalid). `raw.settings` stays untouched (as for every key).

### Storage (`src/settings/`)

- **Plain values:** one record per board in `globalState`, key
  `persephoneBoards.settings.<boardId>` (same scheme as `persephoneBoards.state.<boardId>`), value
  `Record<settingId, boolean | string | number>` holding **only values the user/board explicitly
  set**. A default is never written, so a changed manifest default reaches users who never
  customized the setting. "Reset" deletes the key. Per user and per machine: not added to
  `setKeysForSync` (a path or token set on one machine may be wrong on another; consistent with
  grants).
- **Secret values:** `context.secrets`, key `persephoneBoards.secret.<hash>.<settingId>` where
  `<hash>` is the first 16 hex chars of `sha256("${id}|${key}")` (the same *place* key
  `grantKeyFor` uses). Rationale: a secret must not follow an id to another folder, otherwise a
  cloned repo declaring `author/name` of a board the user configured could read its token. Plain
  values are keyed by id only (like `state`, which a same-id clone can already read), so they
  survive moving a board folder. Consequence, accepted: moving a board folder loses its secrets
  (the page shows "not set"); see Concerns.
- **No secret in `globalState` ever**, not even a marker. "Is set" is answered by reading
  SecretStorage.
- **Read-time fallback.** Effective value = stored value if the declaration exists, the stored
  value has exactly the declared type (no coercion: `"5"` is not a number) and is in `options` when
  declared (and, for a `number`, finite); otherwise the declaration's `default`. The stored record is
  not rewritten on read. Stored ids with no declaration are ignored but kept (a declaration that
  comes back finds its value again). A secret with no stored value reads as `""` (its default).
- **Limits:** string value max 64 KiB (`limit-exceeded`), secret max 8 KiB; at most 50 declarations
  caps the record size, so no record-size check is needed.
- **Serialization:** the same promise-queue pattern as `BoardStateStore.enqueue`, per board id, so
  read-modify-write of the record never loses updates.

### Service API (what US-019 calls; `src/settings/boardSettingsService.ts`)

```ts
interface SettingItem { declaration: BoardSettingDeclaration; value: BoardSettingValue; isDefault: boolean; secretIsSet?: boolean }
interface SettingsChange { id: string; value: BoardSettingValue }   // value is the new effective value
interface SettingsChangeEvent { boardId: string; changes: SettingsChange[]; origin?: unknown }

class BoardSettingsService {
  readonly onDidChange: vscode.Event<SettingsChangeEvent>;
  list(entry): Promise<SettingItem[]>;          // for the page: secret `value` is '' and `secretIsSet` tells; never the secret
  getAll(entry): Promise<Record<string, BoardSettingValue>>;  // for the owning board: secrets included
  get(entry, id): Promise<BoardSettingValue>;   // not-found for an undeclared id
  set(entry, id, value, origin?): Promise<void>;  // validates; fires only if the effective value changed
  reset(entry, id | undefined, origin?): Promise<void>; // one setting, or all of the board's settings
  // reset(entry, undefined) also deletes the board's secrets (reviewer, 2026-11-27: "reset all" means back to defaults; US-019 confirms first)
}
```

- `set` validation (host side, the webview is untrusted): id must be declared (`not-found`); value
  must have exactly the declared type, a finite number, a member of `options` when declared
  (`invalid-params`, message names the setting and the expected type); size limits above
  (`limit-exceeded`). Errors are thrown as `BridgeFailure` (protocol is pure and shared), so the
  bridge maps them with no extra layer; the page (US-019) shows `error.message`.
- Setting a value equal to the effective value is a no-op (nothing written, no event). Setting a
  value equal to the default stores it explicitly (the user chose it); `reset` is how to return to
  "follows the default".
- Use of the declarations: always from `entry.manifest.manifest.settings` of the entry passed in
  (live registry entry), so a manifest edit takes effect on the next call. An `invalid`-status entry
  has no declarations.
- `origin` is an opaque token (the bridge instance) so a panel is not told about its own `set`
  (same semantics as `document.onChange`: "changed by someone other than this board instance"). The
  Board Settings page passes no origin, so every panel hears it.
- **Cross-panel delivery.** One `EventEmitter` in the service. `attachBoardBridge` subscribes once per
  panel when the board has at least one declaration, filters `event.boardId === entry.id` and
  `event.origin !== thisBridge`, and `bridge.post('settings.change', { changes })`; the subscription
  is disposed with the panel bridge. This covers tabs, editors and (US-017) views uniformly, with no
  dependence on `LivePanelRegistry`. Panels hidden with `retainContextWhenHidden: false` have a
  disposed webview, not a live one: when they are shown again the page reloads and `getAll()` reads
  current values, so no replay is needed.
- Change events from other windows (globalState and SecretStorage are shared by all VS Code windows)
  are **not** propagated: a window only hears its own service. Documented limitation, see Concerns.

### Bridge: `settings` feature

- **Feature presence:** `'settings'` is added to `BOARD_FEATURES` but **not** to `BASE_FEATURES`: a
  board gets it only if it declares at least one valid setting, so `boardApi.has("settings")` means
  "this board has settings". `boardFeatures(kind, grant, entry)` gains a **required** third parameter
  (the `BoardEntry`) used for that check, so no caller can silently drop `settings`; the boot meta (`extension.ts`) and `hello`
  (`boardBridgeAttach.ts`) both pass it, keeping them in sync. Feature order after `state`, `theme`.
- **No permission needed**: the methods have no `requires`. A board only ever sees its own settings
  (the entry comes from the bridge, never from params).
- **Restricted Mode: the feature is available, for workspace boards too.** Justification: the
  feature grants no capability beyond what `state` already gives (persisted per-board data); a
  Restricted Mode workspace board can already run its page; settings values are only what the user or
  the board itself put there. The one sensitive part, secrets, is protected by the place-bound key
  (a different folder cannot read them) and by the fact that without `network` a board cannot send
  anything out. EPIC-004 exit check item 7 ("no *privileged* feature") is unaffected. Open to the
  reviewer: see Concerns.
- **Methods** (`src/bridge/settingsMethods.ts`, port-based like `executeMethods.ts`):
  - `settings.getAll` -> `{ values: Record<id, value> }` (every declared id, effective values;
    secrets in plain text, to the owning board only).
  - `settings.get { id }` -> `{ value }`; undeclared id -> `not-found`.
  - `settings.set { id, value }` -> `{}`; validation errors as above.
  - `settings.openPage` -> `{}` (see below).
  - Event `settings.change` (constant `SETTINGS_CHANGE_EVENT` in `protocol.ts`), data
    `{ changes: { id, value }[] }`.
- **`boardApi.settings`** (types in `protocol.ts`, builder in `boardApi.ts`, present iff
  `has("settings")`):
  ```ts
  interface BoardSettings {
    getAll(): Promise<Record<string, boolean | string | number>>;
    get(id: string): Promise<boolean | string | number>;
    set(id: string, value: boolean | string | number): Promise<void>;
    /** Changes made by someone other than this board instance (the settings page, another panel of
     *  the board). No replay; returns the unsubscribe function. */
    onChange(callback: (change: { id: string; value: boolean | string | number }) => void): () => void;
    openPage(): Promise<void>;
  }
  ```
  `onChange` calls the callback once per changed id (simplest for boards); no replay of the current
  value; returns the unsubscribe function (same as `document.onChange`). The page-side parser
  validates event data and ignores malformed events (as `parseChange` does for documents).
- **`openPage()`**: calls an optional host hook `BridgeServices.settingsPage?.open(entry)`. Until
  US-019 sets the hook, `settings.openPage` rejects with
  `BridgeFailure('not-found', 'the Board Settings page is not available yet')`. Decision: reject
  with a clear error rather than a silent no-op or an info message, so board code does not look like
  it works when it does not. US-019 provides the hook in `extension.ts`; no other code changes.

### Decided by reviewer 2026-11-27

- Settings are available in Restricted Mode, including for workspace boards.
- Secrets are place-bound (id + folder key); moving a board folder loses them, accepted.
- Plain values are keyed by board id only; a same-id clone inheriting them is accepted (as `state`).
- `openPage()` rejects with a clear error until US-019 sets the hook.
- No `min`/`max`/`step` for numbers and no option labels in this task (additive later).

### Prototype safety (must)

The id pattern admits `constructor`, `toString`, `hasOwnProperty`, `valueOf`. Every read of the
stored record, of declarations by id, and of `getAll()` output uses own-property checks
(`Object.prototype.hasOwnProperty.call` / `Object.hasOwn`), and result objects are built with
`Object.create(null)` (or a Map) before serialising. `get('constructor')` on an empty record returns
the default, never `Object.prototype.constructor`.

### Write load

`settings.set` from a page gets no extra throttling: the per-board queue serialises writes and
`globalState` writes are cheap. Do not add any.

### Wiring

- Follow the existing port pattern (fs/execute): `createSettingsMethods(port)` is added in
  `attachBoardBridge`'s method table, the port wrapping `BridgeServices.settings`.
- `BridgeServices` gains a required `settings: BoardSettingsService` and an optional
  `settingsPage`. Existing tests that build `BridgeServices` literals get `settings` through a small
  helper `src/test/helpers/fakeSettings.ts`. The `attachBoardBridge` signature stays unchanged.

## Implementation plan

Checklist (paths relative to the repo root):

- [x] `src/board/boardSettings.ts` (new, pure): types, `normalizeBoardSettings`, id pattern and limit
  constants (`MAX_SETTINGS`, `MAX_OPTIONS`, ...), `effectiveValue(declaration, stored)` (the read-time
  fallback), `validateSettingValue(declaration, value)` returning the checked value or a
  failure reason.
- [x] `src/board/boardManifest.ts`: type `settings` as `BoardSettingDeclaration[]`, default `[]`,
  call the normalizer, forward issues as warnings; keep `raw.settings`. Update the header comment
  ("validated in Phase 3" note).
- [x] `src/settings/boardSettingsStore.ts` (new): persistence only. Takes
  `Pick<Memento,'get'|'update'>` and a narrow `{ get, store, delete }` secrets port; per-board queue;
  `readRecord`, `writeValue`, `deleteValue`, secret get/store/delete with the place-bound key
  (`secretKey(entry, settingId)`).
- [x] `src/settings/boardSettingsService.ts` (new): validation + effective values + change event
  (`vscode.EventEmitter`) + `list/getAll/get/set/reset` as above; throws `BridgeFailure`.
- [x] `src/bridge/protocol.ts`: `BRIDGE_API_VERSION = '0.4.0'`; add `'settings'` to
  `BOARD_FEATURES`; `SETTINGS_CHANGE_EVENT`; `BoardSettings` and `BoardSettingValue` types; `settings?`
  member on `BoardApi`; update the API JSDoc.
- [x] `src/bridge/settingsMethods.ts` (new): `createSettingsMethods(port)`.
- [x] `src/bridge/bridgeMethods.ts`: `settings` and optional `settingsPage` on `BridgeServices`.
- [x] `src/bridge/bootContext.ts`: `boardFeatures(kind, grant, entry)` (required entry) adds `settings`
  when the entry has declarations; update its doc comment. `kind` is whatever union exists at
  implementation time (US-017 widens it with `'view'`). Update every caller: `src/extension.ts:50`,
  `src/host/boardBridgeAttach.ts:53`, `src/test/bridge/boardBridge.integration.test.ts:145`,
  `src/test/host/boardExec.host.integration.test.ts:61`, `src/test/bridge/bootContext.test.ts`.
- [x] `src/host/boardBridgeAttach.ts`: add `createSettingsMethods` to `baseMethods`; per-panel
  subscription to `services.settings.onDidChange` (only when the board has declarations; filter by
  board id and origin; dispose with the panel; for editors, include in the returned
  `Disposable.from`); `panelServices.features` passes the entry.
- [x] `src/extension.ts`: create `BoardSettingsService(context.globalState, context.secrets)`, put it
  in `services`, pass the entry to `boardFeatures` in `headFragments`, add the service to
  `context.subscriptions`. (Wiring only; no logic.)
- [x] `src/webview/boardApi.ts`: `createSettings(client)` and the `has("settings")` branch; no callback
  retained when the board never calls `onChange` (subscribe to the client event on first `onChange`,
  unsubscribe when the last callback is removed, as `fs.watch` does).
- [x] Sample: add `settings` to one existing sample board manifest only if it needs no new UI code
  (samples are US-021's job); otherwise none here. Check `src/test/board/sampleBoard.test.ts` still
  passes.
- [x] Docs: update `doc/roadmap.md` bridge API notes (settings feature, 0.4.0) if it lists features;
  the README developer docs for the manifest `settings` format (check `README.md` and any board
  authoring doc for a "settings" mention; add the declaration table and the `boardApi.settings`
  reference there at completion).
- [ ] Epic table and dashboard: set statuses per the dashboard rules when work starts and finishes.

## Tests

Pure unit tests (run in the extension test host like the rest; use `FakeMemento`):

- `src/test/board/boardSettings.test.ts` (new): every row of the normalization table (drop vs fix,
  warning present with the right `field`), id pattern accept/reject (`showCost`, `claude-executable`,
  `a.b_c`, `__proto__`, `a|b`, empty, 65 chars), options rules, secret rules, 50-entry cap, duplicate
  ids, `effectiveValue` fallbacks (wrong type, not in options, NaN-like, missing).
- `src/test/board/boardManifest.test.ts`: `settings` becomes `[]` when absent; typed declarations when
  valid; warnings forwarded; `raw.settings` unchanged. Update the existing line 80 assertion.
- `src/test/settings/boardSettingsStore.test.ts` (new): defaults not written; explicit set then read;
  reset deletes; secret never appears in the memento's data (`FakeMemento.data` has no secret text and
  no marker) and is in the fake secrets; place-bound secret key (same id, other folder cannot read);
  concurrent `set`s serialized; removed declaration keeps the stored value and it returns when the
  declaration is restored.
- `src/test/settings/boardSettingsService.test.ts` (new): ids `constructor`, `toString`, `hasOwnProperty`, `valueOf` on an empty record return their defaults (also in the store test and `getAll()`); validation errors (`not-found`,
  `invalid-params` for type, options, non-finite, `limit-exceeded`); no event for an unchanged value;
  event payload and `origin` pass-through; reset one / all fires with defaults; `list()` never carries
  a secret value but reports `secretIsSet`; `getAll()` carries it.
- `src/test/bridge/settingsMethods.test.ts` (new): methods through `BoardBridge` with a fake webview
  (pattern of `executeMethods.test.ts`): `getAll/get/set` results, invalid params, `openPage` rejects
  with `not-found` when no hook and calls the hook when present, no permission required with a
  none-grant.
- `src/test/bridge/protocol.test.ts` (version `0.4.0`, `BOARD_FEATURES` with `settings`),
  `bootContext.test.ts` (version literal; `settings` appears only for an entry with declarations; boot
  meta and `hello` agree).
- `src/test/bridge/boardBridge.integration.test.ts` or a new `settings.host.integration.test.ts`
  (pattern of `boardExec.host.integration.test.ts`): two attached panels of one board; `set` from
  panel A reaches panel B via `settings.change` and not A; a change from the service without origin
  (simulating the page) reaches both; a different board hears nothing; disposing a panel stops
  delivery.
- Page-side unit test next to the existing webview tests (`src/test/webview/`): `createBoardApi` with
  and without the feature; `onChange` fires per id, unsubscribe works, malformed event ignored.

Verification by the main session in the isolated test instance (not part of the task's code): a
temporary board with settings, open in two tabs, `set` in one tab and see `onChange` in the other;
secret not present in `globalState` (check the extension host storage); Restricted Mode behaviour.

## Concerns / Open questions

Deferred (genuinely open, not for this task):

1. **Multi-window.** `globalState` and SecretStorage are shared by windows but events are not; a
   board in window B does not hear window A's change until it reloads. Fixing it needs
   `secrets.onDidChange` plus polling or a file watch for `globalState`.
2. **Purge of removed ids.** A stored value for a removed declaration is kept forever; no purge
   command here ("Reset Board Permissions..." does not touch settings). A "clear stored settings"
   action could be a US-019 item.

Notes kept from planning: `has("settings")` is false for boards without declarations (the contract
for every feature); `default: 0` / `false` / `""` are valid (checked by type, not truthiness);
`origin` suppression means a board reacting to its own `set` must do so itself (as `document.onChange`).

## Acceptance criteria

- [ ] A manifest with valid `settings` yields typed declarations on the board entry; each invalid
      case in the normalization table produces a manifest warning with the right `field` and the
      remaining entries still load; the board never fails to load because of `settings`.
- [ ] `boardApi.settings` exists iff the board declares at least one valid setting; `has("settings")`
      agrees in the boot meta and in `hello`; `boardApi.version` is `0.4.0`.
- [ ] `getAll`, `get`, `set` work through the bridge with no permission, in Restricted Mode as well
      (per Concerns 1 if confirmed); `set` rejects a wrong type, a value outside `options`, a
      non-finite number, an undeclared id and an oversized string, with clear messages.
- [ ] Values persist across window reloads; a changed manifest default reaches a user who never set
      the value; a stored value that no longer matches its declaration reads as the default.
- [ ] A `secret` value is stored only in `SecretStorage` (not in `globalState`, no marker), is
      returned by `getAll`/`get` to the owning board, and is never returned by the service's `list()`
      (the page shows only "set / not set"); another folder with the same board id cannot read it.
- [ ] `onChange` fires in every other live panel/view of the same board, for a change made by
      another panel and for a change made by the service without origin (the future settings page);
      not in the panel that made the change, not in other boards; no replay on subscribe.
- [ ] The service API (`list`, `getAll`, `get`, `set`, `reset`, `onDidChange`) exists, is unit-tested
      and is enough for US-019 without further changes to `src/settings/` beyond UI wiring.
- [ ] `openPage()` behaves as decided (rejects with a clear error until US-019 sets the hook).
- [ ] `npm test` passes (including the updated protocol/bootContext literals) and `npm run lint` is
      clean; no new module has a `vscode` import unless it needs it (`src/board/boardSettings.ts`,
      `settingsMethods.ts` and the store's logic stay pure).
- [x] Manifest `settings` format and `boardApi.settings` are documented where board authors look
      (README / bridge docs) at completion.

## Notes

### 2026-11-27
- Document written by a Sonnet investigation.
- Reviewed by main session; corrections applied.

## Supervisor verification (2026-11-27, isolated test instance)

Temporary probe board `samples/workspace/.boards/settings-check/` (string, number with options, boolean,
secret, and an invalid `enum` entry), open in a tab and in a sidebar view at the same time:
- Both report `boardApi 0.4.0 | features: state, theme, settings`; boards without declarations (Hello) do not
  get `settings`. `getAll()` gave the defaults; the invalid `enum` entry was dropped.
- `set` from the tab reached the sidebar view as `onChange greeting` / `onChange token`; the tab did not hear
  its own changes. `set("count", 4)` was refused: `Setting "count" must be one of: 1, 3, 5.`
- `openPage()` rejects with "the Board Settings page is not available yet" (until US-019).
- After a window reload both panels show the stored values (secret included). The secret text is not in
  any `state.vscdb` (global or workspace storage); the plain value is in the global one.
- Not checked live: Restricted Mode (US-021 exit check), multi-window (documented limitation).
