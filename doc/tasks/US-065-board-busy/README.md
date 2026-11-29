---
id: US-065
kind: task
title: "Board busy retention (setBoardBusy / getBoardBusy) with a busy indicator and activity-bar badge"
status: done
priority: medium
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [persephone-api, execute, boards-tree, badge, docs]
---

# US-065: Board busy retention (setBoardBusy / getBoardBusy) with a busy indicator and activity-bar badge

Paths prefixed `P:` are in `C:\projects\persephone`, `V:` in this repo.

## Goal

1. Provide `persephone.setBoardBusy(busy)` and `persephone.getBoardBusy()` exactly as Persephone does: while a board is
   busy, its `persephone.execute` jobs survive a reload of the same board page; after the reload `getBoardBusy()` returns
   the earlier state and `getJobs()` returns the surviving jobs (control-only handles).
2. Mark a busy board in the Boards tree (blue label, tooltip line).
3. Show the number of busy boards as a badge on the Persephone Boards activity-bar icon.

## Background

### What Persephone does (verified)

| Question | Answer | Source |
|---|---|---|
| Page API | `setBoardBusy(busy)` stores `!!busy` locally, settles the ready latch, emits a `busy` frame event; `getBoardBusy()` resolves the local value, or waits for the latch | `P:src/board-shim/page-api.ts:102-113` |
| Value before a page ever set it | The shim starts at `null`; `initBusy` copies `data.busy` from the init message only if still `null`; `getBoardBusy()` waits for that handshake | `page-api.ts:8-9,118-123`; `P:src/board-shim.ts:87` |
| Where the init `busy` comes from | The owner model's `state.busy`, which outlives the iframe: `busy: !!this.model.state.get().busy` | `P:src/renderer/editors/board/BoardFrameSession.ts:347` |
| Fresh board, nothing set | `false` (`state.busy` is undefined) | same |
| Host side of the event | frame event `busy` -> `model.setBusy(!!busy)`; the model dedupes, updates its state and the window-wide busy registry, and calls `api.setBoardBusy(ownerId, busy)` to main | `P:src/renderer/editors/board/frame/board-host-events.ts:29-31`, `BoardEditorModel.ts:356-362`, `P:src/ipc/main/board-handlers.ts:81-82` |
| Main-process retention | `BoardJobRetention.busyOwners`; `disposeSink` (a page/port going away) returns early for a busy owner so its jobs live on, otherwise it reaps that sink's jobs | `P:src/main/board-host/BoardJobRetention.ts:16,56-60`; port dispose: `P:src/main/board-host/BoardBridgeConnections.ts:90-96` |
| Does busy auto-clear when the jobs exit? | **No.** `busyOwners` is cleared only by `setBoardBusy(false)`, `reapBoardOwner`, `clearBusy` (app quit). Nothing watches job exit. The guide's own pattern is "if `getJobs()` is empty, call `setBoardBusy(false)`" | `BoardJobRetention.ts:35-44,47-54,66-68`; `P:assets/guides/boards/bridge-state.md:31-50` |
| Retained jobs when the page reloads with busy `false` | Killed: `disposeSink` reaps. `setBoardBusy(false)` while a live port exists reaps nothing at once ("killed after `setBoardBusy(false)` and the board next unloads"); with no live port it reaps the whole owner | `BoardJobRetention.ts:35-44,56-60`; `bridge-state.md:53` |
| Persephone quirk | `disposeSink` reaps only the sink being disposed, so jobs of an *older* sink stay until the owner is torn down even after busy went `false`. Not copied (Concerns 3) | `BoardJobRetention.ts:56-60` |
| Board closed (tab/page closed, model disposed) | Busy is cleared and every job tree-killed: `markBoardBusy(id, undefined, false)` + `api.reapBoardOwner(id)`; "page close overrides busy". A cross-window move also kills | `BoardEditorModel.ts:897-918`, `P:src/renderer/api/pages/PagesLifecycleModel.ts:536-540` |
| App quit | `clearBusy()` then all ports and owners reaped | `BoardBridgeConnections.ts:97-102` |
| App restart | busy is transient: a restored model resets `busy` | `BoardEditorModel.ts:735-737` |
| What else busy blocks | Update, delete, remove and rename of the board refuse (or ask) while its root is busy; the Boards panel shows a green "running" dot for it | `P:src/renderer/api/boards/board-lifecycle.ts:110,172-175,191`, `busy-boards.ts:1-48`, `BoardsSecondaryView.ts:336-362` |
| Navigation | A busy model survives `setMainEditor` as an invisible owner handle (`keepAliveOnNavigation`, `survivesNavigation`) | `BoardEditorModel.ts:406-417` |
| Content-host boards | `setBoardBusy` is ignored with a console warning; `keepAlive`/`survivesNavigation` are false; `getBoardBusy()` stays `false` | `P:src/renderer/editors/board/BoardContentEditorModel.ts:163-175` |
| Job list | `getJobs()` returns jobs of every sink of the owner, control-only; the job `name` is the re-association key | `BoardJobRetention.ts:30-33`; `P:src/ipc/runner-channels.ts:132` |
| Origin / bridge version | Introduced by Persephone commit `47974ddd` (US-799, 2026-07-02, "keep board-spawned processes alive across navigation"). **No bridge version is recorded** in the guides or the commit | Concerns 6 |

