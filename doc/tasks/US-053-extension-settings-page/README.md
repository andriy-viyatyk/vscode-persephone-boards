---
id: US-053
kind: task
title: Extension settings page and gear button
status: done
epic: EPIC-009
priority: medium
dependsOn: [US-051]
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [settings, mcp, webview]
---

# US-053: Extension settings page and gear button

## Goal

A gear ("Settings") button in the header of the **Boards** tree view, next to **Refresh**, opens a custom
**Persephone Boards Settings** editor tab. The page is the one place to turn the MCP server on or off, see whether it
runs and whether Claude Code knows it, connect an agent, and manage the board folders and the board default-editor
associations. It updates live. It also links to VS Code's own Settings UI filtered to this extension.

Decision (user, 2026-11-29): a custom page, not VS Code's Settings UI alone.

## Background

Verified in the source:

- **Refresh** is contributed in `package.json`: command `persephoneBoards.refresh` (`title` "Refresh", `category`
  "Persephone Boards", `icon` `$(refresh)`) and a `contributes.menus["view/title"]` entry
  `{ command, when: "view == persephoneBoards.boards", group: "navigation" }`. No `commandPalette` entry hides it.
  Other commands in the palette use `category: "Persephone Boards"`.
- **Board Settings page** (the model): `src/settingsPage/` = `pageProtocol.ts` (pure message types plus
  `parsePageCommand` / `parseHostMessage`, shared with the webview program), `pageModel.ts` (pure state builder),
  `pageHtml.ts` (static shell, `buildCsp` = `default-src 'none'; style-src <cspSource> 'nonce-N'; script-src 'nonce-N'`,
  `newNonce`, an inline `STYLE` constant using only `--vscode-*`; `STYLE` is not exported), `settingsPageController.ts`
  (panel lifecycle, validates every page message, re-renders with a per-panel `generation` counter, `ports` injected,
  `vscode` types only), `settingsPagePorts.ts` (the only real `vscode.window.createWebviewPanel`, view type
  `persephoneBoards.settings`, `localResourceRoots: dist/webview`, script `dist/webview/settingsPage.js`),
  `settingsPageCommands.ts` (command registration). The webview script is `src/webview/settingsPage.ts`, bundled by a
  separate `esbuild.js` entry (`src/webview/settingsPage.ts` to `dist/webview/settingsPage.js`, iife, browser). Tests:
  `src/test/settingsPage/` (`pageProtocol`, `pageModel`, `pageHtml`, `settingsPageController` with fake ports, and
  `packageSettingsPage.test.ts` as a `package.json` drift guard). The page renders only with `textContent`.
- **MCP** (`src/mcp/`): `mcpServerController.ts` exports `MCP_ENABLED_SETTING` and `registerMcpServer(deps)`, which
  returns only a `vscode.Disposable`. Internally it keeps `running: { server, entry, reset } | undefined`
  (`entry` = `WindowEntry { port, token, pid, workspaceFolders, vscodeVersion }`), starts and stops on
  `onDidChangeConfiguration(MCP_ENABLED_SETTING)`, rewrites `workspaceFolders` on `onDidChangeWorkspaceFolders`, and
  installs the bridge on start. It exposes no status and no event. The token lives only in `entry` and the registry
  file.
- **Bridge path**: `bridgeInstallPath()` in `src/mcp/bridgeInstaller.ts`
  (`<persephoneHomeDir>/bin/persephone-vscode-mcp.js`).
- **Setup flow** (US-051): `src/mcp/setup/setupMcpFlow.ts` `runSetupMcp(ports)`: remote check, enable the setting if off,
  `installBridge`, `detectRuntime`, then `ports.pick` of four ids `claudeTerminal | claudeCopy | codexCopy | jsonCopy`,
  then the action. `mcpSetupSnippets.ts` has `claudeCodeCommand`, `codexToml`, `mcpJson`, `MCP_SERVER_NAME`
  (`persephone-vscode`) and `UnsafePathError` (a path with a quote, backtick or `$` cannot be quoted for the shell).
  `setupMcpCommand.ts` builds the real ports inside `registerSetupMcpCommand` (terminal "Persephone MCP setup",
  clipboard, `execFile` for the node probe).
