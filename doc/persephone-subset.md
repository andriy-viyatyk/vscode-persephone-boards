# The `window.persephone` subset (the contract)

Status: contract for EPIC-008, written in US-037 on 2026-11-28 from Persephone source. The
implementation tasks US-038 to US-043 followed it; US-044 turned it into the agent guides (`guides["boards"]`, `guides["boards-api"]` in `src/agent/guides/guidePages.ts`) and the README (now the user guides in `guides/`).

Rule of the whole epic: **a board written against this subset runs unchanged in Persephone.** So
every member this extension provides matches Persephone exactly in name, signature, return shape,
sync/async, error behaviour (`.code` and message) and permission gate. A member we cannot provide
is **absent** (`undefined`), never a stub. Where VS Code cannot match exactly, the section says so
under **Gap** and proposes the closest behaviour; nothing here is guessed, every behaviour has a
Persephone citation.

## 0. How to read this document

Citation prefixes (all Persephone paths are under `C:\projects\persephone`, bridge 1.67.0):

| Prefix | Path |
|---|---|
| `shim/` | `src/board-shim/` (the page-side API, one fragment per file, composed in `src/board-shim.ts`) |
| `rpc/` | `src/main/board-host/rpc/` (host handlers for the board message port) |
| `frame/` | `src/renderer/editors/board/frame/` (host handlers for the frame channel) |
| `shared/` | `src/shared/` |
| `guides/` | `assets/guides/agents/boards/` |
| `ipc/` | `src/ipc/board-bridge/` |
| `V:` | this repo, `src/` |

Other Persephone files are cited by their path from `src/`. Line numbers are as read on 2026-11-28;
re-check them when the pinned version moves.

**Error vocabulary.** Persephone has three kinds of failure and a board can only tell them apart
through `.code`:

- *Coded:* an `Error` with an own string `.code`. Crosses the wire when the host error has a string
  `.code` other than `"error"` (`shared/wire-error.ts:16-35`, `shared/coded-error.ts:1-16`). Port RPCs
  (`rpc/*`) use `BoardRpcError(code, message)` (`rpc/errors.ts:2-8`).
- *Plain:* an `Error` with a message and **no** `.code`. Any host error without a string code
  (including `TypeError` and `RangeError`: the class name is lost on the wire) arrives like this.
- *Page-side:* thrown or rejected inside the shim before any request, so the class survives
  (`TypeError`, `RangeError`, `DOMException`).

The permission denial message is exactly
`permission-denied: "<flag>" is not enabled in board-manifest.json` (`shared/board/board-grant.ts:39-44`;
`<flag>` is `fileSystem`, `execute`, `network` or `openExternal`). It is coded `permission-denied`
when it leaves a port RPC (`rpc/errors.ts:16-23`, `rpc/files.ts:78`) and **plain** when it leaves a frame
request (`persephone.fetch`, `content.open`: `renderer/editors/board/board-fetch.ts:34`,
`frame/content-open-bridge.ts:46,77-82`). Implementations keep that split.

**Listeners.** Persephone's `Listeners` helper (`shim/primitives.ts:24-64`): `add(cb)` returns an
unsubscribe function; some lists *replay* the current value to a new callback synchronously inside
`add` (stated per member); a callback that throws is caught and logged (`console.error`), the others
still run; emission iterates a snapshot.

**Not frozen.** `persephone` is a plain object built by `composeApi` from the fragments' property
descriptors (getters kept; a duplicate key throws) and assigned to `window.persephone`
(`shim/primitives.ts:66-79`, `board-shim.ts:105-124`). Boards must not rely on it being frozen or
sealed; we do not freeze it either.

## 1. Pinned bridge version and `persephone.version`

- **Pinned version: `1.67.0`**, read from `src/shared/board-bridge-version.ts:2`
  (`BOARD_BRIDGE_VERSION = "1.67.0"`), history in `guides/bridge-versions.md:9-226`.
- **`persephone.version` is that string, verbatim** (`board-shim.ts:84`:
  `coreFragment = { version: BOARD_BRIDGE_VERSION }`). It is a property (a string), not a function.
  It is **not** this extension's version and not Persephone's app version. One constant in the
  extension (`PERSEPHONE_BRIDGE_VERSION`) feeds the property, the manifest gate and the guides.
- **When the pin may move.** Only after every member Persephone added or changed between the old and
  the new pin has been compared with source and either implemented to match or added to the absent
  list. Moving the pin without that review would let a board declare `minBridgeVersion` for a member
  we silently lack. The pin is a statement "everything this version defines that we provide, we
  provide exactly".
- **Absent members do not change the version.** A board that needs `persephone.setSecondaryViews` declares
  `minBridgeVersion: "1.49.0"` (or whatever its guide says) and feature-detects (`persephone.setSecondaryViews?.(...)`).
  We pass the version gate (1.67.0 >= 1.49.0) and the member is `undefined`. This is the intended
  contract and is the same advice Persephone's own guides give
  (`guides/bridge.md:172-178`, `guides/bridge-versions.md:126`).
- **Version comparison** (shared by the gate, see section 4.3): numeric dot-separated, leading `v`
  allowed, missing parts are 0, non-numeric parts are 0 (`shared/version-utils.ts:8-29`); a usable
  requirement matches `/^v?\d+(?:\.\d+)*$/` after trimming (`shared/version-utils.ts:32-36`).

## 2. Members by implementing task

Every member below states: signature, parameters, return, sync/async, events and replay, errors, the
gate, the Persephone citation and the VS Code mapping (the existing extension code it reuses).
`P` stands for `persephone`. "No gate" means the call works for any board that loaded; boards still
need trust for what the extension's own trust prompt covers (section 4.4).

### 2.1 US-039: core

#### `P.version`

`string`, constant. See section 1. Gate: none. Citation: `board-shim.ts:84`.
VS Code mapping: new constant; the boot meta (`V:bridge/bootContext.ts`) no longer carries a bridge
version for the page, the shim has it compiled in.

#### `P.view`

`string`, constant, known synchronously at load. Persephone: `"main"` or the id of a secondary view,
read from `?view=` in the page URL (`board-shim.ts:52-58`, `shim/chrome-api.ts:46`).
**Gap/decision:** secondary views are absent (section 3), so `P.view` is always `"main"`. Boards still
branch on it and take the main path. Our own "board in the sidebar/panel" hosting
(EPIC-004) is not a Persephone view; those boards also see `"main"`.
VS Code mapping: constant in the shim.

#### `P.locale`

`{ readonly code: string }`, a frozen object (`Object.freeze`), fixed for the page's lifetime
(`shim/i18n-api.ts:9`). `code` is Persephone's app locale such as `en`, `uk`, `pt-BR`; the pseudo
locale `en-XA` exists only there (`renderer/api/boards/board-i18n.ts:29,52-60`).
Gate: none.
VS Code mapping: `vscode.env.language` normalised with Persephone's rule (primary subtag lower-case,
a 2-letter region upper-case, others lower-case: `shared/i18n/validate-pack.ts:31-35`), so VS Code's
`pt-br` becomes `pt-BR`. Passed in the boot context. `en-XA` is never produced.

#### `P.i18n.t(key, params?)` and `P.i18n.has(key)`

- `t(key: string, params?: Record<string, unknown>): string`, synchronous.
  Looks `key` up in three tables in order (current locale, base locale, default pack) with
  `hasOwnProperty`; first hit wins. No hit returns **`key` itself** (never throws). A hit is a string or
  a CLDR plural object; plural objects use `Intl.PluralRules(locale.code)` (falls back to `en` if the
  locale is invalid) on a numeric `params.count`, category else `other`; then
  `{name}` placeholders (`/\{([\w.-]+)\}/g`) are replaced with `String(params[name])`, a missing or
  `null`/`undefined` param leaves the placeholder text in place (`shim/i18n-api.ts:13-23`,
  `shared/i18n/format-message.ts:3-18`).
- `has(key: string): boolean`, synchronous: any of the three tables owns `key` (`shim/i18n-api.ts:24`).
- Tables come from the board's `languages` manifest declaration: folder (default `lang`), default
  code (default `en`); files `<folder>/<code>.json` with a `messages` object
  (`shared/i18n/board-pack.ts:15-69`). Loaded codes: the active code, its base (text before the first
  `-`), and the default (`renderer/api/boards/board-i18n.ts:24-69`). Message rules: a string, or an
  object of `zero|one|two|few|many|other` strings (non-empty); an empty key, a bad value is dropped
  with a warning; keys starting `manifest.` must be plain strings without placeholders. Non-default
  packs drop keys unknown to the default pack and keys with different placeholder names
  (`shared/i18n/board-pack.ts:72-91`, `shared/i18n/validate-pack.ts:16-22`). A board without
  `languages` has three empty tables, so `t` returns the key and `has` is `false`
  (`board-i18n.ts:26`).
- Gate: none. Errors: none thrown.
VS Code mapping: new host module `boardI18n` (reads the pack files with `workspace.fs`, parses with a
port of `parseBoardLanguagePack`/`validateBoardTranslationPack`), tables passed in the boot context,
`t`/`has` run in the page. Load warnings go to the board's debug/output log (Persephone writes them to
`ui.log`). `manifest.*` keys localise `name`, `description`, `editorName`, `settings.<id>.label` and
`.description`: our tree and settings page should use them (US-038/US-039).

#### `P.storage.get/set/delete/keys`

Persistent per-board key-value store (the old `boardApi.state`). All Promises (`shim/storage-api.ts:8-13`,
`rpc/storage.ts:11-23`, `main/board-storage.ts`).

| Member | Signature | Result |
|---|---|---|
| `get` | `(key: string) => Promise<BoardJsonValue \| undefined>` | the stored value (a clone), `undefined` when missing |
| `set` | `(key: string, value: BoardJsonValue) => Promise<void>` | resolves after the write is persisted |
| `delete` | `(key: string) => Promise<boolean>` | `true` if the key existed |
| `keys` | `() => Promise<string[]>` | **sorted** keys (`Object.keys(...).sort()`, `main/board-storage.ts:315-318`) |

- `BoardJsonValue = null | string | boolean | number | BoardJsonValue[] | {[k: string]: BoardJsonValue}`.
- Key: must be a string (`TypeError "Board storage keys must be strings."`), length <= 256
  (`RangeError "Board storage keys cannot exceed 256 characters."`); **the empty string is allowed**
  (`main/board-storage.ts:100-107`).
- Value rules (`main/board-storage.ts:64-90`): finite numbers only; plain objects and arrays only;
  nesting at most 32 levels; object keys at most 256 characters; no cycles. Violations throw
  `TypeError "Invalid board storage value: <reason>."`.
- Store limit: the whole store serialised with `JSON.stringify(state, null, 2)` must be at most
  1,048,576 bytes UTF-8, else `RangeError "Board storage exceeds the 1048576-byte limit."`
  (`main/board-storage.ts:17,165-168,194-199`). Writes are serialised per board.
- All host-side errors arrive as **plain** `Error` (class lost), messages as above. Gate: none.
- **VS Code mapping:** `V:bridge/boardStateStore.ts` + `V:bridge/jsonLimits.ts`. Deltas to fix in US-039:
  (1) `keys()` must return sorted keys (ours is insertion order); (2) the empty key must be accepted
  (ours rejects it with `invalid-params`); (3) our `__proto__` ban is stricter (keep it, it is a
  safety rule, error as plain `Error`); (4) the limit is measured on `JSON.stringify(record, null, 2)`
  (ours measures compact JSON, so a store of ours could exceed Persephone's limit and then fail there);
  (5) error text and class: map `BridgeFailure('invalid-params'|'limit-exceeded')` to plain `Error`
  with Persephone's messages, no `.code`. Storage key for a board stays `BoardEntry.id` (Persephone
  keys by board-root digest, `main/board-storage.ts:118-135`; same effect).

#### `P.pageState.get/set/remove`

Page-scoped UI state, strings only (`shim/storage-api.ts:14-31`, `shared/board/page-state-validation.ts:1-15`).

| Member | Signature | Result |
|---|---|---|
| `get` | `(key: string) => Promise<string \| undefined>` | stored string or `undefined` |
| `set` | `(key: string, value: string) => Promise<void>` | |
| `remove` | `(key: string) => Promise<void>` | succeeds when the key is absent |

- Key regex `/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}(?![\s\S])/`, else page-side
  `TypeError "Board page-state keys must be 1–32 ASCII characters matching [A-Za-z0-9][A-Za-z0-9._-]*."`
  (the dash in the message is U+2013, copy it exactly). Value must be a string (`TypeError "Board page-state values must be strings."`)
  and at most 10 MiB UTF-8 (`RangeError "Board page-state values cannot exceed 10 MiB in UTF-8."`).
  Validation runs **in the page**, rejecting the returned promise, before any request.
- `get` additionally throws page-side `Error "Malformed persephone.pageState.get() response."` for a
  non-string, non-undefined reply (`shim/storage-api.ts:18`).
- Semantics (`guides/bridge.md:146-166`): isolated per board identity; shared by all frames of the
  page; survives restart; **per page, not per board** (two pages of one board have separate state;
  duplicate pages start independently; closing the page removes it); requires no permission.
  Gate: trusted board only (`frame/board-host-router.ts:223-252`), i.e. nothing beyond loading.
- **VS Code mapping:** new host module `boardPageState`, a file or `Memento` store keyed by
  (board id + page identity). Page identity: for a board custom editor, the document URI; for a board
  in a panel or view, the slot id (the same key `V:host/boardWebviewSession.ts` already persists as
  `boardKey`/`boardId` in the webview state). **Gap:** "removed when the page closes" has no exact
  VS Code equivalent (an editor tab closing does not tell us the user will never reopen it). Closest:
  keep the state until the document's/slot's entry is unused for N days or the user runs a "clear
  board data" command; state this in the guide. Do not use the webview state for the 10 MiB values
  (it is serialised on every `setState`).

#### `P.settings.get(id)` and `P.settings.onChange(cb)`

Read-only access to values of settings the board's manifest declares (`shim/settings-api.ts:7-24`).

- `get(id: string): Promise<string | number | boolean>`: effective value = stored value when it still
  matches the declaration, else the declared default. The page rejects with
  `Error "Malformed persephone.settings.get() response."` on a non-scalar reply.
  Host rejections are **plain** `Error`s (`frame/settings-and-vars-bridge.ts:52-58`,
  `renderer/api/board-settings/board-settings-bridge.ts:39-49,118-150`), message exactly one of:
  - `Board setting id must be a non-empty string.` (non-string or blank `id`; `id` is trimmed first),
  - `Board settings require a stable board identity; missing author and name.` (or `missing author`,
    `missing name`: `shared/board/board-settings-declarations.ts:216-218`),
  - `Unknown or malformed board setting "<id>".` (JSON-quoted id),
  - `Value for board setting "<id>" does not match type <type>.` (stored value no longer valid;
    enum also requires the value to be one of `options`).
- `onChange(callback: (change: { id: string; value: string | number | boolean }) => void): () => void`,
  synchronous return of an unsubscribe function. **No replay.** Fires with the *effective* value after
  the user changes **or resets** a setting (a reset reports the manifest default), only for the
  board's own namespace and declared ids, only when a stable identity exists
  (`renderer/api/board-settings/board-settings-bridge.ts:183-206`). Messages with a bad `id`/`value`
  shape are dropped silently (`shim/settings-api.ts:9`).
- Boards cannot write settings. Our `boardApi.settings.set/getAll/openPage` have no Persephone
  counterpart and are removed. The Board Settings page (EPIC-004) stays as the user's editor.
- Gate: none. Declaration rules: section 4.5.
- **VS Code mapping:** `V:settings/boardSettingsService.ts` + `boardSettingsStore.ts` (effective value
  with default fallback, change event) behind a new `settings.get` that throws Persephone's messages
  (ours throws `BridgeFailure` codes). `settings.onChange` maps from our `settings.change` event, which
  carries batches: unbatch to one callback per `{id, value}`.

#### `P.var.get/set/list/keys/delete/show`

Secrets and connection data, kept outside the board folder, namespaced per board, with optional
"profiles" (`env`). All Promises (`shim/shared-state-api.ts:34-40`, `frame/board-host-router.ts:178-215`).

| Member | Signature | Result |
|---|---|---|
| `get` | `(name: string, env?: string) => Promise<string \| undefined>` | value or `undefined` |
| `set` | `(name: string, value: string, env?: string) => Promise<void>` | |
| `list` | `(env?: string) => Promise<string[]>` | **names** in the profile (not values), insertion order |
| `keys` | `(env?: string) => Promise<string[]>` | same as `list` (`renderer/api/board-vars/board-vars-bridge.ts:60-62`) |
| `delete` | `(name: string, env?: string) => Promise<void>` | |
| `show` | `() => Promise<void>` | opens Persephone's env editor for the namespace |

- Namespace = `author/name` (trimmed, both non-empty) else the board root path
  (`renderer/api/boards/board-namespace.ts:25-30`, `shared/board/board-stable-identity.ts:22-31`). Profile
  = `env` or `"default"` (`renderer/api/board-vars/types.ts:20`, `BoardEnvStore.ts:118-125`).
  A board can only reach its own namespace.
- No argument validation beyond coercion: `name` is `String(name ?? "")`, `value` is `String(value ?? "")`
  (`board-vars-bridge.ts:59-70`). `get` of a missing name resolves `undefined`.
