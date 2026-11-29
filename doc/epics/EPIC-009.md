---
id: EPIC-009
kind: epic
title: persephone-vscode MCP Server
status: done
phase: 8
created: 2026-11-28
updated: 2026-11-29
completed: 2026-11-29
tags: [agent, mcp]
---

> **Superseded in part by [US-068](../tasks/US-068-no-call-confirmation/README.md):** the per-call confirmation described below (dialog, session allow, US-049) was removed; calls run without per-call confirmation, as in Persephone. Restricted Mode refusal, localhost-plus-token and off-by-default stay. The text below is history.

# EPIC-009: persephone-vscode MCP Server

## Context

**Roadmap phase:** [Phase 8 — MCP server `persephone-vscode`](../roadmap.md#phase-8--mcp-server-persephone-vscode).

On 2026-11-27 the MCP server was dropped: agents were expected to reach the extension through VS Code chat
(`persephone_call`, `#persephone`). On 2026-11-28 the user tested the **Claude Code for VS Code** extension: its agent
does not see VS Code `languageModelTools`, so it cannot reach `persephone_call`. The same is true of every CLI agent
(Claude Code in a terminal, Codex). Decision (user, 2026-11-28): **add an MCP server named `persephone-vscode`.**

The name keeps the two Persephone endpoints apart when an agent sees both:

| MCP server | What it controls | Tool as Claude Code shows it |
|---|---|---|
| `persephone` | The Persephone app (Electron), `http://127.0.0.1:7865/mcp` | `mcp__persephone__call` |
| `persephone-vscode` | This extension: one VS Code window, its boards and editor | `mcp__persephone-vscode__call` |

The MCP server is a second transport over the **same `call` tree**: `src/agent/callAdapter.ts` is already
transport-neutral (no `vscode` import), and the classifier (`src/agent/callClassifier.ts`) already decides what is a
read. The chat tool stays as it is.

## Goals

- One tool, `call`, with the chat tool's input (`path`, `args`, `value`, `maxLength`) and results (text blocks, images
  as MCP image content), plus server `instructions` that say this is **VS Code**, not the Persephone app, and point to
  the overview, `guides["boards"]` and `guides["boards-api"]`.
- Calls reach **the right window** when several VS Code windows are open.
- A non-read call is confirmed **in VS Code** (an MCP client's own "allow this tool" covers every path of `call` at
  once, so it is not enough). Restricted Mode still refuses non-reads.
- Nothing listens until the user turns it on; the listener is localhost only and needs a token.
- One-step setup for Claude Code (CLI and VS Code extension) and Codex; docs and guides cover both transports.
- **Exit:** in an empty workspace, Claude Code for VS Code builds and debugs a board through `persephone-vscode` with no
  hints; with two windows open, calls go to the window of the agent's workspace.

## Proposed design (for review)

```
Claude Code / Codex ──stdio──> persephone-vscode bridge (node script) ──HTTP + token──> window's MCP server ──> callAdapter
                                 picks the window by workspace                    (one per VS Code window)
```

1. **Window server** (in the extension host, one per window). MCP over streamable HTTP on `127.0.0.1`, random port,
   random bearer token. It rejects requests without the token or with a foreign `Host`/`Origin` header (DNS
   rebinding). On start it writes a registry file `~/.persephone-vscode/windows/<pid>.json` with
   `{ port, token, workspaceFolders, pid }` (user-only file); it removes the file on stop. Stale files (dead pid) are
   ignored and cleaned.
2. **Bridge** (`persephone-vscode`, a stdio MCP server). A small bundled script that the extension copies to a stable
   path (`~/.persephone-vscode/bin/persephone-vscode-mcp.js`) so the MCP config survives extension updates. It picks
   the window whose workspace folder contains the client's working directory (or the MCP `roots`, if the client sends
   them), falls back to the only window when there is one, and otherwise returns an error that lists the windows. It
   relays MCP messages; it holds no logic of its own.
3. **Confirmation.** The window server classifies each call with `classifyCallDetailed`. Reads run at once. A non-read
   shows a modal VS Code dialog with the classifier's detail and caution text: Allow, Allow for this session, Deny.
   No answer within a timeout counts as Deny.
4. **Setup.** A command **"Persephone Boards: Set up MCP for agents"** turns the server on, installs the bridge and
   shows the one-line config for each client (copy button, or runs `claude mcp add --scope user persephone-vscode --
   node <bridge>` in a terminal when the user picks it).

Alternative considered: a fixed-port HTTP server (like Persephone's 7865) that clients connect to directly. It needs no
node and no bridge, but only one window can hold the port, so a second window's agent would silently drive the first
window. It may be offered as an extra setting for single-window users.

## Concerns / open questions

1. **`node` on PATH.** The bridge needs a node runtime. Claude Code installed natively may run on a machine without
   node. Options: require node (simplest), or launch the bridge with VS Code's own runtime (`ELECTRON_RUN_AS_NODE=1`
   with the VS Code executable). To decide in US-049.
