---
id: US-049
kind: task
title: Confirmation of non-read MCP calls in VS Code
status: done
epic: EPIC-009
priority: high
dependsOn: [US-048]
created: 2026-11-28
updated: 2026-11-29
completed: 2026-11-29
tags: [mcp, agent, security, confirmation]
---

# US-049: Confirmation of non-read MCP calls in VS Code

**Epic:** [EPIC-009](../../epics/EPIC-009.md). Builds on [US-048](../US-048-mcp-window-server/README.md).

## Goal

A call that reaches the `call` tool over MCP and is not a read (a method call or an assignment) is shown to the user in
VS Code and runs only after they allow it. The MCP client's own "allow this tool" covers every path of `call` at once, so
it cannot do this job.

- Reads run at once.
- A non-read shows a **modal** `vscode.window.showWarningMessage` with the same wording the chat tool uses, and three
  answers: **Allow once**, **Allow for this session** (only for low-risk method kinds), **Deny**.
- No answer within the timeout is a Deny. A Deny is an MCP tool result with `isError: true` and a clear message.
- Restricted Mode refusal stays where it is (`callAdapter`): no dialog is shown in an untrusted workspace.
- The decision logic is separate from the dialog and unit-tested without `vscode`.

## Background

Verified against the source and `node_modules/@types/vscode/index.d.ts`.

### What exists

- `src/agent/callClassifier.ts`: `classifyCallDetailed(input, root)` returns `{ kind: 'read' | 'method' | 'assign',
  detail?: { title?, text }, caution? }`. It never invokes anything. `detail` comes from a member's `describeArgs`
  (only `screen.click/type/press` and `testInstance.call` have one today), `caution` from the member's `caution` field
  (boards open/reload/create/associate, `commands.execute`, `editors` save, `settings`, `pages` click/type/eval/reload,
  `terminals`, `tabs` close, `extensions` activate, `screen`). Anything the walk cannot follow falls back to `method`, so
  the worst case is an extra prompt, never a missing one.
- `src/chatTool/confirmationText.ts`: `describeCall(input, kind, trusted, extras)` returns `{ invocationMessage,
  confirmation?: { title, message } }`; `confirmation` exists only for a non-read in a trusted workspace. The title is
  `detail.title` or `'Persephone: run a VS Code action'`; the message is `"<method call|assignment> on path: <path>; <args
  preview or detail>"` plus a second line with the caution. All text is passed through `plain()` (control characters
  collapsed) so agent-controlled text cannot fake layout. It imports only types from `callClassifier` and `callInput`,
  no `vscode`, so it is reusable by the MCP side as is.
- `src/agent/callAdapter.ts`: `invoke` classifies again, returns `restrictedModeRefusal(path)` for a non-read when
  `isTrusted()` is false, and with `readsOnly: true` refuses a call that is no longer a read (the "the tree changed" guard).
- `src/agent/withTimeout.ts`: `raceTimeout(work, ms)` races a promise against a timer without cancelling it, no `vscode`.
  A modal dialog cannot be cancelled either, which is the same situation.
- `src/chatTool/persephoneCallTool.ts` (`prepareInvocation`) is the chat path: parse, classify, `describeCall`, hand the
  `confirmationMessages` to VS Code. The MCP path must do the same steps itself because VS Code is not in the loop.
- `vscode.window.showWarningMessage(message, options, ...items)`: `options: MessageOptions { modal?, detail? }`; `detail` is
  only shown for modal messages; items may be `MessageItem { title, isCloseAffordance? }`. The thenable resolves to the
  chosen item or `undefined` when dismissed. A modal always has a cancel (Escape / close) that resolves `undefined`.
  Nothing in the API closes a message programmatically (no cancellation token), so a timed-out dialog stays on screen
  until the user dismisses it.
- `src/test/chatTool/confirmationText.test.ts` is the precedent for wording tests (plain text, caution as second line).
- `src/agent/nodes/boardsNode.ts` member names (for the session policy): board node `open`, `reload`, `associate`,
  `dissociate`, `pages` (node), `files`; `boards.create`, `boards.pages`; `pagesNode.ts` page members `click`, `type`, `eval`,
  `reload` (methods) and `snapshot`, `waitFor` (read-only).

### Design