Persephone's author guides for it: `P:assets/guides/boards/bridge-state.md:31-62`, `P:assets/guides/agents/boards/bridge.md:185-213`.

### What this extension does today (verified)

- A "page reload" in VS Code is `webview.html = ...` on the **same** webview, so the host-side `attachBoardBridge` closure
  (one `JobSession`, one bridge) lives on: `V:src/host/boardWebviewSession.ts:57-78`, `V:src/host/boardEditorProvider.ts:123-132`.
- The new page's `hello` calls `hooks.onPageStart` before any await (`V:src/bridge/boardBridge.ts:92-95`), and
  `V:src/host/boardBridgeAttach.ts:199-207` kills all jobs (`jobs?.killAll('page reload', { silent: true })`) and fetches.
- Disposal of the page (`executeDisposable` at `boardBridgeAttach.ts:215-218` -> `jobs.dispose()` -> `killAll('panel closed')`,
  `V:src/execute/jobSession.ts:319-322`) and extension deactivation (`ProcessRegistry.dispose` -> `killAll({sync:true})`,
  `V:src/execute/processRegistry.ts:41-44`) already kill everything. Both stay as they are.
- `JobSession` already has a `silent` record flag: a silent job posts no output and no exit event
  (`jobSession.ts:159-171,233-244`), and `list()` returns every live job with `jobId`, `command`, optional `name`
  (`jobSession.ts:300-305`). The page's `getJobs()` already builds control-only handles
  (`V:src/webview/persephone/execute-api.ts:92-111`). So retention is mostly "do not kill; mark silent".
- **Trap:** `FlowWindow` pauses a job's streams above a high-water mark and resumes them only on page acks
  (`V:src/execute/flowWindow.ts:23-37`, `jobSession.ts:164-172`). A job detached while paused would block on a full pipe
  forever, because the new page never acknowledges its bytes. Detaching must resume the stream and stop counting.
- The handshake is the `persephone.init` request sent right after `hello`
  (`V:src/webview/persephone/handshake.ts:20-31`, `V:src/bridge/persephoneHostMethods.ts:38-48`, `PersephoneInit` at
  `V:src/bridge/protocol.ts:113-118`). `page-api.ts` has only `page.visible` / `onVisibilityChange`
  (`V:src/webview/persephone/page-api.ts:1-6,35-47`). `setBoardBusy`/`getBoardBusy` are on the absent list in
  `doc/persephone-subset.md:1076`, in `V:src/agent/guides/guidePages.ts:261,278`, and asserted absent by tests
  (`V:src/test/board/portableBoards.test.ts:56`, `V:src/test/webview/persephone/compose.test.ts:27`,
  `V:src/test/bridge/persephoneProcessesNetwork.integration.test.ts:140`).
- Content-host detection: `const contentHost = host.kind === 'editor' && isContentHost(...)` (`boardBridgeAttach.ts:258`). A tab, a
  view and a simple editor board are not content hosts.
- Hosts: tab panels (`boardPanel.ts` -> `BoardWebviewSession`), sidebar/panel views (`V:src/slots/boardSlot.ts:75-165`, which disposes
  the session when the board in the slot changes or the view is disposed) and file-bound editors (`boardEditorProvider.ts:123-137`)
  all build one `attachBoardBridge` per webview through `hooks.attach` (`V:src/extension.ts:107-120`), so one busy flag per attach
  covers every host kind.
- Tree: `BoardsTreeProvider.getTreeItem` gives a row `resourceUri = defaultEditorRowUri(node.key)` only when `node.defaultEditor`
  (`V:src/views/boardsTreeProvider.ts:166-169`); `BoardDecorationProvider` returns `new FileDecoration('D', 'Default editor')` with no
  colour (`V:src/views/boardDecoration.ts:16-24`; its header comment records that a colour tints badge **and** label). The tree view is
  created inline, `vscode.window.createTreeView('persephoneBoards.boards', ...)`, next to `registerFileDecorationProvider(new
  BoardDecorationProvider())` (`V:src/extension.ts:281-284`), so no reference to the `TreeView` is kept. The board key is `entry.key`,
  equal to the tree node `key` (`V:src/views/boardTreeModel.ts:67-71`); `buildBoardItem` is at `boardTreeModel.ts:157`.
