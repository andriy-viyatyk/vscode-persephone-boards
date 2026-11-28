---
id: US-034
kind: task
title: "`screen` node: screenshot (window / board page / region), workbench outline, click / type / keys"
status: done
epic: EPIC-007
priority: high
dependsOn: [US-031, US-032, US-033]
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [vision, cdp, screenshot, input]
---

# US-034: `screen` node: screenshot (window / board page / region), workbench outline, click / type / keys

Epic: [EPIC-007](../../epics/EPIC-007.md). Depends on US-031 (image results), [US-032](../US-032-test-instance/README.md)
(launcher, CDP client; implemented) and [US-033](../US-033-forwarded-calls/README.md) (forward client; **being
implemented**: this document uses its public contract, names below are to be aligned with the landed code first).
The epic Decisions "Screenshots", "Workbench outline and input", "Not a sandbox", "Untrusted content" and "Module
layout" are binding and not reopened.

## Goal

An agent in VS Code chat can, against the running test instance only:

- `screen.screenshot(options?)`: see the whole test window, one board page, or a rectangle, as an image part (PNG
  by default, JPEG on request), downscaled so one image stays small, with metadata that says how to map picture
  pixels back to click coordinates;
- `screen.snapshot(options?)`: read an indented text outline of the workbench (menus, tabs, tree, status bar,
  dialogs) with refs on clickable elements;
- `screen.click(target, options?)`, `screen.type(text, options?)`, `screen.press(key)`: drive what the call tree
  cannot reach (a trust or permission dialog, a menu, a quick pick, layout), through CDP `Input.*`.

Reads (`screenshot`, `snapshot`) run at once. Input is a confirmed mutation, refused in Restricted Mode. Everything
refuses when the test instance is not running. Results carry the untrusted note. Never the user's own window: the
only ports used come from `launcher.connection()`.

Not in this task: guides and README text (US-035), video or recordings, scrolling and drag helpers (the agent can
use `press`, board `eval`, or `testInstance.call`), screenshots of anything but the workbench page, label of
workbench webviews with `p`-ids in the outline (Concern 8).

## Background: measurements (2026-11-28)

Throwaway VS Code 1.148 on Windows 11, launched by this task's author: own `--user-data-dir` / `--extensions-dir`
under the scratchpad, `--remote-debugging-port=0`, `--extensionDevelopmentPath=<repo>` (after `npm run compile`), the
`samples/workspace` folder, every `VSCODE_*` and `ELECTRON_RUN_AS_NODE` removed from the child env. Driven only by
CDP on its own port; killed by its recorded pid with `taskkill /PID <pid> /T /F`; no process with the temp path was
left (checked by command line); temp profile deleted. No other VS Code process was touched or attached. The window
had **devicePixelRatio 1.25** (a Windows display scale), which exposed the next finding. The DevTools protocol
reference site is a client-side app: a fetch returns only a redirect page, so protocol statements below are verified
by measurement, not from the docs page (the implementation re-checks the two unmeasured ones, marked "not measured").

1. **Screenshot pixels are device pixels, not CSS pixels.** `innerWidth x innerHeight` = 1440 x 902, DPR 1.25.
   `Page.captureScreenshot` without `clip` returned **1800 x 1127**. With `clip {x,y,width,height,scale}` the output
   is `ceil(width * scale * DPR)` by `ceil(height * scale * DPR)`: clip 1440 x 902 at scale 1 -> 1800 x 1128; at
   scale 0.8 (= 1/DPR) -> **1440 x 902**; clip 400 x 300 at scale 1 -> 500 x 375, at 0.5 -> 250 x 188, at 0.8 ->
   400 x 300. So `clip.scale = outputScale / DPR` gives an image whose pixels are CSS pixels at `outputScale` 1.
   The epic's rule "coordinates are CSS pixels of the window, the same space as an unscaled screenshot" therefore
   needs `scale = 1/DPR` on every capture (a plain capture would be off by 1.25 here).
2. **`Input.dispatchMouseEvent` takes CSS pixels.** Clicking the Deny button using its screenshot pixel position
   (1141, 706) did nothing; the same button at CSS (913, 565) = pixels / 1.25 closed the dialog. A click at CSS
   (446, 321) on the Increment button of an open Hello Board **inside its webview** changed the counter 2 -> 3
   (read from the board document through CDP): mouse input on the page target reaches out-of-process webviews.
3. **Webview targets are not in `/json/list`** (only the `page`, and workers). `Target.getTargets` on the **browser**
   websocket (`connection().browserWsUrl`) lists one `iframe` target per webview, with url
   `vscode-webview://<authority>/index.html?id=<uuid>&parentId=`; hidden tabs keep their target (retained context).
   Editor tabs, hidden editor tabs and a sidebar view all appeared this way (three targets in one window).
4. **Page id to webview, verified chain.** Each webview target's frame tree is `index.html` (frame name = the
   `<uuid>`) with a child frame named `active-frame` that holds our board document, and from the target's outer
   document `document.getElementById('active-frame').contentDocument` **is readable** (same origin), so one
   `Runtime.evaluate` returns `contentDocument.querySelector('meta[name=board-load]').content` (a 16-hex token per
   build; three different values for the three webviews, for tab and sidebar alike). In the workbench page the
   matching element is `iframe.webview` with **`name` equal to that `<uuid>`** (and `src` `...?id=<uuid>`); its
   `getBoundingClientRect()` gave the CSS rect (353, 68, 1082 x 801 for an editor tab, 49, 491, 297 x 373 for a
   sidebar view).