```
tools/call -> gatedInvoker.invoke(raw)
  parseCallInput(raw)            error  -> adapter.invoke(raw) answers the error (no dialog)
  classifyCallDetailed(input)    read   -> adapter.invoke(raw, { readsOnly: true })
  not trusted                    ->      adapter.invoke(raw)   (the adapter returns the Restricted Mode refusal)
  session key allowed?           yes    -> adapter.invoke(raw)
  confirm(request)               once / session -> adapter.invoke(raw)   deny / timeout -> isError result
```

Modules (one job each):

| Module | Job | `vscode`? |
|---|---|---|
| `src/mcp/sessionKey.ts` | `sessionKeyOf(input, parsePath)`: the pattern key and the eligibility rule (below) | no |
| `src/mcp/confirmationPolicy.ts` | `createConfirmationGate({ classify, isTrusted, confirm, parsePath, sessionAllows })`: the decision logic. Pure. | no |
| `src/mcp/gatedInvoker.ts` | `createGatedInvoker({ adapter, gate })` returning `{ invoke(raw): Promise<CallOutcome> }`; the thing `callTool.ts` (US-048) calls instead of the adapter | no |
| `src/mcp/confirmDialog.ts` | `createVsCodeConfirm({ timeoutMs, showWarning })`: the `confirm` port on `showWarningMessage` + `raceTimeout`; serializes dialogs through a queue | yes |
| `src/mcp/mcpServerController.ts` | (US-048) wires the gated invoker; clears the session set on stop | yes |

`callTool.ts` of US-048 takes a plain `invoke(raw)` dependency, so this task replaces its `readsOnly: true` wiring without
touching the protocol module.

### The session key (decision)

"Per method kind" in the epic means the target method, and it must be derived from the classifier's input, because
`CallClassification` does not return the member name. Derive it from the parsed path with `parsePath` from `ai-vision`
(`loadAiVision()`; segments are `member` / `call` carrying `name`, and `index` carrying a key; verified in
`node_modules/ai-vision/dist/core/path-parser.d.ts`):

- Join member and call names with `.`; replace each index segment with `[]`; ignore literal args and index values.
  `boards["clock"].pages["p1"].click` and `boards["map"].pages["p2"].click` both become `boards[].pages[].click`.
- An assignment (`input.value !== undefined`) gets the prefix `=`, so allowing a method never allows writing a property
  with the same path.
- Arguments are never part of the key. A session allow is therefore "this kind of action, with any arguments".

Because "any arguments" is dangerous for `commands.execute("workbench.action.terminal...")`, `terminals.run("rm -rf")` or
`pages.eval("...")`, **Allow for this session is offered only for a short allow-list of low-risk keys**, and every other
non-read asks every time (the dialog then has only Allow once / Deny). Allow-list (exact keys):

- `boards.create` (writes a new board folder into `.boards`)
- `boards[].open`, `boards[].reload` (open and reload a board; permission prompts still come from the trust flow)
- `boards[].pages[].click`, `boards[].pages[].type`, `boards[].pages[].reload`
- `boards.pages[].click`, `boards.pages[].type`, `boards.pages[].reload`

These are exactly the steps of the build and debug loop in `guides["boards"]` (create, open, reload, click, type) that
cause the fatigue named in the epic's concern 4. Never eligible, by omission: `commands.execute`, `terminals.*`,
`tasks.run`, `settings.*` (methods and assignments), `extensions.*`, `editors.*`, `tabs.*`, `boards[].associate`,
`boards[].dissociate`, `boards.pages[].eval`, `testInstance.*`, `screen.*`, and every assignment. A call whose
classification has a `detail` (`describeArgs`: screen and testInstance) is also never eligible, whatever its key.

Key list lives in one constant in `sessionKey.ts` with a test that **every key resolves in the real tree**: walk
`createAgentTree` with fake ports (as `src/test/agent/boardsNode.test.ts` does) and assert each listed member exists and is a
method, so a rename of a node fails the test instead of silently making a key dead.

Scope of "session": in memory, per window, shared by every MCP client of the window's server (the server issues no session ids).
It is cleared when the server stops (setting off, reload, deactivate). It is **not** persisted. It is separate from
`SeenKindsSession`.

### Dialog

