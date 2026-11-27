---
id: US-023
kind: task
title: "`commands`, `settings` and `extensions` nodes"
status: done
epic: EPIC-005
priority: high
dependsOn: [US-022]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [agent, ai-vision, commands, settings, extensions]
---

# US-023: `commands`, `settings` and `extensions` nodes

**Epic:** [EPIC-005](../../epics/EPIC-005.md) (its "Decisions" are binding: confirmation, Restricted Mode, settings target default,
module layout). Builds on [US-022](../US-022-chat-tool-skeleton/README.md) (adapter, `agentTree.ts`, rule "reads are side-effect
free; method calls and assignments are confirmed and refused in Restricted Mode"). Roadmap: [Phase 4](../../roadmap.md).

## Goal

After this task an agent in VS Code chat can, starting from `call` with no path:

- **find and run a VS Code command**: `commands.search("split editor")`, `commands["workbench.action.splitEditor"]` (id, title when
  known, keybindings), `commands.execute("workbench.action.splitEditor")` with a JSON-safe result;
- **read, search and change a setting**: `settings["editor.fontSize"]` (effective value, every layer, definition),
  `settings.search("font size")`, `settings.update("editor.fontSize", 15)` (default target per the epic, result says where it went);
- **look at installed extensions**: `extensions.search("git")`, `extensions["vscode.git"]`, `extensions.activate("vscode.git")`.

Three node modules plus three lines in `src/agent/agentTree.ts`; nothing in the adapter changes.

Out of scope: install/uninstall as dedicated members (see Design, "Extensions"); `folder`-level settings targets (Decisions 3); user
`keybindings.json` (see Concerns); the editors/tabs/workspace nodes (US-024).

## Background (verified findings)

Sources: `node_modules/@types/vscode/index.d.ts` (cited `d.ts:LINE`), ai-vision (`C:\projects\ai-vision`, `src/core/types.ts`,
`resolver.ts`, `path-parser.ts`, `result-shaper.ts`), Persephone's tree (style only), and **four throwaway experiments run in the VS
Code 1.101.0 extension host** (`.vscode-test/vscode-win32-x64-archive-1.101.0`, own `--user-data-dir`, built-in extensions loaded, a
folder open in two of them; scripts and raw outputs lived in the session scratchpad, not in the repo; marked "(measured)" below).

### Read-only methods and index reads (classification)

- US-022 as first written classifies any `args` or `()` call as `method` (confirmation). **Reviewer decision (2026-11-27):** US-022 gets a
  follow-up, "target-aware classification": the adapter walks the path through the tree to the final member and confirms only when that member
  is a method **not marked read-only**, or an assignment. Members are declared with `AgentMember extends IAiMember { readOnly?: boolean }`
  (`src/agent/agentMember.ts`, created by that follow-up; this task only uses it). A read-only method needs no confirmation and is allowed in
  Restricted Mode; like a getter it must have no side effects.
- So the searches are methods (`search(query, limit?)`) marked `readOnly: true`; `execute`, `update`, `reset`, `activate` are plain methods.
- Index reads stay: ai-vision's grammar allows an **index with a JSON string** (`path-parser.ts`: `suffix := "[" json-index "]"`), and
  `resolver.ts` calls `descriptor.index(key)` with no call segment, so `commands["id"]`, `settings["key"]`, `extensions["id"]` are reads.
  A key that returns `undefined` answers "No item ...".
- Method members resolve with `apply(target, args)`; `args` is a JSON array, so arguments are JSON only (no `Uri`). A property or a
  method that returns `undefined` shows as `null` in the result (`result-shaper.ts` `shapeValue`: `value ?? null`), and a class
  instance without a descriptor is shown as `{ kind, note }` (not dumped). So a node must shape its own results into plain JSON.
- Result sizing: default `maxLength` 20 000; arrays and objects are truncated with `shown`/`total`; plain-object depth cap 8, array cap
  500 (`result-shaper.ts`). Nodes keep results small themselves (caps below) so truncation is the exception.
- ai-vision exports `validateCallArguments`, `stringRule`, `numberRule`, `choiceRule` (`argument-validation.ts`), but the package is
  ESM-only and US-022 loads it lazily (`aiVisionLoader.ts`); nodes only need **types** from it, so argument checks here are a tiny
  local helper (decision below), not the ai-vision rules.

### Commands

- `commands.getCommands(filterInternal?: boolean): Thenable<string[]>` (d.ts:10968): ids only, "Commands starting with an
  underscore are treated as internal". `commands.executeCommand<T>(command, ...rest): Thenable<T>` (d.ts:10959); "Returns
  `undefined` when the command handler function doesn't return anything"; editor-command arguments are restricted to primitives,
  `Position`, `Range`, `Uri`, `Location` (d.ts:10948-10952, "Note 1"); extension-contributed commands have no restriction.
- (measured) 1.101.0 with built-ins: `getCommands(false)` = **2704** ids, `getCommands(true)` = **2599**, ~2 ms. An unknown id makes
  `executeCommand` throw `command 'no.such.command' not found`.
- **Titles are not in the API.** The only source is `vscode.extensions.all[].packageJSON.contributes.commands[]` (`command`,
  `title`, `category`; `title`/`category` may also be `{ value, original }` objects). (measured) 292 contributed commands across the
  92 extensions; **only 168 of the 2599 public ids have one**, and **0 of the 753 `workbench.action.*` commands** (core commands live in
  the workbench, not in any extension), e.g. `workbench.action.splitEditor` has no title anywhere in the API. NLS placeholders
  (`%key%`) were already resolved (0 unresolved). So search must work on the **id** first; titles are a bonus for extension commands.
- `contributes.menus.commandPalette[]` entries with `when: "false"` mark commands hidden from the palette (measured: 68). Usable as a
  `hiddenFromPalette` flag, weak signal; not needed.
- **Keybindings, no API, but readable.** There is no keybinding API in the d.ts. (measured) The workbench serves **default
  keybindings** as a readable file: `vscode.workspace.fs.readFile(vscode.Uri.parse('vscode://defaultsettings/keybindings.json'))`
  returns 260 KB of JSONC (a comment header, then one `{ "key", "command", "when", "args"? }` object per entry); dropping lines that
  start with `//` leaves valid JSON: **1032 entries** for the host OS (Windows in the experiment), e.g. `workbench.action.splitEditor`
  = `ctrl+\`. No removal entries (`-command`) in the default file. The user's own `keybindings.json` is not exposed (it lives in the
  user profile folder; the extension's `globalStorageUri` is under it, so it is reachable by path arithmetic, but that is a hack:
  Concerns 4). Extension `contributes.keybindings` only holds 11 entries in total (measured), already part of the default file.
  This `vscode://defaultsettings/...` scheme is an **internal, undocumented** workbench file system provider (found in the 1.101
  bundle, `readFile` for authority `defaultsettings`/`schemas`): see Decisions 2.
