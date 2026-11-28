---
id: US-051
kind: task
title: "Set up MCP for Agents: command, README, guides, skill, design rule"
status: done
epic: EPIC-009
priority: high
dependsOn: [US-049, US-050]
created: 2026-11-28
updated: 2026-11-29
completed: 2026-11-29
tags: [mcp, setup, docs, guides]
---

# US-051: Set up MCP for Agents: command, README, guides, skill, design rule

**Epic:** [EPIC-009](../../epics/EPIC-009.md). Depends on the confirmed server ([US-049](../US-049-mcp-confirmation/README.md))
and the bridge and its installer ([US-050](../US-050-mcp-bridge/README.md)).

## Goal

One command, **Persephone Boards: Set up MCP for Agents** (`persephoneBoards.setupMcp`), takes a user from "MCP is off" to a
working `persephone-vscode` server in their agent:

1. turns `persephoneBoards.mcp.enabled` on (global),
2. installs the bridge to `~/.persephone-vscode/bin/persephone-vscode-mcp.js`,
3. picks the runtime that runs it (`node` from PATH, else VS Code's own binary with `ELECTRON_RUN_AS_NODE=1`),
4. offers: add to Claude Code (user scope) in a terminal, copy the Claude Code command, copy a Codex `config.toml` snippet,
   copy `.mcp.json` JSON.

Then the docs say the same thing everywhere: README section, guides, the skill, CLAUDE.md, roadmap.

## Background

### Verified command syntax

- **Claude Code** (local `claude mcp add --help`, Claude Code 2.1.332, and code.claude.com/docs/en/mcp):
  `claude mcp add [options] <name> <commandOrUrl> [args...]`; `-s, --scope <local|user|project>` (default `local`);
  `-e, --env <env...>` is **variadic**: a name placed right after `-e KEY=value` is swallowed as another `KEY=value` pair and
  rejected. The docs' stdio form is `claude mcp add [options] <name> -- <command> [args...]` with everything after `--`
  passed unchanged; their example with env puts another option between: `claude mcp add --env KEY=value --transport stdio
  name -- cmd args`. So the command written here is:
  - node: `claude mcp add --scope user --transport stdio persephone-vscode -- node "<bridge>"`
  - VS Code runtime: `claude mcp add --scope user --transport stdio --env ELECTRON_RUN_AS_NODE=1 persephone-vscode -- "<exe>" "<bridge>"`
    (`--transport stdio` follows `--env` and precedes the name, as in the docs, so the name is not read as an env pair).
  `.mcp.json` stdio entries use `command`, `args`, `env` under `mcpServers`.
- **Codex** (Codex MCP docs): `~/.codex/config.toml`, table `[mcp_servers.<name>]` with `command`, `args`, optional `env`
  (a sub-table `[mcp_servers.<name>.env]`), `cwd`, `startup_timeout_sec` (default 10), `tool_timeout_sec` (default 60). The
  docs do not say which directory Codex starts a stdio server in. Also `codex mcp add <name> --env K=V -- <command>`.
  The 60 s default tool timeout is shorter than the 120 s confirmation timeout (US-049): the snippet sets
  `tool_timeout_sec = 600`.
- **VS Code API** (`node_modules/@types/vscode/index.d.ts`): `workspace.getConfiguration(...).update(key, value, ConfigurationTarget.Global)`;
  `window.showQuickPick(items, options)` with `QuickPickItem { label, description?, detail? }`;
  `window.createTerminal(options)` and `Terminal.sendText(text, shouldExecute?)` (line 7700); `env.clipboard.writeText`;
  `env.remoteName` (line 10806, `string | undefined`); `vscode.window.showInformationMessage`.
- **Runtime facts** in this repo: `src/execute/childEnv.ts` (the extension host itself runs with `ELECTRON_RUN_AS_NODE=1`; a
  script run through `process.execPath` needs that variable), `src/agent/vscode/testInstancePort.ts` (`process.execPath` use).

### Existing text to change (checked with grep)

- `src/agent/guides/guidePages.ts` line 4: the overview guide opens with `# Using the persephone_call tool`. No other
  guide page names the tool. `src/test/agent/agentTree.test.ts` line 31 asserts the overview page contains
  `persephone_call`; the new wording keeps that string.
- `skills/persephone-boards/SKILL.md`: line 10 (`persephone_call` (`#persephone`)) and the workflow step 1 (`Call
  persephone_call with path ...`); it is contributed as a chat skill (`package.json` `chatSkills`).
- `README.md` "Agent control" (about line 336): "The extension gives AI agents one language model tool, `persephone_call`".
- `CLAUDE.md` line 13: "one VS Code chat tool (`persephone_call`, `#persephone`)"; the design rule "Agent surface = ai-vision
  tree" was already reworded (it names the chat tool and the MCP server as two transports); check, do not redo.
- `doc/roadmap.md`: Phase 8 exists as "Planned"; the vision paragraph ("one VS Code chat tool, `call`"), the architecture table
  (`ChatTool`) and "Agent access" were not extended with the MCP modules. Check what is current before editing.
- `package.json`: the setting `persephoneBoards.mcp.enabled` comes from US-048; this task adds the command.

## Design

### Command flow (`persephoneBoards.setupMcp`)

1. `vscode.env.remoteName !== undefined`: show a warning ("MCP setup works for local windows only; agents on your machine cannot
   reach a remote window's extension host") and stop.
2. Turn the setting on if it is not: `update('persephoneBoards.mcp.enabled', true, ConfigurationTarget.Global)` (scope
   `application` accepts only Global). The controller (US-048) starts the server on the change event.
3. Install the bridge: `installBridge(...)` (US-050), directly, so the file exists before the quick pick (does not wait for the
   event). A failure shows an error with the reason and stops.
4. Detect the runtime (`runtimeDetection.ts`): run `node --version` with `execFile` (timeout 5 s, no shell; on Windows `node` resolves
   to `node.exe` through PATH). A version of 18 or newer is "node on PATH" (the bridge bundle targets Node 18). Otherwise the
   runtime is `process.execPath` with the environment `ELECTRON_RUN_AS_NODE=1`. The command line uses the bare word `node`, not the
   absolute path found (an absolute path breaks when a version manager changes it, and the user's agent may have another PATH).
5. Quick pick (title "Set up MCP for Agents", placeholder "How do you want to connect your agent?"); a description line states
   the runtime ("Runs with node on PATH (v24.18.0)" or "Runs with VS Code's own runtime (node was not found on PATH)"):
   - **Add to Claude Code (user scope)**: runs the Claude Code command in a new terminal named `Persephone MCP setup`
     (`createTerminal({ name })`, `show()`, `sendText(command)` which executes), then an information message: "Restart your
     agent session; check with `claude mcp list`." The command is shown in the item's `detail`.
   - **Copy Claude Code command**: clipboard, with a confirmation toast.
   - **Copy Codex config (~/.codex/config.toml snippet)**
   - **Copy JSON (.mcp.json)**
6. The pick is only a delivery choice; escape ends the command (the server is already enabled and installed).

### Snippets (`mcpSetupSnippets.ts`, pure, no `vscode`)

Input `{ runtime: { kind: 'node' } | { kind: 'electron', execPath }, bridgePath, platform }`. Outputs:

- `claudeCodeCommand(input)` as above. Paths are wrapped in double quotes, which behave the same in bash, zsh, cmd and PowerShell for
  paths without `$`, backtick or `"`; a path containing any of those characters makes the function **throw** and the command shows
  a message that points to the JSON alternative (rare: it would be an unusual home directory).
- `codexToml(input)`:
  ```toml
  [mcp_servers.persephone-vscode]
  command = "node"
  args = ["C:\\Users\\me\\.persephone-vscode\\bin\\persephone-vscode-mcp.js"]
  startup_timeout_sec = 20
  tool_timeout_sec = 600
  ```
  with `command = "<execPath>"` and a `[mcp_servers.persephone-vscode.env]` table `ELECTRON_RUN_AS_NODE = "1"` for the VS Code
  runtime. Values are TOML basic strings (backslash and double quote escaped). Plus a comment:
  `# Optional: add "--workspace", "<project folder>" to args if Codex does not start the server in your project folder.`
- `mcpJson(input)`: `{ "mcpServers": { "persephone-vscode": { "command": ..., "args": [...], "env"?: { ... } } } }`
  pretty-printed with `JSON.stringify(value, null, 2)`.
- All three use the same `args` array, so a test can assert they agree.

### Documentation changes

- **README** "Agent control": retitle the intro to "two ways in": the chat tool (`persephone_call`, `#persephone`, VS Code chat
  with Copilot) and the MCP server `persephone-vscode` (Claude Code in VS Code or a terminal, Codex, any MCP client). A new
  subsection **MCP server for agents outside VS Code chat**: what it is, the table that tells it apart from the Persephone app's
  `persephone` server (`mcp__persephone-vscode__call` vs `mcp__persephone__call`), "Set up MCP for Agents", what the command
  does and what it opens (a localhost port protected by a random token; off until you run the command; registry file
  `~/.persephone-vscode/windows/<pid>.json`), how a window is chosen (cwd, roots, `--workspace`, `PERSEPHONE_VSCODE_WORKSPACE`, the
  single window), confirmations in VS Code (modal; Allow once / for this session / Deny; refused in Restricted Mode; keep the
  window visible while an agent works), the "local windows only" limit, and how to turn it off (setting false removes the file
  and closes the port). The Settings table (if the README has one) lists `persephoneBoards.mcp.enabled`. The sentence "Extension
  tools are visible to models only when `chat.extensionTools.enabled`" stays chat-only.
- **Guides** (`src/agent/guides/guidePages.ts`): the overview heading becomes `# Using the call tool` and its first bullet states
  "The tool is `persephone_call` in VS Code chat and `call` on the `persephone-vscode` MCP server (Claude Code shows it as
  `mcp__persephone-vscode__call`). Same tree, same paths." The confirmation bullet already says reads need none; add "over MCP the
  confirmation is a modal dialog in VS Code, with the same refusals". Keep `persephone_call` in the text (the test needs it).
- **Skill** `skills/persephone-boards/SKILL.md`: line 10 and step 1 say "the call tool (`persephone_call` / `#persephone` in VS
  Code chat, `call` on the `persephone-vscode` MCP server)"; the rest of the workflow is transport-neutral.
- **package.json**: command `persephoneBoards.setupMcp` (`title: "Set up MCP for Agents"`, `category: "Persephone Boards"`, appears
  in the Command Palette); the setting text from US-048 mentions the command; the extension `description` is updated to mention
  MCP ("...plus a chat tool and an MCP server that let AI agents control VS Code.").
- **CLAUDE.md**: intro line 13 becomes "one `call` tool, served as a VS Code chat tool (`persephone_call`, `#persephone`) and as the
  `persephone-vscode` MCP server"; the intro's "Agent control" half mentions the bridge; the design rule (already changed) gets a
  clause "The MCP server is off by default, listens on 127.0.0.1 only with a token, and confirms non-read calls in VS Code";
  remove "(planned ...)" once the epic is done. Add the new `src/mcp/` modules to the layout rule if it lists folders.
- **Roadmap**: Phase 8 "Planned" becomes "Done: EPIC-009" with a summary of what shipped (after the epic's exit check, not in this
  task: this task marks the phase as implemented, not done); the architecture table gets rows `McpWindowServer`, `McpBridge`,
  `McpConfirmation`; the vision paragraph and the "Agent access" section are made consistent (chat tool and MCP are two transports).
- **Epic and dashboard**: the Linked Tasks status of US-048..US-051 changes with their frontmatter, as the task workflow requires.

### Modules

| Module | Job | `vscode`? |
|---|---|---|
| `src/mcp/setup/runtimeDetection.ts` | `detectRuntime({ execFile, execPath })` returning `node` (with version) or `electron` | no |
| `src/mcp/setup/mcpSetupSnippets.ts` | The three snippets and quoting rules | no |
| `src/mcp/setup/setupMcpCommand.ts` | `registerSetupMcpCommand(deps)`: the command flow above | yes |

`src/extension.ts` gets one line registering the command.

## Implementation plan

- [x] `src/mcp/setup/runtimeDetection.ts`: `node --version` (injected `execFile`), semver major >= 18, else electron fallback.
- [x] `src/mcp/setup/mcpSetupSnippets.ts`: `claudeCodeCommand`, `codexToml`, `mcpJson`, quoting and the throw on unsafe characters.
- [x] `src/mcp/setup/setupMcpCommand.ts`: remote check, setting update, `installBridge`, detection, quick pick, terminal, clipboard,
      messages; dependencies injected for the parts that are testable without VS Code UI.
- [x] `package.json`: command contribution; setting text; extension `description`.
- [x] `src/extension.ts`: one registration line.
- [x] `src/agent/guides/guidePages.ts`: overview wording; check `src/test/agent/guides.test.ts` and `agentTree.test.ts` still pass.
- [x] `skills/persephone-boards/SKILL.md`: wording.
- [x] `README.md`: the Agent control rewrite and the new subsection; settings table row.
- [x] `CLAUDE.md`: intro line, layout/design rule clause.
- [x] `doc/roadmap.md`: Phase 8 text, architecture table, vision and Agent access consistency.
- [x] Tests in `src/test/mcp/setup/`:
  - [x] `mcpSetupSnippets.test.ts`: the Claude command for node and for the VS Code runtime matches the verified syntax
        (`--scope user`, `--transport stdio`, `--env ELECTRON_RUN_AS_NODE=1` before the name, `--` before the command, the name
        never directly after `--env`); paths with spaces are quoted; an unsafe character throws; the TOML has
        `[mcp_servers.persephone-vscode]`, escaped backslashes, `tool_timeout_sec = 600`, and the env table only for the VS Code
        runtime; the JSON parses and has the same `args` as the TOML and the command.
  - [x] `runtimeDetection.test.ts`: node 24 is node; node 16 is the fallback; a failing `execFile` is the fallback; a hanging
        `execFile` (fake) hits the timeout.
  - [x] `setupMcpCommand.test.ts` (fake ports): remote window stops with a warning and changes nothing; the setting is updated
        only when false; the installer is called before the pick; each pick item delivers the right text (terminal gets the
        Claude command, clipboard gets the others); escape changes nothing further.
  - [x] Drift test: `package.json` declares `persephoneBoards.setupMcp` with the `Persephone Boards` category, and the README
        mentions its title; the guides overview names both `persephone_call` and `persephone-vscode`; the skill names both.
- [x] `npm run typecheck`, `npm run lint`, `npm test`.
- [ ] Manual check (main session): run the command in the isolated test instance (setting turns on, `bin` file exists, each pick
      delivers the expected text); run the printed `claude mcp add` in a scratch config; `claude mcp list` shows the server.

## Concerns / Open questions

1. **Terminal shell differences.** The command is typed into the user's default shell. Double quotes are safe in bash, zsh, cmd and
   PowerShell for ordinary paths; fish and nushell also accept them. The command is visible in the quick pick before it is run.
   If `claude` is not installed the terminal shows the shell's error; the command does not pre-check (a `claude.cmd` shim
   cannot be run by `execFile` without a shell), and the copy options remain.
