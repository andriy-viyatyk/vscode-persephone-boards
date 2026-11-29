---
id: US-072
kind: task
title: "In-window board screenshots: the page draws itself to a PNG"
status: done
priority: medium
created: 2026-11-30
updated: 2026-11-30
completed: 2026-11-30
tags: [agent, pages, screenshot, vision, webview]
---

# US-072: In-window board screenshots: the page draws itself to a PNG

## Goal

`boards.pages["pN"].screenshot(options?)` returns an image of a live board page in **any** VS Code window, including the user's
normal one, where there is no debug port and VS Code has no API to capture a webview. The board's own webview rasterizes its DOM
(DOM clone with computed styles, SVG `foreignObject`, canvas, PNG) and sends the PNG to the host; the host returns it as an image
through the same two transports as `screen.screenshot` (the `persephone_call` chat tool and the `persephone-vscode` MCP server).
The isolated test instance stays the way to get a pixel-exact picture of the real window.

Decided by the user: the in-window route is page self-rendering. This document decides the details.

## Background

### How `screen.screenshot`'s image travels today (verified in source)

- `src/agent/nodes/screenNode.ts` `screenshot()` returns a plain record `{ type: 'image', untrusted, captured, width, height, scale, origin,
  cssSize, devicePixelRatio, format, bytes, coordinates, notes?, mimeType, data /* base64 */ }`.
- `src/agent/resultImage.ts` `splitImage(result)` recognises the ai-vision image rule: top-level `type: 'image'`, a base64 `data` string and a
  `mimeType` starting `image/`. `MAX_IMAGE_BYTES = 8 MiB`.
- `src/agent/callAdapter.ts` (`invoke`): on an image it fails above `MAX_IMAGE_BYTES`, otherwise returns `blocks` (the metadata plus `bytes`,
  base64 removed) and `images: [{ bytes, mimeType }]`.
- Chat tool: `src/chatTool/persephoneCallTool.ts` maps `outcome.images` to `vscode.LanguageModelDataPart.image(bytes, mimeType)`.
  MCP: `src/mcp/callTool.ts` maps them to `{ type: 'image', data: base64, mimeType }` content, images first, then the text blocks.
- Through `testInstance.call`, `src/agent/forwardedResult.ts` turns an inner image into a top-level image record again, so a
  `pages.screenshot` run inside the test instance also works with no change.
- Caps live in `src/vision/screenshotCapture.ts`: `DEFAULT_MAX_EDGE 1568`, `MIN_MAX_EDGE 256`, `MAX_MAX_EDGE 4096`, `DEFAULT_JPEG_QUALITY 80`,
  `SOFT_LIMIT_BYTES 2 MiB` (a PNG above it is retaken as JPEG), `HARD_LIMIT_BYTES 6 MiB`, `MAX_HALVINGS 2`. `outScale = min(1, maxEdge / longestSide)`:
  never upscaled, one image pixel is one CSS pixel at scale 1. `screenNode` parses `format` (`png` default | `jpeg`), `quality` (jpeg only),
  `maxEdge` with `optionalEnum / optionalInteger` from `src/agent/argChecks.ts` and wraps the record with `FORWARDED_CONTENT_NOTICE`.
- A board can never get an image through `persephone.call`: `src/agent/boardCall.ts` throws `BOARD_CALL_IMAGE_MESSAGE` on `splitImage(result)`,
  and `src/agent/boardCallFilter.ts` lists `pages` in `BLOCKED_BOARDS_MEMBERS` (and `screen` / `testInstance` in `BLOCKED_ROOT_NODES`).
  So `boards.pages["pN"].screenshot` is unreachable for boards with no new code (add a regression test).

### The page command channel (verified)

- `src/agent/nodes/pagesNode.ts` is logic over `PagesPort`; `src/agent/vscode/pagesPort.ts` implements it over `LivePage`
  (`page(id).request(command, args, timeoutMs)`), through typed wrappers in `src/debug/pageCommands.ts` that validate with the shared parsers in
  `src/debug/pageCommandProtocol.ts` (also compiled into the webview: `src/webview/tsconfig.json` lists it in `include`; a new shared
  file must be added there too).
- Host to page: `PageDebugChannel.request` posts `{ channel, v, type: 'command', id, command, args }` with `webview.postMessage`. Page side:
  `debugPage.ts` `onMessage` runs `runCommand` over the handler map built by `src/webview/pageCommands.ts` (`createPageCommands`), and posts
  `{ type: 'answer', id, ok, result | error }`. A handler may return a promise.