- Executing: a command that opens a quick pick, input box or modal dialog does not resolve until the user acts, so
  `await executeCommand` can hang the agent's call. There is no cancel API for a command (the d.ts has none), hence the timeout design.
- Serializing results (measured): `JSON.stringify(Uri)` gives `{"$mid":1,"path":"/C:/a b/c.txt","scheme":"file"}` (Uri has `toJSON`,
  d.ts:1654); `Range` serializes as `[{line,character},{line,character}]`; `Position`, `Range` are classes whose fields are private
  with getters (`line`, `character`, `start`, `end`), so a plain own-property walk would show `_line`; `Map` and `Set` serialize as
  `{}`; `undefined` properties vanish; circular structures throw. Hence an explicit `toJsonSafe` (below).
- `workbench.extensions.installExtension` is a registered command (measured: in `getCommands(true)`), and
  `workbench.extensions.uninstallExtension` is registered in the 1.101 bundle (string present; not executed). So the agent **can**
  install and uninstall extensions through `commands.execute(...)` after the user's confirmation; this task does not add dedicated
  members for it.

### Settings

- `workspace.getConfiguration(section?, scope?): WorkspaceConfiguration` (d.ts:14332); `inspect<T>(section)` (d.ts:6814) returns
  `{ key, defaultValue, globalValue, workspaceValue, workspaceFolderValue, defaultLanguageValue, globalLanguageValue,
  workspaceLanguageValue, workspaceFolderLanguageValue, languageIds }`; `update(section, value, target?, overrideInLanguage?)`
  (d.ts:6897) with the "throws" list at d.ts:6890-6895; `ConfigurationTarget` is `Global = 1, Workspace = 2, WorkspaceFolder = 3`
  (d.ts:6693); `ConfigurationScope` (d.ts:14516) is a resource, a document, a folder or `{ uri?, languageId }`.
- **`inspect` on unknown keys does not throw** (measured): it returns `{ key }` with no `defaultValue` (so does `has()` = false).
  A registered setting always has a `defaultValue` property, even when the value is `null` (`editor.defaultFormatter`), and core
  settings (`editor.fontSize` = 14, `files.autoSave` = "off") work although they are in no extension. A non-leaf section
  (`inspect('editor')`) returns an object `defaultValue` of the whole subtree (not `undefined` as the d.ts says) with 27 `languageIds`.
  So "known" is decided from the catalog, with `'defaultValue' in inspect(key)` as the fallback test.
- **Core settings are not in any extension's `package.json`** (measured): `contributes.configuration` of the 92 extensions yields 471
  keys; `editor.fontSize`, `files.autoSave`, `workbench.colorTheme` are absent, `git.enabled` is present. The configuration tree
  (`getConfiguration()` own keys, 98 top-level; `get('editor')` has 145 subkeys) gives core **keys and defaults** but no
  description, type or enum.
- **The full settings catalog is readable**, internal like the keybindings file (measured):
  - `vscode.workspace.fs.readFile(Uri.parse('vscode://schemas/settings/default'))` returns a **709 KB JSON schema of every registered
    setting** (core and extensions): 1608 `properties` (77 are `[language]` blocks), 21 ms to read and parse. Per property:
    `type`, `default`, `description` or `markdownDescription` (475 use markdown), `enum` (252), `enumDescriptions` /
    `markdownEnumDescriptions`, `minimum`/`maximum`, `deprecationMessage`, `tags`, numeric `scope`, `restricted`, and for 297 a
    `source: { id, displayName }` (the contributing extension). 486 properties are `{ "$ref": "#/$defs/_N" }` (for example
    `editor.fontSize`), resolved one level through the top-level `$defs`.
  - Numeric `scope` values seen: 1, 2, 3, 4 (e.g. `window.zoomLevel`), 5 (`git.enabled`), 6 (`files.autoSave`), 7; they match VS Code's
    `ConfigurationScope` enum (application, machine, application-machine, window, resource, language-overridable,
    machine-overridable). That enum mapping is from VS Code's source knowledge, not from the d.ts: verify against labelled keys at
    implementation time (a machine-scoped test key proves 2).
  - `vscode://defaultsettings/settings.json` (and `defaultSettings.json`, `workspaceSettings.json`) is the same data as the "Default
    Settings (JSON)" document: the full list with each description as `//` comments (375 KB). Not needed; the schema is structured.
  - Both also open with `workspace.openTextDocument`. Neither needs an editor to be shown.
