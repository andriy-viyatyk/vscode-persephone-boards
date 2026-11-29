---
id: US-068
kind: task
title: "Agent calls run without per-call confirmation (Persephone parity)"
status: done
priority: medium
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [mcp, chat-tool, confirmation, security, docs]
---

# US-068: Agent calls run without per-call confirmation (Persephone parity)

## Goal

The `call` tool asks nothing per call, as in Persephone. The agent's one grant is the user's own decision to enable it: turning on the MCP
server (`persephoneBoards.mcp.enabled`, off by default) and approving the tool in the MCP client, or using the chat tool. Through it the agent reaches the
whole ai-vision tree with no extra dialog: VS Code commands, settings, terminals, tasks, editors, `boards.create/open/reload/associate`, board pages
(`click`, `type`, `eval`, ...), the isolated test instance, and the connected board models (`pages[...].app` methods and assignments). An interactive
agent-to-board session (Agent Chess `move`, `say`, `waitForTurn`) then runs without a dialog per action.

## Decision (the user's, final)

The motivating problem was a modal per board-defined call (observed live with Agent Chess: `app.userMove("e4")`, `waitForTurn(60)`). The first plan was a
per-page grant ("Allow for this board page", board-declared cautions such as chess `newGame` / `resign` still asking). The user rejected it and chose
**whole tree, like Persephone** over "board actions only". The per-page grant, per-method session keys, a board-wide grant and a manifest opt-in key are
not pursued. The user authorised changing the CLAUDE.md design rule that says the MCP server "confirms non-read calls in VS Code".

What stays:

- **Restricted Mode** (untrusted workspace): a non-read is refused with the existing refusal text, no dialog. This is a refusal, not a confirmation.
  It lives in the shared resolver (`restrictedModeRefusal`, `src/agent/callResolve.ts:11-14`), so MCP, chat and board calls get it from one place; the
  board-model second gate `PageApp.send` stays (`src/debug/pageApp.ts:179-181`).
- The **board-side `persephone.call`** gate (US-054: `appScripting` plus the board trust prompt, blocked branches such as `testInstance`, `screen`,
  `boards.pages`, self-escalation blocks on `persephoneBoards.` and `security.workspace.trust.` settings) is a different feature: unchanged
  (`src/agent/boardCall.ts`, `src/agent/boardCallFilter.ts`, `doc/persephone-subset.md` section 2.7).
- MCP transport security: 127.0.0.1 only, random token, off by default (`src/mcp/httpAuth.ts`, `src/mcp/mcpHttpServer.ts`, setting default `false` at
  `package.json:103-107`).
- Descriptor `caution` texts stay as information for the agent (as in Persephone).

## Background (verified findings: the justification)

### What the extension does today

- MCP path: `createConfirmationGate.decide` lets a read run, passes an untrusted workspace to the adapter's Restricted Mode refusal with no dialog, and
  otherwise asks `confirm` (`src/mcp/confirmationPolicy.ts:67-98`; session allow `:81-95`; 120 s expiry `:10`). It is built in `src/mcp/mcpServerController.ts:69-75`
  and wrapped by `createGatedInvoker` (`src/mcp/gatedInvoker.ts:10-19`), which passes `readsOnly: true` to the adapter for reads (`:17`). The dialog is
  `src/mcp/confirmDialog.ts` (Allow once / Allow for this session / Deny, queue of at most 5, timeout is a deny, `:121-208`). Session allow keys come from
  `src/mcp/sessionKey.ts` (allow-list `:13-23`).
- Chat-tool path (separate code, does not use the gate): `PersephoneCallTool.prepareInvocation` returns `confirmationMessages` for any non-read in a trusted
  workspace (`src/chatTool/persephoneCallTool.ts:30-44`); `invoke` calls `adapter.invoke` directly (`:17-28`). Text from `describeCall`
  (`src/chatTool/confirmationText.ts:85-110`, also used by `confirmDialog.ts:147-158`).
- Board-defined actions never qualified for a session allow (not in `SESSION_ELIGIBLE_KEYS`), so every `app` call showed the dialog; the shape has no
  `readOnly` (`node_modules/ai-vision/dist/core/remote-types.d.ts:18-22`; `src/debug/appProtocol.ts:124-160`) and every method carries a caution
  (`appProtocol.ts:28-30`, `:132-134`).

