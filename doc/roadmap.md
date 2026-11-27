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
   [persephone-boards](https://github.com/andriy-viyatyk/persephone-boards), but compatibility with
   Persephone boards is **not** a goal (decided 2026-11-27, see "Relation to Persephone boards").
2. **Agent control** — an MCP server inside the extension that exposes a single `call` tool built on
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
| Board as a file editor | `CustomEditorProvider` (`customEditors` contribution) | File patterns are **static** in `package.json` |
| Runtime file-type binding | Declare one editor `boards.editor` with `filenamePattern: "*"`, `priority: "option"`; then write `workbench.editorAssociations: { "*.foo": "boards.editor" }` via the settings API | Makes the board the default without rebuilding the extension; the provider picks the board that owns `*.foo` |
| Board bridge | `postMessage` RPC webview ⇄ extension host | All privileged work (fs, process, network) runs in the host, gated by manifest permissions |
| Agent endpoint (VS Code chat) | Language model tool: `languageModelTools` + `vscode.lm.registerTool` | VS Code asks the user to confirm extension tools (Allow for session / workspace / always); VS Code chat needs Copilot |
| Agent endpoint (external agents) | HTTP MCP server in the extension host, localhost + token | One extension host per window; VS Code has no API that hands MCP servers to CLI agents |
| VS Code surface | `commands.getCommands/executeCommand`, `workspace.getConfiguration().update`, `window.tabGroups`, terminals, tasks, debug, `languages.getDiagnostics`, extensions | **No access to the workbench DOM** — an extension cannot read, click or screenshot VS Code's own UI |
| Board DOM/console/input | Own debug channel injected by the board bootstrap (we own the webview HTML) | Covers inspect / click / type / eval / errors / reload, no CDP |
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
| `BoardDebugChannel` | Console/errors, DOM snapshot, click/type/eval, reload — for the agent |
| `ChatTool` | VS Code language model tool `call` for VS Code's agent chat (no server) |
| `McpServer` | Localhost HTTP MCP endpoint, token auth, exposes `call` to external agents (Phase 5) |
| `CallTree` | ai-vision object model: `commands`, `settings`, `editors`, `tabs`, `terminals`, `debug`, `workspace`, `diagnostics`, `extensions`, `boards`, `screen`, `guides` |
| `TestInstance` | Launches/stops the isolated CDP instance; `screen.*` uses it when present |

Board rules (manifest parsing, permission defaults, file-mask matching) come from one place,
`src/board/`. Mask rules were ported from Persephone's `src/shared/board/` as a starting point; they
may diverge freely.

## Relation to Persephone boards (decided 2026-11-27)

- **Not compatible, by design.** Much of what Persephone boards do depends on Persephone itself
  (its browser, pipe/content providers, the capability bus, app scripting, Node services, pages). VS
  Code offers extensions nothing equivalent, so we do not promise that Persephone boards run here.
- **Borrowed shape.** Same folder layout (`board-manifest.json` + `index.html` + optional icon) and
  the same names for the fields we support (`name`, `description`, `version`, `fileMasks`,
  `folderMasks`, `editorPriority`, `editorName`, `permissions`, ...), because agents and users
  already know them. A trivial board may happen to run in both apps; that is a side effect, not a
  requirement.
- **Own permission model.** A manifest without `permissions` gets none (Persephone treats that as
  "legacy, unrestricted"). `execute` (run scripts / shell commands through the host) is a
  first-class permission.
- **Own bridge API** on its own global, versioned, with feature detection. Persephone's
  `window.persephone` is inspiration only. Boards style themselves with `--vscode-*` variables.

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
- `boards.editor` custom editor (`"*"`, `option`) + `FileAssociations` writing `workbench.editorAssociations`.
- Text document model: read, edit, dirty state, save, undo through VS Code.
- "Use as default editor for `*.ext`" / "Stop using" commands; respect `editorPriority`.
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

### Phase 5 — Agent `call` over MCP (external agents)
- `McpServer` for agents outside VS Code chat (Claude Code, Codex, Copilot CLI), serving the same
  `CallTree`. Starting design from the 2026-11-27 investigation: one server per window on
  127.0.0.1 with a random port and token; the window registers it with VS Code
  (`registerMcpServerDefinitionProvider`) and puts its URL and token into its own integrated
  terminals (`environmentVariableCollection`), so one `.mcp.json` entry with `${VAR}` placeholders
  works for Claude Code (and likely Copilot CLI) and always targets the window the agent runs in; a
  "Set Up Agent Access" command writes it. Open: Codex (no documented env expansion in `url`; a
  small stdio bridge script is one option), agents outside VS Code terminals, port/token choices.
- **Exit:** Claude Code, started in a VS Code terminal, drives the same `call` tree with a config
  written once.

### Phase 6 — Agent board workflow
- `boards` node: create from template, open, reload, associate file type, read console/errors,
  DOM snapshot, click/type/eval via `BoardDebugChannel`.
- Agent-facing guides (how to write a board for VS Code).
- **Exit:** an agent builds a new board from a prompt and debugs it to working without vision.

### Phase 7 — Vision via isolated test instance
- `TestInstance` launch/stop with user approval; CDP attach including webview child targets.
- `screen` node: screenshot (whole window / a board), plus click/type at workbench level.
- **Exit:** an agent screenshots a board in the test instance, finds a layout defect, fixes it, and
  verifies with a second screenshot.

### Later
- A board catalog of our own (install/update boards from a repo's releases).
- Marketplace / Open VSX publishing.

## Agent access (decided 2026-11-27)

Investigated before Phase 4 (sources in the epic docs). VS Code's agent chat can use an extension's
**language model tool** directly; it needs no MCP server, and the tool shows up as soon as the
extension is installed (the user confirms it once per session, workspace or always). External CLI
agents cannot run VS Code commands and get a result back, so they need MCP. Decision (user): the
chat tool first (Phase 4), the MCP server in Phase 5, both serving the same `CallTree`.

## Open questions

- Board storage: user folder only, workspace `.boards/` too, or both (proposed: both)?
- MCP discovery (Phase 5): proposed design recorded in Phase 5; Codex and agents outside VS Code
  terminals are still open.
- Security of `call`: `commands.executeCommand` can do almost anything — allow-list, confirm
  prompts for dangerous commands, or trust the local token?
- Which bridge APIs (fs, execute, terminals, settings) come first, driven by the boards agents build?
- Name/ID on the marketplace (`persephone-boards`?) and publisher.