2. **Re-running setup.** `claude mcp add` fails with "already exists" the second time. The command's info message tells the user to
   run `claude mcp remove persephone-vscode --scope user` first; chaining the remove into one line is shell-specific (`;` vs
   `&&` vs `&`), so it is not done.
3. **macOS runtime path.** For the VS Code runtime the command uses `process.execPath` of the extension host. On Windows and Linux it
   is the editor binary; on macOS the extension host runs as a helper binary (`... Frameworks/Code Helper (Plugin) ...`), which
   also honours `ELECTRON_RUN_AS_NODE`, but this was not verified on a Mac. Mark as unverified in the README until someone
   tests it; the primary path is `node`.
4. **VS Code runtime path stability.** An editor update on some platforms moves the binary (a versioned folder); the config then
   points at a missing file. The bridge path is stable, the runtime path may not be; re-run the command. Documented, not solved.
5. **Does the Claude Code VS Code extension read `claude mcp add --scope user`?** Believed (shared user config with the CLI);
   the exit check (US-052) confirms it. If not, the `.mcp.json` copy (project scope) is the fallback and the README says so.
6. **Codex working directory and timeouts.** Unknown start directory: the TOML comment shows the `--workspace` argument; the snippet
   raises `tool_timeout_sec` to 600 because the 60 s default is shorter than a confirmation dialog.