- Built with `describeCall(input, kind, true, { detail, caution }).confirmation`; shown through
  `showWarningMessage(title, { modal: true, detail: message }, allowOnce, [allowSession,] deny)` where the items are
  `{ title: 'Allow once' }`, `{ title: 'Allow for this session' }` and `{ title: 'Deny', isCloseAffordance: true }`.
  The modal's title is prefixed with the origin: `MCP agent: <title>` so the user can tell this prompt from VS Code chat.
  The detail text keeps `describeCall`'s message (first line what and with what, second line the caution), plus a final
  line `Session allow covers: <key>` when Allow for this session is offered, so the user sees what they are allowing.
- `undefined` (Escape, close) and `Deny` are a deny. Unknown items are a deny.
- Modal dialogs queue in VS Code, but this module serializes them itself (a promise chain) so two concurrent calls show one
  dialog at a time; **after a wait the session set is checked again** (an "Allow for this session" answered meanwhile covers
  the next call without a second dialog). At most **5** calls may wait; a sixth is denied at once with "too many pending
  confirmations".
- **Timeout = 120 000 ms** (`CONFIRMATION_TIMEOUT_MS`), measured from the moment the dialog is shown, applied with
  `raceTimeout`. Reasoning: long enough for a user who looked away to come back, short enough that an agent is not blocked
  indefinitely; MCP clients also have their own tool timeouts. After the timeout the call is denied with a message that says
  "no answer within 120 s". The dialog stays on screen (no API closes it); if the user answers it later, the answer is
  ignored and the call is not run (the result is already sent). Concerns 2.
- The timeout and the dialog are injected (`timeoutMs`, `showWarning`), so tests use a fake dialog and a tiny timeout.

### Deny result

`{ blocks: [message], images: [], isError: true }` where `message` is one of:

- Deny: `Denied: the user did not allow "<path>" in VS Code. Do not repeat the call; ask the user what to do instead.`
- Timeout: `Denied: no answer from the user within 120 s for "<path>". Ask the user to confirm in VS Code, then try again.`
- Too many pending: `Denied: too many confirmations are waiting in VS Code. Wait for the user to answer them.`

`<path>` is the path through the same `plain()` collapsing (it is agent text), shown as `(no path)` when empty.

### Edge cases

- **Invalid input** (`parseCallInput` error): no dialog; `adapter.invoke(raw)` returns the error.
- **Read that changes into a non-read**: reads are invoked with `readsOnly: true`, so the adapter refuses one that stopped
  being a read between classification and run.
- **Confirmed call whose classification changes before it runs**: the user confirmed what they were shown; the adapter runs
  it (no `readsOnly`). The window of change is milliseconds; acceptable and noted.
- **Restricted Mode**: `isTrusted()` false skips the dialog and lets the adapter return `restrictedModeRefusal`; this task
  does not duplicate that text.
- **Agent disconnects while a dialog is open**: not detected (no cancellation path into `showWarningMessage`); the answer
  is used for an HTTP response nobody reads. Same as the chat tool's behaviour when a user cancels.

## Implementation plan

- [x] `src/mcp/sessionKey.ts`: `sessionKeyOf`, `SESSION_ELIGIBLE_KEYS`, `isSessionEligible(key, classification)`.
- [x] `src/mcp/confirmationPolicy.ts`: `createConfirmationGate` (classify, trust, session set, `confirm` port, deny
      messages); types `ConfirmationRequest`, `ConfirmationAnswer = 'once' | 'session' | 'deny' | 'timeout' | 'busy'`.
- [x] `src/mcp/gatedInvoker.ts`: `createGatedInvoker`.
- [x] `src/mcp/confirmDialog.ts`: `createVsCodeConfirm` (modal, queue of at most 5, `raceTimeout`, 120 s constant).
- [x] `src/mcp/callTool.ts` / `mcpServerController.ts` (US-048): take `invoke(raw)`; replace the `readsOnly: true` wiring;
      clear the session set on stop. Update the interim refusal text note in US-048's Concerns 1 if still present.