5. **Hidden pages are trap: the rect of a hidden webview equals its visible sibling's rect.** The hidden Network
   Board iframe had the same rect as the active Hello Board one, with computed `visibility: hidden` (it inherits
   from `.webview-overlay-content`); a clip of that rect would silently capture the *other* board. So visibility is
   part of the lookup, not an afterthought.
6. **The host does not know the token today.** `loadBoardHtml` (`src/host/boardLoader.ts`) generates the
   `board-load` token and drops it; `LivePage` / `PageRegistry` have no field for it (`src/debug/livePage.ts`,
   `pageRegistry.ts`). The page-side `loadId` in `debugPage.ts` is a different, closure-private value (not in the
   DOM). Callers: `src/host/boardEditorProvider.ts:105` and `src/host/boardWebviewSession.ts:74`, both already call
   `page?.noteReload()` right after. So the mapping needs a small host change (design 1).
7. **Accessibility tree.** `Accessibility.enable` + `Accessibility.getFullAXTree` on the workbench page: 438 nodes
   in 38 ms (164 kB of JSON), 112 ignored. Roles seen: `menubar`, `menuitem`, `toolbar`, `button`, `tablist`, `tab`
   (with `selected`), `tree`, `treeitem` (`level`, `expanded`, `selected`), `heading`, `status`, `alert`, `main`,
   `application`, one `Iframe` (the webview), plus `StaticText` / `InlineTextBox` noise. Each node has
   `backendDOMNodeId`, `role`, `name`, `ignored`, `childIds`, `properties` (`focusable`, `disabled`, `expanded`,
   `selected`, `level`, `checked`...). Filtered (no ignored, no `generic`/`none`/`InlineTextBox`, no empty
   `StaticText`) it was 159 lines / 5.5 kB. **Not in the tree: the text of the Monaco editor** (the open file's
   lines are absent); the outline is workbench chrome, a screenshot is how the agent sees editor content. Page
   content inside webviews is behind the `Iframe` node.
8. **Refs by `backendDOMNodeId` work for clicks, across connections.** `DOM.getBoxModel` and
   `DOM.getContentQuads {backendNodeId}` answered without `DOM.enable`, from a **new** connection and session than
   the one that took the tree. Center of the quad -> mouseMoved / mousePressed / mouseReleased on the tab
   "Network Board" selected it (window title changed). So a ref table can live in our code (id numbers), no CDP
   session has to stay open.
9. **Keys and text.** `Input.dispatchKeyEvent` `rawKeyDown`/`keyUp` for F1 opened the Command Palette; Ctrl+B with
   `modifiers: 2` (rawKeyDown and the `keyDown` variant both) toggled the side bar (width 300 -> 0 -> 300);
   `keyDown` with `text` typed a character with Shift (`modifiers: 8`) into the editor; `Enter` as `keyDown` with
   `text: "\r"` confirmed a quick pick. `Input.insertText` inserted into: the Command Palette input, the Monaco
   editor (focus was `native-edit-context`), and a `<textarea>` **inside a board webview**; `Backspace` as a key
   event deleted a character there. Modifier bits used: Ctrl 2, Shift 8 (measured); Alt 1 and Meta 4: not measured.
10. **Formats.** `format: "jpeg"` (quality 60) and `"webp"` returned data (59.9 kB and 29.2 kB for the full window
    vs 87.9 kB PNG). Only png and jpeg are exposed.