- **Settings** in `package.json`: `persephoneBoards.boardFolders` (array of strings, scope `machine`; entries may use `~` /
  `${userHome}`, which `expandUserPath` in `src/board/boardSources.ts` expands), `persephoneBoards.editorAssociations`
  (object mask to board id, scope `window`), `persephoneBoards.mcp.enabled` (boolean, scope `application`).
  `setupMcpCommand.ts` writes the MCP setting with `vscode.ConfigurationTarget.Global`.
- **Associations**: `src/associations/editorAssociationsSettings.ts` already holds the rules: `ownedAssociations(store)`
  (`{ mask, boardId, target: 'user' | 'workspace' }[]`), `removeAssociation(store, { mask, target })` (removes our
  mapping, and the `workbench.editorAssociations` entry only when it names our view type),
  `createVsCodeAssociationStore()`. `associationCommands.ts` `stopUsingAsDefaultEditor` is the Quick Pick version.
  `extension.ts` already creates one `associationStore`.
- **Claude Code registration**: checked locally (key names only): `~/.claude.json` exists and has a top-level
  `mcpServers` object whose keys are the user-scope servers (here `persephone`, `mneme`, `persephone-vscode`). The file
  is large and holds unrelated data (account info, per-project state), so the reader must take only key names.
  Project-scope servers live in each project's `.mcp.json` (and under `projects[<path>].mcpServers` in the same file);
  this task checks the user scope only (what "Add to Claude Code (user scope)" writes).
- `extension.ts` calls `registerMcpServer(...)` and `registerSetupMcpCommand(...)` inside one
  `context.subscriptions.push(...)` and creates `SettingsPageController` from `createVsCodeSettingsPagePorts`.
- VS Code API (present in `node_modules/@types/vscode/index.d.ts`): `window.createWebviewPanel`, `window.showOpenDialog`
  (`canSelectFolders`), `workspace.getConfiguration().inspect/update`, `ConfigurationTarget.Global`, `env.clipboard`,
  `env.remoteName`, `Event<T>` / `EventEmitter<T>`. Filtered settings are opened with the command
  `workbench.action.openSettings` and a query string (the welcome view in `package.json` already runs it with a setting id).

## Implementation plan

### 1. Command and menu (`package.json`)

- [x] Add command `persephoneBoards.openExtensionSettings`, `title` "Settings", `category` "Persephone Boards",
  `icon` `$(gear)`. No `commandPalette` hide entry, so it shows as "Persephone Boards: Settings".
- [x] Add a `view/title` entry `{ command, when: "view == persephoneBoards.boards", group: "navigation@2" }` and change
  Refresh's group to `navigation@1` so the order is Refresh, then Settings (an un-numbered group has no defined order
  against a numbered one).
- [x] Extend `src/test/settingsPage/packageSettingsPage.test.ts` (or add `src/test/extensionSettings/packageExtensionSettings.test.ts`):
  the command is contributed with a gear icon and category, sits in `view/title` for the boards view after Refresh, and
  is not hidden in the palette.

### 2. Read-only status for the MCP controller (`src/mcp/`)

Keep `mcpServerController.ts` to its one job (own the server). It publishes facts; it does not know about pages.

- [x] New pure module `src/mcp/mcpStatus.ts`: `McpServerStatus = { state: 'stopped' | 'starting' | 'running' | 'error';
  port?: number; workspaceFolders: string[]; error?: string }` (deliberately **no token**), and a small
  `McpStatusStore { get(); set(next); onDidChange }` (listener list, no `vscode` import, fires only when the value
  changes) plus `statusFromEntry(entry)` that picks `port` and `workspaceFolders` only.
- [x] `mcpServerController.ts`: `registerMcpServer` returns `McpServerHandle extends vscode.Disposable { status():
  McpServerStatus; readonly onDidChangeStatus: vscode.Event<void> }`. Update the store in `start` (starting, then running),
  on registry-write failure (error with the reason), in `stop`, in `rewriteFolders` and in `dispose`.
- [x] `extension.ts`: keep the returned handle and pass it to the page (step 5).
- [x] Test `src/test/mcp/mcpStatus.test.ts`: change events only on a real change; `statusFromEntry` of a full
  `WindowEntry` has no `token` key.

### 3. Claude Code registration check (`src/mcp/setup/`)