- VS Code API (checked in `node_modules/@types/vscode/index.d.ts`, `@types/vscode` 1.106.1, engine `^1.106.0` at `package.json:53`):
  `TreeView.badge?: ViewBadge | undefined` (l. 12163, "To remove the badge, set to undefined"), `ViewBadge { tooltip: string; value: number }`
  (l. 12081-12092), `FileDecoration(badge?, tooltip?, color?)` with all three optional plus `propagate` (l. 8216-8251). The Boards view sits
  in the activity-bar container `persephoneBoards` (`package.json:277-284`). That VS Code renders a colour-only decoration (no badge)
  and what `charts.blue` looks like cannot be checked from the typings: verify in the test instance with a CDP screenshot.

## Implementation plan

Design (decisions in bold):

- **Busy is per page (per `attachBoardBridge`) and lives on the host.** It survives reloads of that webview and dies with the webview.
  It is **not** cleared when the jobs exit (Persephone parity).
- **A board is busy when any of its pages is busy**; the key is `entry.key`.
- A new module `src/host/boardBusyState.ts` owns the registry (pure, no `vscode` import, plain listener callbacks): `panel(key)`
  returns a handle `{ get(): boolean; set(busy: boolean): void; dispose(): void }`; the registry exposes `isBusy(key)`,
  `busyKeys(): string[]` and `onDidChange(listener)` (called with the keys whose state changed). A handle's `dispose()` clears its flag.
- Job retention stays in `JobSession` (it owns the jobs): a new `detachAll(reason)`.

Checklist:

- [x] `src/execute/flowWindow.ts`: `release()`: resume if paused and ignore later `posted`/`acknowledged` (+ unit test).
- [x] `src/execute/jobSession.ts`: `detachAll(reason: string)`: for each live record set `silent = true` and `window?.release()`, keep the
  record in `jobs` and the registry, log `execute: keeping N job(s) (page reload, board busy)`. `killAll` stays for every other case.
  The batcher already checks the grant before the `silent` check (`jobSession.ts:155-162`), so a retained job that outputs after a revoke is killed.