- Errors are **coded** (`frame/settings-and-vars-bridge.ts:45-50`, `board-vars-bridge.ts:86-89`):
  `board-vars-declined` (user declined creating the store, or the store is locked),
  `board-vars-unavailable` (store cannot be loaded or any other failure),
  `cancelled`, `untrusted` (board no longer trusted: `frame/board-host-router.ts:526`),
  `service-exited`, `window-unavailable` (preserved when the failure already carried them).
- Gate: none beyond trust. Boards written for Persephone handle the rejections ("not configured /
  locked / declined").
- **VS Code mapping:** new host module `boardVars` over `ExtensionContext.secrets` (SecretStorage has no
  listing, so keep one secret per namespace holding JSON `{ [profile]: { [name]: string } }`;
  `list`/`keys` read it). Secret key: `persephoneBoards.vars.<namespace>`. This replaces our
  `secret: true` settings. `show()` opens the Board Settings page on a "Variables" section (names with
  masked values, add/edit/delete); until that exists it rejects with code `board-vars-unavailable`
  and message `Environment variables cannot be shown in this host.` (Persephone's `show()` resolves; a
  board must not depend on it). SecretStorage unavailable (`secrets.get` rejects, Restricted Mode, remote
  without keychain) maps to `board-vars-unavailable`. No dialog on first use (Persephone asks the user
  to create a store; we always have one). **Gap:** our store is the OS keychain, Persephone's is a
  file, optionally encrypted; values do not travel with the boards. Not observable by boards.

#### `P.notify(message, type?, options?)`

`notify(message: string, type?: "info" | "success" | "warning" | "error", options?: { persistent?: boolean }): void`
(`shim/bridge-actions-api.ts:39-42`). Synchronous, fire-and-forget: it posts an event, never throws and
never reports a failure. If `type === "error"` the page also calls `console.error("[board]", message)`.
The host silently drops the call when `message` is not a non-empty string, `type` is defined and not one
of the four values, or `persistent` is defined and not a boolean (`rpc/events.ts:117-123`). Shown as a
toast (info/success/warning auto-close, `persistent: true` stays until closed); `error` and `warning`
are also appended to the board's log (`rpc/events.ts:38-46`, `guides/files-and-app-access.md:9-16`).
Gate: none.
VS Code mapping: `window.showInformationMessage` (info, success), `showWarningMessage`,
`showErrorMessage`. **Gap:** VS Code decides how long a notification stays and has no persistent flag for
extension messages; `persistent` is accepted and ignored. `success` maps
to info. Warnings and errors go to the board's output channel/debug buffer (the closest to `ui.log`).
Apply the same drop rules as the host so no argument shape throws.

#### `P.clipboard.writeText(text)`

`writeText(text: string): Promise<void>`. Rejects `Error "clipboard.writeText needs a string."` (plain)
for a non-string (`rpc/app.ts:177-180`). Gate: none (clipboard *read* is a Chromium permission; we do
not provide reads). `P.clipboard.writeImage` exists in Persephone (`shim/storage-api.ts:33`,
`rpc/app.ts:171-176`) and is **absent** here (VS Code has no image clipboard API): `P.clipboard` has
only `writeText`.
VS Code mapping: `vscode.env.clipboard.writeText` in the host.

#### Theme: `P.theme`, `P.getTheme()`, `P.tokens`, `P.getTokens()`, `P.onThemeChange(cb)`

Contract in section 5 (values, `--p-*` list, the `--vscode-*` source of each). Members
(`shim/themes-api.ts:53-107`):

- `theme`: a **getter** returning the current `BoardThemePalette`; `getTheme()` returns the same
  object. Shape: `{ id: string, isDark: boolean, vars: Record<string,string>, graph: Record<string,string> }`.
  `vars` keys are `--p-*` names, values concrete colour strings; `graph` is derived from the
  `--p-graph-*` entries: strip the prefix `--p-graph-` and camel-case (`--p-graph-node-default` ->
  `nodeDefault`; `shim/themes-api.ts:55-63`). A new object is created on every theme change; boards
  must not cache `theme.vars` across changes.
- `tokens`: a **frozen** plain object of metric tokens (`Object.freeze({...tokens})`);
  `getTokens()` returns the same non-frozen backing object. Theme-independent, set once.
- `onThemeChange(callback: (theme: BoardThemePalette) => void): () => void`: **replays** the current
  theme synchronously inside the call, then fires on every change; returns an unsubscribe function.
- On every change the page also sets each colour var as an inline style on `<html>`
  (`root.style.setProperty`, `shim/themes-api.ts:88-98`). Colour vars are defined before first paint by a
  `<style id="persephone-theme-init">` injected at parse time (`main/board-protocol-service.ts:91-100`).
- Gate: none (`themes` permission gates only `P.themes.*`, which is absent).
VS Code mapping: section 5.

### 2.2 US-040: editor boards

#### `P.getFilePath()`

`getFilePath(): Promise<string | undefined>` (`shim/source-api.ts:68-79`). Waits for the host handshake
(safe to `await` at any time). Resolves the **absolute local path** of the file the board is the editor
for, `undefined` for a board opened plainly. For a non-local source (archive entry, `http(s)` URL) with
`editorSources: "any"` or a content-host board Persephone first materialises a cache file and returns
that path, so the call can be slow and can **reject** (`frame/content-host-bridge.ts:25-41`); a board must
treat a rejection as an error, not as `undefined` (`guides/files-and-app-access.md:97-106`).
Gate: none (the hosted document is readable even with `fileSystem: false`, see `readFile` in 2.3).
VS Code mapping: `hostedFilePath(uri)` (`V:bridge/hostedFile.ts`, `uri.fsPath` for a `file:`
uri) for a board custom editor (the text editor for content-host boards, the read-only binary editor for simple boards, US-069: no `TextDocument` there); `undefined` for tabs, views and any other scheme. **Gap:** for a non-`file:`
document (untitled, `vscode-remote:`, virtual file systems) Persephone's content-host would materialise; we do not.
Boards with `editorSources: "local"` (the default) are only offered for `file:` documents (US-038 resolution
rule), **except content-host boards**, which are offered for every document scheme (Persephone ignores
`editorSources` for a content host, `renderer/api/boards/board-editor-source.ts:35`, US-040). For `"any"` and for
content-host boards on a non-`file:` document, `getFilePath()` resolves `undefined` and `host.*` still works.
Wire: one `persephone.init` request (`{ filePath?, contentHost, visible }`, the init message) sent when the shim
installs; `getFilePath`, `host.*` and `page.*` wait on it. A failed handshake rejects with plain
`Error "Persephone host is unavailable."`. Document that in the guide.

#### `P.host.getContent / setContent / onContentChange / getLanguage / save`

`P.host` always exists (an object), but only content-host boards (`editorKind: "content-host"`) get a
live host (`shim/host-content-api.ts:24-50`). `streamUrl` is absent (section 3).

| Member | Signature | Behaviour |
|---|---|---|
| `getContent` | `() => Promise<string>` | waits for the handshake; **throws** plain `Error "persephone.host is available only for content-host boards"` for any other board; then waits for the first `host.content` message and resolves the latest known content (including a local `setContent`) |
| `getLanguage` | `() => Promise<string \| undefined>` | same waits and the same error; resolves the language id of the document (`undefined` if none) |
| `setContent` | `(content: string) => void` | synchronous: stores `content` locally at once (a following `getContent()` returns it) and posts the change; **does not throw** (ignored for non-content-host boards by the host) |
| `onContentChange` | `(cb: (content: string, language?: string) => void) => () => void` | **no replay**. Called for the **first** content message and for every later change that did not originate from this board's own `setContent` (Persephone arms an echo guard so own writes do not echo: `renderer/editors/base/content-host-slot.ts:180-211`). Undo, redo, other editors and external changes do call it |
| `save` | `() => void` | synchronous, fire-and-forget request to save the document; no result, no error |

- Non-string content in `setContent` is treated as `""` host-side (`frame/content-host-bridge.ts:48-51`).
- Content is the full text, no size limit in the bridge. Persephone owns encoding, encryption, dirty
  state, undo and auto-save (`renderer/editors/board/BoardContentEditorModel.ts:21-27,139-150`).
- `setBoardBusy` is ignored for content-host boards (they never survive navigation:
  `BoardContentEditorModel.ts:163-171`); `getBoardBusy()` stays `false` there (US-065, section 2.4).
- **VS Code mapping:** `V:bridge/boardDocumentSync.ts` (`readContent`, `setText` with minimal-replace edit,
  `save`, change events with `DocumentEchoTracker`) + `V:bridge/persephoneHostMethods.ts`. VS Code owns dirty,
  undo and save, as Persephone's host does. Wire: request `persephone.host.content` (`{ content, language,
  version }`), fire-and-forget `persephone.host.setContent` / `persephone.host.save`, event
  `persephone.host.contentChanged` (`{ content?, language, version, tooLarge? }`, posted only for content-host
  pages). No permission gate. Deltas: (1) **EOL: raw text.** `getContent()`, the first content and
  `onContentChange` deliver `document.getText()` as VS Code returns it (CRLF kept, like Persephone's stored text);
  `setContent` goes through the existing LF-normalised `setText`, which writes the text with the **document's** EOL
  (VS Code documents have one EOL, so mixed endings collapse; until the next host event the board's local
  `getContent()` is the string it wrote). (2) **Size:** above `MAX_DOCUMENT_CHARS` (8 Mi chars; Persephone has no
  limit) `persephone.host.content` fails with `limit-exceeded` and `The document is longer than 8388608
  characters.`, which `getContent` / `getLanguage` surface as a plain `Error`; a `tooLarge` change event carries
  no text and is ignored with one `console.warn` per page (the shim cannot re-fetch: the host refuses above the
  cap); `setContent` above the cap is refused with `console.error("[host.setContent]", ...)` and not stored
  (it cannot throw). (3) The first `onContentChange` call is page-synthesised after the initial fetch (a
  listener registered at load is called once, a later one is not), and every payload carries the document
  `version`; the shim ignores an older one. (4) `language` = `document.languageId`, delivered with content only.
  (5) `save()` maps to `document.save()`; a failed save is logged, not reported to the board (an untitled
  document may open Save As: to be measured). (6) A content-host board is offered for every document scheme.
  `streamUrl` is not provided, so `editorKind: "stream-host"` boards are not offered as file editors.

#### `P.page.visible`, `P.page.onVisibilityChange(cb)`

- `page.visible`: a **getter** returning a boolean; `false` until the handshake delivers the real value
  (`shim/page-api.ts:65,124-127`).
- `page.onVisibilityChange(callback: (visible: boolean) => void): () => void`: throws page-side
  `TypeError "persephone.page.onVisibilityChange expects a function."` for a non-function; **replays** the
  current value synchronously inside the call (so a board that registers before the handshake sees `false`
  first, then `true`); unsubscribe function returned (`shim/page-api.ts:11,72-75`).
- Meaning: the hosting page is active or grouped beside the active page; independent of window
  minimisation (`guides/bridge.md:133-144`). Changes are emitted only when the value changes.
- Other `P.page.*` members (`setMuted`, `onMuteToggle`, `setModified`, ...) are absent. So `P.page` holds **only**
  `visible` and `onVisibilityChange`.
- VS Code mapping: `V:host/pageVisibilitySource.ts` turns `WebviewPanel.visible` / `WebviewView.visible`
  (`onDidChangeViewState`, `onDidChangeVisibility`; changes of `active` or `viewColumn` alone are ignored) into
  the event `persephone.page.visibility` (`{ visible }`, on change only), plus the initial value in the
  `persephone.init` reply. `document.visibilityState` is not used (VS Code hides a webview with CSS).
  **Gap:** Persephone's "grouped beside the active page" has no VS Code analogue; `visible` means the
  webview is on screen (`panel.visible`). A board in a hidden tab with `retainContextWhenHidden` keeps
  running; the flag is how it knows to pause.

#### `P.page.setModified(modified)`, `P.onSaveRequest(handler)`, `P.onDiscardRequest(handler)`

**Decision 9.5 (US-040): all three are absent (`undefined`), not stubbed.** The text below records Persephone's
behaviour and why it has no VS Code analogue; the "closest behaviour" proposal is not implemented.

For **simple** editor boards that save their own file.

- `page.setModified(modified: boolean): void` marks the hosting page dirty (`modified === true`; any
  other value clears). No result, never throws (`shim/page-api.ts:66`, `renderer/editors/board/frame/chrome-bridge.ts:32-33`,
  `BoardEditorModel.ts:436-439`).
- `onSaveRequest(handler: () => void | boolean | Promise<void | boolean>): () => void`: throws page-side
  `TypeError "persephone.onSaveRequest expects a function."` for a non-function. **Several handlers may
  be registered; only the most recently registered is active.** When the host asks to save, the active
  handler runs: result `false` -> `{ success: false }`; any other value -> success; a throw/rejection ->
  failure carrying the error message; if the active handler changed while it ran ->
  `"The board's Save handler changed while it was saving."`; no handler -> `"The board has no active Save
  handler."` (`shim/page-api.ts:35-51,88-101`). The returned function unregisters (the previous one
  becomes active again).
- `onDiscardRequest(handler: () => void | Promise<void>): () => void`: throws page-side
  `TypeError "persephone.onDiscardRequest expects a function."`. **All** discard listeners run (settled)
  when the user chooses "Don't save" on a dirty page, so the board can drop its page-scoped drafts
  (`BoardEditorModel.ts:441-465`).
- When Persephone calls them: **only** when the user closes a dirty page and answers the Save / Don't
  save / Cancel prompt: Save runs the active save handler, Don't save runs the discard listeners
  (`BoardEditorModel.ts:441-483`; `saveRequest` has no other caller, `model/BoardFrameChrome.ts:187`).
  Ctrl+S inside the board frame posts `content.save`, which is a no-op for a simple board
  (`shim/frame-behaviours.ts:298-304`, `BoardEditorModel.ts:171-174`). A simple board has no `host.*` document.
- Gate: none.
- **VS Code mapping and Gap:** `V:host/boardEditorProvider.ts` is a `CustomTextEditorProvider`: dirty
  state comes from the `TextDocument`, so `setModified(true)` **cannot** make a tab dirty and
  `onSaveRequest` is never called by VS Code's save. Closest behaviour proposed:
  - content-host boards (the supported path in VS Code): `setModified` is a no-op that does not throw,
    dirty comes from `host.setContent`, `save()` from VS Code.
  - simple boards: keep a per-panel flag `modified` set by `setModified`; show it as a dot in the panel
    title (`panel.title = "name \u25cf"`), and on `onDidDispose` cannot veto the close. **Do not claim the
    full contract.** If a simple board needs the full dirty/save contract it needs a `CustomEditorProvider`
    (binary-capable, own `backupCustomDocument`): out of scope for EPIC-008, listed as an open question.
    Since US-069 a simple board runs in a read-only `CustomReadonlyEditorProvider` (`persephoneBoards.binaryEditor`,
    no `TextDocument`, never dirty); still no `setModified` and no full contract. Decision 5 of section 9 stays.
  Boards must not rely on `onSaveRequest` for data safety in VS Code; the guide says to persist on change.

### 2.3 US-041: files and opening

Gate for the whole group: `permissions.fileSystem` (`false` | `"board"` | `"full"`), section 4.6. Path
rules below apply to every call taking a path. Errors are **coded** (port RPCs).

#### Path rules (`main/board-file-access.ts`)

- A path must be a non-blank string, else plain `Error "A file path is required"` which the file
  handlers surface with code `io-error` (`board-file-access.ts:269-276`, `rpc/errors.ts:16-23`);
  `getFileAccess` instead rejects `invalid-argument` `"A file path is required."` (`rpc/files.ts:23-26`).
