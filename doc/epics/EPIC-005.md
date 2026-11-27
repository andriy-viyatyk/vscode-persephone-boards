---
id: EPIC-005
kind: epic
title: Agent `call` in VS Code Chat
status: done
phase: 4
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# EPIC-005: Agent `call` in VS Code Chat

## Context

**Roadmap phase:** [Phase 4 — Agent `call` in VS Code chat](../roadmap.md#phase-4--agent-call-in-vs-code-chat).
The MCP investigation (2026-11-27) found that VS Code's agent chat can use an extension's
**language model tool** directly, with no server and no setup, while external CLI agents need MCP.
User decision (2026-11-27): build the chat tool first; the MCP server moves to Phase 5 and will serve
the same tree.

**Later decision (2026-11-27, after completion):** the MCP server was dropped from the plan; the chat
tool is the only agent endpoint (see the roadmap's "Agent access"). Phase 5 mentions below are historical.

## Overview

The extension registers one language model tool, `call`, backed by an
[ai-vision](https://github.com/andriy-viyatyk/ai-vision) object model of VS Code (`CallTree`). An
agent in VS Code chat starts from `call` with no path, reads the overview and its hints, and goes
down to the branch it needs: commands, settings, editors and tabs, terminals, tasks, workspace,
diagnostics, extensions. The tree is built so the Phase 5 MCP server can reuse it unchanged.

## Goals

- **Chat tool:** `call` appears in VS Code agent mode as soon as the extension is installed; no
  configuration.
- **CallTree:** the nodes listed in the roadmap, each with `kind`, `summary`, members and `$help`;
  unknown names return the valid list (ai-vision behaviour).
- **Transport-neutral:** the tree and the call adapter know nothing about the chat tool, so Phase 5
  only adds a transport.
- **Exit:** an agent in VS Code chat, starting from `call` with no path, changes a setting, opens a
  split editor and runs a task.

## Decisions (made while planning, 2026-11-27)

- **Tool registration.** `contributes.languageModelTools` declares the tool and
  `vscode.lm.registerTool` implements it (both in VS Code 1.101, our minimum). The input schema
  follows the ai-vision adapter: `path` (string), `args` (array), `value` (any), `maxLength`
  (number). The description is the generalized ai-vision `call` description. Tool name
  **`persephone_call`**, `toolReferenceName` **`persephone`** (the user writes `#persephone`),
  `canBeReferencedInPrompt: true` (user decision, 2026-11-27).
- **Confirmation.** VS Code always asks the user to confirm an extension tool. `prepareInvocation`
  returns a short message naming the path (and that it is a method call or an assignment), so the
  user sees what they allow. Read-only calls (no `args`, no `value`) could skip the confirmation if
  VS Code lets the tool decide; the task verifies what 1.101 allows.
- **ai-vision as a dependency.** The npm package `ai-vision` (ESM-only, no runtime dependencies) is
  bundled by esbuild into our CommonJS bundle. The task verifies the bundle and the version.
- **Kinds seen per session.** ai-vision keeps a `seenKinds` set per agent session so repeated hints
  are short. The tool API in 1.101 gives no chat-session id; the task decides between one set per
  window (cleared after an idle period) and none.
- **Results.** Text parts: the JSON result (or error) and the hint, as in the ai-vision adapter,
  with a length cap so a huge result cannot flood the chat.
- **Module layout (one job per module).** `src/agent/` for the transport-neutral part (call adapter,
  root node, guides); one module per tree node under `src/agent/nodes/`; `src/chatTool/` for the
  language model tool. Phase 5 adds `src/mcp/` next to it.
- **Security.**
  - The user's confirmation in VS Code chat is the gate; no allow-list of commands in this epic.
  - **Restricted Mode:** read-only calls work; method calls and assignments are refused with a
    message saying the workspace is not trusted. VS Code chat agent mode may be unavailable in
    Restricted Mode anyway; the rule keeps Phase 5 safe too.
  - Settings writes go to the user or workspace target the agent names (default: workspace when a
    folder is open); the result reports where it was written.
- **Out of scope:** the MCP server (Phase 5); the `boards` node and the board debug channel
  (Phase 6); `screen` and the test instance (Phase 7); the `debug` node (Backlog if nothing needs
  it).

## Linked Tasks

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-022 | Chat tool and tree skeleton: `ai-vision` dependency and bundle, `languageModelTools` contribution, `call` tool with confirmation message, transport-neutral adapter (length cap, seen kinds, Restricted Mode rule), root node with overview and `guides` | `package.json`, `src/agent/` (new), `src/chatTool/` (new), `src/extension.ts` | Completed |
| US-023 | `commands`, `settings` and `extensions` nodes | `src/agent/nodes/` | Completed |
| US-024 | `editors`, `tabs` and `workspace` nodes (open, split, close, layout, tab groups, folders, find files) | `src/agent/nodes/` | Completed |
| US-025 | `terminals`, `tasks` and `diagnostics` nodes | `src/agent/nodes/` | Completed |
| US-026 | Guides, README section and exit check | `src/agent/`, `README.md`, `doc/` | Completed |

Order: US-022 first (everything builds on it); US-023, US-024 and US-025 one at a time (each adds
to the root node's member list); US-026 last.

## Exit check

1. `npm test` passes; `npm run lint` clean.
2. Tests invoke the tool through `vscode.lm.invokeTool` (or the adapter directly where the test host
   has no chat): no path returns the overview with every node; an unknown member returns the valid
   list; each node's `$help` is non-empty.
3. In the isolated test instance: `call` changes a setting, opens a file in a split editor and runs
   a task (driven through the adapter by a test script, since the test instance has no Copilot
   login).
4. In Restricted Mode, a method call is refused and a read works.
5. No extension-host errors.
6. The user, in their own VS Code with Copilot agent mode, asks the agent to change a setting, open a
   split editor and run a task; the agent does it through `call`, starting from no path.

**2026-11-27:** steps 1-5 passed in the isolated dev instance (details in
[US-026 Exit check results](../tasks/US-026-guides-readme-exit/README.md#exit-check-results-2026-11-27)). The
tool was driven through `lm.invokeTool` with `npm run dev:call` (the dev instance has no Copilot), with VS Code's
real confirmation dialogs. Defects found and fixed on the way: the root resolved nodes through `provide`, which the
first classifier could not follow; options objects silently ignored unknown keys; ranges refused the `$range` form;
the overview still described all method calls as confirmed. Step 6: the user asked to complete the epic the same day; epic completed.