- **Fallback if those URIs vanish**: extension keys and metadata from `packageJSON.contributes.configuration` (object or array of
  sections; `properties` with `type`, `default`, `description`/`markdownDescription`, `scope`, `enum`) plus core keys/defaults from
  walking the configuration object; no core descriptions. Tests cover this path with a fake port.
- **Writing** (measured, single-folder window and no-folder window):
  - Unregistered key: throws `Unable to write to User Settings because nope.nothing is not a registered configuration.` (same text
    for Workspace). A non-leaf section throws the same error (`editor is not a registered configuration`).
  - `Workspace` target with no workspace open throws `Unable to write to Workspace Settings because no workspace is opened.`;
    with no `target` and no workspace the same error (default is Workspace for an unscoped configuration, per d.ts:6885-6886).
  - With a folder open and no target the value goes to the **workspace** layer and `.vscode/settings.json` is created
    (`{"exp.registered": "nt", "editor.fontSize": 13 ...}`); `inspect` right after `await update` already shows it.
  - A `machine`-scoped setting written to `Workspace` throws `Unable to write exp.machine to Workspace Settings. This setting can be
    written only into User settings.` So the epic's "default workspace when a folder is open" needs a scope exception.
  - `WorkspaceFolder` needs a resource-scoped configuration and a setting that supports it, otherwise `... because no resource is
    provided` / `... does not support the folder resource scope`: not offered (Decisions 3).
  - **No type validation**: `update('editor.fontSize', 'abc', Global)` succeeds and stores `"abc"`. The node validates against the
    catalog.
  - `update(key, undefined, target)` removes the value (d.ts:6878); `inspect` then shows the default again. This becomes `reset`.
  - **Language overrides**: with a `{ languageId }` scope, `update(..., overrideInLanguage = true)` writes under `"[markdown]"`
    **merging** with the other keys of that block (verified in the file); with `overrideInLanguage` left `undefined` the value was
    written at the top level although the setting is language-overridable. So the node passes `true` when a language is named.
    `inspect` of such a scope reports `workspaceLanguageValue` and `globalLanguageValue`. `inspect('[markdown]')` returns the whole
    override block per layer (`defaultValue` = VS Code's built-in markdown overrides).
- `languages.getLanguages(): Thenable<string[]>` (d.ts:14577) validates a language id. `workspace.workspaceFolders` (d.ts:13686),
  `workspace.workspaceFile` (d.ts:13729), `workspace.isTrusted` (d.ts:14376).

### Extensions

- `extensions.all: readonly Extension<any>[]` (d.ts:17320), `getExtension<T>(id)` (d.ts:17315; measured: **case-insensitive**),
  `onDidChange` (d.ts:17326, fires on install, uninstall, enable, disable; so disabled extensions are not in `all`: inferred from the
  event doc, not tested). `Extension` has `id`, `extensionUri`, `extensionPath`, `isActive`, `packageJSON: any`, `extensionKind`
  (UI = 1, Workspace = 2; d.ts:8265, 8318), `exports`, `activate(): Thenable<T>` (d.ts:8293-8331).
- (measured) 92 extensions in the host (91 built-in + the one under development). `packageJSON` carries the manifest fields
  (`name`, `publisher`, `version`, `displayName`, `description`, `categories`, `contributes`, ...) with NLS already applied
  (`displayName` resolved: 0 start with `%`; 1 extension has none) plus runtime-added fields **`isBuiltin`**, `isUserBuiltin`,
  `isUnderDevelopment`, `preRelease`, `targetPlatform`, `identifier`, `extensionLocation`. `isBuiltin` is not in the d.ts: it is the
  built-in flag; the fallback is "extension path is under the app's `extensions` folder".
- `extension.activate()` of a built-in not yet active worked: `vscode.markdown-language-features` went inactive to active in 243 ms
  and returned `undefined` as its API. Exports can be anything (functions, classes), so the node reports only their type and key names.
- Extension command lists are in `packageJSON.contributes.commands` (needed by the `commands` node), settings in
  `contributes.configuration`.

### Existing code this task touches

- US-022 creates `src/agent/agentTree.ts` (entries `{ name, summary, example?, create }`), the adapter and `nodes/guidesNode.ts`.
  At the time of writing `src/agent/` does not exist yet (being implemented); this task adds only `src/agent/nodes/*`, helpers and
  ports next to them, plus three entries in `agentTree.ts`.
- Test conventions: mocha `tdd`, `out/test/**` globs in `.vscode-test.mjs` (the `fsworkspace` launch opens `test-fixtures/ws-open`,
  the `main` launch opens no folder), fakes under `src/test/helpers/`.

## Design

### Principles

1. **Reads need no confirmation, mutations do.** Lookups are properties, **index** reads (`x["key"]`) or **read-only methods**
   (`search(query, limit?)`, declared `AgentMember` with `readOnly: true`; no side effects, allowed in Restricted Mode). `execute`, `update`,
   `reset` and `activate` are plain methods (confirmed, refused in Restricted Mode) and each carries a `caution`.
2. **Ports, not `vscode` in logic.** Each node's logic depends on a small port interface; the `vscode` implementations are the only
   files importing `vscode`. Unit tests use fakes (no extension host); host tests use the real ports.
3. **Small results.** Search returns by default **25** items (`settings`, `extensions`) or **40** (`commands`), at most 100 through `limit`, each a short record, with
   `total` and a `note` telling the agent to narrow the query. Descriptions are cut to 160 characters in lists; full text only in the
   single-item view (cut at 1500).
4. **Plain JSON only.** No class instance, `undefined` or `Uri` leaves a node (`toJsonSafe`).

### Module layout (one job per module, direct imports)

| Module | Job |
|---|---|
| `src/agent/nodes/commandsNode.ts` | `commands` descriptor: `search`, `execute`, `count`, index by id. Logic over `CommandsPort`. |
| `src/agent/nodes/settingsNode.ts` | `settings` descriptor: `search`, `update`, `reset`, index by key. Logic over `SettingsPort`. |
| `src/agent/nodes/extensionsNode.ts` | `extensions` descriptor: `search`, `activate`, `count`, index by id. Logic over `ExtensionsPort`. |
| `src/agent/vscode/commandsPort.ts` | `CommandsPort` over `vscode.commands` + `extensions.all` (titles) + default keybindings file. |
| `src/agent/vscode/settingsPort.ts` | `SettingsPort` over `workspace.getConfiguration`, the settings catalog and `workspace.workspaceFolders`. |
| `src/agent/vscode/settingsCatalog.ts` | Loads the catalog: schema URI first, `package.json` + configuration tree as fallback. Pure parse functions exported for tests (`parseSettingsSchema`, `catalogFromPackageJson`). |
| `src/agent/vscode/extensionsPort.ts` | `ExtensionsPort` over `vscode.extensions`. |
| `src/agent/jsonSafe.ts` | `toJsonSafe(value, limits?)`: pure, duck-typed (`Uri`, `Position`, `Range`, `Location`), no `vscode` import. |
| `src/agent/reviveArgs.ts` | `reviveArgs(args, factory)`: turns `{ "$uri": ... }` etc. into real objects through an injected factory (the `vscode` factory lives in `vscode/commandsPort.ts`). |
| `src/agent/textSearch.ts` | `searchItems(items, query, { fields, filters })`: tokenised AND match with ranking; shared by the three nodes. |
| `src/agent/argChecks.ts` | `requireString`, `optionalEnum`, ...: throw `Error` with an example call (ai-vision error style), pure. |

`src/agent/agentTree.ts` gets three entries (`commands`, `settings`, `extensions`), each with an `example` path for the overview.

### `commands` node (kind `Commands`)

Members:

| Member | Kind | Summary |
|---|---|---|
| `search` | method, `readOnly` | `search(query: string, limit = 40)`: commands whose id, title or category contain every word (max 100). |
| `count` | property | `{ total, public, withTitle }`. |
| `execute` | method | `execute(id: string, ...args)`: run a VS Code command; `caution`: runs any command with the user's rights (can install extensions, delete files, run tasks); JSON args only (`$uri` etc.). |

Index `commands["<id>"]` returns the command record, or `undefined` ("No item") when the id is not registered:

```jsonc
{ "id": "workbench.action.splitEditor",
  "title": null,                 // only extension commands have one (see Background)
  "category": null,
  "extension": null,             // id of the contributing extension, when known
  "internal": false,             // id starts with "_"
  "keybindings": [ { "key": "ctrl+\\" } ],     // default bindings for this OS; user bindings are not visible
  "note": "No title is available from VS Code for built-in commands; the id is the description." }
```

- **Search** (`commands.search(query, limit?)`): query split on whitespace; every token must be a case-insensitive substring of
  `id + " " + title + " " + category`; tokens `ext:<id-substring>` filter by contributing extension. Ranking: exact id, id starts with
  the first token, id contains all tokens in order, title match, other. Public commands only (`getCommands(true)`); `_internal`
  ids are reachable through the index only. Result
  `{ query, total, shown, items: [{ id, title?, category?, extension?, keys? }], note? }`, **`keys` = the first default keybinding**
  (cheap, helps the agent tell the user the shortcut). An empty query throws "give a query". `limit` is a positive integer, default 40, clamped to 100.
- **Execute**: validate `id` is a non-empty string; check the id exists in `getCommands(false)`: if not, throw an Error naming the
  top 5 id matches ("Did you mean ..."), instead of VS Code's terse message. Revive args (below), `await executeCommand` raced against
  a **timeout** (`EXECUTE_TIMEOUT_MS = 30_000`, constant): on timeout return
  `{ executed: id, pending: true, note: "still running after 30 s; it may be waiting for the user (a dialog or quick pick). It was not cancelled." }`.
  Result is always an object, so `undefined` is distinguishable from `null`:
  `{ executed: id, resultType: "undefined" | "null" | "string" | ..., result?: <toJsonSafe(value)> }` (no `result` key for `undefined`).
  Errors thrown by the command propagate (the resolver reports them as the call's error with the message).
- **`toJsonSafe` rules** (`src/agent/jsonSafe.ts`, limits `{ depth: 6, items: 100, stringChars: 2000 }`, over the limit leaves a
  marker such as `"[+37 more items]"`, `"…[1204 chars total]"`, `{ "$truncated": "depth" }`):
  primitives as is (bigint, symbol to string; `NaN`/`Infinity` to string); `undefined` in arrays becomes `null`, in objects the key is
  dropped; `Uri` (duck: string `scheme`, string `fsPath`, `toString` function) -> `{ "$uri": "<uri.toString()>" }`, plus `"fsPath"` when
  the scheme is `file`; `Position` (numeric `line`, `character`) -> `{ line, character }`; `Range`/`Selection` (`start`, `end`) ->
  `{ start, end }`; `Location` (`uri`, `range`) recursion of the above; `Date` -> ISO string; `Error` -> `{ "$error": message }`;
  `Map` -> object (string keys), `Set` -> array; typed arrays and `Buffer` -> `{ "$bytes": n }`; function -> dropped in objects,
  `"[function]"` in arrays; cycles -> `"[circular]"`; any other class instance -> own enumerable props (skipping keys that start with `_`)
  with `"$type": "<constructor name>"` (so a `Disposable` shows as a type, not internals).
- **`reviveArgs` rules** (documented in the node's `$help`): only a plain object with **exactly one** key is revived:
  `{ "$uri": "file:///c%3A/x" }` -> `Uri.parse`; `{ "$file": "C:\\x\\y.txt" }` -> `Uri.file`; `{ "$position": [line, character] }`;
  `{ "$range": [startLine, startCharacter, endLine, endCharacter] }`. Applied recursively to args (so `vscode.open` options with a
  `selection` work: `args: [{ "$file": "..." }, { "selection": { "$range": [0,0,1,0] } }]`). Anything else stays as JSON. Malformed
  payload (wrong length, non-string) throws an Error with the expected form.
- `summarize()`: `{ total, public }` (one `getCommands` call, no side effect).

### `settings` node (kind `Settings`)

Members:

| Member | Kind | Summary |
|---|---|---|
| `search` | method, `readOnly` | `search(query: string, limit = 25)`: settings by key or description, core and extensions (max 100). |
| `update` | method | `update(key, value, target?, language?)`: write a setting. `caution`: persists to settings.json; some settings run programs. |
| `reset` | method | `reset(key, target?, language?)`: remove the value from one layer (back to the lower layer or default). |

Index `settings["<key>"]` (a read) returns the setting detail:

```jsonc
{ "key": "editor.tabSize", "known": true,
  "value": 4,                                   // getConfiguration().get(key): the effective value
  "effectiveFrom": "default",                   // default | user | workspace | folder
  "layers": { "default": 4, "user": 2 },        // only the layers that define a value
  "languageOverrides": { "markdown": { "workspace": 3 } },   // only present when some exist (see below)
  "definition": { "type": "number", "scope": "language-overridable", "description": "...", "enum": [...], "enumDescriptions": [...],
                  "minimum": 1, "deprecated": "...", "extension": "vscode.git" },
  "update": "settings.update(\"editor.tabSize\", <value>) writes to workspace (a folder is open); target \"user\" is also possible" }
```

- `layers` from `inspect(key)`: `defaultValue`, `globalValue` (user), `workspaceValue`, `workspaceFolderValue`.
  `effectiveFrom` = the highest defined layer (language layers excluded here).
- `languageOverrides`: built from `inspect(key)` of a `{ languageId }` scope for each id in `inspect(key).languageIds` **only that
  define a language layer** (`globalLanguageValue`, `workspaceLanguageValue`, ...). To keep it cheap and small it is computed for
  the first 30 `languageIds` and lists only languages that have a user/workspace override (`default` language values are VS Code's
  own and shown once as `languageDefaults: ["markdown", ...]`). Reading the raw block stays possible with `settings["[markdown]"]`.
- **Unknown key**: `{ key, known: false, didYouMean: [<=5 keys>], note: "Not a registered setting; VS Code refuses to write it." }`
  (not "No item": the answer carries the suggestions). A **section** (`settings["editor"]`, a prefix of >= 2 known keys):
  `{ key, section: true, total, keys: [<=50 key names], note }`. The index never throws for plain absence.
- **Search** (`settings.search(query, limit?)`): tokens AND-matched case-insensitively on `key + description` (enum values included);
  `ext:<id>` filter; ranking: exact key, key ends with the query, key contains all tokens, description. At most 25 items:
  `{ key, type, default (cut 80 chars), description (160), scope?, extension? }`, `total`, `note`, plus
  `catalog: "schema" | "package.json"` so the agent knows when core descriptions are missing (fallback).
- **`update(key, value, target?, language?)`** pipeline (all in `settingsNode.ts` over `SettingsPort`; the port wraps the three calls
  `getConfiguration`, `inspect`, `update`):
  1. `requireString(key)`; `language` (optional string) must be in `languages.getLanguages()`; `target` optional `"user" | "workspace"`.
  2. Unknown key (not in the catalog and `inspect` has no `defaultValue`): throw an Error with `didYouMean`. A key that is a section
     is refused the same way ("write a leaf setting").
  3. **Validate `value` against the definition** when the catalog has one: `type` (string, number, integer, boolean, array, object,
     null; a union `type` array accepts any member), `enum` membership, `minimum`/`maximum`. A mismatch throws an Error that states the
     expected type/enum values (VS Code itself would store `"abc"` in `editor.fontSize`). `object` settings are **replaced, not merged**
     (VS Code semantics): the `$help` says to read the current value first.
  4. **Resolve the target** (epic decision): explicit `target` wins; otherwise `workspace` when `workspaceFolders` is non-empty or a
     `workspaceFile` exists, else `user`; **a setting whose scope is application, machine or application-machine always resolves to
     `user`** (verified: VS Code refuses them in the workspace) and the result says why. An explicit `target: "workspace"` with no
     workspace open, or on such a setting, throws a clear Error (pre-checked; VS Code's own message is kept as the cause).
  5. `await config.update(key, value, ConfigurationTarget.Global | Workspace, languageId !== undefined)`, with `config` =
     `getConfiguration(undefined, languageId ? { languageId } : undefined)`. Catch VS Code's error and rethrow as
     `Could not write <key> to <target>: <VS Code message>`.
  6. Result (re-`inspect` after the write; verified it is immediate):
     `{ key, target: "workspace", targetReason: "a folder is open" | "setting scope is machine: only user settings can hold it" | "requested",
        file?: "<folder>/.vscode/settings.json" (single folder, workspace target), previous, value, effectiveValue,
        shadowedBy?: "workspace" | "folder" }` where `shadowedBy` is set when `effectiveValue` differs from `value` because a higher layer
     overrides it (writing a user value while the workspace has one). `previous` is the replaced value of that layer (or `null` and
     `previousDefined: false`).
- **`reset(key, target?, language?)`**: same steps 1, 2, 4, 5 with `undefined` as value; result
  `{ key, target, removed: <old value of the layer>, effectiveValue }`; resetting a layer with no value is a no-op that says so.
- `summarize()`: `{ catalog, total, workspaceOpen, trusted }` (reads only).
- The Restricted Mode refusal and the confirmation text come from the adapter; the confirmation shows the path and a preview of `args`
  (US-022), so `update`'s key and value are visible to the user before they allow.

### `extensions` node (kind `Extensions`)

Members: `search` (method, `readOnly`: `search(query: string, limit = 25)`, max 100), `count` (property: `{ total, builtin, user, active }`), `activate` (method:
`activate(id)`, `caution`: runs the extension's activation code). Index `extensions["<id>"]` (case-insensitive) returns the detail,
`undefined` when not installed/enabled.

- **Item** (search): `{ id, displayName, version, isActive, builtin, description (140) }`. Search tokens AND-match on id,
  displayName, description, categories; filter tokens `is:active`, `is:inactive`, `is:builtin`, `is:user`. At most 25, `total`, `note`.
  `extensions.search("is:user")` is the way to list what the user installed (no unbounded `list` member).
- **Detail**: item fields plus `name`, `publisher`, `categories`, `kind` ("ui" | "workspace"), `path` (the extension folder, fsPath),
  `repository` (string or `url`), `dependencies` (`extensionDependencies`), `pack` (`extensionPack`), `activationEvents` (first 20 +
  count), and `contributes`: **counts per contribution point** (`{ commands: 12, configuration: 30, keybindings: 2, languages: [ids]
  ... }`; `languages` and `themes` list ids up to 20). The commands themselves are one step away (`commands.search("ext:<id>")`), settings too
  (`settings.search("ext:<id>")`); this cross-reference goes in the node's `$help`.
- **`activate(id)`**: `requireString`; unknown id throws with `didYouMean`; already active: returns without calling
  `activate()` again; else awaits `ext.activate()` and returns `{ id, isActive: true, activationMs, exportsType, exportKeys (<=20) }`
  (never the exports themselves). Activation errors propagate.
- **No install/uninstall members.** Installing extensions is `commands.execute("workbench.extensions.installExtension", "publisher.name")`
  (the user confirms it like any call). The `extensions` `$help` says so, and `extensions.onDidChange` makes the new extension
  appear in the next `search`.
- `builtin` = `packageJSON.isBuiltin === true` (runtime field), fallback by path (see Background); put in one function
  `isBuiltinExtension(ext)` in the port.
- `summarize()`: the `count` object.

### `$help` and overview text

- Each node: `kind`, one-sentence `summary`, members with `signature`, `$help` (long form with 3 example paths, the index syntax
  and what is *not* available: titles for core commands, user keybindings, disabled extensions).
- Root overview lines (entries in `agentTree.ts`):
  `commands: find and run commands, e.g. commands.search("split editor")`;
  `settings: read, search and change settings, e.g. settings["editor.fontSize"]`;
  `extensions: installed extensions, e.g. extensions.search("is:user")`.
- The `$help` of each node states that `search(query, limit?)` is read-only (no confirmation) and `execute`/`update`/`reset`/`activate` are confirmed.

## Implementation plan

- [x] **Shared helpers (pure, no `vscode`)**
  - [x] `src/agent/argChecks.ts`: `requireString`, `optionalString`, `optionalEnum`; Error text in the ai-vision style with an example.
  - [x] `src/agent/textSearch.ts`: tokenise, AND match, `ext:` / `is:` filter hooks, ranking, `limit`, stable sort.
  - [x] `src/agent/jsonSafe.ts`: `toJsonSafe` per the rules above.
  - [x] `src/agent/reviveArgs.ts`: factory-injected revival of `$uri`, `$file`, `$position`, `$range`.
- [x] **Commands**
  - [x] `src/agent/vscode/commandsPort.ts`: `getCommands(filterInternal)`, `execute(id, args)`, `contributed()` (id -> `{ title, category, extension }` from
        `extensions.all[].packageJSON.contributes.commands`, `title`/`category` string or `{ value }`), `defaultKeybindings()` (read
        `vscode://defaultsettings/keybindings.json`, drop `//` lines, `JSON.parse`, group by command; `[]` on any failure).
  - [x] `src/agent/nodes/commandsNode.ts`.
- [x] **Settings**
  - [x] `src/agent/vscode/settingsCatalog.ts`: `parseSettingsSchema(json)` (skip `[lang]` keys, one-level `$ref` through `$defs`, scope number to name,
        `source.id`, description from `description ?? markdownDescription` with `` `#key#` `` markers turned into `key`), `catalogFromPackageJson(exts, configObject)`,
        `loadCatalog()` (schema URI, then fallback; no cache, 21 ms measured).
  - [x] `src/agent/vscode/settingsPort.ts`: `inspect`, `get`, `update`, `languages`, `workspaceInfo()` (`{ folders, workspaceFile, trusted }`).
  - [x] `src/agent/nodes/settingsNode.ts` (detail, section, unknown, search, update, reset, validation, target resolution).
- [x] **Extensions**
  - [x] `src/agent/vscode/extensionsPort.ts`: snapshot to plain records (`id`, `displayName`, `version`, `isActive`, `builtin`, `description`, `categories`, `contributes` counts, ...),
        `activate(id)`, `exportsInfo`.
  - [x] `src/agent/nodes/extensionsNode.ts`.
- [x] **Wire** `src/agent/agentTree.ts`: three entries (name, summary, example, `create`), nothing else; `src/extension.ts` passes the real ports through the existing tree deps
      (check US-022's final `createAgentTree(deps)` signature; if it takes a bag of deps, add `ports`).
- [x] **Tests** (mocha `tdd`; unit tests are pure TS in `src/test/agent/`; host tests in the extension host)
  - [x] `src/test/agent/jsonSafe.test.ts`: every rule (Uri/Position/Range/Location duck objects, cycles, Map/Set/Date/Error, class instance, limits and markers, `undefined`).
  - [x] `src/test/agent/reviveArgs.test.ts`: each form, nested, malformed, multi-key object left alone.
  - [x] `src/test/agent/textSearch.test.ts`: AND tokens, ranking order, filters, limit (default, clamp to 100, non-integer rejected) and `total`.
  - [x] `src/test/agent/commandsNode.test.ts` (fake port): search by id/title/category/`ext:`, no internal ids, index detail with and without title, `commands["nope"]` is "No item",
        `execute`: result shapes (`undefined`, `null`, object, Uri), unknown id throws with suggestions, command error propagates, **timeout** (fake never-resolving command with
        a tiny injected timeout) returns `pending`, args revived before the call; `count`.
  - [x] `src/test/agent/settingsCatalog.test.ts`: `parseSettingsSchema` on a trimmed fixture (the shapes measured: `$ref` into `$defs`, enum with descriptions, markdown description,
        numeric scope, `source`), `catalogFromPackageJson` fallback (array and object `configuration`, NLS-free), corrupt schema falls back.
  - [x] `src/test/agent/settingsNode.test.ts` (fake port with layered values): detail layers and `effectiveFrom`, language overrides, unknown key + `didYouMean`, section, search ranking and cap,
        `update` target matrix (explicit user/workspace; folder open -> workspace; no folder -> user; machine scope -> user with reason; explicit workspace without folder -> Error),
        validation errors (type, enum, minimum), VS Code error rethrown with context, `shadowedBy`, language path passes `overrideInLanguage = true`, `reset` incl. no-op.
  - [x] `src/test/agent/extensionsNode.test.ts` (fake port): search with `is:` filters and cap, detail with contribution counts, case-insensitive id, `activate` (already active, unknown id, exports reduced to keys), `count`.
  - [x] Tree-level checks in `src/test/agent/agentTree.test.ts` (extend US-022's; **depends on the US-022 follow-up**, `AgentMember` and target-aware classification): the three members exist with summaries; each node's `$help` is non-empty and mentions its index form; resolving
        `commands.search("x")`, `settings.search("x", 5)`, `extensions.search("x")` (with `args`), `settings["a.b"]` through the adapter with fakes classifies as `read` (no confirmation, also with fake `isTrusted() === false`); `commands.execute`, `settings.update`, `settings.reset`, `extensions.activate` with `args` classify as `method` and are refused in Restricted Mode; every `readOnly` member of the three nodes is a method named `search`.
  - [x] **Extension-host tests** (real ports; none go through `lm.invokeTool`, because a mutating call there opens a modal; mutating members are called on the node directly):
        `src/test/agent/commandsNode.integration.test.ts`: `commands.search("persephoneBoards")` finds the extension's own commands **with titles** (from its `package.json`);
        `commands["workbench.action.splitEditor"]` has keybindings (default file readable) and no title; `execute` of a command the test registers (`registerCommand` returning an object with a
        Uri) round-trips JSON-safe; `execute` of an unknown id lists suggestions.
        `src/test/agent/settingsNode.integration.test.ts`: `settings["editor.fontSize"]` is known with `definition.type === "number"` (proves the catalog URI) and `source`-less core entry;
        `settings.search("font size")` includes it; unknown key; `update` of `persephoneBoards.boardFolders` (machine scope, contributed by this extension) in the `main` launch lands in
        **user** (reason says machine) and `reset` restores it (teardown always resets); `update('editor.fontSize', 'abc')` is rejected by validation.
        A case in the `fsworkspace` launch (folder open): `update` of `persephoneBoards.editorAssociations` (window scope) with no target goes to **workspace** and reports
        `.vscode/settings.json`; teardown resets it and removes the created file if it did not exist before (it must not leave `test-fixtures/ws-open/.vscode` behind).
        `src/test/agent/extensionsNode.integration.test.ts`: `extensions["andriy-viyatyk.persephone-boards"]` (id from our `package.json`) is active, `search("persephone")` finds it,
        `activate` of an already-active extension is a no-op result.
  - [x] Existing suites still pass.
- [ ] **Verify (main session, isolated test instance):** `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test`. In the dev instance, drive the adapter by a script:
      `commands.search("split")`, `commands.execute` of `workbench.action.splitEditor` (real split appears), `settings.update("editor.fontSize", 15)` then `settings["editor.fontSize"]`,
      and `settings.reset`, `extensions.search("is:user")`; confirm no extension-host errors and that no read triggered a side effect.
- [ ] **Docs:** the node `$help` texts are the documentation; the README "Agent control" section is US-026. Update the dashboard line and the epic table when status changes.

## Decisions (reviewer, 2026-11-27)

1. **Searches are read-only methods, not index reads.** `commands.search(query, limit?)`, `settings.search(query, limit?)`,
   `extensions.search(query, limit?)` are methods declared with `AgentMember` (`readOnly: true`, from `src/agent/agentMember.ts`, created by
   the US-022 follow-up "target-aware classification"): no confirmation, allowed in Restricted Mode, and they must have no side effects. The
   index-by-id reads stay (`commands["id"]`, `settings["key"]`, `extensions["id"]`). This task depends on that follow-up for the adapter
   tests; the nodes only declare the flag.
2. **Use the internal URIs** `vscode://schemas/settings/default` and `vscode://defaultsettings/keybindings.json` (undocumented workbench
   internals, verified in 1.101.0) **with the documented fallback** (`package.json` metadata plus the configuration tree for settings; no
   `keys` for keybindings). The result keeps its `catalog` field (`"schema"` or `"package.json"`). Covered by the fallback unit tests and an
   extension-host test that the real catalog loads (`definition.type` of `editor.fontSize`).
3. **No folder-level settings targets now:** `target` is `"user" | "workspace"` only (`ConfigurationTarget.WorkspaceFolder` needs a
   resource-scoped configuration and folder selection; fails for non-resource settings, measured).

## Concerns / Open questions

(Decided items moved to "Decisions" above; numbering below is kept for the references in this document.)

1. *(decided: Decisions 2)*
2. *(decided: Decisions 1)*
3. **`execute` hang and timeout value.** 30 s is a guess; the command is not cancelled after the timeout (no API). The agent is told. A
   shorter default with a per-call `timeoutMs` argument was considered; not added (ai-vision `ICallRequest` has no such field exposed by US-022).
4. **User keybindings** are not exposed by any API; reading `<user data>/User/keybindings.json` via `globalStorageUri` path arithmetic would
   disclose them (and mixes profiles). Left out: `keybindings` shows defaults only; the `note` says so. A user who rebinds a key gets a
   possibly wrong shortcut in the answer.
5. *(decided: Decisions 3)*
6. **Settings default target vs "restricted"/dangerous settings.** A workspace write goes into `.vscode/settings.json`, which is a file
   committed with the project and can contain settings that run programs (`terminal.integrated.*`, `*.path`). The confirmation shows key and
   value; there is no allow-list (epic decision). The `caution` text says it. OK as designed; flag if the user wants a deny-list of
   executable-path settings.
7. **`isBuiltin` is an undocumented `packageJSON` runtime field**; fallback by path. Low risk, one function.
8. **No caching of the catalog** (21 ms measured on a 709 KB schema). If a node is read in a loop by an agent, each read re-parses. Revisit with a
   short TTL only if a measured problem appears.
9. **Disabled extensions are invisible** (`extensions.all` is the enabled set, inferred from the `onDidChange` doc and not tested). The `$help` says so.
10. **Titles for built-in commands are impossible** from the API (measured: 0 of 753 `workbench.action.*`); search by id words
    (`split editor` matches `workbench.action.splitEditor` through camel-case word splitting: the matcher also tests the id with camelCase
    boundaries and dots turned into spaces) is the mitigation. Do verify at implementation that this matcher finds `splitEditor` for
    "split editor" and "splitEditor".

## Acceptance criteria

- [ ] `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test` pass; no extension-host errors.
- [ ] `commands`, `settings`, `extensions` appear in the root overview with example paths; each node has a non-empty `$help`, `summary`, and members with signatures and cautions on
      `execute`, `update`, `reset`, `activate`.
- [ ] `search` (all three nodes, `readOnly: true`), index reads and `count` classify as `read` through the adapter (no confirmation, work in Restricted Mode); `execute`, `update`, `reset`, `activate` classify as `method` and are refused in
      Restricted Mode (adapter test with fake trust).
- [ ] `commands.search("split editor")` finds `workbench.action.splitEditor` with its default keybinding; extension commands show their title; results are capped at 40 with `total`.
- [ ] `commands.execute` returns `{ executed, resultType, result? }` JSON-safe for undefined, objects and Uri; unknown id gives suggestions; a never-resolving command returns `pending` after the timeout.
- [ ] `settings["editor.fontSize"]` returns the effective value, layers and definition (type, description) from the real catalog; unknown keys return suggestions; sections list keys.
- [ ] `settings.update`: default target per the epic (workspace with a folder, else user), machine-scoped settings go to user with the reason reported, type/enum mismatches are rejected,
      language overrides write under `[lang]`, `reset` removes the value; the result always names the target and reports `shadowedBy` when relevant.
- [ ] `extensions.search(...)`, `extensions[id]` (case-insensitive), `extensions.activate(id)` work; no install/uninstall members; the `$help` points to the command for installing.
- [ ] Unit tests (fakes) for helpers and the three nodes and extension-host tests for the real ports exist; none of them calls a mutating member through `lm.invokeTool`; settings tests restore
      user/workspace settings and leave no stray `.vscode` folder in the fixtures.
- [ ] Dashboard and epic task table current; no regressions in existing suites.

## Files to modify or create

- Modify: `src/agent/agentTree.ts` (three entries), `src/extension.ts` only if the tree deps need the real ports (see plan), `doc/active-work.md`, this document's status.
- Create: `src/agent/{argChecks,textSearch,jsonSafe,reviveArgs}.ts`, `src/agent/nodes/{commandsNode,settingsNode,extensionsNode}.ts`,
  `src/agent/vscode/{commandsPort,settingsPort,settingsCatalog,extensionsPort}.ts`, `src/test/agent/*.test.ts` (unit and `*.integration.test.ts`).

## Related

- Epic: [EPIC-005](../../epics/EPIC-005.md); previous task [US-022](../US-022-chat-tool-skeleton/README.md); next: US-024 (`editors`, `tabs`, `workspace`) reuses
  `jsonSafe.ts`, `textSearch.ts` and `argChecks.ts`.
- ai-vision: `C:\projects\ai-vision\src\core\{types,resolver,path-parser,result-shaper}.ts`; Persephone style reference:
  `C:\projects\persephone\src\renderer\scripting\ai-vision\namespaces\tools.ts` (`search`, `execute`, `caution`, member tables).