- Rejected as `permission-denied` (message `permission-denied: "fileSystem" is not enabled in
  board-manifest.json`): paths starting `\\?\` or `\\.\` (after `/` -> `\` normalisation), a drive
  designator that is not an absolute drive path (`C:foo`), any `:` after the drive designator
  (alternate data streams) (`board-file-access.ts:269-276`).
- **Relative path:** resolved against the realpath of the board folder; **absolute path** (Windows
  drive, UNC, POSIX root) used as given (`board-file-access.ts:158-168`). Windows components lose
  trailing spaces and dots (`:257-267`).
- The target is **realpath-resolved** (symlinks followed) before the scope check, so a link out of the
  board folder is judged by its destination (`board-file-access.ts:278-304`). For a write to a file that
  does not exist yet, the nearest existing ancestor is resolved and the missing names are appended.
- **Scope** (`allowedByScope`, `board-file-access.ts:195-210`):
  - `"full"`: everything accessible.
  - for a `read`: additionally files delivered to the board as its source (session grant, read only)
    even with `fileSystem: false` (`:199-203`); our equivalent is the hosted document (below).
  - not `"board"` (i.e. `false`): denied.
  - `"board"`: allowed if inside the board folder; or inside a folder / equal to a file picked by this
    board in a dialog this session (kept in memory per board, dropped on untrust); or, for read, list
    and folder access, inside a **remembered folder grant**; or, for read and write, equal to a
    **remembered file grant** (`:205-209`).
- **Hosted-document exception (readFile and watch only):** with `fileSystem: false`, `readFile` may read
  exactly the file the board hosts (`getFilePath()`), compared by realpath; `watch` may watch exactly that
  file (`:33-54`, `rpc/watch.ts:67-81`, `guides/permissions.md:26`). Every other read and every write need
  `"board"` or `"full"`.
- Dialogs: `fileSystem: false` -> every dialog rejects `permission-denied` before opening (`rpc/dispatch.ts:32`,
  `board-file-access.ts:113-118`).
- VS Code mapping for all path rules: `V:fs/boardPaths.ts`, `V:fs/pathGuard.ts` (realpath containment
  through an injected probe), `V:fs/boardFs.ts`, `V:fs/fsErrors.ts`. **These currently implement a
  different grammar** (forward-slash-only board paths, `workspace` scope, `fileSystemWrite`, protected
  write segments `.git`, `.vscode`, `.claude`, `.boards`, file `board-manifest.json`:
  `V:fs/boardPaths.ts:24-26`) and a `BridgeFailure` code set (`not-found`, `wrong-type`, `io-error`).
  US-041 replaces the grammar with the rules above and maps errors to Persephone's codes (table in
  section 7). The protected-write list is a deliberate **stricter-than-Persephone** rule: keep
  it for `.git`, `.vscode`, `.claude`, `.boards` and `board-manifest.json`? That makes `writeFile` throw
  `permission-denied` where Persephone succeeds. Proposal: keep it only when the target is inside
  `.git`; drop the rest to match Persephone, and let the trust prompt carry the risk
  (open question 6 in section 8).

#### `P.readFile(path, options?)`

`readFile(path: string, options?: { encoding?: "utf8" | "base64" | "binary" }): Promise<string | Uint8Array>`
(`shim/files-api.ts:58-60`, `rpc/files.ts:201-214`).

- `encoding` default `"utf8"` (string); `"base64"` -> base64 string; `"binary"` -> `Uint8Array` (the
  right choice for any binary file). An unknown encoding rejects plain `Error` `Unknown file encoding
  "<x>" — expected "utf8", "base64" or "binary".` (em dash U+2014; `rpc/files.ts:156-162`).
- Errors: scope denial -> `permission-denied`; a missing file -> **code `"ENOENT"`**, not `not-found`
  (any error that already has a string `.code`, such as a Node errno, passes through with that code; the
  `ENOENT -> not-found` branch of `fileAccessError` is dead code: `rpc/errors.ts:16-23`); other errno codes
  (`EISDIR`, `EACCES`, ...) pass through; errors without a code -> `io-error`.
- VS Code mapping (as implemented, US-041): **`node:fs/promises` in the extension host**, not `workspace.fs`, so
  Node's errno codes and messages (`ENOENT`, `EISDIR`, `EACCES`, ...) are the board's, exactly as in Persephone;
  no `FileSystemError` mapping table. Only `trashFile` uses `workspace.fs.delete(uri, { useTrash: true })`.
  Bytes cross the bridge as base64 both ways, with a documented cap of 64 MiB per file (`MAX_FILE_BYTES`; larger
  reads and writes reject coded `io-error` `File is larger than the VS Code board bridge limit (67108864 bytes).`;
  Persephone has no cap). Binary files use `encoding: "binary"` (a `Uint8Array`); US-069 runs simple boards on binary files in the
  read-only editor, so this cap is their limit.
  Boards that test `.code === "ENOENT"` (the only reliable missing-file test in Persephone) keep working.
  Large files: no limit beyond memory in Persephone; ours must not impose a smaller cap without stating
  it in the guide.

#### `P.writeFile(path, data, options?)`

`writeFile(path: string, data: string | Uint8Array | ArrayBuffer, options?: { encoding?: "utf8"|"base64"|"binary" }): Promise<void>`
(`shim/files-api.ts:61-63`, `rpc/files.ts:215-237`).

- utf8: `data` as text (a missing/`undefined` `data` writes an empty file); base64: `data` decoded as
  base64; binary: `Uint8Array` or `ArrayBuffer`/typed array view, else plain `Error`
  `writeFile with encoding "binary" needs a Uint8Array or ArrayBuffer.` (`rpc/file-bytes.ts:1-8`).
- **Creates parent folders** (`mkdir -p`); if the parent cannot be created and is not already a folder:
  `permission-denied` `"A file grant does not authorize creating its parent folder."`.
- Target that exists and is not a regular file: `permission-denied`
  `"The write target must be a regular file."`. The write replaces the file contents.
- VS Code mapping: `BoardFs` write over `workspace.fs.writeFile` + `createDirectory`. Gap: Persephone writes
  with Node `fs` (no VS Code document sync); an open editor on the same file sees the change through VS
  Code's file watcher (dirty documents prompt on conflict). Same as today's `fs.write`.

#### `P.trashFile(path)`

`trashFile(path: string): Promise<void>` (bridge 1.41.0; `shim/files-api.ts:64`, `rpc/files.ts:238-249`).
Authorised like `writeFile`. Missing path -> `not-found` ("The file does not exist."); a folder or
non-regular file -> `permission-denied` ("Only a regular file can be moved to the Recycle Bin."). The board
owns any confirmation prompt. VS Code mapping: `workspace.fs.delete(uri, { useTrash: true })` after the same
checks (`lstat`: `workspace.fs.stat` gives `FileType.File`; symlinks need the realpath probe).

#### `P.listFolder(path, options?)`

`listFolder(path: string, options?: { recursive?: boolean; masks?: string[]; limit?: number; cursor?: string }): Promise<{ entries: Array<{ name: string; path: string; isDirectory: boolean; size: number; mtime: number }>; nextCursor?: string; truncated: boolean }>`
(`shim/files-api.ts:30-32`, `rpc/files.ts:43-154`).

- Options validated host-side, all coded errors: not an object -> `invalid-argument` "Folder listing
  options must be an object."; `recursive` not boolean; `limit` not an integer >= 1 -> `invalid-argument`;
  `limit` > 1000 -> `too-many-entries` ("A folder page can contain at most 1000 entries."); `cursor` not a
  string; `masks` not an array of at most 32 strings of at most 256 characters without `\` or `/`
  -> `invalid-argument`. **Default page size 1000** (`:62`).
- `masks` match the **basename** with `*` and `?` only (case-insensitive on Windows only: `shared/platform.ts:21`),
  directories are always included. Symlinks and junctions are **skipped**. Recursion depth limit 32 ->
  `depth-limit`. Result cap 100,000 entries -> `truncated: true`. `path` in entries is the canonical
  absolute path; `size` is 0 for folders; `mtime` is `mtimeMs`. Order is the file system's.
- Cursor: opaque UUID, valid 5 minutes (`cursor-expired`), **single use** (a successful page returns a
  new `nextCursor`), bound to the board and frame (a cursor from another connection ->
  `invalid-argument` "The folder cursor is invalid.").
- Errors: path not a string -> `invalid-argument`; no grant or outside scope -> `permission-denied`;
  missing folder -> `not-found`; a file -> `not-directory`; read failure -> `io-error`; the frame closed ->
  `cancelled`.
- VS Code mapping: `BoardFs` listing over `workspace.fs.readDirectory` + `stat`. Existing `fs.list`/`fs.find`
  have another shape (no cursor); US-041 adds a cursor store (per panel, 5 min TTL) over the same walk.

#### `P.watch(path, callback, options?)`

`watch(path: string, callback: (batch: PathWatchBatch) => void, options?: { recursive?: boolean; debounceMs?: number }): Promise<() => void>`
(`shim/files-api.ts:33-54`, `rpc/watch.ts:30-201`).

- `PathWatchBatch = { changes: Array<{ path: string; type: "created" | "changed" | "deleted" }>; rescan?: true; ended?: "removed" | "error" | "revoked" }`
  (`src/ipc/contracts/path-watch.ts:15-23`; the board never sees `moved`: a move becomes a `deleted` of the old
  path and a `created` of the new, each only if inside the watch scope, duplicates removed:
  `rpc/watch.ts:148-170`). Paths are absolute canonical paths. `rescan: true` means "reload the scope";
  after a batch with `ended` the subscription is closed and the callback is never called again.
- Page-side: a non-function `callback` rejects coded `invalid-argument` "persephone.watch() needs a callback
  function.". The returned disposer is **idempotent**, drops the callback at once and sends `unwatch`
  (failure only `console.warn`).
- Host-side coded errors: options not a plain object / `recursive` not boolean / `debounceMs` not an
  integer in 50-60000 -> `invalid-argument`; path blank -> `invalid-argument`; target missing ->
  `not-found` (**a missing exact file is `not-found`; watch its folder to wait for it**); no grant or
  outside scope -> `permission-denied`; `recursive: true` on a file -> `invalid-argument`; more than 64
  live watches per board -> `too-many-watches`. Defaults: `recursive: false`, `debounceMs: 300`.
- Scope: a folder watch needs `list` access and covers the folder and (if recursive) descendants; a file
  watch needs `read` access and covers exactly that file. With `fileSystem: false` only the exact hosted
  document can be watched (`rpc/watch.ts:67-81`). Permission loss ends the watch with
  `ended: "revoked"` (`rpc/watch.ts:203-232`). Subscriptions end when the board port closes.
- VS Code mapping: `V:fs/fsWatchRegistry.ts` + `V:fs/watchBatcher.ts` (cap, batching, live-grant
  backstop). Deltas: cap 64 and code `too-many-watches`; batch shape above with `created|changed|deleted`
  and `rescan`/`ended`; debounce default 300 ms and range 50-60000 (ours has its own constants); the `ended`
  reason values; the hosted-document exception.

#### `P.getFileAccess(path)`

`getFileAccess(path: string): Promise<{ read: boolean; write: boolean }>` (`shim/files-api.ts:57`,
`rpc/files.ts:23-41,200`). Non-prompting. No grant -> `{read:false, write:false}`; otherwise `read` is
"`readFile` would be authorised", `write` is "`writeFile` would be authorised" (`ENOENT` makes that side
`false`). A blank/non-string path rejects `invalid-argument` "A file path is required.". Does **not** apply the
hosted-document exception. VS Code mapping: `PathGuard` dry-runs.

#### `P.openFileDialog / saveFileDialog / openFolderDialog`

(`shim/files-api.ts:21-29`, `rpc/app.ts:156-169`, `main/native-dialogs.ts:10-84`, params
`src/ipc/api-param-types.ts:33-53`).

| Member | Params (`params?`, default `{}`) | Result |
|---|---|---|
| `openFileDialog` | `{ title?, defaultPath?, location?: CommonFolder, filters?: Array<{ name: string; extensions: string[] }>, multiSelections?: boolean }` | `Promise<string[] \| undefined>` |
| `saveFileDialog` | `{ title?, defaultPath?, location?, filters? }` | `Promise<string \| undefined>` |
| `openFolderDialog` | `{ title?, defaultPath?, location?, multiSelections? }` | `Promise<string[] \| undefined>` |

- Result `undefined` on cancel (and when no window is available); open dialogs return an **array** even for
  one path; save returns one string. `CommonFolder`: `userData`, `appData`, `documents`, `exe`, `home`,
  `desktop`, `temp`, `pictures`, `music`, `videos`, `downloads`. `defaultPath` with a directory beats the
  remembered directory; a bare file name is only a suggested name; `location` is a weak preference used until
  the user picked a folder for that dialog kind (`main/dialog-folder-memory.ts:86-105`).
  `filters[].extensions` have no dots (`["md", "txt"]`).
- Picks are **recorded as session grants** for the board: a picked file (any intent read/write) or a picked
  folder (everything inside) becomes accessible under `fileSystem: "board"`; the grant is dropped when the
  board is untrusted (`rpc/app.ts:157-159`, `board-file-access.ts:120-131`). The save-dialog result may name
  a file that does not exist yet (write intent).
- Gate: `fileSystem` must not be `false`: else rejects `permission-denied` (coded) before the dialog
  (`rpc/dispatch.ts:32`).
- VS Code mapping: `vscode.window.showOpenDialog` (`canSelectFiles`, `canSelectFolders`, `canSelectMany`,
  `filters` = `{ [name]: extensions }`, `title`, `defaultUri`) and `showSaveDialog`. Map `location` to
  `os.homedir()`, `os.tmpdir()` and the XDG/known-folder equivalents; `userData`/`appData`/`exe` ->
  `context.globalStorageUri` parent / `app.getPath` is unavailable, so propose: `userData` and `appData`
  -> VS Code user data folder (`context.globalStorageUri` two levels up), `exe` -> `vscode.env.appRoot`.
  Remember the last directory per kind in `workspaceState`. Picks feed `PathGuard` as session grants
  (new). Only `file:` results are returned (VS Code can pick virtual URIs); others are rejected `io-error`.

#### `P.rememberFolder(path)` and `P.rememberFile(path)`

`rememberFolder(path: string): Promise<boolean>`, `rememberFile(path: string): Promise<boolean>`
(`shim/files-api.ts:55-56`, `rpc/files.ts:166-199`, `board-file-access.ts:67-101`).

- Meaning: ask the user to persist access to a folder / one exact file **this board picked in a dialog**
  (a file may also be one delivered to it as its source). Folder grant: read and list, recursively; file
  grant: read and write that exact file only.
- Resolution: already remembered (absolute path, canonical) -> `true`; `fileSystem: "full"` -> `true` at
  once, no prompt, nothing stored; `fileSystem: "board"` and the path is a pick -> modal question, `true`
  if the user allows, `false` if they cancel; `fileSystem: false` with a delivered source file -> `false`. **Rejects coded
  `permission-denied`** when the path was not picked by this board (this includes every call under `fileSystem: false`, since no dialog can run) ("Only a folder picked by this board can be
  remembered." / "Only a file picked or delivered as a source to this board can be remembered."); `not-directory`
  for a pick that is no longer a folder; a non-string path -> `invalid-argument`.
- Persistence: grants live with the board's trust record, can be revoked in Board Info
  (`guides/files-and-app-access.md:38-44`).
- VS Code mapping: `V:permissions/grantStore.ts` + `PermissionService` gain `folderGrants`/`fileGrants`
  (canonical paths) next to the effective grant; a `showWarningMessage({modal:true})` with Allow/Cancel
  (text like Persephone's `board.rememberFolderPrompt`); `Reset board permissions` clears them. They are
  part of the grant, so widening-detection (re-prompt on change) does not include them (they are not in the
  manifest).

#### `P.openRawLink(href, options?)`

`openRawLink(href: string, options?: { editor?: string; revealLine?: number; highlightText?: string; reuseKey?: string; inPlace?: boolean }): Promise<void>`
(`shim/bridge-actions-api.ts:9-13,27`, `rpc/app.ts:65-123`, `renderer/api/boards/board-host-rpc.ts:72-78,195-236`).
The page also calls it (and swallows the rejection) for every click on an `<a href>` whose `href` does not
start with `board://` or `javascript:` (`board-shim/frame-behaviours.ts:33-46`; an earlier citation of `:312-323` was wrong).

- `href` must be an absolute filesystem path, a `data:image/png;base64,` URL, or an absolute URL, else coded
  `invalid-argument` ("openRawLink accepts only absolute paths or valid absolute URLs."). A non-object
  `options` or a wrongly typed option -> `invalid-argument` ("openRawLink editor must be a string." etc.; `revealLine`
  a positive safe integer; `inPlace` boolean and not together with `reuseKey`). `file:` URLs are converted to paths.
- Allowed targets: absolute paths, `data:image/png;base64,`, schemes `file`, `http`, `https`, `mailto`, and
  schemes the board itself owns; anything else rejects plain `Error "The Board does not own this link scheme."`.
- Behaviour: opens the target through Persephone's navigation (new tab). An external launch (OS browser,
  other application) needs `permissions.openExternal`; without it an `http(s)` link falls back to the internal
  browser tab and other external schemes are blocked (`guides/permissions.md:29`, `main/board-aware-open-path.ts:5-8`:
  `permission-denied: "openExternal" ...`). Opening a **file or URL inside Persephone** needs no permission.
- VS Code mapping: absolute `file` path or `file:` URL -> `vscode.commands.executeCommand('vscode.open', uri,
  { selection })` with `revealLine` -> `Range(line-1,0)`; `highlightText` ignored (accepted); `http(s)` with
  `openExternal` -> `vscode.env.openExternal`; **without it `http(s)` falls back to VS Code's Simple Browser
  (`simpleBrowser.show`)**, matching Persephone's internal Browser tab (US-041 review decision 1); `mailto`
  without `openExternal` rejects coded `permission-denied` with the standard message; `data:image/png` -> write to a temp file and open. **Gap, honest:** `editor`,
  `reuseKey` and `inPlace` name Persephone editors and pages; they are validated exactly like Persephone and then
  ignored. The `<a href>` click handler is installed (same rule) so `<a href="https://...">` behaves the same;
  VS Code's own webview link handling is disabled for those clicks via `preventDefault`.

#### `P.openContent(options)`

`openContent(options: { editor: string; language?: string; title?: string; content?: string }): Promise<string>`
(`shim/bridge-actions-api.ts:20-25,30-34`, `renderer/editors/board/board-open-content.ts:51-90`). Creates an
in-memory untitled page in another editor; resolves the **id of the page it created** (a string). It cannot
read or change any existing page.