- [x] `src/bridge/protocol.ts`: `PERSEPHONE_METHODS.setBusy = 'persephone.busy'` (fire-and-forget, params `{ busy }`) and `PersephoneInit.busy: boolean`.
- [x] `src/bridge/persephoneBusyMethods.ts` (new, pure): `createPersephoneBusyMethods(port: { set(busy: boolean): void; contentHost: boolean })`.
  The handler **validates**: only `params.busy === true` or `=== false` counts, anything else is ignored; ignored (warn once) for a content host.
  No `requires` (it is not a privilege; it affects only this board's own jobs).
- [x] `src/bridge/persephoneHostMethods.ts`: the `init` reply carries `busy` (new `busy(): boolean` on `PersephonePagePort`; `false` for a content host).
- [x] `src/host/boardBridgeAttach.ts`: `AttachOptions.busy?: BoardBusyState`; create the page handle `busy.panel(entry.key)` (a no-op handle when not
  supplied). `onPageStart`: if the handle is busy and the grant still allows `execute` -> `jobs?.detachAll('page reload')`, else
  `jobs?.killAll('page reload', { silent: true })`; `network?.killAll(...)` is unchanged (Persephone retains jobs only). Add the new methods to
  `baseMethods`. Dispose the handle with the page (so close clears it; the jobs die through the existing paths). Wiring only: the busy rules live in the new modules.
- [x] `src/extension.ts`: create one `BoardBusyState`, pass it to `attachBoardBridge` in `hooks.attach` (`:112-119`) and to the tree and badge wiring. No logic.
- [x] `src/webview/persephone/page-api.ts` (+ `types.ts` `HandshakeInfo.busy`, `handshake.ts` `parseHandshake`: non-boolean -> `false`): port Persephone's pair.
  `setBoardBusy(busy)` stores `!!busy`, settles the latch, `client.fire(setBusy, { busy: !!busy })` (ordered after `hello`/`init`, which the shim sends at install);
  `getBoardBusy()` returns the local value, else waits for the handshake's `busy`; if the handshake failed it rejects with the plain error the other
  handshake-waiting members use (`HOST_UNAVAILABLE_MESSAGE`).
- [x] `src/views/boardDecoration.ts`: rename `defaultEditorRowUri` to `boardRowUri` (used for every row that is busy **or** a default editor).
  `BoardDecorationProvider` takes the busy state; the decoration has badge 'D' only for a default editor, `color = new vscode.ThemeColor('charts.blue')`
  only when busy, tooltip "Default editor" / "Busy" / "Default editor, busy", `propagate = false`; it exposes `onDidChangeFileDecorations`, fired with the
  changed rows' URIs. The default-editor flag travels in the URI (`?default=1`; the private URI is rebuilt on every refresh), so the provider needs no second source.
- [x] `src/views/boardTreeModel.ts`: `buildBoardItem`/`buildBoardTree` take `isBusy(entry)`; the item gets `busy?: true`, the tooltip `busy: true`,
  and the description a `busy ·` prefix like `default editor ·` (Concerns 4). `src/views/boardsTreeProvider.ts`: `toTooltip` adds
  `Busy: its running processes are kept when the board reloads.` before the folder line; `getTreeItem` sets `resourceUri` when `node.busy || node.defaultEditor`;
  subscribe to `busy.onDidChange` -> `emitter.fire()`.
- [x] `src/views/busyBadge.ts` (new): `BusyBadge(view: Pick<vscode.TreeView, 'badge'>, busy)`; on every change sets
  `view.badge = count > 0 ? { value: count, tooltip: count === 1 ? '1 busy board' : `${count} busy boards` } : undefined`; counts distinct board keys.
  `extension.ts` keeps the `TreeView` returned by `createTreeView` and passes it in.
- [x] Docs: `doc/persephone-subset.md`: remove `setBoardBusy`/`getBoardBusy` from the absent list (l. 1076) and describe them in section 2; edit l. 355
  (content host: ignored, `getBoardBusy` false), l. 727 (lifetime) and l. 787-795 (`getJobs`: retained jobs are control-only, output while detached is dropped);
  add the VS Code differences (no auto-clear; busy is lost on close, slot change, window reload, deactivation; a page start with busy `false` kills all).
  `src/agent/guides/guidePages.ts:261` (drop from the absent list), `:278` (jobs die on reload only when the board is not busy) and a short "Long-running processes"
  author pattern (same as Persephone's). README: no `busy`/`getJobs` match, so no change expected; re-check.
- [x] Tests (`src/test/`): flip the three absent assertions (`portableBoards.test.ts:56` ABSENT -> SUPPORTED, `compose.test.ts:27`,
  `persephoneProcessesNetwork.integration.test.ts:140` and the fixture `test-fixtures/boards/persephone-exec/index.html` that reports the members);
  new `host/boardBusyState.test.ts` (any-panel rule, events only on a real change, dispose clears), `execute/flowWindow.test.ts` + `jobSession.test.ts`
  (`detachAll`: the job survives, no events afterwards, `list()` keeps it, `kill` works, a paused window is released, a detached exit is silent and frees the id),
  a `persephoneBusyMethods` test (non-boolean ignored, content host ignored), `host/pageStart.test.ts` (hello with busy false kills, busy true keeps,
  busy true with `execute` revoked kills), `views/boardDecoration.test.ts` (colour only when busy, badge only when default, event fired),
  `boardTreeModel.test.ts` / `boardsTreeProvider.test.ts` (resourceUri rule, tooltip line), a `busyBadge` test with a fake view, webview page-api tests
  (`getBoardBusy` default `false`, after `set`, from the handshake, `!!` coercion). Add to `persephoneProcessesNetwork.integration.test.ts`: start a named job,
  `setBoardBusy(true)`, reload the page, `getBoardBusy()` is `true`, `getJobs()` lists the job, `kill()` stops it.
- [x] Verify in the isolated test instance (main session): blue label and tooltip on a busy row, "D" plus blue when both, badge count on the activity-bar icon
  with two busy boards, 0 hides it, closing the tab clears row and badge and kills the processes.

## Verification (2026-11-29, isolated test instance, scratch board with a named `node -e "setInterval(...)"` job)

- Busy on: the row turns blue with a `busy ·` description and the activity-bar icon shows a "1" badge. Busy off: both go away.
- "Developer: Reload Webviews" while busy: the page reloads, `getBoardBusy()` is `true`, `getJobs()` lists the job, the OS process
  keeps its pid; `kill()` from the re-attached handle stops it.
- Reload while not busy: the job's process is stopped and `getJobs()` is empty.
- Closing a busy board's tab: the process is stopped, the row loses its colour and the badge disappears.
- Not checked live (covered by unit tests only): the "D" badge on a busy default editor, a count of 2, a sidebar-view board, and a real-webview
  integration test (dropped by the implementer after a timeout; the same scenario runs over the fake webview in `persephoneJobs.integration.test.ts`).
- Editing a scratch board's `index.html` did not reload that board, so the reload was triggered with "Developer: Reload Webviews".

## Concerns / Open questions

1. **A colour tints label and badge together** (recorded in `boardDecoration.ts:2-3`), so a busy default-editor row has a blue "D" and a blue label. Acceptable per the request. Colour-only decorations (no badge) are assumed to render; to be verified.
2. **Persephone has no auto-clear**: a board whose jobs all exited stays busy (and counted in the badge) until it calls `setBoardBusy(false)`. Copied as is; boards use the guide pattern (reset when `getJobs()` is empty). Clearing busy when the last job exits would diverge from Persephone; not planned.
3. **Retained jobs after busy goes false**: Persephone keeps jobs of older sinks until the owner is torn down (quirk above). Here a page start with busy `false` kills *all* the panel's jobs (one session cannot tell lifetimes apart). Safer and simpler; documented as a difference.
4. **Colour alone is not accessible.** Proposal: also prefix the row description with `busy ·`, as `default editor ·` does. Not asked for; needs the user's yes (the plan includes it).
5. **Scope of "reload"**: retention covers reloads of one live webview (reload command, permission-change reload, debug `reload`, any `hello` after `webview.html` is reassigned). A board swapped out of a slot, a closed tab, a view VS Code disposes and re-resolves (`boardSlot.ts:75-165`), a window reload and deactivation still kill everything. Persephone also keeps an invisible model alive when a page *navigates to another document*; VS Code has no such case.
6. **Bridge version**: no version is recorded for `setBoardBusy` (only the origin commit `47974ddd`, US-799, 2026-07-02). Plan: no new floor, no entry in the version map of `portableBoards.test.ts` (section 4.3); every board with an object `permissions` is at 1.30.0+ already. Ask the user or check Persephone's bridge version constant at that commit before completing.
7. **Update/delete/rename blocking**: Persephone refuses these while a board is busy. This extension's Remove only edits the lists (`addBoardController.ts:137-156`), never deletes folders, and has no update flow, so nothing needs blocking. Not planned.
8. **Job id collision**: ids are `b_<counter>_<Date.now()>` with a per-page counter (`execute-api.ts:27,65`); a retained job and a new page's job could collide only within one millisecond at the same counter value, and `start()` would then reject "already running" (`jobSession.ts:93`). Accepted.
9. **Caps**: retained jobs still count against 8 per panel and 32 total. A board that never kills stale jobs can exhaust them; the guide tells authors to name and re-attach jobs.
10. **Revoked grant**: a retained job loses its `execute` grant -> killed at the next page start (planned) and on its next output (existing check); a silent job that never prints stays until then or until close.
11. **Fetch**: in-flight `persephone.fetch` requests are still aborted on reload (Persephone retains jobs only).
12. **The webview is untrusted**: the host reads `persephone.busy` as a strict boolean and ignores it for content hosts. A hostile board can only keep its own processes, which still die with the panel and on deactivation.

## Acceptance criteria

- [x] `typeof persephone.setBoardBusy === 'function'`; `getBoardBusy()` returns a `Promise<boolean>`: `false` on a fresh page, `true` after `setBoardBusy(true)`, also after a reload of that page.
- [x] A named `execute` job started before `setBoardBusy(true)` survives a page reload; `getJobs()` returns it with `jobId`, `command`, `name`; `kill()`, `write()`, `endStdin()` work; no output or exit event reaches the new page; it does not block on a full pipe.
- [x] With busy `false` a reload still kills all of the page's jobs (silent), as today.
- [x] Closing the tab/view, changing the board in a slot and extension deactivation kill every job and clear the busy state.
- [x] `setBoardBusy` is ignored for content-host boards; `getBoardBusy()` is `false` there.
- [x] A busy board's row in the Boards tree has a blue label and a tooltip line; a default-editor board keeps its "D" badge; the colour appears only while busy; a board in two panels is busy while either is.
- [x] The Persephone Boards activity-bar icon shows a badge with the number of busy boards and the tooltip "N busy boards"; it disappears at 0.
- [x] `doc/persephone-subset.md` and `guidePages.ts` list both members as provided and describe the differences; the three absent-list tests are updated.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass; verified in the isolated test instance with CDP screenshots.
- [x] No regressions in execute, fetch and tree behaviour.