### What Persephone does (verified in `C:\projects\persephone`, HEAD 9eefca93)

- It does not confirm agent calls, including board model calls. The MCP `call` tool (`src/main/mcp/tools/call-tools.ts`) and the renderer bridge
  (`src/main/mcp/renderer-call.ts`) contain no confirm / approve / trust / permission logic (grep: no match), and nothing under `src/main/mcp/` implements a
  per-call approval. The only "allow" there is the user setting "Allow main-process scripts" (`src/main/mcp/ai-vision/main-script-gate.ts:4`,
  `main-services.ts:103`) and the audio "caller approval policy" (`assets/guides/agents/audio.md:12`).
- Protection there is trust of the board, not the call: the page model registers only when `boardRegistry.isPermitted(boardRoot)`
  (`src/renderer/editors/board/model/BoardAiVisionChannel.ts:79`; rechecked at `:98`, `:110`, `:292`, `:312`; otherwise "The board has no trusted AiVision
  root.", `:318`); trust is per exact board-root folder (`assets/guides/agents/board-review.md:41`). `caution` is information for the agent
  (`assets/guides/agents/ai-vision.md:119`); in-board dialogs are discouraged because "there is no human on that call path" (`ai-vision.md:251-253`).
- This extension has no per-board trust step for models (workspace trust only; manifest permissions are granted separately). The user accepts that
  difference: the grant is enabling the server.

### VS Code chat tool after the change (verified / unverified)

- **Verified** (`node_modules/@types/vscode/index.d.ts:21109-21115`): `PreparedToolInvocation.confirmationMessages` is optional, and "The presence of this
  property indicates that the user should be asked to confirm before running the tool". `prepareInvocation` "can also signal that a tool needs user
  confirmation before running, if appropriate" (`:21075-21078`). So an extension that omits it does not request a confirmation. The existing test already
  shows reads running with `confirmationMessages === undefined` (`src/test/chatTool/persephoneCallTool.test.ts:39`).
- **Unverified here** (not in the d.ts, it is VS Code / Copilot Chat product behaviour): whether VS Code or the chat client still shows its own generic
  approval for a tool that returns no `confirmationMessages` (for example a first-use or per-tool approval, a `chat.tools.*` auto-approve setting). The d.ts
  documents no such prompt. `doc/roadmap.md:51` and `:195` state that VS Code asks the user to confirm extension tools once per session, workspace or always;
  that statement was written from observation of the current behaviour and needs a manual check in the test instance after the change. The result decides
  the wording of the docs ("the chat tool relies on VS Code's own approval" vs "no approval at all").

## Implementation plan

Verified by reading who uses what: `confirmationPolicy.ts`, `confirmDialog.ts`, `gatedInvoker.ts` and `sessionKey.ts` are imported only by each other and by
`src/mcp/mcpServerController.ts:14-16`; `describeCall` / `confirmationText.ts` are used by `persephoneCallTool.ts:6` and `confirmDialog.ts`; `mcpStatus.ts`
and `serverInstructions.ts` do not import the gate (`serverInstructions.ts` only carries text). Tests touching them: `src/test/mcp/confirmationPolicy.test.ts`,
`confirmDialog.test.ts`, `gatedInvoker.test.ts`, `sessionKey.test.ts`, `src/test/chatTool/confirmationText.test.ts`, `persephoneCallTool.test.ts`,
`src/test/agent/appNode.test.ts`, `screenNode.test.ts` (they matched `describeCall` / confirmation helpers; re-check each).

### Code

- [x] `src/mcp/mcpServerController.ts`: drop the gate, `createVsCodeConfirm` and `createGatedInvoker` (`:14-16`, `:69-75`); call `adapter.invoke` directly; remove
  the `reset` plumbing (`:45`, `:57`, `:95`, `:148`) if nothing else needs it.
- [x] Delete `src/mcp/confirmationPolicy.ts`, `src/mcp/confirmDialog.ts`, `src/mcp/gatedInvoker.ts`, `src/mcp/sessionKey.ts` and their four tests in `src/test/mcp/`.
  `src/mcp/callTool.ts` keeps `InvokeCall`; check `runCallTool` callers.
- [x] `src/agent/callResolve.ts` / `callAdapter.ts`: the `readsOnly` option existed only so the gate could assert "classified as read, stays a read"
  (`gatedInvoker.ts:17`); verify whether the chat tool or boards use it, then remove it or leave it. The Restricted Mode refusal stays untouched.
- [x] `src/chatTool/persephoneCallTool.ts`: `prepareInvocation` returns only `invocationMessage` (keep the "Refused: ... (Restricted Mode)" text for an untrusted
  workspace); drop `confirmationMessages`. `src/chatTool/confirmationText.ts`: reduce `describeCall` to the invocation message and the Restricted Mode text
  (rename if clearer, e.g. `callProgressText`); update `src/test/chatTool/confirmationText.test.ts` and `persephoneCallTool.test.ts:35-50`.
- [x] `src/agent/callClassifier.ts` keeps `classifyCall` (the Restricted Mode gate needs read / method / assign); remove what only the dialog used: `detail` /
  `caution` in `CallClassification` (`:122-128`, `:189-199`), `AgentMember.classifyArgs` / `describeArgs` if no node needs `classifyArgs` for classification
  (`src/agent/agentMember.ts:8-17`, `testInstanceNode.ts`, `screenNode.ts`). Decide after reading each user; do not drop `readOnly` / `classifyArgs` while they
  still decide Restricted Mode.
- [x] `src/agent/nodes/testInstanceNode.ts`: `describeForwarded` and `FORWARD_CONFIRM_MAX_CHARS` (`:77`, `:160-172`, `:285-289`) exist so a forwarded call fits a
  dialog; remove the size refusal and the dialog text (keep the classification memo and `expect: 'read' | 'mutation'` guard if it also protects Restricted Mode;
  verify in `src/agent/forwardClassMemo.ts`). Update `src/test/agent/testInstanceNode.test.ts:11,232`.
- [x] `src/mcp/bridge/httpRelay.ts:2` and `src/mcp/mcpHttpServer.ts:91`: comments about a pending confirmation; keep the no-timeout behaviour only if still needed
  (long `waitForTurn` / task calls) and reword the comment.
- [x] `src/debug/appProtocol.ts`: keep `CAUTION_PREFIX` / `DEFAULT_CAUTION` (information for the agent, untrusted-text marker). `src/debug/pageApp.ts` unchanged.
- [x] `scripts/dev-instance/call.mjs:3` and `src/chatTool/devInvokeHook.ts:3` (comments mentioning confirmation).

### Text that tells the agent "ask / confirm" (each hit to change)

- [x] `src/agent/agentTree.ts:135` (root overview line: "other method calls and assignments ask the user to confirm"); comment `:4`.
- [x] `src/agent/guides/guidePages.ts:14-16`, `:65-66` (section "Confirmation and trust"), the "(confirmed ...)" suffixes at `:77`, `:86`, `:91`, `:94`, `:108-114`,
  `:119`, `:125-131`, `:219`, `:288` ("No confirmation is ask..." check wording), `:318-324`, `:339-344` (section "Confirmed or free").
- [x] `src/agent/nodes/boardsNode.ts:146-156`, `:165-167` ("CONFIRMED"); `pagesNode.ts:131-136`; `commandsNode.ts:46`; `settingsNode.ts:52-53`;
  `extensionsNode.ts:52-54`; `tasksNode.ts:65-66`; `terminalsNode.ts:82` (`RUN_CAUTION`), `:90-94`, `:170`; `screenNode.ts:3`, `:91-93`; `testInstanceNode.ts:3-4`, `:124-125`.
  Replace "CONFIRMED" with nothing or "acts on the window" and "(the user confirms)" with the real effect; keep Restricted Mode refusal text and cautions.
  The "ask the user" hits in `boardsPort.ts:222` (slots) and `tabsNode.ts:139-311` (VS Code's own unsaved-changes prompt) are unrelated: keep.
- [x] `src/mcp/serverInstructions.ts:10-11` ("confirmed by the user ... If a call is denied, do not repeat it"); `src/mcp/callToolDefinition.ts:35`;
  `package.json:546` (`modelDescription`: "Reads need no confirmation; method calls and assignments ask the user ..."); `package.json:107` (setting
  `markdownDescription`: "non-read calls are confirmed in VS Code").
- [x] `src/extensionSettings/pageHtml.ts:30` ("Calls that change anything are confirmed in VS Code") and the MCP setup texts in `src/mcp/setup/` (see Concerns).
- [x] `skills/persephone-boards/SKILL.md:20`, `:26` ("the user confirms").

### Docs (each hit to change; history documents are not edited)

- [x] `CLAUDE.md:131-132` (Design rules, "Agent surface"). Current: "The MCP server is off by default, listens on 127.0.0.1 only with a token, and confirms
  non-read calls in VS Code." New: "The MCP server is off by default and listens on 127.0.0.1 only with a token; enabling it is the user's grant, and its calls run
  without per-call confirmation, as in Persephone (Restricted Mode still refuses non-reads in an untrusted workspace)." Also line 2 ("one `call` tool ... covers")
  needs no change.
- [x] `doc/roadmap.md:51` (agent endpoint row), `:88` (architecture row `McpConfirmation`: remove), `:178-182` (phase text), `:195`, `:211-212` (open question 4 answer).
- [x] `doc/epics/EPIC-009.md:41`, `:65-67`, `:86-87`, `:105`, `:138` and the task table row for US-049 (`:122`): mark as superseded by US-068; the epic is completed,
  so add a note rather than rewriting.
- [x] `doc/persephone-subset.md:969` (change 3: "every method call and assignment is confirmed" becomes "refused in Restricted Mode, no per-call confirmation, as in
  Persephone"); `:1011` stays. Add a line in section 2.5 that board-model methods run without confirmation, because Persephone confirms nothing.
- [x] `README.md:53` and `guides/agents.md:33`, `:66-68` (section "Confirmations"), `:90` (test instance safety line: "need your confirmation"); `doc/dev-instance.md:18`.
- [x] Mark `doc/tasks/US-049-mcp-confirmation/README.md` and the US-048/US-050-era notes as history: do not edit; the completed list (`doc/tasks/completed.md`) gets
  a one-line "superseded by US-068" only when this task completes.
- [x] Grep to run before closing (list the hits changed in the task notes): `confirm`, `Allow once`, `Allow for this session`, `ask the user`, `asks you`, `session allow`,
  `CONFIRMED`, `confirmed` over `src/`, `guides/`, `skills/`, `doc/` (excluding `doc/tasks/US-0*` history), `README.md`, `package.json`, `CLAUDE.md`.

### Implementation notes (Sonnet)

- `readsOnly` stays: the forwarded-call hook (`src/vision/forwardHook.ts`) uses it. `describeCall` moved to `src/chatTool/callProgressText.ts` and returns the invocation message only.
- Optional cleanup left in place: `CallClassification.detail` / `caution`, `AgentMember.describeArgs` (still used by `screenNode`, tested), `classifyArgs` (decides Restricted Mode).
  Removed: `describeForwarded`, `FORWARD_CONFIRM_MAX_CHARS` and the size refusal in `testInstanceNode`.
- The setup command's quick pick placeholder and the settings page / `package.json` setting text carry the "without asking each time" warning; no separate one-time modal (user decision, open).
- `doc/roadmap.md:195` and `:51` were reworded neutrally about VS Code's own chat approval; the manual check (below) decides the final wording.
- `npm test`: 2222 + 9 + 4 passing, lint and typecheck clean.

### Verification (main session, isolated test instance)

- [x] MCP: `commands.execute`, `terminals.run`, `settings.update`, `boards.create/open/reload`, board page `click/type`, `app` methods and an Agent Chess
  `say` / `move` / `waitForTurn` loop run with no dialog; a read still returns; an untrusted workspace refuses a non-read with the existing text.
  (Verified 2026-11-29 in the dev instance: `settings.update` / `settings.reset`, `boards["chess"].open()`, and a chess loop `newGame`, `userMove`, `move`,
  `say`, `waitForTurn` with no dialog; `--restricted`: `settings.update` refused with the Restricted Mode text, `workspace.info` returned. `commands.execute`,
  `terminals.run`, `boards.create/reload` and page `click/type` were not called live; they share the same now ungated path.)
- [x] Chat tool: no `confirmationMessages`; record what VS Code itself shows (unverified item above) and put the result in the docs wording.
  (`npm run dev:call` through `lm.invokeTool` played a chess move with no approval shown. An extension-side `lm.invokeTool` may never show VS Code's chat
  approval UI, so what a real chat session (Copilot) shows is still unverified; the docs keep the neutral wording.)
- [x] `npm test` (lint, typecheck, smoke) green after deleting the dialog code (implementer: 2222 + 9 + 4 passing).

## Concerns / Open questions

1. **Security consequence, stated plainly.** With the MCP server enabled, any client that holds the token (read from `~/.persephone-vscode/` registry files by the
   bridge) can run terminal commands, run VS Code commands, change user and workspace settings (including `workbench.editorAssociations`), run tasks, install an extension
   via a command, and execute board code, in this window with the user's rights, with no prompt. A prompt-injected agent has the same reach. Mitigations that stay: off by
   default, localhost plus token, Restricted Mode refusal in untrusted workspaces, cautions as agent-facing information, board-call self-escalation blocks. Not mitigated:
   other local processes of the same user that can read the registry file (same as before for the token; previously the dialog was a second barrier).
2. **Setup wording.** The setup command and settings page must say this before the user turns it on. Texts to change: `package.json:107`, `src/extensionSettings/pageHtml.ts:30`,
   and the prompts in `src/mcp/setup/setupMcpFlow.ts:41-89` / `setupMcpCommand.ts:33` (no consent wording today; verified only that none of them mentions
   confirmation). Proposed line: "Agents connected to this server can run commands, terminals and settings changes in this VS Code window with your rights, without asking each time.
   Enable it only for agents you trust." Consider a one-time modal in the setup command that states it (user decision).
3. **Chat tool unknown.** Whether VS Code still shows its own approval (Background, unverified). If it does, chat and MCP behave differently by VS Code's choice, not ours;
   document it. If it does not, chat has no approval at all and the same security text applies to enabling the tool (it is always registered, unlike the MCP server, which is
   off by default): consider whether that needs a setting. Open for the user after the manual check.
4. **Persephone parity is partial.** Persephone gates a board model by per-board-root trust; here only workspace trust and manifest permissions exist, so a board the
   user merely opened exposes `app` actions to the agent. Agents are told model text is board-written and untrusted (`originNote`, `src/debug/pageApp.ts:163`;
   `CAUTION_PREFIX`); that stays.
5. **Cleanup breadth.** Removing `classifyArgs` / `describeArgs` / `caution` plumbing is optional cleanup; do it only where nothing else reads it (decide per file).
6. **Long-running calls.** Without the dialog queue, the 5-pending cap and 120 s expiry disappear; calls such as `waitForTurn` and `tasks.run` still run to their own timeouts.

## Acceptance criteria

- [x] No dialog or confirmation request is produced by the MCP server or the chat tool for any `call` path in a trusted workspace (commands, settings, terminals, tasks,
  editors, boards, board pages, test instance, `app` methods and assignments).
- [x] An untrusted workspace still refuses every non-read with the existing refusal text and no dialog, over MCP, chat and board calls.
- [x] The board-side `persephone.call` gate behaves as before (tests for `boardCall` unchanged and green).
- [x] `src/mcp/confirmationPolicy.ts`, `confirmDialog.ts`, `gatedInvoker.ts`, `sessionKey.ts` and their tests are gone (or reduced to what remains used), with no dead imports.
- [x] Every text listed above (tree hints, guides, descriptors, `modelDescription`, MCP instructions, settings and setup texts, README, `guides/agents.md`,
  `CLAUDE.md`, roadmap, EPIC-009 note, `persephone-subset.md`) matches the new behaviour; the closing grep leaves only unrelated hits (board `confirm()` dialogs, VS Code's own unsaved-changes prompt, Board Settings reset-all).
- [x] The setup command and the settings page state that agents act without per-call confirmation.
- [x] The chat tool's remaining VS Code-side behaviour is verified in the test instance and stated in the docs (partly: `lm.invokeTool` shows no
  approval; a real Copilot chat session could not be checked without a chat login, so the docs keep a neutral wording).
- [x] `npm test` is green; Agent Chess plays a full move / say / wait loop over MCP with no dialog.

## Related

- Superseded history (do not edit): [US-049](../US-049-mcp-confirmation/README.md) and [EPIC-009](../../epics/EPIC-009.md) confirmation parts
- US-043 (board AI vision), US-054 (board-side `persephone.call`, unchanged)
- [Roadmap](../../roadmap.md)