- Page-side rejection: not an object -> plain `Error` `openContent() expects an options object, e.g. { editor: "md-view" }.`
  Host-side plain `Error`s: missing/blank `editor` -> `openContent() requires an "editor" id, e.g. { editor: "md-view" }.`;
  a `board-editor:` id -> `openContent() cannot open another board — pass a built-in editor id.`; `content` not a string ->
  `openContent() "content" must be a string.`; content over 16,777,216 characters ->
  `openContent() content is too large (<n> characters, limit 16777216). Write it to a file and use openRawLink() instead.`
  Defaults: `language` `plaintext`, `title` `untitled` (title trimmed, max 200 chars).
- Persephone also rejects an unknown editor id or language with the message of `pages.addEditorPage`; those
  messages are not reproducible here.
- Gate: none. Note the signature: **`editor` is required**; `language`, `title` and `content` are optional.
- VS Code mapping: `workspace.openTextDocument({ language, content })` + `showTextDocument`; resolve
  `document.uri.toString()`. **Gap:** editor ids are Persephone's (`md-view`, `grid-json`, ...). Proposal:
  validate like Persephone (shape and messages above), then map a small table: `monaco`/`text` -> text editor,
  `md-view` -> `markdown.showPreview` on the untitled document (opened first), anything else -> text editor
  with the given `language`; never reject an unknown editor id (a board written for Persephone must not
  break). `title` is applied only when VS Code allows (untitled documents take their name from
  `untitled:<title>` URIs: use `vscode.Uri.parse('untitled:' + title)` when `title` is set).

#### `P.content.open` (not provided)

`content.open` returns a `board://` pipe URL for a resolved link (`shim/source-api.ts:95-106`): **absent**
(section 3).

### 2.4 US-042: processes and network

Gate: `permissions.execute` (boolean) for `execute`, `executeNode` and the handle; `getJobs` is ungated
(it lists what the board started). `fetch`: `permissions.network` (`false` | `"internet"` | `"full"`).

#### `P.execute(commandLine, options?)`

`execute(command: string, options?: IExecuteOptions): IExecuteHandle` (`shim/execute-api.ts:16-34`,
`src/ipc/runner-channels.ts:120-186`). **Synchronous**: returns the handle immediately and starts the job
by posting a `start` event (the page subscribes to the job's messages *before* sending `start`, so
no early output is lost: `shared/execute-handle.ts:81-167`).

- `IExecuteOptions = { cwd?: string; env?: Record<string,string>; shell?: boolean | string; name?: string }`.
  - `cwd`: default **the board folder** (`rpc/events.ts:61`); not confined to the board folder or to any
    scope, and not validated (a bad cwd fires the handle's `error`); relative values are relative to the
    host process (do not use them).
  - `env`: merged over the inherited environment, then `PERSEPHONE_BOARD_DATA` (the board's data folder,
    see below) is **set by the host and cannot be overridden** (`main/board-process-environment.ts:30-37`).
  - `shell`: default **`true`** (OS default shell: `cmd.exe` on Windows, `/bin/sh` elsewhere); a string
    picks a shell; `false` runs the executable directly without a shell, and then `commandLine` is the
    executable (on Linux a direct command line is split by `parseLinuxDirectCommand`:
    `main/command-runner.ts:221-248`). Same semantics as Node's `child_process.spawn(command, [], { shell })`.
  - `name`: job label, shown by `getJobs()`.
- Permission: without `execute: true` the **handle** gets an `error` event with
  `{ message: 'permission-denied: "execute" is not enabled in board-manifest.json' }` and no process
  starts (`rpc/events.ts:50-59`); nothing throws synchronously.
- Spawn failure before start (bad cwd) -> `error` event with the OS message; an async spawn failure with
  `shell: false` (ENOENT) -> `error` event `{ message: err.message }` (`main/command-runner.ts:241-247,280-284`);
  with `shell: true` a missing program is an ordinary non-zero exit plus stderr text, not an `error`.
- Output is coalesced (about 16 ms per message), delivered as binary chunks (`Uint8Array`).
- Lifetime: every job a board started is killed when the board unloads (reload, navigation), the
  page/tab closes, or the app quits, unless the board set `setBoardBusy(true)` (provided here since US-065, see `P.setBoardBusy` below)
  (`main/board-host/BoardJobRetention.ts:35-74`, `guides/bridge.md:185-213`). No default timeout and no
  output cap in Persephone.
- Kill: `kill(signal?)` kills the **whole process tree** (Windows `taskkill /PID <pid> /T /F`; POSIX
  `process.kill(-pid, signal || "SIGTERM")`: `main/command-runner.ts:112-132`).
- `jobId` is `b_<counter>_<Date.now()>` (`shim/execute-api.ts:18`).
- **VS Code mapping:** `V:execute/processRunner.ts`, `executeSession.ts`, `processRegistry.ts`,
  `childEnv.ts`, `killPlan.ts`, `executeRequest.ts`, `bridge/executeMethods.ts`. The existing feature runs
  `program + args` (no shell) with its own validation, caps (8 runs per panel, 32 total, 4 MiB per stream
  dropped, default timeout 300 s, 24 h max) and stdout/stderr events batched at 25 ms. Required changes:
  (1) add a **shell mode** equal to Node's (`spawn(command, { shell: shell ?? true })`); (2) deliver
  `Uint8Array` chunks unmodified; (3) **no default timeout** (a run ends on exit or kill; keep the
  concurrency caps and the shutdown kill, state them in the guide as VS Code differences); (4) raise or
  remove the 4 MiB drop: stream chunks are not accumulated on the host, only the page buffers in
  `getText()`; keep a bounded host-side queue instead of dropping; (5) set `PERSEPHONE_BOARD_DATA`
  (a per-board folder under `ExtensionContext.globalStorageUri`, not created for the board) and keep
  `VSCODE_*`/`ELECTRON_*` stripped from the child environment (`childEnv.ts:47-52`); (6) kill the tree
  (`killPlan.ts` already does); (7) the gate failure surfaces as the handle's `error` event, not a thrown
  error. Workspace Trust: Persephone has no such concept; keep VS Code's rule that a restricted workspace
  gets no `execute` (the grant is `none`), the board then sees the same `error` event.

#### The handle (`IExecuteHandle`)

Built by one state machine for both `execute` and `executeNode` (`shared/execute-handle.ts:85-287`).

| Member | Behaviour |
|---|---|
| `jobId: string` | read-only |
| `on("stdout" \| "stderr", cb: (chunk: Uint8Array) => void): () => void` | switches the handle to **streaming** mode; **throws** plain `Error "ExecuteHandle is in buffered mode; cannot attach a stdout/stderr listener after getText/getJson/getBytes"` if buffering was started. Chunks that arrived before the first listener are **replayed** synchronously, then live. Returns an unsubscribe function |
| `on("exit", cb: (info: { code: number \| null; signal: string \| null }) => void): () => void` | fires once; if the job already exited, `cb` is called **immediately and synchronously** with the stored info and a no-op unsubscribe is returned. `code` is `null` when killed by a signal; for `executeNode` `signal` is always `null` |
| `on("error", cb: (err: { message: string }) => void): () => void` | fires once on a spawn-level failure or a permission denial; late subscribers get the stored error immediately |
| `getText(): Promise<string>` | buffers stdout to the end, decodes UTF-8; rejects with the error message (plain `Error`) if the job errored; does **not** look at the exit code |
| `getJson<T>(pattern?: RegExp): Promise<T>` | buffers stdout; rejects `RunnerError` (name `RunnerError`, props `exitCode: number\|null`, `stderr: string`) for: an `error` event (message = that message), a non-zero exit (`Command exited with code <n>`), a missing pattern (`Result pattern <re> not found in output`), invalid JSON (`Failed to parse JSON output: <msg>`). With `pattern`, the **last** match is used (capture group 1 if present, else the whole match); a clone with the `g` flag is used, the caller's `lastIndex` is untouched |
| `getBytes(): Promise<Uint8Array>` | buffers stdout; same error rule as `getText` |
| `write(data: string \| Uint8Array): void` | no-op after the job finished |
| `endStdin(): void` | no-op after the job finished |
| `kill(signal?: string): void` | no-op after the job finished |

- Mixing: the first of `getText/getJson/getBytes` puts the handle in buffered mode; calling one of them
  after `on("stdout"|"stderr")` throws plain `Error "ExecuteHandle is in streaming mode; getText/getJson/getBytes are
  unavailable once a stdout/stderr listener is attached"`. `on("exit")` and `on("error")` work in either mode.
- A throwing callback is caught and logged (`console.error("persephone.execute <kind> callback error:", e)`).
- **Mapping:** port `shared/execute-handle.ts` (it is dependency-free by design; copy it, do not rewrite it)
  into `src/webview/` and drive it with a transport over our webview messaging. That makes every state
  rule above identical by construction. The host half is the runner above.

#### `P.executeNode(script, args?, options?)`

`executeNode(script: string, args?: string[], options?: IExecuteOptions): IExecuteHandle` (`shim/execute-api.ts:31-34`).
Same handle. `shell` is ignored (removed from the options). `script` is relative to the board folder or absolute;
`args` are passed argv-style, no shell. A missing script fires the handle's `error` with
`Node script not found: <absolute path>` (`rpc/events.ts:62-67`). Runtime: Persephone's bundled Node 24 in a
utility process (`node:sqlite` built in), `NODE_NO_WARNINGS=1`, `PERSEPHONE_BOARD_DATA` set; the board's
`kill()` ignores the signal (`main/command-runner.ts:300-331`).
- **Mapping:** the existing `kind: 'node'` run (`childEnv.ts:47-52`, `ELECTRON_RUN_AS_NODE=1` on
  `process.execPath`). **Gap:** the runtime is VS Code's Electron Node, not Node 24; `node:sqlite` is available
  only if that Node has it, and FTS5 is not guaranteed. State the Node version in the guide
  (`process.versions.node` of the extension host) and treat a board that needs `node:sqlite` as
  Persephone-first. A missing script must fire `error`, not throw.

#### `P.getJobs()`

`getJobs(): Promise<Array<{ jobId: string; command: string; name?: string; kill(signal?: string): void; write(data: string | Uint8Array): void; endStdin(): void }>>`
(`shim/execute-api.ts:35-43`, `rpc/app.ts:206-208`, `main/command-runner.ts:384-400`). Lists the board's **live**
jobs, including jobs of an earlier board lifetime kept alive by `setBoardBusy(true)`; the entries are
**control-only** (no stdout/stderr/exit streaming; output produced while unloaded is dropped).
`command` is the command line (for a node job: the absolute script path). Ungated.
**Mapping:** `JobSession` of the panel. Without `setBoardBusy(true)` nothing survives a reload, so the list holds
the jobs started by the current page; while busy it also holds the retained jobs of every earlier page lifetime
(control-only handles built from the job id, `kill`/`write`/`endStdin` routed to the runner; output and the exit of a
retained job are dropped, and its id and caps are freed when it exits).

#### `P.setBoardBusy(busy)` / `P.getBoardBusy()` (US-065)

`setBoardBusy(busy: boolean): void`, `getBoardBusy(): Promise<boolean>` (`shim/page-api.ts:102-113`, host side
`BoardJobRetention.busyOwners`). While a board is busy, its `execute` jobs survive a reload of the same board page;
after the reload `getBoardBusy()` returns the earlier state (`false` on a fresh board) and `getJobs()` returns the
surviving jobs. `setBoardBusy` stores `!!busy` and is fire-and-forget; `getBoardBusy()` returns the local value or waits
for the handshake (a failed handshake rejects with the plain `Persephone host is unavailable.`).

**Mapping:** the busy flag is per page and lives on the host (`src/host/boardBusyState.ts`, method `persephone.busy`,
`busy` in the `persephone.init` reply), so it outlives reloads of that webview. A page start (`hello`) while busy and with
the `execute` grant still present calls `JobSession.detachAll` (jobs go silent, their flow window is released so a paused
stream cannot block); otherwise all jobs are killed as before. The host reads the flag as a strict boolean.

**VS Code differences** (Persephone-compatible boards are unaffected):
- Busy is not cleared when the jobs exit (same as Persephone): a board resets it itself, for example when `getJobs()` is empty.
- Busy and the retained jobs are lost, and the jobs killed, when the tab or view closes, when the board changes in a slot,
  when VS Code disposes a view, on a window reload and on deactivation (Persephone keeps a model alive across navigation; VS Code has no such case).
- A page start with busy `false` kills every job of the panel, including jobs of older lifetimes (Persephone keeps those of an older sink).
- A revoked `execute` grant kills the retained jobs at the next page start or the next output.
- In-flight `fetch` requests are aborted on reload; only jobs are retained.
- A content-host board ignores `setBoardBusy` (a warning in the output channel); `getBoardBusy()` is `false`.
- Update, delete and rename are never blocked: this extension has no such flows.
- The Boards tree marks a busy board (blue label, `busy ·` prefix, tooltip line) and the Persephone Boards activity-bar icon shows the number of busy boards.

#### `P.fetch(url, init?)`

`fetch(url: string, init?: BoardFetchInitInput): Promise<Response>` (`shim/fetch-api.ts:35-85`,
`renderer/editors/board/board-fetch.ts:17-70`, `ipc/frame-protocol.ts:43-56`).

- Rejects page-side `TypeError "persephone.fetch() requires a URL string."` for a non-string `url`. (Host-validated `init` errors below are plain `Error`, see "2.4 as implemented".)
- `init` keys (anything else rejects `TypeError "persephone.fetch() does not support init.<key>."`):
  `method` (default `"GET"`), `headers: Record<string,string>` (every value a string, else
  `TypeError "persephone.fetch() init.headers must be a string record."`), `body: string | ArrayBuffer | ArrayBufferView | Blob`
  (string/ArrayBuffer cross the bridge; views and Blobs are converted page-side; anything else:
  `TypeError "persephone.fetch() init.body must be a string or ArrayBuffer."`), `timeout` (ms, default 30000),
  `maxRedirects` (default 10), `rejectUnauthorized` (default true), `tor: boolean`, `proxy: string` (`tor` and `proxy`
  together: `TypeError "fetch: use either \`tor\` or \`proxy\`, not both."`), plus the page-only `signal: AbortSignal`.
- Request: sent exactly as given (**no automatic headers**: no Origin, User-Agent, Cookie, Sec-Fetch-*), not subject
  to browser CORS; redirects followed (301/302/303/307/308) with Host and Sec-Fetch headers rewritten and body headers
  dropped for method changes; gzip/deflate/br decoded (`renderer/api/node-fetch.ts:47-71,196-290`). Errors from the
  network layer are plain `Error`s: `Request timeout [<ms>ms]: <url>`, `Too many redirects`,
  `Redirect <status> without Location header`, `Unsupported protocol: <p>` (only with a proxy), the system error text.
  An abort rejects `DOMException("The fetch was aborted.", "AbortError")`.
- Gate: `network` must not be `false`, else rejects (plain, no code) `permission-denied: "network" is not enabled in
  board-manifest.json`. `"internet"`: every resolved address must be public; loopback, private, link-local, CGNAT, multicast
  and IPv6 ULA/link-local are refused (`shared/board-network-guard.ts:17-33,85-87`) with the same message and flag
  `"network"`. (Persephone also refuses its own MCP endpoint without `appScripting`; not applicable here.) `"full"`: everything.
- Result: a standard `Response`: `status`, `statusText`, `headers` built from the host's `[name,value][]` pairs, body a
  `ReadableStream<Uint8Array>` pulled chunk by chunk (back-pressure: one `fetch.pull` per read) or `null` when the host has
  no body. **`response.url` is `""`, `redirected` is `false`, `type` is `"default"`** (the page builds
  `new Response(body, { status, statusText, headers })`: `shim/fetch-api.ts:57,84`). Reading the body can fail mid-stream
  with a plain `Error` (message from the host) or `AbortError`.
- **VS Code mapping:** `V:network/fetchRunner.ts`, `fetchSession.ts`, `fetchRequest.ts`, `httpClient.ts`,
  `checkedLookup.ts`, `addressClass.ts`, `networkPolicy.ts`, `bridge/networkMethods.ts`. Deltas to close in US-042:
  - **Shape:** build the page `Response` exactly as above (our `network.fetch` returns a buffered object).
  - **Stricter than Persephone (kept, listed in the guide):** method whitelist (`GET HEAD POST PUT PATCH DELETE OPTIONS`),
    refused headers (`host`, `content-length`, `cookie`, `origin`, `accept-encoding`, ...), no credentials in the URL,
    body <= 1 MiB, response <= 4 MiB, `maxRedirects` fixed at 5, timeout <= 120 s, 6 concurrent per panel. A board
    that breaks these rules fails here and works in Persephone: acceptable, but each limit must fail with a **plain
    Error** whose message names the limit, not a `BridgeFailure` code. Proposal: lift the response cap to streaming
    (pull-based chunks, no buffering) so the stream semantics match; keep the request caps.
  - **Unsupported init keys:** `tor` and `proxy` -> `TypeError "persephone.fetch() init.<key> is not supported in
    VS Code."`; `rejectUnauthorized: false` -> same TypeError (silently ignoring it would be a security surprise);
    `maxRedirects` and `timeout` are accepted and clamped to our maximums.
  - **Permission error:** plain `Error` with Persephone's message (`BridgeFailure('permission-denied')` becomes
    plain here: the frame-request rule in section 0).
  - **Abort:** `signal` handled page-side exactly as Persephone (send `fetch.abort`, reject `AbortError`).
  - `network: "internet"`/`"full"` must **not** widen the page CSP (section 6).

