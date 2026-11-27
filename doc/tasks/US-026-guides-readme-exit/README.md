---
id: US-026
kind: task
title: Guides, README section and exit check
status: done
epic: EPIC-005
priority: medium
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [agent, docs, chat-tool]
---

# US-026: Guides, README section and exit check

**Epic:** [EPIC-005](../../epics/EPIC-005.md). Written by the main session (small, docs-heavy task).

## Goal

The `call` tree explains itself well enough that an agent in VS Code chat, starting from no path, can change a
setting, open a split editor and run a task without outside help; the README describes the chat tool as it now is;
the sample workspace has a task to run; the epic's exit check is run and recorded.

## Background

- The tree has ten areas now: `guides` (US-022), `commands`, `settings`, `extensions` (US-023), `editors`, `tabs`,
  `workspace` (US-024), `terminals`, `tasks`, `diagnostics` (US-025). The overview is generated from
  `src/agent/agentTree.ts` `NODE_ENTRIES`.
- `src/agent/guides/guidePages.ts` has one page, `overview`, written in US-022: it still says "method calls ask the
  user to confirm" without the read-only methods (US-022 follow-up), and says nothing about the conventions the nodes
  share.
- Shared conventions (verified in the code and the task docs of US-023..US-025): coordinates are 0-based; JSON args can
  revive VS Code types with `{ "$uri": ... }`, `{ "$file": ... }`, `{ "$position": [l, c] }`, `{ "$range": [l, c, l, c] }`
  (`src/agent/reviveArgs.ts`); file targets are workspace-relative paths or absolute paths; reads reach only workspace
  folders and already-open documents; lists are capped with `total` / `shown`; options objects reject unknown keys.
- `README.md` "Agent control" (line ~345) still describes an MCP server as the way in (now Phase 5) and has a short
  "Chat tool" subsection from US-022. `package.json` `description` says "plus an MCP server for AI agent control".
- `samples/workspace` (the dev instance's default workspace) has no `.vscode/tasks.json`, so "run a task" has nothing to
  run there. The dev instance verification used a temporary one.

## Implementation plan

- [x] `src/agent/guides/guidePages.ts`: rewrite `overview` (read-only methods run without confirmation; the shared
      conventions above; how to find things: `<area>.$help`, `search(...)` methods) and add pages
      - `conventions`: paths and targets, 0-based coordinates, revived args, caps and `maxLength`, errors and "Did you mean",
        Restricted Mode;
      - `recipes`: short worked examples with exact `path` / `args`: change a setting (`settings["editor.tabSize"]` then
        `settings.update(...)`), open a file in a split editor (`editors.open(path, { column: "beside" })`), run a task
        (`tasks.search("")` then `tasks.run("<key>")`), run a command (`commands.search(...)` then `commands.execute(...)`),
        run a shell command and read its output (`terminals.run(...)`), find errors (`diagnostics.summary`,
        `diagnostics.query(...)`).
      Every path in a guide must resolve against the real tree (test below).
- [x] `src/agent/nodes/guidesNode.ts`: list the new pages (no structural change expected).
- [x] `package.json` `languageModelTools[0]`: update `userDescription` (it mentions boards, which arrive in Phase 6) and,
      if useful, add one line to `modelDescription` pointing to `guides["recipes"]`. Keep it short.
- [x] `package.json` `description`: "Persephone boards (HTML/JS mini-apps) in VS Code, plus a chat tool that lets AI agents
      control VS Code." (or equivalent; no MCP claim).
- [x] `README.md` "Agent control": rewrite for the current state: the `persephone_call` tool / `#persephone`, what it
      covers (the ten areas, one line each), confirmation and Restricted Mode behaviour, `chat.extensionTools.enabled`,
      the shared conventions in two lines, and a short "Coming next" note (MCP for Claude Code / Codex / Copilot CLI in
      Phase 5; boards and screenshots later). Keep the isolated-instance screenshot paragraph only as "planned".
- [x] `samples/workspace/.vscode/tasks.json`: two small cross-platform shell tasks (e.g. `echo` a line; a task that
      exits with code 1) for trying `tasks.run`. Check that nothing else reads `samples/workspace/.vscode` (dev instance
      seeding, tests).
- [x] Tests (`src/test/agent/guides.test.ts`): every page is non-empty; every `path` written in a guide's code spans
      (extract `path: "..."` / backticked paths in a fixed format you choose for the recipes) resolves on the real tree
      built with fake or real ports without an "is not a member" error — at least the overview and recipe paths; the
      overview lists all ten areas.
- [x] Docs: tick this checklist; EPIC-005 table row.

## Exit check (main session, after implementation)

Recorded in this document's Notes: steps 1-5 of the epic exit check in the isolated dev instance through
`npm run dev:call` (no Copilot there), step 6 by the user.

## Concerns / Open questions

1. Guide paths drift when nodes change: the test resolving every recipe path is the guard.
2. `samples/workspace/.vscode/tasks.json` also appears in the user's F5 session; it is a sample, harmless.

## Acceptance criteria

- [x] `guides` lists `overview`, `conventions`, `recipes`; recipe paths resolve (test).
- [x] README and `package.json` no longer claim an MCP server exists; the chat tool section is current.
- [x] `samples/workspace` has runnable tasks.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass.

## Notes

### Exit check results (2026-11-27)

Isolated dev instance (current stable VS Code), `samples/workspace`, tool driven with `npm run dev:call` through
`lm.invokeTool` (real `prepareInvocation` and confirmation dialogs, answered in the dev window).

| Step | Result |
|---|---|
| 1. `npm test`, lint | Pass: 865 main, 31 + 1 pending fsworkspace, 4 tasksworkspace; typecheck and lint clean. |
| 2. Overview, unknown member, `$help` | No path lists all ten areas; `commands.nope` returns the valid member list; every area's `$help` answers. |
| 3. Setting, split editor, task | `settings.update("editor.tabSize", 2)` confirmed, written to the workspace `settings.json`; `editors.open(".vscode/tasks.json", { column: "beside", selection: { "$range": [2,0,3,0] } })` confirmed, opened in group 2 with the selection; `tasks.run("sample: say hello")` confirmed, exit code 0; `tasks.run("sample: fail")` exit code 1. Also `terminals.run("git --version")` (shell integration, output captured), `settings.reset`, `workspace.find`, `tabs.list`, `diagnostics.summary`. Reads and `search` ran with no dialog. |
| 4. Restricted Mode | `npm run dev:start -- --restricted`: `workspace.info` trusted false; `commands.search("zen")` works; `settings.update`, inline `terminals.run("echo x")` and inline `settings.reset(...)` refused with the Restricted Mode message and no dialog. |
| 5. Logs | No extension-host errors from this extension (only VS Code's own `url.parse` deprecation warning). |
| 6. User in Copilot agent mode | Left to the user; the user asked to complete the epic the same day. |