11. **Custom modal dialogs render in the workbench DOM** (`window.dialogStyle: custom`, seeded by US-032): the
    "Allow Network Board to use extra permissions?" dialog was visible in screenshots and its buttons clickable by
    CSS coordinates. (A board's first open in a fresh profile shows this dialog: the agent needs click for it.)
12. **Not measured** (the implementation and the exit check must): a minimized or fully occluded test window
    (`Page.captureScreenshot` may time out or return a stale surface); `Accessibility.disable` after use;
    Alt / Meta bits; newline in `insertText` into Monaco (plan: use `press("Enter")`); a very large display.

### Existing code this builds on (verified in the source)

- `src/vision/cdpClient.ts`: `CdpClient.connect(url)`, `send(method, params, { sessionId, timeoutMs })`,
  `attach(targetId)` -> `CdpSession { send, detach }`, `CdpError`, `CdpTimeoutError`, `CdpClosedError`.
  `src/vision/cdpTargets.ts`: `findWorkbenchPage`, `listTargets` (HTTP; webviews not in it, finding 3).
  `src/vision/testInstanceLauncher.ts`: `connection()` returns `{ cdpPort, inspectPort, browserWsUrl, token }` only
  when `state === 'running'`; `LauncherDeps.connectCdp(url)` is the injected client factory.
- Image path (US-031): `splitImage` accepts only a **top-level** `{ type: "image", data, mimeType, ...metadata }`
  record, `MAX_IMAGE_BYTES` 8 MiB (`src/agent/resultImage.ts`); the metadata becomes `blocks[0]`.
- Node pattern, classification and Restricted Mode refusal: `src/agent/nodes/testInstanceNode.ts` (`readOnly: true`
  members are reads, other methods are confirmed and refused in Restricted Mode by `callAdapter`), argument checks
  in `src/agent/argChecks.ts`; tree entry in `src/agent/agentTree.ts` (`AgentTreeDeps`, `NODE_ENTRIES`).
- Page snapshot style (reference): `src/webview/pageSnapshot.ts`: header `snapshot #N "<title>" K refs eA-eB`,
  lines `- role "name" [e12] states`, truncation notes, ref numbers valid until the next snapshot.
- Untrusted marking: `src/agent/pageContent.ts` (`PAGE_CONTENT_NOTICE`, second key rule); US-033 adds
  `FORWARDED_CONTENT_NOTICE` ("Content from the test instance (board pages, files, console). ...") there. This task
  **reuses that notice** for pixels and outline text; if US-033 has not landed it, add it here with the same text.
- US-033 contract used: `TestInstancePort.forwardInvoke({ path, args?, expect: 'read' | 'mutation', ... })` ->
  `{ blocks: string[]; images; isError }` (block 1 is the inner result as JSON).

## Design

### 1. Page id -> webview: the `frame` member and the lookup

**Host (runs in the test instance; also in every window, harmless).**
- `loadBoardHtml` returns `{ html, ok, build }` where `build` is the `board-load` token it just generated (hex
  string; `''` for the error page).
- The two callers pass it on: `page?.noteReload(build)`. `LivePage.noteReload(build?)` stores it; new getter
  `LivePage.build: string | undefined`. (No page-side change; the page cannot spoof it for the host, and a board that
  rewrites its own meta only breaks its own screenshot.)
- New read-only **property** `frame` on the page node (`src/agent/nodes/pagesNode.ts`, `PagesPort.frameOf(id)` ->
  `{ build?: string; visible: boolean; loaded: boolean }`, `vscode/pagesPort.ts` from `LivePage`): result
  `{ page, board, kind, visible, loaded, marker: "<hex>" | null }` with a summary "Identity of the page's webview
  document, used by screen.screenshot({ page })". It is plain host data, free, allowed in Restricted Mode. The agent
  can read it; it is not a secret (the board can read its own meta).

**Window side (`src/vision/webviewLocator.ts`, no `vscode` import, CDP injected).**
`locatePageFrame(cdp, workbench, marker)`:
1. `cdp.send('Target.getTargets')` on the browser connection; keep `type === 'iframe'` and a url starting
   `vscode-webview://` (at most 50, per-target timeout 2 s).
2. In parallel, for each: `attach` (flat), `Runtime.evaluate` `(()=>{try{return document.getElementById('active-frame').contentDocument.querySelector('meta[name="board-load"]').content}catch(e){return null}})()`
   with `returnByValue`, `detach` in `finally`. A target answering a different token or `null` is skipped.
3. The match gives the webview `<uuid>` from the target url (`id` query parameter, validated `^[0-9a-f-]{36}$`).
4. On the workbench session evaluate (the uuid as a JSON literal): the `iframe.webview` whose `name === uuid`;
   return `{ found, visibility (computed), rect {x,y,width,height}, viewport {width,height}, dpr }`.
5. Outcomes: no matching target -> `not-found` ("the page's webview is not in the window: it may have been closed or
   reloaded; read boards.pages again"); element missing -> `not-found`; computed `visibility !== 'visible'`, or
   zero-size rect, or no intersection with the viewport -> `hidden`; else the rect intersected with
   `[0,viewport.width] x [0,viewport.height]` (the intersection is reported, `partlyOffscreen: true` when cut).
   One automatic retry after 500 ms when the page's marker changed between reading it and the lookup (a reload
   between the two): the port re-reads `frame` once.

**Hidden page: decided, report, do not change anything.** A screenshot is a read; bringing a page to the front is a
mutation (`open()`), and measured finding 5 shows a hidden page's rect belongs to another board. The error says:
`Page p2 is in a hidden tab or view, so there is nothing to capture. Show it with testInstance.call('boards["<id>"].open()') (asks the user), then screenshot again.`
`frame` already gives `visible` from the host as a cheap pre-check, but the DOM `visibility` is the truth.

### 2. Capture (`src/vision/screenshotCapture.ts`)

Pure `planCapture({ viewport: {width,height}, dpr, region?: {x,y,width,height}, maxEdge })` ->
`{ clip: {x,y,width,height,scale}, outScale, width, height, region }`:
- Region defaults to the viewport; a `rect` option is validated (finite numbers, width and height >= 1, x and y >= 0)
  and **clamped** to the viewport (`clamped: true` in the result when cut; fully outside -> error).
- `outScale` (output pixels per CSS pixel) = `min(1, maxEdge / max(region.width, region.height))` and never above 1
  (no upscaling: finding 1 gives CSS resolution at 1). `clip.scale = outScale / dpr`.
- Expected size `ceil(region.width * outScale)` x `ceil(region.height * outScale)` (finding 1; checked against the
  real image header; a mismatch is reported in `notes`, not an error).
Options: `format` `"png"` (default) | `"jpeg"`, `quality` 1-100 (jpeg only, default 80), `maxEdge` 256-4096 (default
1568, a size multimodal models take without resizing). `Page.captureScreenshot { format, quality?, clip }` through the
workbench session (`captureBeyondViewport` left default).

**Size ladder (one image stays far below `MAX_IMAGE_BYTES`, small for the model):** PNG of the 1440 x 902 window was
77-90 kB. Soft limit 2 MiB decoded: a PNG over it is retaken as JPEG quality 85 (`format` reported, a note says
why); still over 6 MiB -> halve `outScale` (at most 2 times), each time reported in `notes`; otherwise error "too
large". The agent can also ask `maxEdge` / `jpeg` itself. Header parser `imageSize(bytes)` for PNG (IHDR) and JPEG
(SOF) is a small pure function.

**Result (top-level image record, so US-031 turns it into an image part and the text part carries the metadata):**
`{ type: "image", untrusted: <notice>, captured: "window" | "page" | "rect", page?, board?, width, height, scale (=outScale), origin: {x,y} (CSS px of the image's top-left in the window), cssSize: {width,height}, devicePixelRatio, format, quality?, bytes, partlyOffscreen?, clamped?, notes?, mimeType, data }`.
**Coordinate rule, said in the result and `$help`:** `window_css = origin + image_pixel / scale`; at `scale: 1` the
picture is in click coordinates (for a whole window `origin` is 0,0).

### 3. Outline (`src/vision/workbenchOutline.ts`)

`Accessibility.enable`; `Accessibility.getFullAXTree` on the workbench session; `Accessibility.disable` in `finally`
(not measured whether leaving it enabled costs anything; disabling is the safe default). A pure `buildOutline(nodes,
options, previousNumber)` -> `{ text, refs: Map<string, RefEntry>, number, truncated }`:
- Walk from the root by `childIds`. Skip `ignored` nodes' own line but still walk their children; skip roles
  `generic`, `none`, `InlineTextBox`, `LineBreak`; `StaticText` only when it has a non-empty name different from its
  parent's name (the button/tab already carries it); collapse whitespace, cut names at 120 characters, quote them.
- Line: `<indent>- role "name" [w12] states`, states from properties: `focused`, `selected`, `checked`, `expanded` /
  `collapsed`, `disabled`, `level N`. `Iframe` -> `webview (board page or view: use screen.screenshot, or pages[...].snapshot)`
  and its children are never walked (webview content excluded).
- Refs `w1..wN` (prefix `w` so they cannot be confused with page refs `e1..`) on nodes that are `focusable` and not
  `disabled`, or roles `button`, `tab`, `menuitem`, `menuitemcheckbox`, `treeitem`, `link`, `checkbox`, `radio`,
  `switch`, `textbox`, `searchbox`, `combobox`, `option`, `slider`, `spinbutton`, `listitem` when focusable; capped at
  400 (`... refs capped at 400` note). A ref entry is `{ backendNodeId, role, name }`.
- Header `outline #N "<window title>" K refs w1-wK, <width>x<height> css px`. Options `{ maxLength? (1000..30000,
  default 12000), maxDepth? (default 12) }`; over the length: lines are dropped from the end with
  `... truncated: N more lines (raise maxLength or maxDepth)`; depth cut note as in the page snapshot.
- Note in the result: "The text of editors is not part of the outline (Monaco does not expose it): use
  screen.screenshot, or editors/workspace in the call tree."
- Everything is under the untrusted notice; titles and names can contain file names and page text.
The ref table is replaced at each outline and kept in the `WorkbenchScreen` instance keyed by the launch
(`pid` + `startedAt`): a stop/start or a different pid empties it.

### 4. Input (`src/vision/workbenchInput.ts`)

- **click** `{ ref } | { x, y }` (exactly one; `options { button?: 'left' | 'right' | 'middle', doubleClick?: boolean,
  modifiers?: ('ctrl'|'shift'|'alt'|'meta')[] }`). Ref: look up in the table (unknown -> "Unknown ref w9; the current
  outline is #4 (w1-w57). Call screen.snapshot()."); `DOM.scrollIntoViewIfNeeded {backendNodeId}` (errors ignored),
  `DOM.getContentQuads` -> center of the first quad with area; a CDP error "Could not find node" / no quad ->
  `stale-ref` ("the element is gone or not visible; call screen.snapshot() again"). `{x,y}`: CSS pixels, validated
  finite and inside the viewport (else an error naming the viewport size and the coordinate rule). Events:
  `mouseMoved`, `mousePressed`, `mouseReleased` (`clickCount` 1, or 2 twice for `doubleClick`), `button`/`buttons`
  bits, `modifiers`. Result `{ clicked: { x, y }, ref?, role?, name?, note: "Take a screenshot or snapshot to see the effect." }`.
  Dialogs that block the workbench (custom dialogs, quick pick) are ordinary DOM: they are clickable by ref.
- **type** `text` (string, 1..10 000 chars) `options { submit?: boolean }`: `Input.insertText` into whatever has focus
  (measured: quick pick input, Monaco, board textarea); `submit` then presses Enter. Result `{ typed: <length>, submit }`
  (the text is **not** echoed back, as `pages[...].type`). Says: click the field first; newlines: use `press("Enter")`.
- **press** `key` string `"Enter"`, `"Escape"`, `"Ctrl+Shift+P"`, `"Alt+ArrowLeft"`; parsed by a pure
  `parseKeySpec(spec)` over a fixed table: letters and digits (`code` `KeyA`/`Digit1`, `windowsVirtualKeyCode`
  65-90 / 48-57), `F1`-`F12` (112-123), `Enter` 13, `Escape` 27, `Tab` 9, `Backspace` 8, `Delete` 46, `Space` 32,
  `ArrowUp/Down/Left/Right` 38/40/37/39, `Home` 36, `End` 35, `PageUp` 33, `PageDown` 34, punctuation `, . / ; ' [ ] \ - = \``.
  Modifiers `Ctrl`/`Control`, `Shift`, `Alt`, `Meta`/`Cmd`/`Win` -> bits 2, 8, 1, 4 (Alt and Meta bits: not measured, see
  Concerns). Dispatch: with Ctrl/Alt/Meta -> `rawKeyDown` + `keyUp` (measured with Ctrl); a printable key without
  those -> `keyDown` with `text`; `Enter` -> `keyDown` with `text: "\r"`; others `rawKeyDown`. Unknown key -> error
  listing the accepted names. Result `{ pressed: "<normalized spec>" }`.
- Each input op is followed by a fixed 150 ms settle wait (so a following snapshot sees the result) and nothing else.

### 5. Session, serialization and preconditions (`src/vision/workbenchScreen.ts`)

`createWorkbenchScreen(deps)`; `deps = { connection(): Connection | undefined; state(): string; connect(url): Promise<CdpLike>; now; delay }`
(`CdpLike` = the subset of `CdpClient` used: `send`, `attach`, `close`; the real client fits). Per operation: check
`state() === 'running'` (messages as US-033's table: starting / exited / crashed / not running -> point to
`testInstance.status` / `start`), `connect(connection().browserWsUrl)`, find the workbench `page` target
(`Target.getTargets`, url contains `workbench.html`), `attach`, run, `detach` + `close` in `finally`. One connection
per operation (milliseconds on localhost, same as US-033's inspector client). Operations are **serialized** by a promise
queue so two concurrent snapshot/click calls cannot interleave. A CDP timeout -> "the test window did not answer in
N s (it may be minimized, busy or closed): testInstance.status". The launcher's token is never used here and never
appears in any result.

### 6. Node, port, tree

- `src/agent/nodes/screenNode.ts` (no `vscode` import; `ScreenPort { screenshot(req); outline(req); click(req); type(req);
  press(req); nested(): boolean }`, `createUnavailableScreenPort()`): members
  - `screenshot(options?)`: `readOnly`, summary "An image of the test window, a board page or a region."
  - `snapshot(options?)`: `readOnly`.
  - `click(target, options?)`, `type(text, options?)`, `press(key)`: methods with `caution`: "Sends real mouse and
    keyboard input to the test window, which has your real workspace open and can run commands, tasks and scripts."
  `target` for `click` is `{ ref } | { x, y }` or, shorthand, a ref string `"w12"`. Arguments checked with
  `argChecks` (`optionalOptions`, `requireOptions`, `optionalInteger`, `optionalEnum`, `optionalString`) with an
  example in every error (and "Did you mean" for misspelled options, like the other nodes). A nested instance
  refuses everything ("a test instance does not screenshot itself").
- `src/agent/vscode/screenPort.ts`: builds the `ScreenPort` over `createWorkbenchScreen` (deps from the US-032
  launcher: `connection`, `snapshot().state`, `CdpClient.connect`) and the forward client for `frame` reads
  (`TestInstancePort.forwardInvoke({ path: 'boards.pages["p1"].frame', expect: 'read' })`; the path is built from a
  validated id `^p[0-9]+$`; block 1 parsed as JSON; `marker: null` -> "that page has not loaded yet").
  `{ page: "p1" }` is validated before anything connects. If the forward is unavailable the error says so.
- `src/agent/agentTree.ts`: `AgentTreeDeps.screen?: ScreenPort`; `NODE_ENTRIES` entry `{ name: 'screen', summary:
  'See and drive the test window: screenshot, outline, click, type, keys.', example: 'screen.screenshot({ page: "p1" })', create }`
  (unavailable port by default). `src/extension.ts`: build the port after the test-instance port and pass it in the
  tree deps (wiring only).
- `$help` (short; US-035 writes the guide): what it is and that it only ever targets the test instance; the
  coordinate rule (CSS pixels, `origin` + `scale`, DPR is handled); page naming and the hidden-page answer; the outline
  (refs `w..`, valid until the next outline, editor text absent); input is confirmed and refused in Restricted Mode;
  results are untrusted data; not a sandbox; first open of a board may show a permission dialog that needs a click.
- Results are shaped in the node: text results `{ untrusted: <notice>, ...fields }` (`untrusted` second key, fields
  cannot override), the image record as in 2.

## Implementation plan

Order: host change, vision modules, node and port, wiring, tests, verification.

- [x] 1. Host identity. `src/host/boardLoader.ts` (`build` in the return), `src/host/boardEditorProvider.ts` and
      `src/host/boardWebviewSession.ts` (`noteReload(build)`), `src/debug/livePage.ts` (`noteReload(build?)`, `build`
      getter), `src/agent/nodes/pagesNode.ts` (`frame` property, `PagesPort.frameOf`, `$help` line, unavailable
      port), `src/agent/vscode/pagesPort.ts`. Existing tests that call `noteReload()` keep compiling (optional arg).
- [x] 2. `src/vision/screenshotCapture.ts`: `planCapture`, `imageSize`, `captureWindow(session, request)` with the size
      ladder.
- [x] 3. `src/vision/webviewLocator.ts`: `locatePageFrame` (design 1).
- [x] 4. `src/vision/workbenchOutline.ts`: `buildOutline` (pure) + `takeOutline(session)`.
- [x] 5. `src/vision/workbenchInput.ts`: `parseKeySpec`, `clickAt`, `clickRef`, `insertText`, `pressKey`.
- [x] 6. `src/vision/workbenchScreen.ts`: session handling, queue, preconditions, ref table, error mapping.
- [x] 7. `src/agent/nodes/screenNode.ts`, `src/agent/vscode/screenPort.ts`, `src/agent/agentTree.ts`, `src/extension.ts`.
- [x] 8. Tests (below); `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:launch`.
- [x] 9. Bookkeeping: epic table and frontmatter to `implemented` when built; the dashboard line stays `[ ]`.

### Unit tests (fakes, no VS Code, no process)

A fake CDP (`src/test/vision/fakeCdp.ts`): scripted answers per method and per session, records calls, can throw
`CdpError` / time out.

- [x] `screenshotCapture.test.ts`: `planCapture` for DPR 1, 1.25, 2 (clip scale `outScale/dpr`, size `ceil`), a 4K
      viewport downscaled to `maxEdge`, never upscaled, a `rect` clamped (`clamped`) and fully outside rejected, tiny
      rect, invalid numbers; `imageSize` on real PNG and JPEG headers (bytes embedded in the test) and garbage; the size
      ladder with a fake that returns big PNG then small JPEG, and one that stays big (halving, then error); the
      record keys and order (`type`, `untrusted` second), `data` base64 equals the bytes.
- [x] `webviewLocator.test.ts`: three fake webview targets (tab, hidden tab, sidebar) with tokens, match picks the
      right `<uuid>`; non-webview iframes and a throwing target are skipped; no match -> `not-found`; element missing;
      `visibility: hidden` with the same rect as a visible one -> `hidden` (the measured trap); partly offscreen
      intersection; zero-size; uuid with odd characters rejected; sessions detached in every path.
- [x] `workbenchOutline.test.ts` from a **trimmed real AX fixture** (`src/test/vision/fixtures/workbench-ax.json`,
      about 80 nodes cut from the measured tree: menubar, tabs, tree, status, `Iframe`): golden text, refs only on
      focusable non-disabled nodes, `StaticText` dedupe, `InlineTextBox` dropped, `Iframe` summarised with no
      children, `maxLength` truncation note, refs cap, depth cut, ref numbering restarts per outline, prefix `w`.
- [x] `workbenchInput.test.ts`: `parseKeySpec` table (every documented key, modifiers in any case, `Ctrl+Shift+P`,
      unknown key error lists names); click by ref sends quads-center events in order with the right bits; unknown ref
      and stale ref (CDP "Could not find node") messages; `{x,y}` outside the viewport rejected; `doubleClick`
      sequence; `type` calls `Input.insertText` once, `submit` adds Enter; text over 10 000 rejected and never echoed.
- [x] `workbenchScreen.test.ts`: not running (each state), no connection, connect failure, no workbench target,
      timeout message, queue order (a slow outline then a click run in order), ref table cleared on a new launch,
      closed in `finally`, the token string never appears in any result or error.
- [x] `src/test/agent/screenNode.test.ts` with a fake port: `screenshot` and `snapshot` are `readOnly`, the other
      three are not and have `caution`; classification through the real classifier / adapter: reads run in Restricted
      Mode, `click` / `type` / `press` are refused there and the port is never called; option validation and examples;
      nested refusal; `{ page: "p1" }` and `{ rect }` together rejected; page id format; result envelope (`untrusted`
      second key, pinned notice); `$help` mentions the coordinate rule, Restricted Mode, untrusted, not-a-sandbox.
- [x] `agentTree.test.ts`: the new entry is in the overview; node counts updated.
- [x] `pagesNode.test.ts` / `livePage` tests: `frame` is a property (read), returns the marker after `noteReload(build)`
      and `null` before; `loadBoardHtml` returns the token that is in the html (test host, `src/test/host/...`).

### Integration (`npm run test:launch`, `PBOARDS_LAUNCH_TEST=1`; extends `src/test/vision/testInstance.integration.test.ts`)

- [x] A fixture workspace `test-fixtures/ws-screen/` with one board (`.boards/swatch-board`: a solid coloured block at a
      known place, no permissions) next to `ws-open`.
- [x] After `start`: `screen.snapshot` text contains `menubar` and a `tab`; the PNG from `screenshot()` starts with
      the PNG signature and has `imageSize` equal to the result's `width` x `height`, equal to the CSS viewport size
      read through CDP (scale 1, any DPR); `rect` capture has the requested size; a `click` on the ref of the
      "Toggle Primary Side Bar" button changes the side bar width (read through CDP), a second click restores it;
      `press("Ctrl+B")` does the same; `type` into the Command Palette (F1 via `press`) shows the text in the input
      (read through CDP), `press("Escape")` closes it.
- [x] Open the board in the test instance through the forward hook (`boards["swatch-board"].open()`; the permission
      dialog does not appear for a no-permission board), read `boards.pages["p1"].frame`, `screenshot({ page: "p1" })`:
      size equals the iframe's CSS rect (read through CDP), the decoded PNG pixel at the block position has the block
      colour (small PNG decode in the test, `zlib` + filter 0/1/2/4: or compare against a second `rect` capture of the
      same region taken with the window-level path); open a second board so the first is hidden: `{ page }` of the
      hidden one gives the "hidden" error and does **not** return the other board's pixels.
- [x] `stop` -> every op says "not running".

### Verification by the main session (dev instance as the user's window, `npm run dev:call` only; no CDP attach to the dev window)

1. `testInstance.start()`, `screen.snapshot()`: outline text, refs `w..`; `screen.screenshot()`: an image part plus a
   text part with `scale`, `origin`, `devicePixelRatio`; on a machine with DPR != 1 check that clicking at
   `origin + pixel / scale` hits the intended target (this is finding 1/2 again, end to end).
2. Open a board with `testInstance.call('boards["hello-board"].open()')`, `testInstance.call('boards.pages')` for the
   id, `screen.screenshot({ page: "p1" })`: the board only, edges match the board's rect; open another board and
   screenshot the first by id: hidden error, no wrong pixels; `{ rect }` crop; `format: "jpeg"`, `maxEdge: 600`.
3. A permission dialog: open `network-board` in a fresh profile, `snapshot` finds the dialog buttons, `click` one by
   ref (confirmation shows in the dev window), screenshot shows it closed.
4. `press("F1")`, `type("Boards: Open Board")`, `press("Escape")`; a `click` with `{x,y}` outside the window refuses.
5. Restricted Mode (dev window untrusted): `screenshot` and `snapshot` answer, `click` / `type` / `press` refused;
   before `start` and after `stop` all five say not running; **minimize the test window and take a screenshot and an
   outline** (finding 12; record the behaviour, and add a note or a `Page.bringToFront`-free workaround in the doc).
6. Grep the dev window's output channel and the call results for the 64-hex launch token: none. No extension-host
   errors. `testInstance.stop()` leaves no process.

## Concerns / Open questions

1. **Hidden page: report, do not raise it (decided here).** Bringing a page to the front is a confirmed mutation in the
   tree (`open()`), so a read never does it; the hidden iframe's rect is the visible sibling's rect (measured), so the
   DOM visibility check is mandatory, not optional. The cost is one extra agent step. Alternative if the main session
   prefers: a `reveal: true` option that does a forwarded `open()` with the normal confirmation.
2. **Host change for the page marker.** The mapping needs `loadBoardHtml` to return its `board-load` token and
   `LivePage` to store it (two call sites, no webview protocol change). Alternatives rejected: matching by board key /
   id metas (ambiguous when one board has two pages), a page-side `loadId` in the DOM (a new page-side surface and a
   protocol change). The `frame` member shows the token to the agent; it is not secret.
3. **Dependence on VS Code's webview DOM.** The chain (workbench `iframe.webview[name=uuid]`, webview target url
   `?id=uuid`, `active-frame` same-origin contentDocument) is VS Code implementation detail, measured on 1.148
   (Windows); the engine minimum is 1.106. Each hop fails with a specific `not-found` message, and the integration test
   pins it, so a VS Code change shows up in `npm run test:launch` rather than in an agent's session. The same applies
   to `.monaco-workbench` readiness in US-032.
4. **DPR handling is the main correctness risk.** Every capture uses `clip.scale = outScale / DPR` and reports `scale`
   and `origin`; a wrong DPR read would silently skew clicks. DPR and viewport are read in the same `Runtime.evaluate`
   as the rect, per operation (zoom or a monitor change between operations is covered). Windows was measured at 1.25;
   a macOS retina (2) is arithmetic only, covered by unit tests, to be seen once by the user.
5. **Minimized, occluded or off-screen test window: not measured.** CDP may time out or return a stale frame. The plan
   reports a timeout clearly and records the observed behaviour in verification step 5. A workaround
   (`Page.bringToFront`, or `Emulation` overrides) steals focus or changes the window and is not done unasked.
6. **Input is as powerful as the user's hands in a window with the real workspace.** A key chord or a click can run any
   command, task or terminal. Hence confirm per call, refused in Restricted Mode, the `caution` text, and the epic's
   not-a-sandbox language. Per-call confirmation will feel heavy for a click sequence; VS Code's own
   "allow for this session" in the chat UI is the relief, nothing in our code. The confirmation shows the key or the
   target (`click` of a ref shows only `w12`, not the element name: a candidate follow-up is a `describeArgs` hook like
   US-033's, listing the ref's role and name from the current table; not in scope).
7. **The outline cannot see editor text** (Monaco is not in the AX tree, measured) and shows webviews as one node.
   Reading a file is `editors` / `workspace`; reading a board is `pages[...].snapshot`; the picture covers layout. If a
   screen-reader-mode variant is ever wanted it would be a setting of the test instance, not this task.
8. **Labelling workbench webviews with page ids** (`webview "p1 Hello Board"`) would need one forwarded read per page
   per outline (or `pages` list plus `frame` per page). Cheap enough, but it makes the outline depend on US-033 being
   healthy; left out. A one-line backlog item.
9. **Refs after the DOM changes.** `backendDOMNodeId` stays valid until the node is removed (measured across
   connections); VS Code re-renders trees and lists, so refs to rows can go stale quickly. The error says
   "call screen.snapshot() again". No auto re-resolve by name (it could click a different element with the same name).
10. **Untrusted pixels.** A screenshot is read by a model and can contain text that looks like instructions (a board, a
    file). The text part carries the notice; the image itself cannot be marked. The same exposure as board page
    snapshots, accepted in the epic. Privacy: the model sees whatever the test window shows (the user's real files).
11. **Token and ports.** The CDP port is unauthenticated localhost, as in US-032. `screen` never uses the launch token
    and never prints ports (they are in `testInstance.status`).
12. **US-033 naming.** `forwardInvoke`, `FORWARDED_CONTENT_NOTICE` and the `CallOutcome` shape are taken from US-033's
    document; the first implementation step is to read the landed code and align names.
13. **PNG size and speed.** Measured 77-90 kB for the whole window (UI with little noise); a busy editor or a 4K screen
    is larger, hence the ladder and `maxEdge`. Capture time (about 100 ms here) was not timed; a 10 s timeout per op.
14. **`webp`** works in the browser (measured) but is not exposed: PNG for text-sharp UI, JPEG for size; model clients
    accept both. Add if a client needs it.

## Acceptance criteria

1. `screen.screenshot()` returns an image part plus a text part whose metadata (`width`, `height`, `scale`, `origin`,
   `cssSize`, `devicePixelRatio`, `format`, `captured`) lets `origin + pixel / scale` land on the intended window CSS
   coordinate; at default settings on a window up to `maxEdge` the image is at CSS resolution (`scale` 1) whatever the
   DPR (checked at DPR 1.25 and, by unit test, 1 and 2).
2. `screenshot({ page: "pN" })` captures exactly that page's visible webview bounds (tab, editor or sidebar/panel
   view); a hidden page, an unknown or closed id, a not-yet-loaded page and a page whose webview is gone each give a
   clear message and never another page's pixels. `{ rect }` captures a clamped rectangle; `page` and `rect` together
   are rejected.
3. `format`, `quality`, `maxEdge` work; no returned image exceeds 8 MiB (the ladder re-encodes or downscales and says so).
4. `screen.snapshot()` returns a bounded outline (`maxLength`, `maxDepth`) with `w` refs for clickable elements, webview
   content excluded, editor-text caveat stated, all under the `untrusted` notice (second key).
5. `click({ ref })`, `click({ x, y })`, `type`, `press` (with modifiers) act in the test window (also inside a board
   webview); a stale or unknown ref, coordinates outside the viewport, an unknown key and an over-long text give
   actionable errors; typed text is not echoed.
6. `screenshot` and `snapshot` need no confirmation and work in Restricted Mode; `click`, `type`, `press` are confirmed,
   refused in Restricted Mode (nothing sent); all five refuse with a clear message when the test instance is not running
   (each state), or when called from a test instance.
7. Only ports from `launcher.connection()` are used; the user's window is never attached; the launch token never appears
   in any result, log or error; every operation closes its CDP connection and sessions.
8. `src/vision/` modules have no `vscode` import; `extension.ts` only wires; no new runtime dependency; one job per
   module as listed.
9. The unit tests above and the opt-in integration test pass (a real screenshot, a real outline, a ref click, a page
   screenshot of a real board, the hidden-page refusal); `npm run typecheck`, `npm run lint`, `npm test` pass.
10. The main session's verification steps 1-6 were run in the dev instance through `npm run dev:call`, including the
    minimized-window observation.

## Review decisions (main session, 2026-11-28)

- Approved. Concern 1: report a hidden page, never raise it from a read (no `reveal` option).
- Concern 6: **in scope** — use US-033's `describeArgs` member hook so the confirmation of `click` names the target:
  for a ref, the role and name from the current outline table (`click w12: button "Allow"`), for `{x,y}` the
  coordinates; `type` shows the text length and the first 80 characters (`plain()`-ed); `press` shows the key spec.
  Test it.
- Concern 5: measured in the main session's verification (step 5); record what happens.
- Concern 8: add the one-line backlog item to `doc/tasks/backlog.md`.
- First implementation step: read the landed US-033 code and align names (Concern 12); keep the design.

## Implementation notes (2026-11-28)

Built as designed; names aligned to the landed US-031 to US-033 code (`TestInstancePort.forwardInvoke`,
`launcher.connection()`, `FORWARDED_CONTENT_NOTICE`, `CdpClient`). Differences from the plan:

- `describeArgs` is only read by the classifier for a member that has `classifyArgs`, so `click`, `type` and `press` carry
  a constant `classifyArgs: async () => 'method'` next to `describeArgs` (no classifier change).
- `ScreenPort` has `refInfo(ref)` (in-memory role and name) so the node can build the `click w12: button "Allow"` text.
- Shared CDP types and `ScreenError` live in `src/vision/screenCdp.ts` (plus `readMetrics`); `src/agent/vscode/screenPort.ts`
  has no `vscode` import (it only wires the launcher and the forward port), so the integration test uses it directly.
- The AX fixture `src/test/vision/fixtures/workbench-ax.json` is a hand-built tree (63 nodes) in the real CDP shape, not a
  cut of the measured 438-node tree; image header tests use generated PNG / JPEG headers.
- The visible rect of a page is rounded to whole CSS pixels before capture; the page screenshot records `origin` and `cssSize`.
- A one-line overview entry for `screen` was added to `guides["overview"]` (the guides test requires every area); the
  guide text itself is US-035.
- Integration: the Toggle Primary Side Bar ref goes stale after the first click (VS Code re-renders it), so the test looks it
  up again before each click; this is the "stale ref" behaviour of Concern 9. The swatch uses `--vscode-charts-red`, and the
  test compares it with a window-level `rect` capture instead of a hard-coded colour.
- Not measured here (left to the main session, Concern 5 / verification step 5): minimized window, `Accessibility.disable`
  cost, Alt / Meta bits.

### Main-session verification (2026-11-28, dev instance via `npm run dev:call`)

- `screen.screenshot()` through the chat tool: an image part (PNG 57 kB, 1440x902 at scale 1, DPR 1.25) plus the text
  part with `origin`, `scale`, `devicePixelRatio`; the picture is the test window.
- `screen.screenshot({"page":"p1"})` after a forwarded `boards["hello-board"].open()`: exactly the board's area
  (origin 353,68, 1082x801).
- `screen.snapshot()`: outline with refs; `screen.click("w12")`: the confirmation reads
  `click w12: button "Toggle Primary Side Bar (Ctrl+B)"` plus the caution; the side bar closed (seen in a JPEG
  `maxEdge: 800` screenshot, scale 0.556).
- Concern 5 measured: with the test window minimized (Win32 `ShowWindow`), `screenshot` times out after 10 s with "may
  be minimized"; `snapshot` still answers. Restoring the window makes screenshots work again.
- Fixed by the main session: `StaticText` lines whose name is only a codicon glyph (private-use U+E000-U+F8FF, e.g.
  U+EA9B) showed as `StaticText ""`; `tidy` now drops private-use characters (unit test added). Help and overview
  examples used JS object syntax (`{ page: "p1" }`), which the path parser rejects; now JSON. The `testInstance`
  overview summary now mentions `call`.
- Restricted Mode is checked in the epic exit check.