#### 2.4 as implemented in US-042 (corrections and VS Code differences, binding)

- **Correction (the source wins over the text above):** `init` problems that Persephone validates on the host (unknown key, headers not a
  string record, `tor` / `proxy` of the wrong type) reach the board as a **plain `Error`** (the class is lost on the wire), not `TypeError`.
  Only the non-string `url` is a page-side `TypeError`. A wrong-typed `body` is **silently dropped** (parity with `fetch-api.ts:39-44`).
- **Unsupported in VS Code (page-side `TypeError`):** `tor: true`, a non-empty `proxy`, `rejectUnauthorized: false`
  -> `persephone.fetch() init.<key> is not supported in VS Code.` (`tor: false`, `rejectUnauthorized: true` are accepted and ignored).
- **Fetch caps:** response body buffered up to **16 MiB** (`Response body is larger than 16777216 bytes (VS Code limit).`; no streaming body);
  request body <= 1 MiB; `timeout` clamped to 1..120000 ms and **total** over all hops (Persephone: socket idle); `maxRedirects` clamped to 0..5;
  6 concurrent per panel (`Too many network requests at once (6) (VS Code limit).`). Every failure is a plain `Error`; raw Node text for network errors.
- **Execute caps and runtime:** no timeout and no output drop. At most **8 live jobs per panel and 32 in VS Code**
  (`Too many running processes (8) in this board (VS Code limit).`). `executeNode` runs on **VS Code's own Node** (the extension host's Electron with
  `ELECTRON_RUN_AS_NODE=1`, `NODE_NO_WARNINGS=1`), not Persephone's Node 24; `process.versions.node` differs. A non-string `command` is an `error` event
  (`persephone.execute() requires a command string.`), not a silent hang. A relative `cwd` resolves against the board folder.
- **Page buffer cap (64 MiB per stream, `getText`/`getBytes`/`getJson`):** in buffered mode the job is **killed** and the handle ends with an `error` event
  carrying `Output of <stdout|stderr> is larger than 67108864 bytes (VS Code limit of getText/getBytes/getJson); use on("stdout") to stream.`
  (the getter rejects with it). In idle mode (nobody chose yet) the held output is **dropped** and the job keeps running; a later getter fails the same way.
  **Streaming (`on("stdout")`) is uncapped.** Host-to-page output is flow controlled (pause above 4 MiB unacknowledged, resume below 1 MiB), so nothing is lost.
- **Binary transport:** host -> page chunks and response bodies are `Uint8Array` (verified in a real webview); page -> host binary (stdin, request bodies)
  is base64, because webview -> host messages are JSON only.

### 2.5 US-043: board AI vision

`P.aiVision = { schemaVersion: number, expose(root), createElements(declarations) }`
(`shim/ai-vision-api.ts:139-140`). Built on the `ai-vision` package (`ai-vision/remote`, `ai-vision/dom`); this
repo already depends on `ai-vision` 1.5.1 (`node_modules/ai-vision`, Persephone: `^1.5.0`, installed 1.5.0).
The shim inlines both entry points into the board page; boards **never** import `ai-vision`.

Board-model methods and assignments run without per-call confirmation (US-068), because Persephone confirms nothing; Restricted Mode refuses them.

#### Members

- `schemaVersion: number`: `AI_VISION_SCHEMA_VERSION` (**1**, `ai-vision/dist/core/index.d.ts`).
- `expose(root: object): IAiVisionRemote` (`shim/ai-vision-api.ts:98-137`): disposes any previous remote of the
  page (**only one model per page; a second `expose` replaces the first**), calls `ai-vision`'s `expose(root,
  { publish: false, onWarning, onHostSignal })` (so `window.__aiVision` is **not** set), keeps the remote and
  posts the registration. Returns a wrapper with `schemaVersion`, getter `version`, `describe()` (the shape, element
  `view` ids added), `handle(request)` (answers `{ ok:false, error:"The AiVision remote has been replaced." }`
  once replaced), `refresh()`, `notify(text)`, `dispose()`; all but `describe`/`handle` become no-ops once the remote was
  replaced or disposed. `onWarning` writes `console.warn("[persephone.aiVision]", message)`.
- `createElements(declarations: readonly (IAiElementDeclaration & { view?: string })[]): { members, provide }`
  (`shim/ai-vision-api.ts:22-30,52-56`): throws `Error "Duplicate AiVision element name \"<name>\"."` for a repeated name and
  `Error "Only one complete AiVision element declaration set may be registered per frame."` on a second call; otherwise
  `createElements(declarations, highlightElement)` of `ai-vision/dom` (default options) and records the declarations
  and the `provide` function for local element requests.
- `IAiElementDeclaration = { name: string; purpose: string; where?: string; selector?: string; reveal?: { selector: string; display: string } }`
  (`ai-vision/dist/core/types.d.ts:40-50`); the descriptor contract (members, `kind`, `summary`, `index`, `children`,
  `elements`, `restricted`, `summarize`, `overview`, `help`) is `ai-vision`'s own and is documented for boards in
  Persephone's `assets/guides/agents/ai-vision.md:78-200` (reuse it, do not rewrite it).

#### The remote protocol (what travels)

Transport in Persephone: the board frame <-> the host renderer over the frame channel (`__persephone: "evt" | "req"
| "res"` envelopes, `ipc/frame-protocol.ts:160-176`). In this extension the transport is the existing webview messaging
(`V:webview/bridgeClient.ts`, `V:bridge/protocol.ts`); only the payloads below are the contract.

1. **Page -> host, event `aiVision.register`** (main view only, `view === "main"`):
   `{ schemaVersion: number, shape: IAiVisionShape, reason: "register" | "refresh" }`, posted by `expose()` and by
   `refresh()` (`reason: "refresh"`), `shape = remote.describe()` decorated with `view` on elements declared through
   `createElements` (`shim/ai-vision-api.ts:32-49,92-96`).
   - `IAiVisionShape = { schemaVersion: number, root: IAiNodeShape }`;
     `IAiNodeShape = { kind, summary, overview?, help?, members: IAiMemberShape[], elements?, indexable?, hasChildren?, item?: IAiNodeShape }`;
     `IAiMemberShape = { name, kind, summary, signature?, caution?, writable?, hidden?, indexable?, timeoutMs?, node?: IAiNodeShape, item?: IAiNodeShape }`
     (`ai-vision/dist/core/remote-types.d.ts`).
   - Host validation (`renderer/editors/board/model/BoardAiVisionChannel.ts:64-94,346-356`): `schemaVersion` of the
     message **and** of the shape must be a finite number whose floor is 1; `shape.root` must have string `kind` and
     `summary` and an array `members`. A bad message is ignored with the warning "Ignored invalid or untrusted AiVision
     registration." (`frame/ai-vision-bridge.ts:16-44`). Registration is accepted only from a permitted board's current
     main frame. A `register` (not `refresh`) from the same frame **replaces** the model and fails pending requests with
     `"Board AiVision registration was replaced."`; a `refresh` keeps the incarnation (same remote), updates the shape,
     and, if the shape changed, logs a `shape-changed` event telling the agent to re-read `app`.
2. **Page -> host, event `aiVision.notify`** (main view only): `{ text: string }`, sent when the remote's `notify(text)` runs
   (`onHostSignal` with `type: "notify"`; `shim/ai-vision-api.ts:98-110`). Host (`frame/notify-bridge.ts:7-22`): ignore non-strings,
   collapse whitespace, ignore empty, cut to 512 characters (`...` after 509), accept at most **5 per rolling minute per app**
   (`frame/board-notify-limiter.ts:1-16`), then show the agent a board-written event on `pages[id].editor.app`.
3. **Host -> page, request `aiVision.request`**: `{ request: IAiRemoteRequest }` -> reply `IAiRemoteResponse`
   (`ipc/frame-protocol.ts:86-90`, `shim/ai-vision-api.ts:76-90`).
   - `IAiRemoteRequest = { action: "ai:get"|"ai:set"|"ai:invoke"|"ai:children"|"ai:elements"|"ai:highlight", path: string, args?: unknown[], value?: unknown, maxLength?: number, timeoutMs?: number, view?: string, name?: string, message?: string }`.
   - `IAiRemoteResponse = { ok: true, result?, truncated?, totalLength?, shown?, total? } | { ok: false, error: string, code?: string }`.
   - The page runs `remote.handle(request)`. If the remote was replaced while the request ran, the page sends **no
     reply** (`NO_REPLY`) so the stale request times out on the host. A caught failure answers
     `{ ok:false, error: <message> }`; without an exposed remote: `{ ok:false, error:"The board has not exposed an AiVision root." }`.
     Frames with `view !== "main"` answer `ai:elements` and `ai:highlight` locally from their own `createElements`
     registration (`shim/ai-vision-api.ts:58-74`); secondary views are absent here, so that branch is dead code for us.
   - Host side: the registered shape feeds `createRemoteProxy(shape, send, options)` (`ai-vision` core) so the
     agent's `call` tree resolves `pages["<id>"].editor.app...`; `send` posts the request above; timeouts follow the host
     policy (`timeoutMs` per call -> the member's declared `timeoutMs` -> a session default -> 30 s; the failing level is named
     in the error: `guides/bridge.md:87-90`). A re-registered model makes older `app` references fail with
     "This board re-registered its AiVision model (a reload, or a second expose()). Read pages[i].editor.app again..."
     (`BoardAiVisionChannel.ts:152-156`).
4. **Elements:** `ai:elements` for a path whose node declared `elements`: the host asks the frame(s) that own the declarations
   and merges per element (`BoardAiVisionChannel.ts:245-290`); `ai:highlight` with `name` runs the element's highlight in its view.

#### VS Code mapping (US-043, as implemented)

- Page: `ai-vision/remote` and `ai-vision/dom` are bundled into the webview bootstrap; `shim/ai-vision-api.ts` is reproduced with its
  wrapper rules above (`src/webview/persephone/ai-vision-api.ts`). The host side loads the ESM package through `V:agent/aiVisionLoader.ts`.
- Transport (change 1): the `board-debug` channel, not the bridge. Page to host `{ type: 'app', load, event: 'register' | 'notify', data }`;
  host to page command `aiVision.request` (`{ request }` answered with `IAiRemoteResponse`). A registration is bound to the document by the
  load id and cleared on reload. Registration is accepted only from the **main** webview.
- Replaced while running (change 2): a request pending when the registration is replaced is answered
  `{ ok: false, error: "The AiVision remote has been replaced." }` instead of `NO_REPLY` (the host already rejected the pending request).
- Mounting (change 3): `pages["pN"].app` and `boards["x"].pages["pN"].app`, listed only while a model is registered; the page listing carries
  `app: true` and `appVersion`. Reads are free; a method call or assignment is refused in Restricted Mode (second gate in
  `PageApp.send`) and otherwise runs with no per-call confirmation, as in Persephone (US-068). Results under `app` come in the untrusted envelope `{ page, untrusted, board, value }`.
- Notify (change 4): per page (not app-wide), 5 per rolling minute, 512 characters (`...` after 509), pull-only as a `console` entry of kind
  `app`: `Board note: <text>` (read with `console({ kinds: ["app"] })`).
- Host-side limits Persephone does not have (change 5): shape 256 KiB, 2000 nodes, depth 16, answers 1 MiB, request timeout default 30 s and
  max 120 s, strings clamped, every method caution prefixed with "Board-defined action (the description below was written by the board): ".
- `view` (change 6): `view` (secondary views) is not supported; a declared element `view` other than `"main"` (or `request.view`) is answered
  `Unknown board view '<id>'.`
- No permission flag gates `aiVision` (Persephone gates only by trust). `call` is section 2.7.

### 2.6 Frame behaviours Persephone installs (not `persephone.*` members)

`installFrameBehaviours` and `installBoardDialogs` change the page (`shim/frame-behaviours.ts:288-333`, `shim/dialogs.ts:23-28`).
Boards may rely on the visible effect, so each one is decided here:

| Behaviour | Persephone | This extension |
|---|---|---|
| `<a href>` click | calls `openRawLink(href)` unless `href` starts `board://`/`javascript:` or the event was default-prevented | **install** (same rule), see `openRawLink` |
| Ctrl/Cmd+S | `preventDefault`, posts `content.save` | **do not install**; VS Code forwards the keybinding and saves the document itself |
| Ctrl+Alt+[ / ] | theme cycle | not installed (no such feature) |
| context menu (`board-context-menu.ts`) | Persephone's own menu | not installed; the native webview menu stays |
| `window.alert/confirm/prompt` | replaced with **synchronous XHR** dialogs; `confirm` returns a boolean, `prompt` a string or `null` | **not provided**: VS Code webviews have no modal. The standard functions stay as the sandbox leaves them; a board must not depend on them (guide rule) |
| first pointer interaction | posts `interact` | not needed |
| `console.error/warn`, uncaught errors, CSP violations | mirrored to the board's `ui.log` (`board-console-mirror.ts`) | keep our debug channel (`V:webview/debugPage.ts`, `V:debug/*`) |

### 2.7 US-054: `P.call(path, options?)` over the agent call tree

Reverses the EPIC-008 "absent" decision for `call`: Persephone has the member, so providing it breaks no rule. The tree behind it is this
extension's, so a path is portable only when both hosts define it (below).

`call(path: string, options?: { args?: unknown[]; value?: unknown; maxLength?: number; timeoutMs?: number }): Promise<unknown>`
(`shim/bridge-actions-api.ts:36-38`, `shim/main-port-channel.ts:54-73`). Resolves with the value itself (not text blocks).

- **Page-side checks** (plain `Error`, rejected promise, nothing is sent; Persephone's texts and order): non-empty string path
  (`persephone.call() needs a non-empty path.`), `args` an array (`persephone.call() options.args must be an array.`), `timeoutMs` a positive integer
  (`persephone.call() options.timeoutMs must be a positive integer.`). `value` is forwarded only as an own property. The page's own deadline is
  Persephone's dead-port guard, 2,147,000,000 ms (expiry: `persephone.call() timed out.`); the real deadline is the host's.
- **Host validation** (re-checked, the webview is untrusted): `Invalid board call request.`; a path of at most 4,096 characters; `args` and `value` at most 256 KiB
  of JSON each; `args` and `value` together are refused with the resolver's text; `maxLength` a positive safe integer (stricter than Persephone, which
  does not validate it); `timeoutMs` (`Board call timeoutMs must be a positive integer.`). Failures are plain `Error`s: no `.code`.
- **Gate:** `permissions.appScripting: true` plus the user's grant through the existing trust prompt (line: "Control VS Code: run commands, change settings,
  use terminals and tasks."). The grant is read on **every call**, so a Reset, a deny or a revoked Workspace Trust applies to the next call of an open board
  (a call already running finishes, as in Persephone). No per-call confirmation. Restricted Mode: the agent's rule is reused (reads work; method calls and
  assignments are refused with the agent's refusal text) for every board source. `appScripting` together with `execute` is the user's full rights: a board that
  opens untrusted documents must never ask for it. Stored grants of boards that do not ask for it stay valid (the canonical request key only gains an `app` part when the flag is set).
- **Root and host detection.** The root is this extension's agent tree (`commands`, `settings`, `editors`, `tabs`, `terminals`, `tasks`, `diagnostics`, `workspace`,
  `extensions`, `boards`, `guides`), not Persephone's page-scoped tree: there is **no `page` node** (debugging a board's page is `boards[x].pages[pN]`, which a board
  reaches too). `persephone.call("$describe")` answers `kind: "VsCode"` here and `kind: "Persephone"` in Persephone (`renderer/scripting/ai-vision/root.ts`): a
  portable board detects the host first and wraps host-specific paths in try/catch. `$help` and `$describe` work on every node.
- **The whole tree, as in Persephone** (US-073; US-054 had blocked `testInstance`, `screen`, `boards.pages`, `boards.create`, `associate`, `dissociate`): Persephone's
  board `ScriptContext` reaches every page (`pages[i].editor.*`), so a board here reaches `boards.pages[pN]` of every board, its own included, and the rest of the tree.
  The one refusal (`persephone.call() cannot reach "<branch>" from a board.`, decided on the parsed path before anything runs): `settings.update` / `settings.reset` /
  assignment of a key starting `persephoneBoards.` or `security.workspace.trust.` (self-escalation).
