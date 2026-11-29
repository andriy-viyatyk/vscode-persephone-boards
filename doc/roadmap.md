# Roadmap — Persephone Boards for VS Code

**Status:** Idea / pre-planning
**Created:** 2026-11-27

## Vision

Bring two Persephone ideas into VS Code as **one extension**:

1. **Boards** — small HTML/JS apps that live in VS Code: listed in a Boards panel, opened as editor
   tabs or sidebar views, and bound to file types so a board becomes the default editor for, say,
   `*.drawio` or `*.jsonl`. The target is boards an agent can write quickly: file viewers, report
   boards, dev-tool boards that run js/py/ps1 scripts or shell commands through the host. The folder
   and `board-manifest.json` shape is borrowed from
   [persephone-boards](https://github.com/andriy-viyatyk/persephone-boards). A board built here must
   also run in Persephone unchanged (decided 2026-11-28, see "Relation to Persephone boards").
2. **Agent control** — one `call` tool, served as a VS Code chat tool and as the `persephone-vscode` MCP server, built on
   the [ai-vision](https://github.com/andriy-viyatyk/ai-vision) object model (same engine as
   Persephone's `call`). Through it an agent can do what VS Code lets an extension do: run commands,
   change settings, open and arrange editors, use terminals, read diagnostics — and create, open,
   inspect and debug boards. Pixel screenshots come from an optional CDP-attached test instance.

The two halves are deliberately one extension: the agent loop that matters most is "agent builds a
board, opens it, sees it, fixes it", and that needs the board host and the `call` tree to share state.

## Background — what exists today (researched 2026-11-27)

- **VS Code has no built-in MCP server that exposes the editor.** VS Code (with Copilot agent mode)
  is an MCP *client*.
- **Community "control VS Code over MCP" extensions** exist — e.g.
  [rosenkolev/mcp-vscode](https://github.com/rosenkolev/mcp-vscode),
  [singlebarrellabs/vscode-mcp-server](https://github.com/singlebarrellabs/vscode-mcp-server),
  [juehang/vscode-mcp-server](https://github.com/juehang/vscode-mcp-server),
  Microsoft's [DebugMCP](https://github.com/microsoft/DebugMCP). All expose a flat list of fixed
  tools; none has a discoverable object model, and none hosts boards.
- **UI-automation MCP servers** (Playwright/WebDriver based, e.g. `vscode-automation-mcp`) launch an
  isolated VS Code to screenshot and click. They are test harnesses, not an agent surface over the
  user's editor.
- Nothing found combines a board registry + file-type binding + agent debug channel.

## Platform facts that shape the design

| Need | VS Code mechanism | Constraint |
|---|---|---|
| Boards list | `TreeView` (own Activity Bar container) | — |
| Board as a tab | `WebviewPanel` | No Node in the webview; strict CSP; local files only via `asWebviewUri` |
| Board as a sidebar/panel widget | `WebviewView` | Same as above |
| Board as a file editor | Two custom editors (`customEditors` contribution): `persephoneBoards.editor` (`CustomTextEditorProvider`, content-host boards) and `persephoneBoards.binaryEditor` (`CustomReadonlyEditorProvider`, simple boards, binary files; routed by `editorKind`) | File patterns are **static** in `package.json` |
| Runtime file-type binding | Declare the editors (`boards.editor`, and `persephoneBoards.binaryEditor` for simple boards) with `filenamePattern: "*"`, `priority: "option"`; then write `workbench.editorAssociations: { "*.foo": "boards.editor" }` via the settings API | Makes the board the default without rebuilding the extension; the provider picks the board that owns `*.foo` |
| Board bridge | `postMessage` RPC webview ⇄ extension host, exposed to the page as `window.persephone` | All privileged work (fs, process, network) runs in the host, gated by manifest permissions |
| Agent endpoint (VS Code chat) | Language model tool: `languageModelTools` + `vscode.lm.registerTool` | The extension asks nothing per call (US-068); any approval VS Code or the chat client adds for extension tools is theirs; VS Code chat needs Copilot |
| VS Code surface | `commands.getCommands/executeCommand`, `workspace.getConfiguration().update`, `window.tabGroups`, terminals, tasks, debug, `languages.getDiagnostics`, extensions | **No access to the workbench DOM** — an extension cannot read, click or screenshot VS Code's own UI |
| Board DOM/console/input | Own debug channel injected by the board bootstrap (we own the webview HTML) | Covers inspect / click / type / pressKey / select / check / eval / errors / reload (the actions subset Persephone browser automation, US-071), no CDP |
| Pixel screenshots | CDP on a VS Code started with `--remote-debugging-port` | See "Isolated test instance" |

### Isolated test instance (the vision workaround)

`code --remote-debugging-port=N` is ignored when VS Code is already running (single instance: the
CLI forwards to the running process). So the agent launches a **separate instance**, with the user's
approval:

```
code --user-data-dir <scratch>/profile --extensions-dir <scratch>/ext \
     --remote-debugging-port=<random> [--extensionDevelopmentPath=<repo>] <workspace>
```

- Own profile → a second process, the flag takes effect, the user's window is untouched, no real
  credentials behind the debug port.
- `--extensionDevelopmentPath` loads this extension from source; `--inspect-extensions=<port>` adds
  extension-host debugging.
- Webviews are iframes, often separate CDP targets — auto-attach to child targets for DOM/console;
  screenshot the main page clipped to the webview bounds.
- Localhost only, random port, closed when testing ends.

## Architecture sketch (extension host)

| Module | One job |
|---|---|
| `BoardRegistry` | Finds board folders (user boards folder + workspace `.boards/`), reads `board-manifest.json`, watches for changes |
| `BoardHost` | Opens a board in a `WebviewPanel` / `WebviewView` / custom editor; owns the webview bootstrap |
| `BoardBridge` | `postMessage` RPC; implements the board API (own global, versioned); enforces manifest `permissions` |
| `FileAssociations` | Maps manifest `fileMasks` to `workbench.editorAssociations`; resolves which board opens a file |
| `BoardDebugChannel` | Console/errors, DOM snapshot, click/type/pressKey/select/check/eval, reload — for the agent |
| `PageApp` | One page's exposed model (`persephone.aiVision.expose`): validated registration, requests to it over the debug channel, notify limiter; mounted at `pages["pN"].app` |
| `ChatTool` | VS Code language model tool `call` for VS Code's agent chat (no server) |
| `McpWindowServer` | Per-window MCP server (localhost HTTP, token, registry file) over the same `CallTree`; off by default (`src/mcp/`) |
| `McpBridge` | Stdio bridge `persephone-vscode` that agents start; picks the window by workspace and relays (`src/mcp/bridge/`) |
| `CallTree` | ai-vision object model: `commands`, `settings`, `editors`, `tabs`, `terminals`, `debug`, `workspace`, `diagnostics`, `extensions`, `boards`, `screen`, `guides` |
| `TestInstance` | Launches/stops the isolated CDP instance; `screen.*` uses it when present |

Board rules (manifest parsing, permission defaults, file-mask matching) come from one place,
`src/board/`. Mask rules were ported from Persephone's `src/shared/board/` as a starting point; they
may diverge freely.

## Relation to Persephone boards (revised 2026-11-28)

- **VS Code boards run in Persephone; not the reverse.** The extension advertises Persephone, so a
  board built here must work in Persephone unchanged. Persephone boards may use much more than VS
  Code can offer (its browser, pipes, capabilities, app scripting, services), so they are not
  expected to run here.
- **VS Code follows Persephone.** Boards get `window.persephone`, a strict subset of Persephone's
  board API with the same names and signatures; members VS Code can't provide are absent. The
  manifest is read with Persephone's meaning, and boards style with Persephone's `--p-*` variables
  (mapped from `--vscode-*`). Persephone gets no VS Code-specific layer. Plan: [EPIC-008](epics/EPIC-008.md),
  research: [research/persephone-compat.md](research/persephone-compat.md).
- **One stricter rule.** A manifest without `permissions` gets none here (Persephone treats that as
  "legacy, unrestricted"); templates always write a `permissions` object.
- Superseded: the 2026-11-27 decision (not compatible, own `boardApi` global, `--vscode-*` styling).

## Phases

Each phase becomes an epic (`doc/epics/EPIC-XXX.md`) when work on it starts.

### Phase 1 — Skeleton and first board
**Done:** [EPIC-001](epics/EPIC-001.md), completed 2026-11-27.
- Extension scaffold (TypeScript, esbuild bundle, `vsce` packaging, F5 debug config).
- `BoardRegistry` + Boards TreeView; open a board in a `WebviewPanel`.
- Minimal `BoardBridge`: board loads, gets theme, persists state.
- **Exit:** a static sample board opens from the panel in VS Code.

### Phase 2 — Boards as file editors
**Done:** [EPIC-002](epics/EPIC-002.md), completed 2026-11-27.
- `boards.editor` custom editor (`"*"`, `option`; plus `persephoneBoards.binaryEditor` since US-069, the read-only editor of simple boards, routed by `editorKind`) + `FileAssociations` writing `workbench.editorAssociations`.
- Text document model: read, edit, dirty state, save, undo through VS Code.
- "Pin as default editor for `*.ext`" / "Unpin" commands (explicit pin). Since US-061 every board with `fileMasks` becomes the default editor
  automatically (User `workbench.editorAssociations` only, a ledger so the user's later choice is never undone); `editorPriority` only orders boards.
- **Exit:** a sample text board (e.g. a viewer/editor for a custom extension) opens its file type by
  default and saves.

### Phase 3 — Bridge and permissions
**Done:** [EPIC-003](epics/EPIC-003.md) (fs, execute, permissions, trust, Tasks board) and [EPIC-004](epics/EPIC-004.md) (board views in the sidebar and panel, board settings, Board Settings page, network), both completed 2026-11-27.
- Grow the bridge API: file read/write within the granted scope, run scripts / shell commands
  (`execute`), settings; manifest permissions enforced in the host; trust prompt for boards not
  authored locally.
- `WebviewView` hosting (sidebar / bottom panel boards); board settings UI.
- **Tasks board** (committed in this repo as a real-world example and for screenshots / demo
  videos): the custom editor for `doc/active-work.md`. It reads the task and epic documents
  through the read-only file API and shows a grid built from their YAML frontmatter (format: the
  [`task-docs`](../.claude/skills/task-docs/SKILL.md) skill), with filters, search and an
  Active/All switch. Modelled on the Persephone "Dev Dashboard" board.
- **Exit:** an agent-written dev-tool board runs a script through the host and shows its output;
  a board without `execute` is refused.

### Phase 4 — Agent `call` in VS Code chat
**Done:** [EPIC-005](epics/EPIC-005.md) (the `persephone_call` chat tool with ten areas), completed 2026-11-27.
- `CallTree` on ai-vision: `commands`, `settings`, `editors`, `tabs`, `terminals`, `tasks`,
  `workspace`, `diagnostics`, `extensions`, `guides`, each with `$help`.
- `ChatTool`: the tree behind one VS Code **language model tool** (`languageModelTools` contribution
  + `vscode.lm.registerTool`), so VS Code's own agent chat can use `call` with no server, port,
  token or config (decided 2026-11-27, see "Agent access" below).
- **Exit:** an agent in VS Code chat, starting from `call` with no path, changes a setting, opens a
  split editor and runs a task.

### Phase 5 — Agent board workflow
**Done:** [EPIC-006](epics/EPIC-006.md) (the `boards` area, a debug channel into live board pages, page commands, board guides), completed 2026-11-28.
- `boards` node: create from template, open, reload, associate file type, read console/errors,
  DOM snapshot, click/type/pressKey/select/check/eval via `BoardDebugChannel`.
- Agent-facing guides (how to write a board for VS Code).
- **Exit:** an agent builds a new board from a prompt and debugs it to working without vision.

### Phase 6 — Vision via isolated test instance
**Done:** [EPIC-007](epics/EPIC-007.md) (test instance launch/stop, forwarded calls, `screen` screenshots, outline and input; minimum VS Code 1.106), completed 2026-11-28.
- `TestInstance` launch/stop with user approval; CDP attach including webview child targets.
- `screen` node: screenshot (whole window / a board), plus click/type at workbench level.
- **Exit:** an agent screenshots a board in the test instance, finds a layout defect, fixes it, and
  verifies with a second screenshot.

### Phase 7 — Persephone-compatible boards
**Done:** [EPIC-008](epics/EPIC-008.md) (`window.persephone` subset, Persephone manifest semantics, `--p-*` theme, board AI vision; `boardApi` removed), completed 2026-11-28.
- `window.persephone` subset, Persephone manifest semantics, `--p-*` theme variables, board AI vision.
- Samples, the Tasks board, templates and guides migrated; the old board global is removed (US-044). The agent guides
  (`guides["boards"]`, `guides["boards-api"]`), the README and `guides/`, and the contract ([persephone-subset.md](persephone-subset.md))
  describe the subset, the absent list, the VS Code differences and the portability rules.
- **Exit:** the samples and the Tasks board work in VS Code and, unchanged, in Persephone (US-045).

### Phase 8 — MCP server `persephone-vscode`
**Done:** [EPIC-009](epics/EPIC-009.md) (MCP server, bridge, setup command, extension settings page), completed 2026-11-29.
- The same `call` tree over MCP, for agents that do not see VS Code chat tools (Claude Code for VS Code, CLI agents).
  Named `persephone-vscode` so agents tell it apart from the Persephone app's `persephone` server.
- Per-window localhost server with a token, a stdio bridge that picks the window by workspace, calls run
  without per-call confirmation (US-068; Restricted Mode refuses non-reads), a setup command (**Persephone Boards: Set up MCP for Agents**). Off until the setting
  `persephoneBoards.mcp.enabled` is on; local windows only.
- **Exit:** Claude Code for VS Code builds and debugs a board through MCP in an empty workspace; two windows route
  correctly.

### Later
- A board catalog of our own (install/update boards from a repo's releases).
- Marketplace / Open VSX publishing.

## Agent access (decided 2026-11-27)

Investigated before Phase 4 (sources in the epic docs). VS Code's agent chat can use an extension's
**language model tool** directly; it needs no MCP server, and the tool shows up as soon as the
extension is installed (the extension asks nothing per call, US-068; any approval VS Code adds is its own). External CLI
agents cannot run VS Code commands and get a result back, so they would need MCP. Decision (user): the
chat tool first (Phase 4), the MCP server in Phase 5, both serving the same `CallTree`.

**Revised 2026-11-27 (user):** no MCP server. The extension is for VS Code, and the agents people use
there (Copilot, Claude, Codex and others) are reached through VS Code chat, so the chat tool is the only agent
endpoint. If MCP is ever needed it becomes its own epic; the earlier design notes are in the backlog.

**Revised 2026-11-28 (user):** the Claude Code for VS Code extension does not see `languageModelTools`, so the chat
tool does not reach it. The MCP server comes back as Phase 8 ([EPIC-009](epics/EPIC-009.md)), named
`persephone-vscode`, serving the same `call` tree next to the chat tool: the chat tool and the MCP server are two
transports over one tree (implemented in EPIC-009, exit check pending).

## Open questions

- Board storage: user folder only, workspace `.boards/` too, or both (proposed: both)?
- Security of `call`: `commands.executeCommand` can do almost anything — allow-list, confirm
  prompts for dangerous commands? (Phase 4 answer, superseded by US-068: no per-call confirmation, as in Persephone;
  non-reads are refused in Restricted Mode, and the MCP server is off by default.)
- Which bridge APIs (fs, execute, terminals, settings) come first, driven by the boards agents build?
- Name/ID on the marketplace (`persephone-boards`?) and publisher.
