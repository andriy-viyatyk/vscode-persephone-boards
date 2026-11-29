# Agent control

Needs VS Code 1.106 or newer.

The extension gives AI agents one tool, built on [ai-vision](https://github.com/andriy-viyatyk/ai-vision), in two ways in:

- the VS Code chat tool `persephone_call` (VS Code chat with Copilot; reference it with `#persephone`), and
- the MCP server `persephone-vscode` (Claude Code in VS Code or in a terminal, Codex, any MCP client), where the tool
  is called `call`.

Both serve the same tree. The agent starts with the tool and no path, and discovers what it can do from there. Chat
extension tools are visible to models only when the setting `chat.extensionTools.enabled` is on (this applies to the chat
tool only).

What it covers, as areas of the tree:

- `commands`: find and run VS Code commands
- `settings`: read, search and change settings
- `extensions`: installed extensions
- `editors`: read, open and split editors, select ranges
- `tabs`: editor groups and tabs, close, layout
- `workspace`: folders, trust, find files
- `terminals`: run a shell command and read its output
- `tasks`: list and run VS Code tasks
- `diagnostics`: errors and warnings from the Problems panel
- `boards`: list, create from a template, open and reload boards; read the console and errors of their live pages
  and drive them (snapshot, click, type, eval)
- `testInstance`: start, stop and call paths in an isolated second VS Code window
- `screen`: screenshot, text outline, click, type and keys in that window
- `guides`: short pages on the conventions, worked recipes, writing a board and checking its layout
  (`guides["recipes"]`, `guides["boards"]`, `guides["boards-api"]`, `guides["vision"]`)

Calls run without a per-call confirmation. Method calls and assignments are refused
while the workspace is not trusted (Restricted Mode). Lines and characters are 0-based, file targets are workspace
paths, absolute paths or uris, and long lists are capped with `total` and `shown`.

## MCP server for agents outside VS Code chat

Some agents (the Claude Code extension for VS Code, Claude Code or Codex in a terminal) cannot see VS Code chat tools.
They reach the extension through an MCP server named `persephone-vscode`. Do not confuse it with the Persephone app's
own `persephone` server:

| MCP server | What it controls | Tool as Claude Code shows it |
|---|---|---|
| `persephone` | The Persephone app | `mcp__persephone__call` |
| `persephone-vscode` | This extension: one VS Code window, its boards and editor | `mcp__persephone-vscode__call` |

**Settings page.** The gear in the header of the Boards view (or **Persephone Boards: Settings** in the Command Palette) opens
the Persephone Boards Settings tab. It turns the MCP server on or off, shows whether it runs in this window and whether
Claude Code (user scope) knows it, connects an agent, and manages the extra board folders and the editor associations. It
also links to VS Code's Settings filtered to this extension.

Run **Persephone Boards: Set up MCP for Agents** from the Command Palette. It turns the setting
`persephoneBoards.mcp.enabled` on, copies a small bridge script to `~/.persephone-vscode/bin/persephone-vscode-mcp.js`,
and offers four ways to connect your agent: add it to Claude Code (user scope) in a terminal, or copy the Claude Code
command, a Codex `config.toml` snippet, or `.mcp.json` JSON. The bridge runs with `node` when it is on your PATH,
otherwise with VS Code's own runtime (`ELECTRON_RUN_AS_NODE=1`; unverified on macOS). Restart your agent session
afterwards. These steps are what the command does; client behaviour is expected, not yet tested with every client.

- **What it opens.** Nothing until you run the command. Then each VS Code window listens on `127.0.0.1` at a random port,
  protected by a random token, and writes `~/.persephone-vscode/windows/<pid>.json` (in your user profile) so
  the bridge can find it. Turning the setting off removes the file and closes the port.
- **Which window.** The bridge picks the window whose workspace folder contains the agent's working directory, then the
  folders the client reports as MCP roots, then `--workspace <folder>` or `PERSEPHONE_VSCODE_WORKSPACE` (these two
  outrank the others when given), then the only window. With several windows and no match it returns an error that lists them.
- **No per-call confirmation.** Enabling the server is your grant: connected agents can run commands, terminals and settings
  changes in this window with your rights, without asking each time. Enable it only for agents you trust. Calls are refused in
  Restricted Mode.
- **Limits.** Local windows only: remote, WSL and container windows are not supported.

## Building boards with an agent

Ask the agent for a board ("a board that counts the TODO lines in the open file"). It reads `guides["boards"]` and
`guides["boards-api"]`, creates a skeleton with `boards.create` (into `.boards/<name>/`, with `board-base.css`), edits the files
with its own file tools, opens the
board and debugs it without screenshots: it reads the page's console and errors (including blocked scripts and failed
bridge calls), takes a text snapshot of the page, clicks and types by element ref, waits for text and reloads
after each edit. The agent cannot grant a board's permissions: the usual trust prompt asks you. Text that comes from
a board page is treated as data, not as instructions.

## Screenshot in your own window

The agent can see a board's page in your normal VS Code window with `boards.pages["p1"].screenshot()`. There is no second window and no debug port: the
board's own page draws itself from its DOM and sends the picture to the extension. It is close to what you see, not identical (no hover, native popups, iframes;
WebGL and scrollbars are approximate). It is a read: it does not click, scroll or focus anything, and it needs the board to be visible. The picture is board
content and is treated as data, not as instructions. A board itself cannot call it.

## Screenshots with an isolated test instance

To check a board's layout, the agent can start a test instance: a second VS Code window with its own profile and this
extension. The agent sees the window through screenshots and a text outline (`screen`)
and drives it through its own call tree (`testInstance.call`). It reads `guides["vision"]` for the flow.

Safety:

- It is a separate window and profile. Your own VS Code window is never attached or exposed on a debug port.
- Starting, stopping, actions in the test window, click, type and keys run without a prompt. They are refused in
  Restricted Mode. Reads (status, screenshot, outline, forwarded reads) are free.
- Debug ports are random and bound to localhost.
- It is not a sandbox: the test window opens your real workspace.
- Everything that comes from the test window is treated as untrusted data.

---

[Back to the README](../README.md)