- **Bounds** (Persephone's board calls are unbounded): `maxLength` defaults to and is capped at 1,000,000 characters; the serialized value is capped at 1 MiB
  (`Board call result is too large; narrow the path or lower maxLength.`); an image (a `screenshot` record `{ type: "image", data, mimeType, ... }`) comes back as the plain value, as in Persephone, with its own cap (8 MiB of image bytes) instead of the string and byte bounds; `undefined` or a value JSON
  cannot hold rejects (`Board call returned a non-serializable value.`); the value is cloned through JSON. Warnings, hints, events and attention are dropped. A result that
  says it is still waiting for a dialog (`pending: true`) rejects (`persephone.call() is still waiting for a dialog; it was not cancelled.`).
- **Timeout:** `timeoutMs`, else 30 s (Persephone: `boards.callTimeoutMs`, else 30 s); expiry rejects `Request timed out.` (the same text reaches the board in Persephone,
  verified in `main/renderer-rpc.ts` and `board-host/rpc/context.ts`). The VS Code work is **not** cancelled: a command that raised a dialog cannot be. At most 8 calls
  are in flight per board (`Too many persephone.call() requests in flight.`; a slot frees when the work settles).
- **Bridge version.** `call` is documented from 1.59.0 (`guides/bridge-versions.md`: `$help` / `$describe` through `persephone.call()`); Persephone's git history does not give
  a clearer introduction, so samples declare `minBridgeVersion: "1.59.0"`.
- Results can hold file text or terminal output: data the board asked for, never code to `eval`.
- Not reproduced (Persephone-tree-only): the per-frame `events.wait()` cursor, `themes.*` routing to `boardThemes`, `page.*` and `tools.*`.
- Sample: `samples/workspace/.boards/app-call-board`. Host code: `V:agent/boardCall.ts`, `V:agent/boardCallFilter.ts`, `V:agent/callResolve.ts`, `V:bridge/persephoneCallMethods.ts`,
  `V:webview/persephone/actions-api.ts`.

### 2.8 US-059: `toolbar`, `statusBar`, `setStatusText`

Reverses the "absent" decision for these three members: Persephone defines them (`shim/chrome-api.ts:47-64`), so providing them breaks no rule. Pinned bridge stays
1.67.0, so everything Persephone defines for them up to 1.67.0 is provided. `persephone.view` stays in `core-api.ts` (always `"main"`).

| Member | Behaviour (Persephone's names, signatures, coercions) |
|---|---|
| `toolbar.set(controls)` | replaces the control catalog; a non-array is `[]` silently |
| `toolbar.update(partial)` | patches controls by `id`; a non-array is `[]` silently |
| `toolbar.setText(text)` | the transient text slot; a non-string becomes `String(text ?? "")` |
| `toolbar.onAction(cb)` | `cb({ id, type, value? })`; returns the unsubscribe; no replay; a `button` never carries a value; a throwing callback is logged as `persephone.toolbar.onAction callback error:` |
| `statusBar.set(items)` / `update(id, patch)` / `onAction(cb)` | text and button items; `cb({ id })`; label `persephone.statusBar.onAction callback error:` |
| `setStatusText(text)` | the legacy footer label; never throws |

- **Validation, caps, warnings and patch semantics are Persephone's by construction**: `V:webview/persephone/chrome/boardChromeProtocol.ts` and `uiCatalog.ts` are verbatim copies of
  `renderer/editors/board/chrome/board-chrome-protocol.ts` and `ipc/board-bridge/ui-catalog.ts` (a drift test compares them when `PERSEPHONE_SRC` points at Persephone's `src`).
  8 controls and 8 status items at most; safe ids `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`; seven control types (`button`, `toggle`, `menu`, `select`, `segmented`, `input`, `breadcrumb`);
  `placement: "start"` and `"board-menu"`; status-bar `variant: "chip"`, `align: "end"`, `hidden`, `tone` (`normal`, `muted`, `error`, `accent`); icons `{ name }`, `{ svg }`, `{ file }`.
  Every warning goes to the board's debug log (`ui.log`) through the console capture. The catalog half is `chromeState.ts` (the warnings of `BoardFrameChrome`: an `update` for an unknown
  control warns, `statusBar.update` before any `statusBar.set` is silent).
- **Icons.** `{ name }` reads a copy of Persephone's 121-icon registry (`iconSet.ts`; a test compares the names when `PERSEPHONE_SRC` is set); an unknown name warns
  `Ignored board toolbar icon for "<id>": Unknown toolbar icon "<name>".` and an icon button shows the `circle` fallback. `{ svg }` is sanitised with Persephone's rules (64 KiB,
  `svg` root with a `viewBox`, element and attribute allow-lists, no `on*` / `style` / non-fragment links, concrete colours become `currentColor` unless `preserveColors`).
  `{ file }` is board-root-relative only (no absolute path, no `..`), read page-side against the board folder: `.svg` is fetched and sanitised, other types become an `<img>`.
- **Where it is drawn (VS Code differences).** Inside the board's own document, in an open shadow root of a `<persephone-board-chrome>` element under `<html>` (so board CSS,
  `querySelectorAll` and `document.body.innerHTML = ""` cannot reach it), 30px toolbar on top and 30px footer at the bottom, `position: fixed`. **Persephone always has both bars (they
  carry its own buttons); here a bar exists only while it has something to show**: the toolbar with at least one visible control (a `board-menu` menu counts only with items) or a
  non-empty `setText()`, the footer with at least one non-hidden item or a non-empty `setStatusText()`. A board that never uses them has no element, no `<style>` and no layout change.
  Calls render immediately (Persephone queues them until `load`; nothing observable differs).
- **The layout rule.** While a bar is up, one `<style data-persephone-chrome>` sets `:root { box-sizing: border-box; padding-top: 30px; padding-bottom: 30px; scroll-padding-... }`
  (only the visible side). Layouts that resolve against `html` (`html, body { height: 100% }` with flex or grid, `position: relative` bodies, normal flow) fit between the bars and keep
  the native scroller. Layouts that do not collide with the bars: `vh` / `min-height: 100vh`, `position: fixed; inset: 0`, `position: absolute` against the viewport and
  `position: sticky; top: 0` headers (in Persephone the board is already below its bar, so they work there). A board that sets `!important` padding on `html`, or `html.cls` /
  inline-style padding, defeats the reservation. No `--p-*` inset variable is added (Persephone defines none).
- **Not reproduced:** Persephone's own toolbar buttons (Explorer, history, editor switch) and the Reload / Open log / Board properties entries of its **...** menu; the **...** button
  (`data-name="board-toolbar-more"`, icon `more-horiz`) appears only while a `board-menu` menu has items and lists only those items; the tooltip of the text slot (it is the board path in Persephone);
  Persephone's own footer items (pipe, provider, encoding); the typeahead of the `select` control (a native `<select>` here: same `onAction` with the option value); the localised
  "Clear" title of the input clear button (English only); the dark / light variants of the `persephone` icon (dark only).
- **Colours.** Only `--p-*` variables. The `accent` status tone and the current breadcrumb part use `--p-link` (Persephone's `--color-primary-text` / `--color-misc-blue` have no `--p-*` counterpart);
  `board-color` maps its four panels to `--p-accent`, `--p-success`, `--p-warning`, `--p-error`.
- **Narrow views.** The controls group scrolls horizontally (scrollbar hidden) and never wraps, so the 30px reservation always holds.
- **Agent addressing** keeps Persephone's names: `data-name="board-toolbar-control-<id>"` (on the interactive element: the `<button>`, the switch `<button role="switch">`, the `<select>`, the `<input>`;
  a segmented control and a breadcrumb are containers with `[data-value]` buttons / `[data-part]` spans), `board-toolbar-control-<id>-clear`, `board-toolbar-more`, menu rows
  `board-control-<controlId>-<itemId>`, `board-status-bar-item-<id>`, structure `board-toolbar`, `board-toolbar-start-controls`, `board-toolbar-breadcrumbs`, `board-toolbar-controls`,
  `board-status-bar`. The page tools (`boards[x].pages[pN]` click, type, snapshot, waitFor) read the chrome roots next to `document` (`PageEnv.chromeRoots()`).
- **Keyboard and pointer.** Plain keys (no Ctrl / Meta / Alt, not Escape or an F-key) and `pointerdown` / `mousedown` / `click` / `contextmenu` inside the chrome do not reach board
  handlers on `document` / `window`, so board hotkeys and click-outside handlers do not fire from the bars; Ctrl / Meta / Alt combinations, Escape and F-keys bubble, so VS Code keybindings
  keep working with focus in the toolbar input. A board that registers document-level key handlers can still check `event.composedPath()[0]`.
- **Reload and teardown.** A reload replaces the document, so the board re-declares at load. Clearing both catalogs and both texts removes the host element, the `<style>` and every timer.
- **Bridge versions** (the gate needs no change: 1.67.0 is at or above all of them; every board with an object `permissions` is at 1.30.0 or higher already): the undated base
  (`toolbar.set / update / onAction`, `setStatusText`), `toolbar.setText` (1.11.0), `statusBar` (1.27.0) and `segmented` (1.28.0) are at or below that floor; a text `button` / `menu`
  `label` and `placement: "board-menu"` need **1.35.0**, `placement: "start"` and `input` **1.38.0**, status-bar `variant: "chip"` **1.42.0**, `breadcrumb` **1.49.0**. Declare the highest of the
  features you use (`V:test/board/portableBoards.test.ts` checks the boards of this repo).
- Sample: `samples/workspace/.boards/chrome-board`. Host code: `V:webview/persephone/chrome-api.ts` and `V:webview/persephone/chrome/*`.

### 2.9 US-071: agent page actions (a subset of Persephone browser automation)

Not `window.persephone` members: the agent actions on `boards[x].pages[pN]` mirror the names and signatures of Persephone's browser automation
(`browser-automation-members.ts`), as a strict subset, so agent habits carry over. All of them run as synthetic DOM events inside the board webview
(`isTrusted === false`); Persephone's default is trusted CDP input.

| Member | Subset of Persephone | Differences |
|---|---|---|
| `click(locator, { button, clickCount, modifiers, force })` | `IBrowserClickOptions` | `position`, `hoverFirst`, `checkClick`, `synthetic`, `nth`, `timeout`, `nativeMenu`, `tabId` are refused; no real pointer, no hit test |
| `type(locator, text, { submit, clear })` | `type` | no `slowly`; `clear: false` appends; select is typeable; date/time/color/range are not validated |
| `pressKey(key, { target })` | `pressKey` | `target` focuses, does not click; unknown keys and non-modifier prefixes are refused; default actions only for Enter, Space and Tab |
| `select(locator, values)` | `select` | also matches by label; disabled options refused |
| `check(locator)` / `uncheck(locator)` | `check` / `uncheck` | native checkbox and radio inputs only, as Persephone |
| `waitFor({ text, textGone, selector, state, timeout })` | `waitFor` | default selector state is visible (Persephone: attached); no `time`; a timeout is an answer |
| locators | `string \| { ref }` | role/name/text/label locators and the `text=` / `role=` string engines are refused |

Detail: [doc/tasks/US-071-page-actions-main-set/README.md](tasks/US-071-page-actions-main-set/README.md) and `guides["boards"]` ("Driving a page").

## 3. The absent list

Complete: every key `composeApi` receives in `src/board-shim.ts:105-124`, taken from the fragment files
(`shim/*-api.ts`), minus what section 2 provides. Each of these is `undefined` here; a board feature-detects
with `persephone.x?.()` / `typeof persephone.x?.y === "function"`. Nothing is stubbed.

| Member | Defined in | Why absent |
|---|---|---|
| `page.setMuted`, `page.onMuteToggle` | `shim/page-api.ts:67-71` | tab mute button: no VS Code tab chrome |
| `voiceTyping.autoStopSilenceMs`, `voiceTyping.onAutoStopSilenceChange` | `shim/page-api.ts:77-83` | Persephone's voice typing |
| `setWorking` | `shim/page-api.ts:114-116` | animates a Persephone tab icon; a candidate for a later epic (status bar / title spinner) |
| `getSourceUrl`, `source.initialSourceContext`, `source.initialSourcePrivateSession`, `source.navigate`, `source.onOpen` | `shim/source-api.ts:81,86-94` | Persephone's source/pipe model (URLs, archives, contexts) |
| `getFolderPath` | `shim/source-api.ts:82` | direct-folder editors (`folderEditorMasks`) have no VS Code equivalent |
| `setWorkingFolder` | `shim/source-api.ts:83-85` | sets Persephone's File Explorer root |
| `content.open` | `shim/source-api.ts:95-106` | returns a `board://` pipe URL of Persephone's content pipeline |
| `host.streamUrl` | `shim/host-content-api.ts:26-31` | `editorKind: "stream-host"` needs Persephone's pipe |
| `state.init/get/set/merge/onChange` | `shim/shared-state-api.ts:21-32` | frame-shared state with opt-in persistence, built for main + secondary views; **not** our old `boardApi.state` (that is `storage`). A single-frame variant on top of `pageState` is a possible later addition (open question 3) |
| `setSecondaryViews` | `shim/chrome-api.ts:65-67` | Persephone sidebar panels over the same board; manifest `secondaryViews` is parsed and ignored with a warning |
| `navigation.createReturnUrl`, `navigation.onReturn` | `shim/chrome-api.ts:68-71` | Persephone link return flow |
| `themes.*` (13 methods) | `shim/themes-api.ts:6-20,73-87` | edits Persephone's themes; `themes` permission is parsed and ignored |
| `registerTypeScriptProject`, `unregisterTypeScriptProject` | `shim/files-api.ts:65-66` | Monaco project IntelliSense |
| `openBoard` | `shim/files-api.ts:67` | opens a Persephone board by folder |
| `service.request/openChannel/status/stop`, `services.list/connect`, `providers.register` | `shim/service-api.ts:48-64` | board module services and cross-board channels; manifest `service`, `serviceInterfaces`, `uses` parsed and ignored with a warning |
| `intent.get/onRequest/resolve/reject`, `getCapability`, `capabilities.list/providers/invoke` | `shim/capability-api.ts:162-181` | Persephone's capability registry; manifest `capabilities` parsed and ignored with a warning |
| `icons.forFiles` | `shim/icons-api.ts:43` | Persephone's file icon set |
| `clipboard.writeImage` | `shim/storage-api.ts:33` | no VS Code image clipboard API |
| `openTree`, `refreshTree` | `shim/bridge-actions-api.ts:28-29` | Persephone Explorer trees |
| `window.alert/confirm/prompt` replacement | `shim/dialogs.ts:23-28` | synchronous modal XHR; VS Code webviews have no modal (section 2.6) |

`getTokens` is **provided** (section 2.1). `persephone.page` exists but holds only `visible`
and `onVisibilityChange`. `persephone.host` exists but has no `streamUrl`.
The boot global `window.__persephoneBoot` (`board-shim.ts:33-40`) is internal; we do not mirror it and boards
must not read it.

Guides (US-044) carry this table so a board author sees what to guard.

## 4. Manifest and permissions semantics (input of US-038)

### 4.1 Reading the manifest

- File `board-manifest.json` in the board folder. Absent, unparseable or not an object: Persephone treats the
  folder as having **no manifest** ("no metadata", never throws): `renderer/api/boards/board-manifest-io.ts:40-60`,
  `shared/board/board-manifest-schema.ts:339-342` (`parseBoardManifest` returns `null` for a non-object).
  A higher `schemaVersion` is still read best-effort (`board-manifest-io.ts:46-48`); `schemaVersion` is copied
  unvalidated (`board-manifest-schema.ts:344-348`). We keep our warning when it is not `1`.
- Strings are copied only when `typeof value === "string"`; a wrongly typed value is dropped silently by
  Persephone (we also warn: existing behaviour).

### 4.2 Field table

"Act" = this extension uses it; "Parse" = parsed with Persephone's normalisation and kept for display/diagnostics only;
"Ignore" = dropped with a warning that names the Persephone-only feature.