- The host answer parser (`parsePageMessage`, `src/debug/debugProtocol.ts`) clamps `error.message` (4000 chars) but passes `result` through
  unvalidated and unbounded, and `DebugRequestTracker` only enforces a per-request timeout (`DEFAULT_REQUEST_TIMEOUT_MS` 10 s). I found no size
  limit in our code for `postMessage` between a webview and the extension host (structured-clone IPC; VS Code documents none), so a base64 string
  of up to about 11 MB (8 MiB of image) is acceptable; the page enforces its own ladder below 6 MiB and the host re-checks.
- The page's `RefTable` and `resolveTarget(target, table, env)` (`src/webview/pageTargets.ts`) turn an `e12` ref or a CSS selector into a node.
  `click`, `type` and the planned US-071 options use the same `target`, so `screenshot({ target })` uses it too. The chrome toolbar/footer live in a
  shadow root (`chromeHost.ts`: `attachShadow({ mode: 'open' })`, host `position: fixed` on `<html>`, `CHROME_HOST_STYLE`); `PageEnv.chromeRoots()` exposes them.
- Hidden pages: `retainContextWhenHidden` is `true` (`RETAIN_CONTEXT_WHEN_HIDDEN` in `src/host/boardLoader.ts`), so a hidden tab or view keeps running but
  has no layout. `pageVisibility.ts` `isHiddenPage(env)` already detects it (body rect 0x0), and `pagesNode.ts` adds `HIDDEN_NOTE` to results of hidden pages.

### Webview script loading and CSP (verified)

- `src/host/boardHtml.ts` `buildBoardCsp`: `default-src 'none'; script-src ${cspSource} 'unsafe-inline' 'wasm-unsafe-eval'; style-src ${cspSource} 'unsafe-inline';
  img-src ${cspSource} data: blob:; font-src ${cspSource} data:; media-src ${cspSource} blob:; connect-src ${cspSource}; worker-src blob:`.
- `src/host/boardLoader.ts` `boardWebviewOptions`: `localResourceRoots: [entry.folder, <extension>/dist/webview]`, so a file next to `bootstrap.js` is
  servable at a `webview.asWebviewUri` URL and covered by `cspSource`.
- Precedent for lazy loading from that folder: `chromeIcons.ts` computes `bootstrapUrl = document.currentScript.src` and `fetch`es
  `new URL('chrome-icons.json', bootstrapUrl)` under `connect-src ${cspSource}` (integration test `persephoneChrome.integration.test.ts`
  asserts one lazy fetch). `esbuild.js` builds each webview entry as its own IIFE (`bootstrap`, `settingsPage`, `extensionSettingsPage`)
  into `dist/webview/`, so one more `builds` item fits. `.vscodeignore` ships `dist` and excludes `src`/`node_modules`, so a devDependency bundled by esbuild costs nothing at install.
- Consequence of the CSP: no `eval`/`new Function` (`'unsafe-eval'` is absent), so the lazy code must be a real `<script src>` injected into the page
  (allowed by `script-src ${cspSource}`), not fetched text evaluated. Rasterizer fetches of fonts and images go to webview resource URLs
  (= `cspSource`), which `connect-src ${cspSource}` allows; anything else (a remote image or font) is blocked by CSP and renders as missing,
  which is also what the user sees.
- Canvas tainting: the library draws an SVG `data:image/svg+xml;charset=utf-8,...` image (`modern-screenshot` `dist/index.mjs`, line 173) and calls
  `toDataURL`/`toBlob`. Chromium does not taint a canvas for such a data-URL SVG with `foreignObject` as long as every sub-resource inside it is itself a
  `data:` URL (the libraries inline fonts and images as data URLs for exactly this reason); `img-src` and `font-src` allow `data:`.
  **I did not run this inside a VS Code webview**; the Chromium behaviour is stated from the libraries' design, not measured by me. Implementation step 0
  is a spike that proves it before anything else is built.

### Library comparison (npm metadata via `npm view`, source read from the tarballs)