2. **How the bridge knows the agent's workspace.** Assumed: Claude Code and Codex start stdio servers with the project
   folder as the working directory, and Claude Code may send MCP `roots`. To verify first (US-047); the fallback is the
   single window or an explicit `--workspace` argument.
3. **Default off?** Proposed: the server is off until the setup command (or a setting) turns it on, because it opens a
   local port. The user may prefer it on by default.
4. **Confirmation fatigue.** Building a board needs several non-read calls (create, open, reload, click, type).
   "Allow for this session" per method kind keeps it workable; the chat tool's VS Code confirmations behave the same.
5. **MCP SDK.** `@modelcontextprotocol/sdk` is not a dependency yet; it adds bundle size to `dist/extension.js` and
   the bridge. A hand-written JSON-RPC subset is possible but must track the protocol.
6. **Guides name the tool.** `guides["usage"]`, the skill and the board guides say `persephone_call`. They must say
   "the `call` tool (`persephone_call` in VS Code chat, `call` on the `persephone-vscode` MCP server)".
7. **Design rule reversal.** CLAUDE.md ("No MCP server") and the roadmap's agent-access section change with this epic.

## Decisions (main session, autonomous run 2026-11-28)

The user asked for the epic to run autonomously; these settle concerns 1–5:

1. **Runtime:** the bridge runs with `node` when the setup command finds it on PATH; otherwise the config uses the VS
   Code executable (`process.execPath`) with `ELECTRON_RUN_AS_NODE=1`.
2. **Workspace:** the bridge uses its working directory (stdio clients start servers in the project folder), then MCP
   `roots` if sent, then `--workspace <path>` / `PERSEPHONE_VSCODE_WORKSPACE`, then the only window. Verified at the
   exit check (the bridge logs its choice to stderr).
3. **Off by default:** setting `persephoneBoards.mcp.enabled` (default `false`, scope `application`, so one
   setup covers every window); the setup command turns it on.
4. **Session allow per method kind** (the classifier's target method), plus Deny and Allow once.
5. **No SDK:** a small hand-written MCP subset (JSON-RPC 2.0: `initialize`, `notifications/initialized`, `ping`,
   `tools/list`, `tools/call`). Streamable HTTP with plain JSON responses (no SSE; `GET` → 405), newline-delimited
   JSON on stdio. Protocol version negotiated from the client's `initialize` (supported: `2025-06-18`, `2025-03-26`,
   `2024-11-05`).

US-047 (client verification) is folded into these decisions and the exit check; it gets no document.

## Linked Tasks

Task documents are written when each task is investigated (sonnet-dev flow). IDs start at US-047: US-046 is named as a
possible follow-up in the US-044 document.

| Task | Title | Depends on | Status |
|---|---|---|---|
| US-047 | Verify client behaviour; pick the MCP SDK; settle concerns 1–5 (folded into **Decisions** above and the exit check) | — | done |
| [US-048](../tasks/US-048-mcp-window-server/README.md) | Window MCP server: localhost streamable HTTP, token, `Host`/`Origin` checks, registry file, the `call` tool on `callAdapter`, server instructions, on/off setting and lifecycle | US-047 | done |
| [US-049](../tasks/US-049-mcp-confirmation/README.md) | Confirmation of non-read calls in VS Code (modal with classifier detail; session allow; timeout = deny); Restricted Mode refusal. **Superseded by US-068** (confirmation removed) | US-048 | done |
| [US-050](../tasks/US-050-mcp-bridge/README.md) | Bridge `persephone-vscode`: stdio server, stable install path, window selection, relay, errors | US-048 | done |
| [US-051](../tasks/US-051-mcp-setup-docs/README.md) | Setup command, README, guides and skill wording for both transports; roadmap and CLAUDE.md design rule | US-049, US-050 | done |
| US-052 | Exit check: Claude Code for VS Code builds a board in an empty workspace through MCP; two-window routing | US-051 | done (partial: see Exit check) |
| [US-053](../tasks/US-053-extension-settings-page/README.md) | Extension settings page and gear button next to Refresh (MCP status and setup, board folders, editor associations) | US-051 | done |

## Exit check

Verified 2026-11-28 in the user's VS Code 1.148 (the `test` workspace): the setup command added `persephone-vscode` to
Claude Code (`claude mcp list`: connected); a stdio client started in that folder got `initialize`, `tools/list` (`call`),
the overview and `boards.list` through the bridge (window chosen by cwd); a non-read (`boards["csv-editor"].reload`)
waited for the VS Code dialog (native, so not visible over CDP) and ran after it was answered; no token / wrong token
401, foreign `Host` / `Origin` 403, listener on 127.0.0.1 only. Still open: an agent session in Claude Code for VS Code,
and two windows.

- [ ] Claude Code for VS Code, in an empty workspace, lists `persephone-vscode` and uses `call` without hints.
- [ ] It creates a board, opens it and checks it (errors, console, snapshot) to working (originally with confirmed non-read calls; confirmation removed by US-068).
- [ ] With two windows open, each agent drives its own window.
- [ ] With the server off, nothing listens and no registry file exists.