- [x] Tests in `src/test/mcp/`:
  - [x] `sessionKey.test.ts`: key normalisation (`boards["a"].pages["p1"].click` gives `boards[].pages[].click`, while
        `boards.pages["p1"].click` gives `boards.pages[].click`: two distinct keys, both listed), literal args ignored, assignment prefixed `=`, a path with a
        syntax error has no key; every listed key resolves to a method in the fake-port agent tree.
  - [x] `confirmationPolicy.test.ts` (fake classify, fake confirm): read never confirms and passes `readsOnly`; non-read
        confirms; once runs and asks again next time; session runs and does not ask again for the same key but asks for
        another key; a non-eligible key is offered without the session option and a `session` answer from a buggy dialog is
        treated as once; deny and timeout return `isError` with the messages; untrusted skips the dialog; invalid input skips
        the dialog; a call with `detail` is not session-eligible; session set cleared on `reset()`; a queued call re-checks
        the session set; the sixth pending call is `busy`.
  - [x] `confirmDialog.test.ts` (fake `showWarning`): buttons and `isCloseAffordance`; the origin prefix; the session line
        only when eligible; `undefined` is deny; the timeout wins over a never-resolving dialog and a late answer is
        ignored; two concurrent requests produce one dialog at a time.
  - [x] `gatedInvoker.test.ts`: allowed calls reach the adapter with the original input; denied calls never do.
  - [x] Wording: the dialog text equals `describeCall(...).confirmation` for the same input (no second copy of the text).
- [x] `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test`.
- [ ] Manual check (main session): in the isolated test instance, `curl` a `boards.create` call: a modal appears; Deny gives
      `isError`; Allow for this session then a second `boards.create` shows no dialog; `commands.execute` always asks.

## Concerns / Open questions

1. **Allow list vs "per method kind".** The epic's decision 4 says session allow per method kind. A blanket per-method allow
   would make `commands.execute`, `terminals.run` and `eval` one click for the whole session, which defeats the dialog.
   This task keeps the per-method key but offers it only for the allow-list above. The user may want to extend or shrink the
   list; it is one constant.
2. **A timed-out modal stays open.** `showWarningMessage` cannot be closed from the extension. After 120 s the agent is
   told "denied" and the dialog remains until dismissed; a late "Allow once" is ignored (the user may be confused that
   nothing ran). Mitigation: the dialog detail says "This request expires in 120 s." Alternative (not chosen): a non-modal
   notification, which has the same no-close limit and is easier to miss.
3. **Unfocused window.** A modal appears in the window that owns the extension host, which may not be the window the user
   is looking at; the call then times out. The README (US-051) tells the user to keep the window visible while an agent works.
4. **Serialized dialogs and the agent's call timeout.** MCP clients time out tool calls (Claude Code's own limit for MCP
   tools is long but finite). A queue of 5 times 120 s could exceed it; the bridge (US-050) must not add its own shorter
   timeout. The 5-call cap bounds the worst case at 10 minutes. **Codex's default `tool_timeout_sec` is 60 s** (Codex MCP docs), shorter than the 120 s confirmation timeout, so Codex would drop a call whose dialog is still open; the Codex config snippet in US-051 sets `tool_timeout_sec = 600`.
5. **Classifier fallback.** An unknown or mid-path-call target classifies as `method`: it asks and is never session-eligible
   (its key is not on the list), as designed.
6. **No per-board session scoping.** `boards[].pages[].click` is allowed for every board once allowed for one. Boards run in
   a webview with their own manifest permissions, and the trust flow already asked about those.
7. **Persistence across reloads** is deliberately absent; a reload asks again.

## Acceptance criteria

- [ ] An MCP read (`call` with no path, `guides[...]`, `boards.list`) never shows a dialog.
- [ ] An MCP non-read in a trusted workspace shows a modal with the chat tool's wording (`describeCall`), the caution line,
      and Allow once / Allow for this session / Deny; the call runs only after Allow.
- [ ] Deny and Escape return `isError: true` with a message that tells the agent not to repeat the call.
- [ ] No answer within 120 s is a deny; a late answer does not run the call.
- [ ] Allow for this session is offered only for the listed keys and covers that key (any arguments, any board) until the
      server stops; `commands.execute`, `terminals.*`, `eval`, settings and every assignment ask every time.
- [ ] Restricted Mode returns the adapter's refusal and shows no dialog.
- [ ] Two concurrent non-reads show one dialog at a time; a sixth waiting call is denied.
- [ ] Decision logic and dialog adapter are unit-tested with fakes; the gate and policy modules import nothing from `vscode`.