7. **Turning the setting on from a command.** `scope: application` means a Global write; a user with a workspace-level override is
   not affected (that scope does not exist for this setting). The command never writes the workspace settings.
8. **Docs must not claim more than verified.** The README says "tested with Claude Code" only after the exit check; until then it
   states what the command does and leaves client behaviour as "expected".
9. **Documentation of "local windows only".** Remote and WSL windows are out of scope (US-048 Concerns 5); the command stops there.

## Acceptance criteria

- [ ] **Persephone Boards: Set up MCP for Agents** is in the Command Palette; running it turns `persephoneBoards.mcp.enabled` on
      (global), installs `~/.persephone-vscode/bin/persephone-vscode-mcp.js`, and shows the four choices.
- [ ] With `node` on PATH the commands and snippets use `node`; without it they use the VS Code binary with
      `ELECTRON_RUN_AS_NODE=1`; the quick pick says which.
- [ ] "Add to Claude Code (user scope)" runs `claude mcp add --scope user ...` in a new terminal; the other three put the matching
      text on the clipboard; the Codex snippet sets `tool_timeout_sec = 600`.
- [ ] In a remote window the command refuses with an explanation and changes nothing.
- [ ] README has the MCP section (what it opens, window choice, confirmations, off switch, local windows only, the
      `persephone` vs `persephone-vscode` table).
- [ ] `guides["overview"]` (the page headed "Using the persephone_call tool"; the user's brief called it `guides["usage"]`, but that key does not exist, verified at `guidePages.ts` line 327), `skills/persephone-boards/SKILL.md` and README say the tool is `persephone_call` in VS Code
      chat and `call` on the `persephone-vscode` MCP server.
- [ ] `package.json` contributes the command; CLAUDE.md intro and design rule, and roadmap Phase 8 are consistent with the shipped
      design; the epic's and dashboard's task lines match the task frontmatter.
- [ ] Unit tests pass in `npm test`.