- [x] New `src/mcp/setup/claudeRegistration.ts` (no `vscode` import): `readClaudeCodeRegistration(options?: { configPath?:
  string; maxBytes?: number })` returns `{ state: 'registered' | 'notRegistered' | 'unknown'; reason?: string }`. It reads
  `path.join(os.homedir(), '.claude.json')` (honouring `CLAUDE_CONFIG_DIR` if set: `<dir>/.claude.json`) with
  `fs.promises.readFile`, `JSON.parse`, and looks only at `Object.keys(parsed.mcpServers ?? {})` for `MCP_SERVER_NAME`.
  A missing file gives `notRegistered`; unreadable, invalid JSON, a file over the size cap (default 20 MB) or a
  non-object `mcpServers` gives `unknown` with a short reason. Nothing else from the file leaves the function and no value
  of any entry is put into the result.
- [x] Test `src/test/mcp/setup/claudeRegistration.test.ts` with temp files: registered, other servers only, no
  `mcpServers`, missing file, invalid JSON, oversize; assert the result holds no other key names or values.

### 4. Reuse the setup flow for the page buttons (`src/mcp/setup/`)

The page needs the four actions without the Quick Pick.

- [x] `setupMcpFlow.ts`: split `runSetupMcp` into `prepareSetup(ports, { enable })` (remote check, optional enable, bridge
  install, runtime detection, snippets; returns `{ input, claudeCommand, description }` or a refusal) and
  `performSetupChoice(ports, prepared, id)` (the existing switch). `runSetupMcp` becomes prepare, `ports.pick`, perform,
  so the command behaves exactly as before.
- [x] `setupMcpCommand.ts`: extract the port object into an exported `createVsCodeSetupPorts(deps)` so the page reuses it;
  `registerSetupMcpCommand` keeps registering the command with it.
- [x] Page buttons: "Set up for Claude Code" = `claudeTerminal` (same terminal command and follow-up message) with
  `enable: true` (as the command does today); "Copy Claude Code command" = `claudeCopy`, "Copy Codex config" =
  `codexCopy`, "Copy JSON" = `jsonCopy` with `enable: false` (copying a config must not silently turn on a server the
  user switched off; the info message says the server is off when it is).
- [x] Update `src/test/mcp/setup/setupMcpFlow.test.ts` for the split and add cases for `enable: false`.

### 5. Settings page modules (`src/extensionSettings/`, new folder, one job per file)

- [x] `pageProtocol.ts` (pure, shared with the webview program): `PageCommand` = `ready | setMcpEnabled { enabled } |
  setupClaudeCode | copyClaudeCommand | copyCodexConfig | copyJson | recheckClaude | addBoardFolder |
  removeBoardFolder { value } | removeAssociation { mask, target } | openVsCodeSettings`; `HostMessage` = `state {
  state } | pageError { message }`; `parsePageCommand` / `parseHostMessage` in the style of
  `src/settingsPage/pageProtocol.ts` (typed validation, bounded strings, unknown `type` rejected, `target` only
  `'user' | 'workspace'`).
- [x] `pageModel.ts` (pure): `buildExtensionSettingsState({ mcpEnabled, status, bridge: { path, installed }, claude,
  remote, folders, associations, boardNameOf })` into the `state` the page renders: MCP section (toggle value, status
  text "Running on 127.0.0.1:<port>" / "Stopped" / "Starting" / error text, workspace folders, bridge path and installed
  flag, Claude state text, setup disabled with an explanation in a remote window), folder list, association list
  (`mask`, `boardId`, board name or "unknown board", `target` label "User" or "Workspace").
- [x] `pageHtml.ts` (shared CSS/CSP moved to `src/pageShell/pageShell.ts`, imported by both pages): static shell for the new page. Export `buildCsp`, `newNonce` and the `STYLE` constant from
  `src/settingsPage/pageHtml.ts` (or move them to a tiny `src/pageShell/` module imported by both) rather than copying the
  CSS; the new shell adds only its own markup. Same nonce CSP, no inline style attributes, `--vscode-*` only.