| Field | Persephone normalisation (`board-manifest-schema.ts`) | Here |
|---|---|---|
| `schemaVersion` | copied as is (344) | Parse; warn if not 1 |
| `name`, `description`, `author`, `repository`, `version` | string only (354-356); consumers trim; `name`+`author` = stable identity (`shared/board/board-stable-identity.ts:1-31`) | Act (identity: settings, vars namespace) |
| `minAppVersion` | string; **not enforced for local boards** (only the published catalogue checks it: `shared/board/board-manifest-queries.ts:9-14`) | Parse, show, do not enforce |
| `minBridgeVersion` | string; **the gate**, section 4.3 | Act |
| `languages` | object only; `folder` default `lang`, normalised relative path (no drive, no leading slash, no `.`/`..`/empty segment; `\` -> `/`; trailing `/` and leading `./` removed: `shared/guides/mounted-source.ts:38-48`); `default` default `en`, must match `/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/` and canonicalise with `Intl.getCanonicalLocales`; anything else drops the whole field (`shared/i18n/board-pack.ts:15-27`) | Act (i18n) |
| `standalone` | boolean only; default derived: true when no `fileMasks` (`board-manifest-queries.ts:44-47`) | Act (existing) |
| `singleInstance`, `singleInstanceMasks` | boolean; masks via `normalizeFileMasks` (363-365) | Parse, ignore behaviour |
| `permissions` | `normalizePermissions` (`shared/board/board-permissions.ts:22-49`): **array -> legacy** (`service` iff it lists `"service"`), **non-object or absent -> legacy `service:false`**, object -> flags: booleans only `=== true`; `fileSystem` `"board"`/`"full"` else `false`; `network` `"internet"`/`"full"` else `false` | Act on `fileSystem`, `execute`, `network`, `openExternal`; **stricter: legacy/absent/array = no permissions**, section 4.4 |
| `service`, `serviceInterfaces`, `uses`, `contentProviders`, `capabilities` | Persephone-only declarations (366-387) | Ignore + warning |
| `settings` | `normalizeBoardSettings`, section 4.5 | Act |
| `fileMasks` | `normalizeFileMasks` (`shared/board/board-masks.ts:3-15`): string entries; trim, lower-case, drop empty and duplicates; a mask **without** `*`/`?`: leading `.` -> `*` + mask, no `.` anywhere -> `*.` + mask (so `Makefile` becomes `*.makefile`), a mask with an inner `.` is an exact file name | Act (existing `V:board/fileMask.ts` matches) |
| match rule | basename only; regex `^...$` case-insensitive, `*` = `.*`, `?` = `.`, other specials escaped (`board-masks.ts:19-30`); with `folderMasks`, the file's parent folder must also match any of them (`:174-183`) | Act |
| `folderMasks` | lower-case, `\` -> `/`, leading `./` and slashes and trailing slashes removed, **no bare-name coercion** (`:39-43`); suffix match on the parent folder, `*`/`?` stop at `/`, `**` crosses (`:56-79`) | Act (existing) |
| `contentMasks` | regex sources: trim, <= 500 chars, must compile with `i`, de-duplicated (`:119-124`); tested against the first 65536 chars (`:111,155-159`); switch option only, never decides which editor opens a file | Act as "offer this board" only (existing) |
| `browserUrlMasks` | whole-URL globs, <= 64 masks of <= 512 chars (`:162-171`) | Ignore |
| `folderEditorMasks`, `folderEditorPriority` | folder claims (`:45-49`, schema 396-400) | Ignore + warning (no VS Code folder editors) |
| `editorPriority` | number > 0 and finite, else 0 (399) | Act: parsed as today, no longer gates the VS Code default (every board with `fileMasks` becomes the default editor, US-061); priority orders boards that share a mask |
| `editorName` | trimmed non-empty string (401) | Act |
| `editorKind` | `simple` / `content-host` / `stream-host`, anything else unset and read as `simple` (208-214, 322-324, 402) | Act for `simple`, `content-host`; `stream-host` -> issue "stream-host boards are not supported in VS Code" and the board is not offered as a file editor |
| `editorSources` | `local` / `any`; the association treats anything but `any` as `local` (325, 403) | Act: `local` only offers boards for `file:` documents; ignored for `content-host` boards (Persephone: `board-editor-source.ts:35`), which are offered for every scheme |
| `secondaryViews` | `normalizeSecondaryViews` (425-440) | Parse, ignore + warning |
| `guides` | board-relative folder (405-408) | Ignore |
| unknown keys | untouched | untouched |

An association exists only if `fileMasks`, `contentMasks` or `folderEditorMasks` is non-empty
(`board-manifest-schema.ts:308`); folder masks alone register nothing. `editorKind`, `editorSources` and priorities are
honoured only for trusted boards in Persephone; here: for boards whose grant state allows the board to run.

### 4.3 The compatibility gate (`minBridgeVersion`)

Persephone (`shared/board/board-manifest-queries.ts:9-14`, `shared/version-utils.ts:54-88`): a manifest is **incompatible**
when either:

1. `permissions` is an **object** (`isDeclared`) and `minBridgeVersion` is absent, malformed (not matching
   `/^v?\d+(?:\.\d+)*$/` after trim) or lower than **1.30.0** (`OBJECT_PERMISSION_BRIDGE_VERSION`):
   reason `Object-form board permissions require minBridgeVersion 1.30.0 or newer.`
2. `minBridgeVersion` (well-formed) is **greater than the host's bridge version**:
   reason `Requires bridge <min> or newer (current <bridge>).`

An incompatible board is excluded from trust and the registry (`main/board-trust-snapshot-builder.ts:64-66,135,163`);
`minAppVersion` plays no part for local boards. A malformed `minBridgeVersion` on a board **without** an object
`permissions` is simply ignored by rule 2.

**Here (US-038):** apply both rules with `PERSEPHONE_BRIDGE_VERSION = 1.67.0` as "current". An incompatible board stays in
the tree with an **error** issue carrying Persephone's exact reason text and **does not open** (panel shows the reason).
Rule 1 matters because it is Persephone's rule: a board that passed here but failed rule 1 would not run in Persephone. Boards
without a `permissions` object are outside rule 1 (Persephone reads them as legacy) and get no grants here.
Templates and `boards.create` always write an object `permissions` and `minBridgeVersion` = the highest version needed by the
members the template uses, and at least `1.30.0`. Versions stated by Persephone's history (`guides/bridge-versions.md`) for members
we provide, all of which must be **raised** to `minBridgeVersion` when the board uses them: `var.delete`/`var.keys` 1.67.0
(`:9-13`); `page.visible`/`onVisibilityChange` 1.40.0 (`:182-183`); `trashFile` 1.41.0 (`:179`); `watch` 1.39.0 (`:184-185`);
paged `listFolder`, `rememberFolder`/`rememberFile`, `getFileAccess` 1.38.0 (`:185-188`); `locale`/`i18n` 1.36.0 (`:192-194`);
`pageState` 1.34.0 (`guides/bridge.md:154`); `readFile` of the hosted document under `fileSystem:false` 1.32.0 (`:203-204`);
`settings` 1.13.0 (`:221-223`); `clipboard` 1.12.0 (`:223-225`). The guide does not date `storage`, `fetch`, `execute`, `openContent` or
`aiVision`; all predate or equal the 1.30.0 floor that object permissions already force. `notify(..., { persistent })`
(1.33.0) is safe to pass without raising it (`:205-207`).

### 4.4 Permissions, trust and the one stricter rule

- **Acted-on flags:** `fileSystem` (`false` | `"board"` | `"full"`), `execute`, `network` (`false` | `"internet"` | `"full"`),
  `openExternal` and (since US-054) `appScripting`, which gates `call` (section 2.7). Parsed and ignored: `service`, `clipboardRead`, `camera`, `microphone`, `computerAudio`,
  `geolocation`, `notifications`, `themes` (their members/permissions are absent or Chromium-level).
- **Semantics changes from our current model (US-038 must apply them):**
  - `fileSystem: "board"` is **read and write** inside the board folder (including the board's own code), plus
    dialog picks and remembered grants. There is no read-only level. Our `fileSystemWrite` flag no longer exists
    (ignore + warning "no effect; `fileSystem: \"board\"` includes write").
  - `fileSystem: "workspace"` no longer exists: Persephone's normaliser maps any unknown value to `false`
    (`board-permissions.ts:25`), and so do we, with a warning that names the replacement ("use `openFolderDialog`
    + `rememberFolder`, or `\"full\"`").
  - `fileSystem: false` still lets `readFile`/`watch` use the hosted document (section 2.3).
  - `openExternal` is new for us (gates `openRawLink` of external targets).
- **Our one stricter rule:** a manifest whose `permissions` is absent, an array or any non-object grants **nothing** here
  (Persephone: "legacy, unrestricted"). The registry keeps the existing warning "No permissions declared; the board gets none".
  Templates always write an object.
- **Trust and grants stay ours** (EPIC-008 decision): `V:permissions/permissionService.ts`, `effectiveGrant.ts`, `grantStore.ts`.
  The privileged request becomes `{ fileSystem, execute, network, openExternal }`; **`"board"` and `openExternal` are privileged
  now** (they include write / launching other apps) and get the trust prompt; the grant hash and re-prompt-on-widening cover the
  four flags. Remembered folders/files and dialog picks (section 2.3) hang off the grant record. Prompt wording: reuse
  Persephone's approved lines (`guides/permissions.md:24-33`): "Run programs and scripts on this computer."; "Read and write
  files in this board's folder (including its own code) and files you pick in its dialogs."; "Read and write any file you can
  access."; "Open links or files in your browser or another app."; "Connect to public internet services; local and private
  network addresses are blocked."; "Connect to the internet, this computer, and your local network."
- Restricted Mode (Workspace Trust): the effective grant stays `none` for privileged flags (existing rule); the board runs
  with no privileged member working, and sees the denial forms of section 4.6.

### 4.5 Settings declarations (exactly as Persephone parses them)

`shared/board/board-settings-declarations.ts:47-214`:

- **Identity first:** a manifest with a `settings` key but without non-empty trimmed `author` **and** `name` yields **zero**
  settings and one issue `identity`: `Board settings require a stable board identity; missing author and name.` (or
  `missing author` / `missing name`) (`:187-198,216-218`). Settings are stored under the namespace `author/name`
  (`renderer/api/boards/board-namespace.ts:25-30`), so changing either field orphans stored values.
- `settings` must be an array (else issue `settings`: "The settings manifest field must be an array."). Each entry must be an
  object; `id` a **trimmed non-empty string** (no pattern, no length cap in Persephone); duplicate ids: first wins, silently;
  invalid entries are dropped with an issue naming the id and reason.
- `type` is one of `string`, `boolean`, `number`, `enum`. `default` is **required**: a string, a boolean or a finite number
  (`isBoardSettingValue`, `:37-41`) and must match the type (number: finite).
- `format`: optional trimmed string, kept as is. Known by Persephone's settings page: `folderPath` (string; folder picker),
  `multiline` (string; textarea; needs `minBridgeVersion` 1.42.0), `multiselect` (string; needs 1.43.0).
  (`guides/settings.md:7-28`.)
- `enum`: `options` required, non-empty array of strings (trimmed, empty dropped, duplicates removed); `default` must equal one
  of them; the effective value must be one of them (`renderer/api/board-settings/board-settings-bridge.ts:28-37`).
- `multiselect` (`type: "string"` only, else dropped): `options` required, at least one entry, each a string or
  `{ value: string, label?: string }`, trimmed, values non-empty and unique, labels non-empty when present; every non-empty
  token of the comma-separated `default` must be an option value. The stored and returned value is a **string of selected ids
  joined by `,`** (no spaces); `""` = none; the settings UI saves known selections in manifest option order followed by unknown
  stored tokens; `settings.get/onChange` report the scalar string.
- `string`/`boolean`/`number` entries with `options` (non-multiselect): Persephone keeps `options` in the declaration but never
  validates against them. **Here:** the old "choice list on string/number" is removed: ignore `options` and warn "options only
  applies to enum and multiselect settings; use type enum".
- `label`, `description`: trimmed non-empty strings, else absent; translated by `manifest.settings.<id>.label|description`.
- `secret: true` is not a Persephone field (it is ignored there). **Here:** removed; ignore with a warning "use persephone.var".
- Persisted per namespace in `board-settings.json`; a reset deletes the stored key so the current default applies.
- **Our stricter limits stay** (a board valid here is valid in Persephone): id pattern `/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/`,
  50 settings, 100 options, label 200, description 1000, default 4096, stored string 64 KiB (`V:board/boardSettings.ts:1-60`);
  a Persephone board that exceeds them loses a setting here with a warning, which is outside the epic's direction.
- **VS Code mapping (US-038/US-039):** extend `V:board/boardSettings.ts` with `enum` and `multiselect`, make identity a
  precondition (today a board without author/name still gets settings), drop `secret` and numeric `options` from declarations,
  keep `V:settings/*` store and page; the page renders enum as a dropdown, multiselect as a checkbox list, `folderPath` with a
  folder picker, `multiline` as a textarea.

### 4.6 Gate matrix (member -> flag -> denial form)

| Member(s) | Flag | Denial |
|---|---|---|
| `readFile`, `writeFile`, `trashFile`, `listFolder`, `watch`, `getFileAccess` | `fileSystem` (`board`/`full`; hosted document readable at `false`) | coded `permission-denied`, message `permission-denied: "fileSystem" is not enabled in board-manifest.json` (also for a path outside the `"board"` scope) |
| `openFileDialog`, `saveFileDialog`, `openFolderDialog`, `rememberFolder`, `rememberFile` | `fileSystem` not `false` | coded `permission-denied` (dialogs: before opening) |
| `execute`, `executeNode`, handle writes/kill | `execute` | handle `error` event `{ message: 'permission-denied: "execute" is not enabled in board-manifest.json' }` |
| `fetch` | `network` | plain `Error` `permission-denied: "network" is not enabled in board-manifest.json`; `"internet"` also refuses private addresses with the same message |
| `openRawLink` (`mailto`, other external; `http(s)` opens Simple Browser instead) | `openExternal` | coded `permission-denied` (`permission-denied: "openExternal" is not enabled in board-manifest.json`) |
| `call` | `appScripting` | plain `Error`: `permission-denied: "appScripting" is not enabled in board-manifest.json` (flag not in the manifest); `This Board is not permitted to use persephone.call().` (requested but not granted, denied this session, Restricted Mode, grant reset) |
| everything else in section 2 | none | n/a |

## 5. Theme (input of US-039)

### 5.1 What Persephone defines

- Colour variables: exactly the entries of `P_VAR_SOURCES` (`src/renderer/theme/p-vars.ts:23-67`: 23 general colours and the
  14 `--p-graph-*` colours = **37 names**), each resolved to a concrete colour per theme and **pushed to the board** in `theme.vars`
  (`renderer/editors/board/board-theme.ts:27-34`).
- Metric tokens: `BOARD_TOKEN_VARS` (`board-theme.ts:54-62`), constants delivered at init in `persephone.tokens`/`getTokens()`
  and defined as CSS variables at parse time (`main/board-protocol-service.ts:91-100`).
- **Not** part of the board contract: `--p-font-family`, `--p-font-family-sans`, `--p-font-family-markdown-code`,
  `--p-font-family-error-view` and the host-document `--p-font-base: var(--font-base)` (`p-vars.ts:94-100` are installed only in
  Persephone's own document by `installPVarBridge`, `:118-138`). Boards use the font stack in `board-base.css`. We do not define them.
  (`--p-font-base` **is** a board token: it is `fontSize.base`, 14px, in the table below.)
- Shapes: `BoardThemePalette = { id: string, isDark: boolean, vars: Record<string,string>, graph?: Record<string,string> }`
  (`ipc/boot.ts:9-27`); the page always adds `graph` (section 2.1). `id` is Persephone's theme id (`default-dark`,
  `light-modern`, ...). No dark/light class is added to the board document: boards use `getTheme().isDark` or CSS variables.

### 5.2 Colour variables and the `--vscode-*` source of each

Persephone's built-in `default-dark` is "based on VS Code's Default Dark Modern" and documents which VS Code token each source
colour came from (`renderer/theme/themes/default-dark.ts:7-48`), so the map below follows the same tokens. Defaults are the
values in `default-dark` / `light-modern` (`themes/default-dark.ts:73-176`, `themes/light-modern.ts:13-121`), used as
**fallbacks** when a `--vscode-*` variable is not defined (see 5.4).

| `--p-*` | Persephone role (source var) | Proposed `--vscode-*` source | Dark fallback | Light fallback |
|---|---|---|---|---|
| `--p-bg` | page background (`--color-bg-default`) | `--vscode-editor-background` | `#1f1f1f` | `#ffffff` |
| `--p-panel` | content surface (`bg-light`: input/editorWidget) | `--vscode-editorWidget-background` | `#313131` | `#f3f3f3` |
| `--p-bg-dark` | app chrome, darker than bg (`bg-dark`: titleBar/sideBar) | `--vscode-sideBar-background` | `#181818` | `#f8f8f8` |
| `--p-overlay` | modal backdrop (`bg-overlay`) | none exists: fixed `rgba(0, 0, 0, 0.6)` dark, `rgba(255, 255, 255, 0.8)` light | `rgba(0, 0, 0, 0.6)` | `rgba(255, 255, 255, 0.8)` |
| `--p-hover` | list/button hover (`bg-overlay-hover`) | `--vscode-list-hoverBackground` | `rgba(0, 0, 0, 0.8)` | `rgba(255, 255, 255, 0.9)` |
| `--p-tree-selection` | selected row (`bg-tree-selection`: list.activeSelectionBackground) | `--vscode-list-activeSelectionBackground` | `#04395e` | `#005FB8` |
| `--p-border` | default border (`border-default`: panel.border) | `--vscode-panel-border` (fallback `--vscode-editorGroup-border`) | `#3c3c3c` | `#E5E5E5` |
| `--p-border-light` | subtle border, darker than default (`border-light`) | `color-mix(in srgb, var(--vscode-panel-border) 60%, var(--vscode-editor-background))` | `#2b2b2b` | `#F0F0F0` |
| `--p-text` | default text (`text-default`: editor.foreground) | `--vscode-editor-foreground` | `#cccccc` | `#3b3b3b` |
| `--p-text-muted` | secondary text (`text-light`: descriptionForeground) | `--vscode-descriptionForeground` | `#969696` | `#6E7681` |
| `--p-text-strong` | emphasised text (`text-strong`) | `color-mix(in srgb, var(--vscode-editor-foreground) 67%, #fff)` dark; `#000` light (rule in 5.3) | `#dddddd` | `#000000` |
| `--p-accent` | filled accent (`bg-selection`) | `--vscode-button-background` | `#0078d4` | `#005FB8` |
| `--p-accent-text` | text on accent (`text-selection`) | `--vscode-button-foreground` | `#ffffff` | `#FFFFFF` |
| `--p-accent-hover` | accent hover (`border-active`: focusBorder) | `--vscode-focusBorder` | `#007acc` | `#005FB8` |
| `--p-selection-bg` | menu/drop-target selection (`bg-selection`) | `--vscode-menu-selectionBackground` | `#0078d4` | `#005FB8` |
| `--p-selection-text` | text on selection (`text-selection`) | `--vscode-menu-selectionForeground` | `#ffffff` | `#FFFFFF` |
| `--p-link` | links: 50/50 blend of text and textLink (`misc-link`) | `color-mix(in srgb, var(--vscode-textLink-foreground) 50%, var(--vscode-editor-foreground))` | `#82b0e6` | `#1e4d7a` |
| `--p-error` | error text (`error-text`: errorForeground) | `--vscode-errorForeground` | `#f88070` | `#CF222E` |
| `--p-success` | success text (`success-text`: testing.iconPassed) | `--vscode-testing-iconPassed` | `#89d185` | `#1A7F37` |
| `--p-warning` | warning text (`warning-text`: editorWarning.foreground) | `--vscode-editorWarning-foreground` | `#cca700` | `#9A6700` |
| `--p-scrollbar` | scrollbar track (`bg-scrollbar`, derived from bg-light) | `transparent` (VS Code scrollbars have no track) | `#313131` | `#F3F3F3` |
| `--p-scrollbar-thumb` | scrollbar thumb (`bg-scrollbar-thumb`) | `--vscode-scrollbarSlider-background` | `rgba(121, 121, 121, 0.2)` | `rgba(100, 100, 100, 0.4)` |
| `--p-shadow` | shadow colour (`shadow-default`: widget.shadow) | `--vscode-widget-shadow` | `rgba(0, 0, 0, 0.36)` | `rgba(0, 0, 0, 0.16)` |

Graph family (14), no VS Code counterpart: **fixed values**, dark set from `default-dark` (`themes/default-dark.ts:163-176`) for
`dark` and `high-contrast`, light set from `light-modern` (`themes/light-modern.ts:108-121`) for `light` and `high-contrast-light`:

| `--p-graph-*` suffix (`graph` key) | Dark | Light |
|---|---|---|
| `bg` | `#1f1f1f` | `#FFFFFF` |
| `node-default` (`nodeDefault`) | `#00bfff` | `#0078d4` |
| `node-highlight` (`nodeHighlight`) | `#32cd32` | `#1A7F37` |
| `node-selected` (`nodeSelected`) | `#ffb6c1` | `#CF222E` |
| `node-special` (`nodeSpecial`) | `#b07ce8` | `#7c3aed` |
| `border-default` (`borderDefault`) | `#00bfff` | `#0078d4` |
| `border-highlight` (`borderHighlight`) | `#228b22` | `#1A7F37` |
| `border-selected` (`borderSelected`) | `#fa8072` | `#CF222E` |
| `border-special` (`borderSpecial`) | `#9055c8` | `#6d28d9` |
| `link-default` (`linkDefault`) | `#778899` | `#C0C0C0` |
| `link-selected` (`linkSelected`) | `#ffb6c1` | `#CF222E` |
| `label-bg` (`labelBg`) | `rgba(121, 121, 121, 0.2)` | `rgba(243, 243, 243, 0.85)` |
| `label-text` (`labelText`) | `#cccccc` | `#3B3B3B` |
| `group-border` (`groupBorder`) | `#3a6ea5` | `#2a5a8a` |

### 5.3 Rules for the mapping

- Fallback values are Persephone's `default-dark` (dark kinds, including high-contrast) and `light-modern` (light kinds, including
  high-contrast-light) values for the same role (`themes/default-dark.ts:73-176`, `themes/light-modern.ts:13-121`). Only a missing
  `--vscode-*` variable ever uses a fallback. `--p-link` is Persephone's own 50/50 blend (`default-dark.ts:47-48,122-123`,
  `light-modern.ts:67-68`), so the proposed `color-mix` reproduces its fallbacks.