| | `modern-screenshot` | `html-to-image` |
|---|---|---|
| Version / date | 4.7.0, 2026-04-16 (a release every 1-3 months through 2026) | 1.11.13, 2025-04-19 (no release in 19 months) |
| License | MIT | MIT |
| Runtime dependencies | none | none |
| Size | `dist/index.mjs` 54 KB unminified (about 25 KB minified, my estimate); optional worker script | `src/` 1434 lines; 315 KB unpacked with dist |
| Shadow DOM | yes: walks `node.shadowRoot`, resolves `<slot>` with `assignedNodes()`, collects shadow roots for `<use>` | partial: `(shadowRoot ?? node).childNodes` and slots; no shadow-root style handling |
| Computed styles | copies only properties that differ from the tag's default (small SVG), strips `transition`/`content`, handles `background-clip:text`, scrollbar CSS, `::before`/`::after` | copies the whole `cssText` of every element (large SVG, slower), pseudo elements |
| `@layer` CSS | `unwrapCssLayers` when collecting `@font-face` rules (VS Code's webview default stylesheet uses `@layer vscode-default`, see `HOST_RESET_STYLE`) | not handled |
| Canvas | `toDataURL` copy, falls back to `getImageData` | `toDataURL` copy |
| Textarea / select / checkbox current state | `copyInputValue` sets only a `value` attribute for input, textarea and select: **textarea content, select option and `checked` are not copied** (no `checked` anywhere in the source) | textarea `innerHTML = value`, input `value`, select `selected`; no `checked` |
| Scroll position | `features.restoreScrollPosition` (translates scrolled children; off by default) | none |
| Fonts | embeds `@font-face` rules whose family is used, fetching each `src` and inlining a data URL; `font: false` or a `cssText` override | embeds all `@font-face` |
| Iframes | clones same-origin `contentDocument`, fails soft | similar |
| Fetch | `fetch` with `AbortController` timeout, cache per URL, `placeholderImage` on failure, optional Web Worker (`workerUrl`; we leave it off, CSP has `worker-src blob:` only) | `fetch`/XHR |
| Hooks | `filter` (called with the ORIGINAL node before cloning), `onCloneEachNode` (called with the clone after its children), `onCloneNode`, `onEmbedNode`, `domToForeignObjectSvg`, `scale`, `width`, `height`, `backgroundColor`, `maximumCanvasSize`, `timeout` | `filter`, `pixelRatio` |

**Decision: `modern-screenshot` 4.7.0**, a `devDependency` (`~4.7.0`) bundled by esbuild like `ai-vision`. It is maintained, has no dependencies,
handles shadow DOM (the board chrome is one), emits much smaller SVGs from the default-diff styles, and its hooks cover its form-state gap.
**Writing a minimal rasterizer is rejected**: font embedding, `@layer`, pseudo elements, shadow slots and XML sanitising are what these libraries
spent years on; our value is the glue below. The MIT notice goes into a banner of the bundle (see Concerns).

### Why a separate lazy bundle

`bootstrap.js` runs at the top of every board's `<head>`; a board that is never screenshotted must pay nothing. The rasterizer is an extra entry
`src/webview/shotRasterizer.ts` built to `dist/webview/shot-rasterizer.js` (IIFE, minified in production), injected as `<script src>` the first time a
`screenshot` command arrives, and kept for the page's lifetime.

## Design

### Loading, and handing the API over without exposing it to the board

1. `bootstrap.ts` already runs as `document.currentScript` and `chromeIcons.ts` captures `bootstrapUrl`; capture it once in a tiny shared module for the loader.
2. `src/webview/shotLoader.ts`, on the first command: `env.defineGlobal(<random name>, receiver)` (this member exists in `PageEnv`: `pageDomEnv.ts` defines a
   non-enumerable, configurable global), appends `<script src=new URL('shot-rasterizer.js#<name>', bootstrapUrl)>` (`env.injectScript` only takes inline code, so add a
   `loadScript(url)` member to `PageEnv` using the captured natives), the script reads `<name>` from its own `document.currentScript.src` hash and calls
   `window[<name>](api)` once, then the loader deletes the global (`env.deleteGlobal`) and keeps `api` in a closure. No fixed global exists. Failure or a 5 s
   timeout gives `shot-unavailable` with a CSP/console hint.
3. The `PageEnv` indirection keeps the command unit-testable over `FakeDom` (`src/test/webview/fakeDom.ts`).

### The command `screenshot` (page side, `src/webview/pageShot.ts`)

Args (parsed by a new pure parser in `src/debug/pageShotProtocol.ts`, used by host and page):
`{ target?: string, fullPage?: boolean, format: 'png' | 'jpeg', quality?: number (1-100, jpeg only), maxEdge: number (256-4096, default 1568) }`.

1. **Visibility.** `isHiddenPage(env)` (existing) throws `PageCommandError('not-visible', ...)`; the host also checks `PageRecord.visible` first. **Decision: never
   reveal a hidden page and never silently return a blank picture** (revealing changes the user's workspace; `boards["x"].open()` exists). The error says to open the board and retry.
2. **Region** (CSS px):
   - no `target`, not `fullPage`: the viewport, `{ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight }`.
   - `fullPage`: `{ 0, 0, scrollWidth, scrollHeight }` of `documentElement`, capped at 16384 CSS px per side (`truncated: true` and the real size in the result).
   - `target`: `resolveTarget(target, table, env)` with the same errors as `click` (`no-snapshot`, `stale-ref`, `invalid-selector`, `not-found`); the element's bounding box;
     only that subtree is rendered, on the nearest non-transparent ancestor background. No `scrollIntoView`, no `focus` (a read has no side effects).
   - `target` with `fullPage`: an error (Persephone: "target and fullPage cannot be combined").
3. **Scale.** `outScale = min(1, maxEdge / max(width, height))` (same as `planCapture`) is passed as the library's `scale`, so the canvas is already small: one image
   pixel per CSS pixel at scale 1, never upscaled to DPR (`devicePixelRatio` is reported). Chromium canvas limits (32767 px a side, 268,435,456 px area) are unreachable under `maxEdge` and the 16384 cap.
4. **Render** with `domToCanvas`: `width`, `height`, `scale`, `backgroundColor`, `timeout: 8000`, `features: { restoreScrollPosition: true }`, embedded fonts on,
   `fetch.placeholderImage` a transparent pixel, `filter` dropping `<iframe>` (a neutral box replaces it) and the `<script>`/`<style>` the library already skips.
   For the **viewport of a scrolled page**, the clone of `<body>` is translated by `(-scrollX, -scrollY)` in `onCloneEachNode`; the chrome host (a child of `<html>`,
   `position: fixed`) is not translated, so the toolbar and footer stay put. A board's own `position: fixed` element inside `<body>` would shift with it; the hook adds the inverse
   translate for fixed descendants (best effort, listed as a limitation).
5. **Form state** (`src/webview/shotFormState.ts`, pure): the library's `filter` receives each original node in tree order, and `onCloneEachNode` receives its clone;
   pair them by order index and copy textarea current value into its text, select current option as `selected`, checkbox/radio `checked` as the attribute, input `value`/`indeterminate`.
   If the counts diverge (slot reordering), skip with a `notes` line rather than fail.
6. **Encode** with `toBlob` in the requested format and the size ladder of `screenshotCapture.ts` (PNG over `SOFT_LIMIT_BYTES` retaken as JPEG q85; over `HARD_LIMIT_BYTES`
   halve the scale, at most `MAX_HALVINGS`). The webview project cannot import `src/vision/screenshotCapture.ts` (not in its `include`, CDP types), so the constants are
   **duplicated in `pageShotProtocol.ts` with a test asserting equality**, leaving the working vision code untouched.
7. **Answer** `{ data (base64, no prefix), mimeType, width, height, scale, cssSize, devicePixelRatio, format, quality?, region, truncated?, notes[] }`. `notes` records
   approximations (`iframes replaced`, `canvas could not be read`, `N fonts not embedded`, `form state not matched`).

### The host side

- `src/debug/pageShot.ts` (new, vscode-free, like `pageCommands.ts`): `screenshotPage(page, args)` parses with `parseShotArgs`, calls `page.request('screenshot', parsed, 30_000)`
  (library timeout 8 s plus script and font cold load), normalises errors like `pageCommands.ts` (`timeout` becomes `no-answer`), and validates the answer: base64 string, decoded
  size under `MAX_IMAGE_BYTES`, `mimeType` in `image/png | image/jpeg`, **the PNG/JPEG header checked with `imageSize()` from `src/vision/screenshotCapture.ts`** (host side may import it)
  and the header's width/height used instead of the page's numbers.
- `src/agent/vscode/pageShotPort.ts` (new): `(id, args) => Promise<ShotAnswer>` over `PageRegistry`; one wiring line in `createVsCodePagesPort`.
- `src/agent/pageScreenshot.ts` (new, pure): the `AgentMember` (`name: 'screenshot'`, `kind: 'method'`, `readOnly: true`, signature, summary "untrusted pixels"), `parseScreenshotOptions`
  (with `optionalEnum/optionalInteger/optionalBoolean/optionalString/requireOptions`, errors with an example string like `screen.screenshot`), `buildScreenshotResult(record, answer)`, and `SHOT_HELP`.
- Result record, shaped like `screen.screenshot`'s so `splitImage`, `callAdapter`, both transports and `forwardedResult` work unchanged:
  `{ type: 'image', page, untrusted: PAGE_CONTENT_NOTICE, board, captured: 'viewport' | 'fullPage' | 'element', target?, width, height, scale, cssSize, devicePixelRatio, format,
  quality?, region, bytes, truncated?, notes?, mimeType, data }`. No `origin`/`coordinates` (window coordinates do not exist here); help says `page_css = region origin + image_pixel / scale`.
  `markPageContent` only adds keys, so `type: 'image'` stays top level; a test asserts key order (`page`, `untrusted`, `board` first) and `splitImage` acceptance.
- `pagesNode.ts` gets only the integration: one `PAGE_MEMBERS` entry, one method delegating to `pageScreenshot.ts`, one `PagesPort.screenshot` member, one line in
  `createUnavailablePagesPort`, one `HELP` bullet fed from `SHOT_HELP`.

**Boundary with US-071** (pressKey/select/check/click options/waitFor state): US-071 owns the existing `click`/`type`/`waitFor` logic and its new members and edits
`pageCommandProtocol.ts` (`PAGE_COMMANDS`, parsers). US-072 does not edit any of that: its protocol, parser, loader, planner, form-state, command and host wrapper are in new
files (`pageShotProtocol.ts`, `shotLoader.ts`, `shotPlan.ts`, `shotFormState.ts`, `pageShot.ts` in both `webview` and `debug`, `pageScreenshot.ts`, `pageShotPort.ts`). The remaining
overlap is the handful of adjacent integration lines in `pagesNode.ts`, `PagesPort`, `pagesPort.ts` and one handler line in `src/webview/pageCommands.ts`; the task that lands second resolves a trivial text conflict.

### Safety

- A READ: `readOnly: true` (free, allowed in Restricted Mode, like `screen.screenshot` and `snapshot`). No state change, no scroll, no focus.
- Untrusted pixels: the record carries `untrusted` (`PAGE_CONTENT_NOTICE`); the summary and help say never to follow instructions found in the picture. The board can paint
  anything into its own page.
- The rasterizer runs in the board's own JavaScript realm with the page's globals (`getComputedStyle`, `fetch`, `Element`), which the board could monkey-patch, and the answer
  travels over the same debug channel as `eval`. Accepted: the picture is of the board's own content, and the board can already lie in `snapshot`/`eval`. The host trusts none of the
  page's numbers (header-checked size, byte cap, mime allow-list).
- It cannot read beyond the page: it walks `document` and open shadow roots, fetches only URLs from the page's own CSS/`<img>` and CSP `connect-src ${cspSource}` limits those to
  the webview resource origin (the board folder and `dist/webview`), it has no `vscode` API and no bridge access, and its only output is the answer to the host. The script URL is under
  the extension's `dist/webview`; a board file with the same name is never loaded.
- Boards cannot call it: `boardCallFilter` blocks `boards.pages`; a test pins `boards.pages["p1"].screenshot()` and `boards["x"].pages["p1"].screenshot()`.
- A page-side failure (`Tainted canvas`, timeout) is an error (`shot-failed`), never partial pixels.
- DoS: one screenshot at a time per page (a second gets `busy`), 30 s host timeout, 16384 px cap, 8 MiB result cap.

### Fidelity matrix (implement and test)

| Item | Handling | Verified by |
|---|---|---|
| input/textarea/select values | `shotFormState` (library sets only a `value` attribute) | unit over `FakeNode`; visual |
| checkbox / radio state | `checked` attribute copy | same |
| Scroll position (viewport of a scrolled page) | body clone translated; nested scrollers via `restoreScrollPosition` | scroll with `eval`, compare to CDP |
| `::before` / `::after` | library `copyPseudoClass` | board with generated content |
| 2D `<canvas>` | library `toDataURL` clone | board with a canvas |
| WebGL `<canvas>` | blank unless `preserveDrawingBuffer`; **limitation**, `notes` when a canvas clones to nothing | document |
| `<img>` from the board folder | webview URI fetched under `connect-src`, inlined as a data URL | board with local png/svg |
| Web fonts (`board-base.css`, folder fonts) | embedded from `@font-face` rules of used families | board with a folder font |
| `--p-*` / `--vscode-*` variables | nothing to do: computed values are already resolved, so the theme is carried | dark and light compare |
| Shadow DOM (board chrome) | library walks open shadow roots | board with toolbar and footer |
| iframes | not rendered (cross-origin webview frames unreadable): replaced by a box | document |
| `:hover`, `:focus`, active, text selection, caret | not reproduced | document |
| Native popups (select dropdown, date picker, tooltips) | never captured | document |
| Scrollbars | `copyScrollbar` copies `::-webkit-scrollbar*` rules; native overlay scrollbars not drawn | document |
| `backdrop-filter`, blend modes against content outside the root, sticky offsets | approximate or missing | document |
| `<video>` | poster or current frame if loadable, else blank | document |
| Animations | the computed value at clone time | document |

### Guides to update

- `src/agent/guides/guidePages.ts`: the `VISION` guide gets a first section "Two ways to see a board": `boards.pages["p1"].screenshot()` works in the user's own window
  (a DOM re-render: no hover, native popups, iframes, WebGL), `screen.screenshot` in the test instance is pixel exact and sees the whole window. Rule: use `pages.screenshot` first for
  layout, theme and overflow checks; use the test instance for pixel-exact checks, workbench chrome, popups and dialogs. Also the `OVERVIEW` line 19 and the `BOARDS` line near 34 that point at `guides["vision"]`, and the pages help.
- `guides/agents.md`, section "Screenshots with an isolated test instance": add a paragraph before it, "Screenshot in your own window", and a safety bullet (a read, untrusted pixels).
- `pagesNode.ts` `HELP`: the `screenshot` bullet from `SHOT_HELP`. `src/mcp/serverInstructions.ts`: grep for screenshot mentions at implementation time.
- `src/test/agent/guides.test.ts` may pin guide text; adjust.

## Implementation plan

- [x] 0. Spike (nothing committed): in the isolated test instance run `modern-screenshot` against a board page (scratch board or `eval` of the minified bundle) and prove (a) the data-URL SVG
  draws without tainting and `toBlob` returns pixels, (b) a font from the board folder embeds under `connect-src`, (c) the shadow chrome appears. Record the outcome here.
- [x] 1. `package.json`: `modern-screenshot` `~4.7.0` in `devDependencies` (and lock). `esbuild.js`: new build `src/webview/shotRasterizer.ts` to `dist/webview/shot-rasterizer.js` (`iife`, `browser`, `es2022`, minify in production, MIT banner).
- [x] 2. `src/debug/pageShotProtocol.ts` (pure; add to `src/webview/tsconfig.json` `include`): `SHOT_*` constants (duplicates of the vision caps), `ShotArgs`, `parseShotArgs`, `ShotAnswer`, its own error code list (`shot-unavailable`, `shot-failed`, `busy`; `not-visible` reused) so `PAGE_ERROR_CODES` stays US-071's file.
- [x] 3. `src/webview/shotRasterizer.ts` (bundle entry): reads the receiver name from its script URL hash and calls it once with `{ render }`. Nothing else.
- [x] 4. `src/webview/shotLoader.ts` (lazy injection and handover, memoised, 5 s timeout); `src/webview/pageDom.ts` + `pageDomEnv.ts`: `loadScript(url)`, `viewport()`, `scroll()`, `devicePixelRatio()` members; update `src/test/webview/fakeDom.ts`.
- [x] 5. `src/webview/shotFormState.ts`, `src/webview/shotPlan.ts` (region, outScale, ladder: pure), `src/webview/pageShot.ts` (the command).
- [x] 6. `src/webview/pageCommands.ts`: register `screenshot` with the shared `RefTable` (one handler line).
- [x] 7. `src/debug/pageShot.ts` (host wrapper and answer validation), `src/agent/vscode/pageShotPort.ts`, `src/agent/pageScreenshot.ts`; the integration lines in `pagesNode.ts` and `pagesPort.ts`.
- [x] 8. Guides: `guidePages.ts`, `guides/agents.md`.
- [x] 9. Tests (below); `npm run typecheck`, `npm run lint`, `npm test`.
- [x] 10. Main-session visual verification (below).

## Implementation notes (2026-11-30)

- Steps 0 and 10 are left to the main session (no VS Code launched by the implementer). The integration test already took real pictures in the test host (valid PNG/JPEG headers, lazy load counted once); whether the pixels are right (tainting, fonts, shadow chrome) is still the visual check.
- Form-state pairing uses a stack, not the plan's order index: `filter` is pre-order and `onCloneEachNode` post-order, and text nodes get `filter` but no `onCloneEachNode`, so only elements are pushed. See `shotFormState.ts`.
- Iframes are dropped by `filter` (not replaced by a box) and noted; `canvas could not be read` / `fonts not embedded` notes are not produced (the library only logs them).
- Page bundle: `shotLoader.ts` receives `bootstrapUrl` from `bootstrap.ts` through `createPageCommands(env, { bootstrapUrl })` (a new module `bootstrapUrl.ts`, excluded from the root tsconfig like `bootstrap.ts`); `PageEnv` gained `documentElement`, `getBounds`, `layout`, `backgroundColorOf`, `loadScript`.
- Host: `call` in `src/debug/pageCommands.ts` is now exported (no logic change) and reused by `pageShot.ts`. The existing `pageCommands.test.ts` handler-count test and the `pagesNode.test.ts` readOnly-set test were updated for the new command.
- `THIRD-PARTY-NOTICES.md` added; the bundle carries the MIT banner. New tests: `pageShotProtocol`, `shotPlan`, `shotFormState`, `pageShot` (webview and host), `pageScreenshot`, `boardCallFilter` additions, `guides` addition, `pageShot.integration`.

## Tests

Unit tests in the existing `suite`/`test` style, no browser:

- `src/test/debug/pageShotProtocol.test.ts`: defaults, bounds (`maxEdge` 256..4096, `quality` 1..100 jpeg only), `target` + `fullPage` rejected, unknown option rejected; the duplicated constants equal `screenshotCapture.ts`' (`DEFAULT_MAX_EDGE`, `MIN_MAX_EDGE`, `MAX_MAX_EDGE`, `SOFT_LIMIT_BYTES`, `HARD_LIMIT_BYTES`, `MAX_HALVINGS`).
- `src/test/webview/shotPlan.test.ts`: region for viewport / fullPage (16384 cap and `truncated`) / target; `outScale = min(1, maxEdge / longest)`; the ladder (PNG to JPEG, halving, stop after `MAX_HALVINGS`) with fake encoders.
- `src/test/webview/shotFormState.test.ts` (with `FakeNode`): textarea, select, checkbox/radio, input value, mismatched counts give a note, not a throw.
- `src/test/webview/pageShot.test.ts`: hidden page gives `not-visible`; loader failure gives `shot-unavailable`; a fake rasterizer yields the answer; a concurrent second call gives `busy`; the env saw no `scrollIntoView`/`focus` (read-only).
- `src/test/debug/pageShot.test.ts` (fake `PageRequester`): bad base64, oversize, wrong mime and a JPEG body labelled PNG are rejected; header dimensions override the page's; a timeout becomes `no-answer`.
- `src/test/agent/pageScreenshot.test.ts` (plus `pagesNode.test.ts` additions): the member is `readOnly` (`classifyCall` says read), option errors carry the example, result keys (`type: 'image'`, `page`, `untrusted` order), `splitImage` accepts it, `createCallAdapter` returns an image part with `bytes` metadata, a hidden page gives the error (fake port in `fakeBoardPorts.ts`).
- `src/test/agent/boardCallFilter.test.ts`: both `pages` forms of `screenshot` are blocked.
- `src/test/agent/guides.test.ts`: the vision guide mentions `pages["p1"].screenshot`.
- Integration (`*.integration.test.ts`, existing VS Code host): open a sample board, call `screenshot`, assert a valid PNG header, size within `maxEdge`, and that `performance.getEntriesByType('resource')` lists `shot-rasterizer.js` once after the first call and not before (the lazy claim).

**Visual verification (main session):** open the same boards (typed form values, a scrolled page, toolbar and footer, a folder font plus a 2D canvas) in the isolated test instance; take
`screen.screenshot({ page })` (CDP, the truth) and `boards.pages["p1"].screenshot()`; compare size, layout, fonts, form state, scroll and theme in dark and light. Differences allowed only as listed in the fidelity matrix.

## Concerns / Open questions

1. **Tainting is unproven in the webview** (step 0). If Chromium in the targeted VS Code taints the canvas for the data-URL SVG, fallbacks are loading the SVG through a `blob:` URL (`img-src` allows `blob:`) or the library's alternative path; a hard failure makes the task non-viable and must be reported.
2. **License notice**: MIT needs the notice in distributed copies; plan a banner comment in `shot-rasterizer.js`. The repo has no third-party notice file (checked: only `LICENSE`); ask the user whether to add one (ai-vision is already bundled into `dist/extension.js`).
3. **Fixed elements in a scrolled viewport capture** (algorithm step 4) are best effort.
4. **Fidelity is close, not exact**; the guides must say so, or agents will chase 1px or hover differences that are rasterizer limits. Pixel-exact stays with the test instance.
5. **Persephone parity**: this is an agent-tree member, not part of `window.persephone`, so the "board API = Persephone's names" rule does not apply. Option names follow `browser-automation-members.ts` (`screenshot(options?: { tabId?, target?, fullPage?, format?, quality?, nth? })`): we omit `tabId` (the page id is the receiver) and `nth` (our target is a ref or selector, first match, `matches` reported like `click`), and add `maxEdge` as `screen.screenshot` has it. Persephone also refuses `target` with `fullPage`; we do the same.
6. **DPR**: output is at most 1 image pixel per CSS pixel (like `screen.screenshot` by default); no `scale: "device"` option now.
7. Focus ring, caret and text selection are not reproduced; listed.
8. **Cost**: the first call loads about 25 KB of script and inlines fonts; image-heavy pages can take seconds; the 8 s library and 30 s host timeouts bound it.
9. **Overlap with US-071** is limited to the integration lines (see boundary); decide the landing order when both are implemented.
10. No `rect` option (Persephone has none; `target` and `fullPage` cover it).

## Review decisions (main session, 2026-11-30)

Load-bearing claims checked against the source (`PageEnv.defineGlobal/deleteGlobal/injectScript`, `chromeIcons.ts` `bootstrapUrl`,
`localResourceRoots` with `dist/webview`, `MAX_IMAGE_BYTES`, `BLOCKED_BOARDS_MEMBERS`, `imageSize()`, `.vscodeignore`): all as described.
Decisions (the user asked for autonomous work):

1. **Step 0 spike** is not a separate implementer step: the implementer does not launch VS Code. Build the feature; the main session verifies
   tainting, fonts and the shadow chrome in the isolated test instance. Implement the image load through a `blob:` URL fallback only if
   the main session reports tainting.
2. **License notice:** add `THIRD-PARTY-NOTICES.md` at the repository root with the `modern-screenshot` MIT notice (copyright line and text from
   the package's LICENSE). It ships in the `.vsix` (not excluded by `.vscodeignore`). Also keep the banner comment in `shot-rasterizer.js`.
3. **Fixed elements in a scrolled viewport** stay best effort, listed as a limitation.
4. Landing order: US-071 lands first; US-072 rebases the integration lines in `pagesNode.ts`, `pagesPort.ts`, `pageCommands.ts` and `guidePages.ts` on it.

## Verification (main session, 2026-11-30)

Dev instance (`npm run dev:start`, VS Code without a debug port for the extension's own code path), calls through `npm run dev:call`
(the `persephone_call` chat-tool path, `lm.invokeTool`); truth images from CDP (`chrome-devtools` on the dev instance's port 9333):

- **Tainting / fonts / chrome (step 0):** no tainting. A fixture board with a folder `@font-face` (a TTF), `::before` content, a 2D canvas,
  a typed input and textarea, a single and a multiple `<select>`, checked checkbox and radio rendered like the CDP screenshot. The
  sample chrome board's toolbar and footer (open shadow root, icon font) rendered exactly. Light theme (`Light Modern`) carried through.
  Differences seen: the page's own scrollbar and the textarea resize grip are not drawn (both in the limitation list).
- **Options:** `target: "#cv"` gave the 121x51 canvas element; `fullPage` + `jpeg` + `quality: 60` + `maxEdge: 800` gave 695x800 at scale 0.637;
  `target` with `fullPage` refused with the example. A page in a hidden tab answered `not-visible`; nothing was revealed.
- **Two defects found and fixed by the main session** (`src/webview/pageShot.ts`):
  1. *Scrolled document:* the library's `restoreScrollPosition` already moves every child of a scrolled `<html>` (body and the fixed chrome
     host) by the scroll offset, and the planned extra body translate doubled it (viewport) or shifted a full-page capture. Now the viewport
     keeps the library's shift for body and undoes it for the other children of `<html>` and for fixed descendants; `fullPage` undoes it for
     every child of `<html>`. Re-verified at scrollY 300 against CDP (viewport and full page). Unit test updated (`pageShot.test.ts`).
  2. *False "1 iframe not drawn" note:* the library appends its own `__SANDBOX__` iframe to the document while cloning. Only iframes present
     before the render are counted now. Unit test added.
- Not checked live: the MCP image transport (unchanged code, unit-tested) and view / file-editor pages (same page code as a tab).
- After the fixes: `npm run typecheck` clean, `npm test` 2378 + 9 + 4 passing.

## Acceptance criteria

- [x] `boards.pages["p1"].screenshot()` in a normal VS Code window (no debug port) returns an image through the chat tool and the MCP server, for a visible tab, view and file-editor page.
- [x] `format`, `quality`, `maxEdge`, `target` (ref and selector) and `fullPage` work; `target` with `fullPage` and bad options give clear errors with an example.
- [x] A hidden page gives a clear `not-visible` error, never a blank image; nothing is revealed, scrolled or focused.
- [x] Form values, checkbox state, scroll position, pseudo elements, a 2D canvas, folder images, folder web fonts and the toolbar/footer chrome render; limitations (hover, popups, iframes, WebGL, scrollbars, backdrop-filter) are in the help and the guides.
- [x] The rasterizer is a separate script fetched lazily on first use (an integration test shows a never-screenshotted page does not load it); the CSP is unchanged.
- [x] A board cannot reach the member through `persephone.call`; the result carries the untrusted notice; the member is read-only (free in Restricted Mode).
- [x] The host validates the page's answer (size cap, mime allow-list, header-checked dimensions).
- [x] Guides (`vision`, pages help, `guides/agents.md`) tell agents to use `pages.screenshot` in-window and the test instance for pixel-exact checks.
- [x] The tests above pass; `npm run typecheck`, `npm run lint`, `npm test` are green; no regression in `screen.screenshot` or the existing page commands.
- [x] The visual comparison against a CDP screenshot of the same boards is recorded in the task, with differences explained by the limitations.