- [x] `extensionSettingsController.ts` (`vscode` types only): a single panel (`open()` creates it or reveals the existing
  one), validates every message with `parsePageCommand`, runs the action through injected ports, re-renders with the
  `generation` pattern of `SettingsPageController`, posts a generic `pageError` on failure and logs the detail.
  Re-render triggers: `McpServerHandle.onDidChangeStatus`, configuration changes (injected event filtered to
  `persephoneBoards.mcp.enabled`, `.boardFolders`, `.editorAssociations`), `registry.onDidChange` (board names), and the
  panel becoming visible (re-reads the Claude registration, which has no watcher). A **Recheck** button re-reads it too,
  and a successful "Set up for Claude Code" re-checks after a short delay (the terminal command runs asynchronously).
- [x] `extensionSettingsPorts.ts`: the real VS Code side (the one place with `createWebviewPanel`, view type
  `persephoneBoards.extensionSettings`, title "Persephone Boards Settings", `localResourceRoots: dist/webview`, script
  `dist/webview/extensionSettingsPage.js`, `retainContextWhenHidden: false`; the script re-posts `ready` on each show),
  plus: read/update `persephoneBoards.mcp.enabled` (`ConfigurationTarget.Global`, scope `application`), read and write
  `boardFolders` with `ConfigurationTarget.Global` (scope `machine`; never the workspace), folder picker
  (`showOpenDialog`, folders only, `file:` scheme only, returns `fsPath`), `executeCommand`, clipboard, remote name.
- [x] `boardFoldersSettings.ts` (pure list logic): `addBoardFolder(list, absolutePath)` (trim, absolute only, no
  duplicates compared after `expandUserPath` from `src/board/boardSources.ts`; do not reimplement `~` handling) and
  `removeBoardFolder(list, value)` (exact match of the stored entry). When the list becomes empty the write is
  `undefined`, so the setting returns to its default.
- [x] Associations: the controller calls the existing `ownedAssociations(store)` and `removeAssociation(store, ...)` from
  `src/associations/editorAssociationsSettings.ts` with the shared `createVsCodeAssociationStore()` instance from
  `extension.ts`. No new mask or merge rules. Both user and workspace entries are listed with their target.
- [x] `extensionSettingsCommands.ts`: registers `persephoneBoards.openExtensionSettings` (open or reveal), and the
  "Open in VS Code Settings" action `executeCommand('workbench.action.openSettings', '@ext:<publisher>.<name>')`. The id
  comes from `context.extension.id` (`andriy-viyatyk.persephone-boards`, built by VS Code from `publisher` and `name` in
  `package.json`), not hardcoded.
- [x] `src/extension.ts`: wiring only (construct the controller with ports, store, registry and the MCP handle, register
  the command, push to subscriptions).

### 6. Webview script and bundle

- [x] `src/webview/extensionSettingsPage.ts` (DOM only): validates host messages with `parseHostMessage`, writes with
  `textContent`, posts `ready` on load and on `visibilitychange`. Sections: **MCP server** (checkbox bound to
  `setMcpEnabled`, status line, workspace folders, bridge path and installed, Claude Code registered / not found /
  unknown plus Recheck, four buttons, a short paragraph: what the server does, that it listens on localhost with a
  token, and that non-read calls are confirmed in VS Code), **Board folders** (list with Remove, Add folder),
  **Editor associations** (list with board name, mask, scope, Remove), and an **Open in VS Code Settings** link.
  Accessible headings (`tabindex="-1"` like the Board Settings page) and labelled controls.
- [x] `esbuild.js`: add the entry `src/webview/extensionSettingsPage.ts` to `dist/webview/extensionSettingsPage.js`
  (iife, browser, es2022), as for the existing `settingsPage` entry. Check `src/webview/tsconfig.json` includes the file.

### 7. Tests (`src/test/extensionSettings/`)

- [x] `pageProtocol.test.ts`: valid commands pass; wrong types, unknown `type`, bad `target`, oversize strings are rejected;
  `parseHostMessage` rejects a malformed state.
- [x] `pageModel.test.ts`: MCP status text per state; no token in the state; remote window disables setup; bridge
  installed or not; unknown board name; empty lists.
- [x] `pageHtml.test.ts`: CSP string (nonce, no `unsafe-inline`), only `--vscode-*` colours (no hex or `rgb(`; same check as
  `src/test/settingsPage/pageHtml.test.ts`), no inline `style=`.
- [x] `extensionSettingsController.test.ts` with fake ports: one panel only (second `open` reveals); `ready` renders;
  toggle writes the setting with the Global target; a status event re-renders; a stale render is dropped; an invalid
  message is ignored and logged; add folder writes the setting (cancelled picker writes nothing); remove folder; remove
  association calls the shared store; each of the four setup buttons calls the matching action; failures post `pageError`.