- `--p-text-strong`: Persephone's value is brighter than `text` in dark themes (`#cccccc` -> `#dddddd`, about 33% towards white)
  and pure black in `light-modern` (`#3B3B3B` -> `#000000`). Rule: dark kinds `color-mix(in srgb, <text> 67%, white)`;
  light kinds `#000000`; high-contrast kinds: the same as `--p-text`.
- `getTheme().isDark` = the body class says dark: `vscode-dark` or `vscode-high-contrast` -> `true`; `vscode-light` or
  `vscode-high-contrast-light` -> `false` (existing `V:webview/themeKind.ts` already classifies; note high-contrast-light carries
  both `vscode-high-contrast` and `vscode-high-contrast-light`, test it first).
- `getTheme().id`: the VS Code theme id/name. VS Code sets `data-vscode-theme-id` and `data-vscode-theme-name` on `<body>`
  in webviews (**verify in the test instance in US-039**); fallback: the host posts the `workbench.colorTheme` setting value. It is an
  opaque string; boards must not parse it.

### 5.4 Mechanism

- One stylesheet (injected at parse time, before first paint, in the boot fragment `V:host/boardHtml.ts` builds) defines
  `:root { --p-bg: var(--vscode-editor-background, #1f1f1f); ... }` for all 37 colours and, **per kind** (`body.vscode-light`
  etc. selectors), the fixed graph values and fallbacks, plus the metric tokens as constants.
- `theme.vars` / `getTheme()` must contain **concrete colours** like Persephone's (`#1f1f1f`, `rgba(0, 0, 0, 0.6)`), not
  `var(...)` text: resolve each `--p-*` through a hidden probe element (`probe.style.color = "var(--p-bg)"`, read
  `getComputedStyle(probe).color`), then normalise through a 2D canvas (`ctx.fillStyle = value; ctx.fillStyle` gives `#rrggbb` or
  `rgba(...)`, also for `color-mix()` results). Cache per theme revision.
- Change detection: `V:webview/themeWatcher.ts` watches only the `<body>` class; switching between two themes of the same kind
  does not change it. Also observe `<html>` `style` and `<body>` attributes (`data-vscode-theme-id`) and re-resolve; emit
  `onThemeChange` only when a value or the id changed.
- **Timing risk (verify in US-039):** the extension host cannot read theme colours, so the page computes them, and VS Code
  injects the `--vscode-*` variables around document load. If they are missing at the first script, `getTheme()` called
  synchronously at boot returns the fallbacks above (by kind) and the real values arrive through `onThemeChange` (which replays on
  registration and fires again). Measure whether first paint flashes.
- Colours set on `<html>` as inline style on every change, as Persephone does (`shim/themes-api.ts:88-98`) so a board that reads
  `document.documentElement.style` sees them.

### 5.5 Metric tokens (fixed, theme-independent)

Names and values from `src/renderer/theme/tokens.ts:15-80` through `mapScale(prefix, scale)` (`token-vars.ts:16-22`: key
camel-case -> kebab-case, value + `px`); `BOARD_TOKEN_VARS` (`board-theme.ts:54-62`). The `tokens` object has exactly these keys
(CSS names, string values):

| Group | Variables |
|---|---|
| space | `--p-space-xs` 2px, `--p-space-sm` 4px, `--p-space-md` 8px, `--p-space-lg` 12px, `--p-space-xl` 16px, `--p-space-xxl` 24px, `--p-space-xxxl` 32px |
| gap | `--p-gap-xs` 2px, `--p-gap-sm` 4px, `--p-gap-md` 6px, `--p-gap-lg` 8px, `--p-gap-xl` 12px, `--p-gap-xxl` 16px |
| radius | `--p-radius-xs` 2px, `--p-radius-sm` 3px, `--p-radius-md` 4px, `--p-radius-lg` 6px, `--p-radius-xl` 8px, `--p-radius-full` 50% |
| size | `--p-size-icon-sm` 12px, `--p-size-icon-md` 16px, `--p-size-icon-lg` 20px, `--p-size-control-sm` 24px, `--p-size-control-md` 26px, `--p-size-control-lg` 32px |
| font | `--p-font-xs` 12px, `--p-font-sm` 12px, `--p-font-md` 13px, `--p-font-base` 14px, `--p-font-lg` 16px, `--p-font-xl` 20px, `--p-font-xxl` 24px |

These values are **Persephone's**, not VS Code's: boards look like Persephone's chrome in both hosts. `board-base.css`
(which every Persephone board links first) uses only these names plus the colour list, so it works unchanged.

## 6. Content-Security-Policy differences and the worker decision

| Directive | Persephone (`main/board-protocol-service.ts:66-85`) | This extension (`V:host/boardHtml.ts:11-25`) | Action |
|---|---|---|---|
| `default-src` | `'none'` | `'none'` | same |
| `script-src` | `'self' 'unsafe-inline' 'wasm-unsafe-eval'` | `<cspSource> 'unsafe-inline' 'wasm-unsafe-eval'` | same (`'self'` is the board origin / the webview resource origin) |
| `style-src` | `'self' 'unsafe-inline'` | same shape | same |
| `img-src` | `'self' data: blob:` | + `https:` (`network:"internet"`) or `https: http:` (`"full"`) | **remove the widening**: a board that loads a remote image works here but not in Persephone |
| `font-src` | `'self' data:` | + widening | **remove** |
| `media-src` | `'self' blob:` | + widening | **remove** |
| `connect-src` | `'self'` always | `<cspSource>` + `https: http: wss: ws:` for `"full"` | **remove**; remote data goes through `persephone.fetch` |
| `frame-src` | `'self'` | absent (falls to `'none'`) | add `frame-src <cspSource>` if nested same-origin frames load in a webview (verify in the test instance); otherwise document it as unsupported |
| `worker-src` | `'self'` | `blob:` | decision below |

Rule behind the "remove" rows: anything that works in VS Code must work in Persephone, so our CSP may be **no looser** than Persephone's.

**Workers (proposal; needs the user's decision, open question 7).**

- Persephone: `worker-src 'self'`: a worker file from the board folder works (`new Worker("./w.js")`); a `blob:` worker is blocked.
- VS Code: webview content is served from a different origin than the page, and browsers refuse cross-origin worker scripts, so a
  file worker does not start in a webview (**verify in the test instance in US-039**); `blob:` workers do (hence today's
  `worker-src blob:`).
- Result: no worker style works in both hosts today.
- **Proposed decision:** (A) the guide forbids Web Workers in portable boards (use `executeNode` for heavy work, or
  `requestIdleCallback` chunks); VS Code keeps `worker-src blob:` for vendored libraries that feature-detect workers; (B) in
  parallel ask for the Persephone follow-up already listed in EPIC-008 (`worker-src 'self' blob:`), after which blob workers are
  portable and the guide rule is relaxed; (C) rejected for now: `worker-src 'none'` in VS Code, which would break libraries that
  need a worker.

## 7. Error mapping for the new shim

The webview shim replaces `BoardBridgeError`/`BridgeErrorCode` (`V:webview/bridgeClient.ts:16-28`, `V:bridge/protocol.ts:40-49`) with
the error model of section 0. Host `BridgeFailure` codes translate per API:

| Our code | `readFile` | `listFolder`/`watch`/`trashFile` | `writeFile` | page APIs (`storage`, `settings`, ...) |
|---|---|---|---|---|
| `not-found` | code `ENOENT` | code `not-found` | n/a (write creates) | plain `Error` with Persephone's text |
| `wrong-type` | code `EISDIR` | `not-directory` (list), `permission-denied` (trash of a folder) | `permission-denied` "The write target must be a regular file." | n/a |
| `permission-denied` | `permission-denied` | `permission-denied` | `permission-denied` | n/a (standard message) |
| `limit-exceeded` | `io-error` | `too-many-entries`, `too-many-watches`, `depth-limit` | `io-error` | plain `RangeError`-text `Error` |
| `invalid-params` | `io-error` ("A file path is required") | `invalid-argument` | `io-error`/plain per rule | plain `Error`/page-side `TypeError` as in section 2 |
| `not-text` | never (utf8 decoding substitutes U+FFFD: `buf.toString("utf8")`, `rpc/files.ts:213`) | n/a | n/a | n/a |
| `io-error` | `io-error` | `io-error` | `io-error` | plain `Error` |
| `internal`, `unknown-method` | plain `Error` | plain `Error` | plain `Error` | plain `Error` |

## 8. Open questions (not settled from source)

1. **Bridge pin.** 1.67.0 is the current Persephone value; confirm the user wants to pin now and that the guides name it. (Settled
   in the rule of section 1, but the number is moving.)
2. **`fileSystem: "board"` now includes write** and `openExternal` is privileged. Confirm the prompt wording and that existing
   grants are invalidated (the request hash changes), so the one-time re-prompt on upgrade is acceptable (EPIC-003 grants were keyed
   on the old four fields).
3. **`persephone.state` (shared state) is absent.** Persephone samples that use it for restorable UI state cannot move 1:1.
   Options: keep absent (use `storage` / `pageState`); or add a single-frame `state.init/get/set/merge/onChange` over our host
   later. Recommended: keep absent in this epic.
4. **`openContent({ editor, ... })`**: Persephone's `editor` ids do not exist here. Proposed table `monaco`/`text` -> text,
   `md-view` -> markdown preview, others -> text, never reject. Confirm.
5. **Simple editor boards** (`setModified` / `onSaveRequest`): VS Code's `CustomTextEditorProvider` cannot make a tab dirty by a
   board's call. Closest behaviour proposed (title marker, no veto). A real fix needs a `CustomEditorProvider` (binary-capable
   boards), which is outside EPIC-008. Confirm that content-host is the supported editor path for samples and the Tasks board.
6. **Protected-write list** (`.git`, `.vscode`, `.claude`, `.boards`, `board-manifest.json`): Persephone has none. Proposal: keep
   only `.git`; drop the rest so the same board behaves the same. Alternatively keep all as a documented VS Code restriction
   (a board valid here stays valid there, so it is safe for the epic's direction, but it makes `writeFile` fail with
   `permission-denied` for those names).
7. **Workers**: decision A + B of section 6. Needs the user's call, including whether to schedule the Persephone CSP follow-up.
8. **CSP widening removal** (section 6): confirm that no sample or the Tasks board needs a remote image/font/websocket (they
   should use `fetch`).
9. **Theme timing and ids** (section 5.3, 5.4): `--vscode-*` availability at the first script, `data-vscode-theme-id`, and
   `color-mix()` serialisation must be measured in the test instance (US-039).
10. **`getFilePath()` for non-`file:` documents**: returns `undefined` (Persephone would materialise a cache file). Confirm.
11. **`var.show()`**: rejects until the Board Settings page has a Variables section (Persephone's resolves). Confirm whether to
    build the section in US-039 or accept the rejection.
12. **`execute`**: Node version of `executeNode` (VS Code's Electron Node, not 24) and `node:sqlite` availability; the 300 s default
    timeout and 4 MiB output drop of the current runner must go (section 2.4). Confirm removal.
13. **`fetch` caps** (response size, redirects) remain as documented VS Code limits; confirm streaming the response body (pull-based)
    in US-042 rather than keeping the 4 MiB buffer.
14. **Nested frames** (`frame-src`): whether a webview can load a same-origin nested page; measure before deciding to support it.
15. **Persephone's "Persephone-side follow-ups"** in EPIC-008 (project-folder access, Boards panel listing `<root>/.boards`,
    `worker-src blob:`): out of scope here; the Tasks board needs `"full"` or a folder pick until the first lands.

## 9. Decisions on the open questions (main session review, 2026-11-28)

Taken while running EPIC-008 autonomously; reported to the user at the end of the epic.

1. **Pin 1.67.0 now.** One constant `PERSEPHONE_BRIDGE_VERSION`.
2. **Accepted:** `"board"` includes write, and `openExternal` is privileged. Existing grants are
   invalidated once (the extension is unpublished).
3. **`persephone.state` stays absent** in this epic.
4. **`openContent` editor map accepted:** `md-view` → Markdown preview; everything else → text.
   Never rejects for an unknown editor id.
5. **Content-host is the supported editor path.** For `simple` editor boards, `getFilePath()` and
   `readFile` work. `page.setModified`, `onSaveRequest` and `onDiscardRequest` are **absent**
   (`undefined`), following the "absent, not stubbed" rule. `page.visible` and
   `page.onVisibilityChange` exist.
6. **Protected writes:** keep only `.git` (a board valid here stays valid in Persephone).
7. **Workers:** A + B. The guide says portable boards don't use workers; VS Code keeps
   `worker-src blob:`; the Persephone CSP follow-up stays listed in EPIC-008.
8. **Remove the CSP widening.** Samples move remote data to `persephone.fetch` in US-044.
9. **Measure in US-039**, in the test instance.
10. **`getFilePath()`** is `undefined` for non-`file:` documents.
11. **`var.show` is absent** for now (no Variables section on the settings page yet). The other
    `var.*` members exist. Backlog: a Variables section, then `var.show`.
12. **`execute`:** remove the 300 s default timeout (Persephone has none) and drop-on-overflow.
    Keep a documented 64 MiB per-stream safety cap for `getText`/`getBytes`. `executeNode` runs on
    VS Code's Node (documented).
13. **`fetch`:** return a real `Response`. The body may be buffered host-side, up to a documented
    16 MiB VS Code cap; streaming later.
14. **Nested frames:** measure in US-039. If a same-origin nested frame loads in a webview, add
    `frame-src <cspSource>`; otherwise document it as unsupported.
15. The Persephone follow-ups stay out of scope. The Tasks board used a folder pick +
    `rememberFolder` in US-044; on 2026-11-28 the user switched it to `"full"`, so it reads the hosted file's folder
    without a pick.