- [x] `boardFoldersSettings.test.ts`: add (`~` and `${userHome}` duplicates, relative path refused, trim), remove, empty
  list to `undefined`.
- [x] Manifest test from step 1.
- [x] `npm run typecheck`, `npm run lint`, `npm test`.

### 8. Docs and dashboard

- [x] README: a short "Settings page" paragraph (gear in the Boards view, "Persephone Boards: Settings").
- [x] Dashboard entry and epic table row exist (added with this document); update `status` on implementation.

## Concerns / Open questions

1. **Claude Code registration is a heuristic.** The check reads `~/.claude.json` `mcpServers` keys (user scope) only. A
   server added at project scope (`.mcp.json`) or by a plugin is not seen, and the file format is Claude Code's, not a
   documented API (verified only for the current install). The page says "Not found in your Claude Code user settings"
   rather than "not installed", and `unknown` is a first-class state. Also scan the workspace folders' `.mcp.json` for the
   key? Proposal: no.
2. **Not live.** `~/.claude.json` has no change event here, and Claude Code rewrites it often, so no watcher. The check runs
   on open, on panel show, after setup and on Recheck.
3. **Secrets.** The status type, page state and protocol never carry the token; tests assert it. The page does show the
   bridge path and workspace folder paths (local paths of the user's own window).
4. **Copy buttons and the toggle.** Copying a config with the server off yields a config that cannot connect. The page
   shows a note beside the buttons when the server is off; only "Set up for Claude Code" turns it on (as the command does).
   Confirm this split.
5. **Several windows.** The setting is application-scoped, the status is per window (this window's server and folders).
   The page says "This window"; the toggle affects every window.
6. **Remote windows.** Setup refuses in remote windows (existing rule). The MCP section explains this and disables the
   setup and copy buttons; the toggle stays.
7. **`boardFolders` has scope `machine`.** Writes go to `ConfigurationTarget.Global`; in a remote window VS Code stores it
   on the remote machine, which is the setting's meaning. Entries that do not resolve to a folder are listed as they are.
8. **Single panel, no serializer.** Like the Board Settings page, no `WebviewPanelSerializer` is registered, so the tab does
   not restore after a reload (reopen with the gear). Acceptable; confirm.
9. **Shared CSS.** Exporting `STYLE`, `buildCsp` and `newNonce` from `src/settingsPage/pageHtml.ts` couples the two pages; a
   tiny `src/pageShell/` module avoids that and is preferred if the move stays mechanical.
10. **`navigation@1` / `navigation@2`.** Editing Refresh's group is a one-line change covered by the manifest test.
11. **Activation.** `onStartupFinished` already activates the extension, so no new activation event is needed.

## Acceptance criteria

- The Boards view header shows Refresh and a gear; the gear and "Persephone Boards: Settings" (palette) open one
  "Persephone Boards Settings" tab, and a second invocation reveals it.
- The MCP toggle flips `persephoneBoards.mcp.enabled` in user settings, the server starts or stops, and the status
  (stopped / running on `127.0.0.1:<port>` / error, workspace folders) follows without reopening. The token appears
  nowhere on the page, in messages or in logs.
- The page shows the bridge path and whether it is installed, and whether `persephone-vscode` is registered for Claude Code
  (registered / not found / unknown; a missing `~/.claude.json` is "not found", never an error; no other entry or value is
  displayed).
- "Set up for Claude Code" runs the same terminal command as the setup command; the three copy buttons put the same texts
  as the setup command on the clipboard.
- Board folders can be added (folder picker) and removed; `persephoneBoards.boardFolders` changes in user settings and the
  Boards tree refreshes. Editor associations list board and mask with their scope and can be removed through the existing
  association logic (the `workbench.editorAssociations` entry goes too). Editing the settings by hand updates the open page.
- "Open in VS Code Settings" opens the Settings UI filtered with `@ext:andriy-viyatyk.persephone-boards`.
- Only `--vscode-*` colours; strict nonce CSP; every page message validated; `src/extension.ts` only wires.
- `npm run typecheck`, `npm run lint` and `npm test` pass, including the new tests above.
