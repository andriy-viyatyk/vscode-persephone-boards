---
id: US-059
kind: task
title: "Board toolbar and footer: persephone.toolbar, persephone.statusBar, persephone.setStatusText"
status: done
priority: medium
created: 2026-11-29
updated: 2026-11-29
completed: 2026-11-29
tags: [boards-api, webview, toolbar, statusbar, agent]
---

# US-059: Board toolbar and footer: persephone.toolbar, persephone.statusBar, persephone.setStatusText

<!-- Standalone task (no epic). Moves three members from the absent list (doc/persephone-subset.md section 3) to the provided list. -->

## Goal

A Persephone board that declares its toolbar and status bar at top level, for example a dashboard board that starts with

```js
persephone.toolbar.set([...]);
persephone.statusBar.set([...]);
persephone.setStatusText("12 items");
```

runs in VS Code unchanged. Today those three members are `undefined` here (`doc/persephone-subset.md` section 3), so such a board throws at the
first line and stops. After this task:

- `persephone.toolbar.set / update / setText / onAction`, `persephone.statusBar.set / update / onAction` and `persephone.setStatusText` exist with
  **Persephone's names, signatures, validation, caps, warnings and behaviour** (bridge 1.67.0, the pinned version).
- The extension renders the bar and the footer **inside the board's own webview document**, from the shim.
- The toolbar shows only when the board declared at least one visible control or a non-empty `setText()` text; the footer shows only when the board
  has at least one visible item or a non-empty `setStatusText()` text. A board that never uses them has no chrome and **no layout change**.
- An agent clicks a control by `data-name="board-toolbar-control-<id>"` through the existing page tools.

## Background

### Decisions already made (main session; do not reopen in review)

1. **Render in the board's own document, injected by the shim.** Not an iframe wrapper (a nested iframe in a VS Code webview loses VS Code's
   keybinding / clipboard forwarding, and breaks the agent page tooling that works on the top document); not native VS Code UI (no inputs or
   segmented controls there).
2. **Lazy chrome.** Created on the first call that needs it, hidden (removed) again when the catalog becomes empty / all hidden.
3. **Styling with `--p-*` variables and Persephone's metrics** (toolbar 30px on `--p-bg-dark`, 24px controls), never hardcoded colours.
4. **Validation, caps (8 controls / 8 items), the 500 ms input debounce, breadcrumb rules and warnings identical to Persephone.** Persephone's
   catalog and validation module is dependency-free (verified below), so it is **ported (copied)**, as `executeHandle.ts` was. Warnings go to the
   board's debug log (our `ui.log`).
5. **Pinned bridge stays 1.67.0**, so everything Persephone defines for these members up to 1.67.0 is provided: all seven control types, `placement`
   `"start"` and `"board-menu"`, status-bar `variant: "chip"`, `align: "end"`, `hidden`, `tone`, icons `{ name }` / `{ svg }` / `{ file }` with
   Persephone's SVG sanitising rules.
6. **Agent addressing keeps Persephone's names:** `data-name="board-toolbar-control-<id>"` and `data-name="board-status-bar-item-<id>"`.

Citations: `P:` = `C:\projects\persephone\src\`, `G:` = `C:\projects\persephone\assets\guides\`, `V:` = this repo's `src/`. Line numbers as read on 2026-11-29.

### What Persephone does (verified in source)

**Page side** (`P:board-shim/chrome-api.ts`). The page does **no validation**; it only coerces and forwards:

| Member | Behaviour |
|---|---|
| `toolbar.set(controls)` | emits `toolbar.set { controls }`; a non-array becomes `[]` silently (`:48-50`) |
| `toolbar.update(partial)` | emits `toolbar.update { controls }`; non-array becomes `[]` (`:51-53`) |
| `toolbar.setText(text)` | emits `toolbar.setText { toolbarText }`; non-string becomes `String(text ?? "")` (`:54`) |
| `toolbar.onAction(cb)` | `Listeners.add`, returns the unsubscribe; no replay; label for a throwing callback `persephone.toolbar.onAction callback error:` (`:20,55`) |
| `statusBar.set(items)` | emits `statusBar.set { items }`; non-array becomes `[]` (`:58`) |
| `statusBar.update(id, patch)` | emits `statusBar.update { items: [{ id, ...patch }] }` (`:59`) |
| `statusBar.onAction(cb)` | `Listeners`, label `persephone.statusBar.onAction callback error:` (`:21,60`) |
| `setStatusText(text)` | emits `statusText.set { statusText }` (non-string -> `String(text ?? "")`) inside try/catch (`:62-64`) |
| host -> page `toolbar.control` | accepted only when `id` is a non-empty string, `type` is one of the seven, `value` is `undefined`, boolean or string; a `button` never carries a value (`:26-33`); delivered as `{ id, type, value? }` |
| host -> page `statusBar.action` | accepted only when `id` matches the safe-id pattern (`:34-37`); delivered as `{ id }` |

`view` also lives in this fragment in Persephone (`:46`); in this repo `persephone.view` is already provided by `core-api.ts` (always `"main"`), so it is not
moved.

Timing: `toolbar.set/update/setText` and `statusBar.set/update` are queued until the document's `load` event and sent in call order
(`P:ipc/board-bridge/frame-protocol.ts:227-229`, `P:board-shim/board-host-frame-channel.ts:117-125`; `G:agents/boards/toolbar-and-footer.md:121-125`).
`statusText.set` is not queued. Observable effect for a board: none beyond first paint, so this port may render immediately (see Concerns 4).

**Host side validation** (`P:renderer/editors/board/chrome/board-chrome-protocol.ts`, 463 lines, imports **types only** from `ui-catalog.ts`, which has no imports):

- Caps: `BOARD_TOOLBAR_CONTROL_LIMIT = 8`, `BOARD_STATUS_BAR_ITEM_LIMIT = 8` (`:19-20`); safe id `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/` (`:21`).
- `normalizeBoardIcon` (`:42-55`): exactly one of `name | svg | file` (+ optional boolean `preserveColors`), non-empty string.
- `normalizeToolbarControl` (`:110-212`): per-type rules and every warning text (invalid descriptor, invalid fields, invalid icon, unknown placement for button
  `"toolbar" | "start"` and menu `"toolbar" | "board-menu" | "start"`, toggle needs a boolean `value`, menu needs `items`, select needs `options` + string `value` and drops
  options without a label, segmented drops options without label and icon, breadcrumb needs string `rootLabel` + `value` and a non-empty `separators` if present, input needs a string
  `value` and a string `placeholder` if present).
- `normalizeToolbarControlSet` (`:214-242`): non-array -> warning + `[]`; duplicates and over-cap entries ignored with warnings.
- `normalizeToolbarControlPatches` (`:244-291`), `mergePatch` (`:297-333`): `placement` in an update is ignored with a warning; a type change is refused; fields forbidden for the
  type are dropped with one warning; the merged descriptor is re-validated.
- Status bar: `normalizeItem` (`:338-387`: allowed keys per type, tone `normal | muted | error | accent`, variant `plain | chip` text only, `align: "end"`, `hidden`, button-only `disabled` / `icon`),
  `normalizeBoardStatusBarSet` (`:389-410`: over-cap warning, duplicates), `normalizeBoardStatusBarPatches` (`:412-449`), `mergeStatusBarPatch` (`:451-462`).

**Catalog state** (`P:renderer/editors/board/model/BoardFrameChrome.ts`): `updateToolbar` with no live frame warns per patch `Ignored board toolbar update for unknown control "<id>".`
(`:97-102`), a patch for an unknown id warns the same (`:106-110`); `updateStatusBar` with no catalog is **silent** (`:132`), an unknown id warns `Ignored board status-bar update for unknown item "<id>".` (`:136-139`);
`setToolbarText` / `setStatusText` store the string (`:146-152`). Warnings reach `ui.log` through `session.log("warn", message)` (`P:renderer/editors/board/frame/chrome-bridge.ts:60-79`).

**Rendering** (`BoardToolbar.ts`, `BoardToolbarControls.ts`, `BoardStatusBarItems.ts`, `board-toolbar-icon.ts`, all under `P:renderer/editors/board/`):

- Toolbar order, left to right: Explorer button, history buttons, **start controls**, the **text slot** (`setText`, truncated, flexible), **breadcrumbs** (flexible; they hide the text slot while any exist but the text and tooltip are kept), the
  **normal controls** group (separated by a left hairline), the **...** button (`board-toolbar-more`), the editor-switch widget (`BoardToolbar.ts:91-103`; `BoardToolbarControls.ts` start / breadcrumb / controls roots at `:471-486`,
  group visibility at `:619-625`). Persephone's own buttons are not part of the contract and are not ported.
- Control records: `data-name = board-toolbar-control-<id>` (`:254-256`); text button when a `button`/`menu` has a `label` (`:124,175-180`), icon button otherwise; toggle shows its label beside the switch; **a record is rebuilt in place when its type,
  text-label presence, `board-menu` flag or `start` flag changes** (`accepts`, `:175-180`); focus and selection of the focused control and scroll positions survive a re-render (`captureFocus` / `restoreFocus`, `:573-617`).
- Host-owned values: after a user action the descriptor's `value` is updated locally for toggle, select, segmented, input, breadcrumb (`:272-279,383-413`), so a later `update` patches over it. A segmented click on the selected option emits nothing (`:397-398`).
  Input: each keystroke arms a **500 ms** timer that emits `{ type: "input", value }` (`:428-442`); an `update` that changes the value cancels a pending timer (`:195-199`); the clear button (shown while the field has text and is enabled, `title` = the localized "Clear")
  empties the field, cancels the timer, refocuses the field and emits `""` at once (`:416-427`).
- Menu: opens a popup anchored `bottom-start`, offset `[0, 2]`; items `{ id, label, disabled? }`; each row has `data-name = board-control-<controlId>-<itemId>` (`:60-69`; `P:renderer/uikit/Menu/MenuView.ts:170`); a pick emits `{ id, type: "menu", value: itemId }`; on close the control is refocused (`:454-460`).
  `placement: "board-menu"` draws no button: its items are placed first in Persephone's **...** menu, above Reload board (`BoardToolbar.ts:201-226`; `BoardToolbarControls.ts:182-188`).
- Breadcrumb (`P:renderer/uikit/Breadcrumb/BreadcrumbView.ts`): separators default `/` (the toolbar passes `descriptor.separators ?? "/"`, `BoardToolbarControls.ts:243`); `splitWithSeparators(value, separators)` trims and drops empty segments (`P:renderer/core/utils/utils.ts:40-52`); the separator glyph is `>`;
  clicking an ancestor emits the first segments joined with `separators[0]` (no trailing separator), the root emits `""`, the current item and a disabled breadcrumb emit nothing (`:132-148`; disabled: `BoardToolbarControls.ts:272-279`, `aria-disabled`); clip-start (row-reverse, start of a long path clipped).
- Status bar (`BoardStatusBarItems.ts`, `.css`): start group (`flex: 1 1 auto`, text items truncate with an ellipsis), end group (`align: "end"`); order in the footer content: start items, flexible spacer, **the legacy `setStatusText` label**, end items, then Persephone's own pipe / provider / encoding
  (`P:renderer/editors/base/EditorStatusBarView.ts:120-200`). Text item `data-type="text"`, `data-variant`, `data-tone`, `data-align`, `title`; chip: `padding: 0 7px; line-height: 16px; 1px border; radius sm; fill bg-light` (`BoardStatusBarItems.css:188-198`); button = ghost small `ButtonView` (title defaults to its text), icon optional;
  hidden items are not rendered; **only visible, enabled buttons emit actions** (`BoardStatusBarItems.ts:87-91`). Footer bar = `EditorToolbarView` with `gap sm`, `background dark`, `paddingX sm`, `paddingY xs`, top border (`P:renderer/editors/base/EditorToolbarView.ts:20-27`); text size `sm`, tones map to text / text-light / error / primary colours (`.css:200-203`).
- Declarations for the agent (`BoardFrameChrome.getLiveToolbarElementDeclarations`, `:191-211`): `board-toolbar-control-<id>` for every control except `board-menu` menus, `board-status-bar-item-<id>` for visible items.
- **Always present in Persephone:** the toolbar and footer exist for every board editor regardless of use (they carry Persephone's own buttons). This task's "chrome only when used" is a deliberate VS Code difference.

**Icons** (`P:renderer/editors/board/board-toolbar-icon.ts`):

- `{ name }` -> `getIcon(name)` in the registry, else `Error('Unknown toolbar icon "<name>".')` (`:150-153`). The error is caught by the caller: toolbar control warns `Ignored board toolbar icon for "<id>": Unknown toolbar icon "<name>".`
  (`BoardToolbarControls.ts:356-372`; segments: `Ignored icon of segment "<value>" on "<id>": ...`, `:310-332`; status item: `Ignored board status-bar icon for "<id>": ...`, `BoardStatusBarItems.ts:124-127`). The control stays: an icon button shows the **fallback `circle` icon** (`:155-157`, `iconRef` default `:79`), a text button shows no icon.
- `{ svg }`: cap 64 KiB (`:9,167`), `DOMParser` as `image/svg+xml`, must have an `svg` root and a `viewBox`, rebuilt from allowlists: elements `svg g path circle ellipse line polyline polygon rect` (`:11-13`), attributes (`:14-20`); `on*` and `style` attributes, unknown attributes and non-fragment `href` / `xlink:href` throw; unless
  `preserveColors`, concrete `fill` / `stroke` colours become `currentColor` and a root without `fill` gets `fill="currentColor"` (`:51-102`).
- `{ file }`: board-root-relative only, no absolute path, no `..`, must stay inside the board root (`:10,104-115`); `.svg` -> read, size-capped, cached per board and path, sanitised as above (`:117-134,170-173`); other types -> `<img>` of the file. Guide text says `preserveColors` "renders SVG through an image" (`G:agents/boards/toolbar-and-footer.md:117`); **the code does not** (it only skips the normalisation, `board-toolbar-icon.ts:80-88`) and the code is followed

- The icon registry (`P:renderer/theme/icon-registry.ts:133-251`): **121 names**, a hand-kept `const ICONS` map to `createIcon(size)(svgBody)` builders in `P:renderer/theme/icons.ts` (705 lines, 70,180 bytes; bodies are inline SVG strings, mostly `currentColor`, viewBoxes 16 / 24 / 32 / 36 / 48 and
  two custom). A few are brand or multicolour (`storybook`, `board-color` which uses Persephone-internal `--color-misc-*` variables, `vlc`, `player`, `persephone`, `mcp`, `memory`, `web-scraper`, `script-library`).

**Guide and versions** (`G:agents/boards/toolbar-and-footer.md`, `bridge-versions.md`, `lifecycle-and-ui.md`):

| Feature | Version | Source |
|---|---|---|
| `toolbar.setText` (transient page-toolbar text) | 1.11.0 | `bridge-versions.md:230` ("the preceding 1.11.0 release added transient page-toolbar text") |
| `statusBar` (text and button items, `update`, `hidden`, `align`, `tone`) | **1.27.0** | `toolbar-and-footer.md:163`, `G:boards/custom-editors-advanced.md:117` |
| `segmented` control | **1.28.0** | `bridge-versions.md:206-207`, `toolbar-and-footer.md:106-107` |
| text buttons (`label` on `button`/`menu`) and `placement: "board-menu"` | **1.35.0** | `bridge-versions.md:213-216`, `toolbar-and-footer.md:77-78,91-92` |
| `placement: "start"`, input clear button | **1.38.0** | `bridge-versions.md:192-194`, `toolbar-and-footer.md:70-71,83-84` |
| status-bar text `variant: "chip"` | **1.42.0** | `toolbar-and-footer.md:138`, `custom-editors-advanced.md:120-121` |
| `breadcrumb` control | **1.49.0** | `bridge-versions.md:131`, `toolbar-and-footer.md:17` |
| `toolbar.set/update/onAction` base, `setStatusText` | not dated (the git history only shows the toolbar landing 2026-09-21; the version is not recorded) | `bridge-versions.md` has no entry |

Every board that gets grants here has an **object** `permissions`, which already forces `minBridgeVersion >= 1.30.0` (`doc/persephone-subset.md` section 4.3), so 1.27.0 and 1.28.0 and the undated base are all **at or below the floor**; only 1.35.0, 1.38.0, 1.42.0 and 1.49.0 can raise it. `statusBar` is "no older-host fallback" per the guide (`toolbar-and-footer.md:163-164`), so a board using it declares at least `1.27.0`; in
practice that is the 1.30.0 floor.

### What this extension has today (verified)

- `window.persephone` is composed from fragments (`V:webview/persephone/composePersephone.ts`, `FRAGMENTS`, a duplicate key throws); DOM-bound parts arrive as **ports** in `PersephoneDeps` (`V:webview/persephone/types.ts:46-62`), built in `installPersephone.ts`. The bootstrap is one classic synchronous
  script at the top of the board's `<head>` (`V:webview/bootstrap.ts:1`, built to `dist/webview/bootstrap.js` as an IIFE, `esbuild.js`), so **`document.body` does not exist yet** when the shim installs, `document.documentElement` and `document.head` do.
- The chrome fragment needs **no host messages**: rendering and actions are page-local. Warnings can go through `deps.log` (console), and `debugPage.ts` already mirrors every `console.*` call into the board's debug log (`V:webview/debugPage.ts:153-177`, wrap of the console methods).
- The board document: CSP `style-src <cspSource> 'unsafe-inline'`, `img-src <cspSource> data: blob:`, `connect-src <cspSource>`, `<base href>` = the webview URI of the board folder, `localResourceRoots` = board folder + `dist/webview` (`V:host/boardHtml.ts:11-25,85-91`, `V:host/boardLoader.ts:27,66-69`). So `{ file }` icons can be `<img src>` (raster) or `fetch`ed (SVG source)
  relative to `document.baseURI` with no new host call; confinement is the page-side path check plus `localResourceRoots`.
- Reload: `BoardWebviewSession.reload` reassigns `webview.html` (`V:host/boardWebviewSession.ts:60-71`), which reloads the document; panels use `retainContextWhenHidden: true` (`V:host/boardLoader.ts:11`, `boardPanel.ts:47`) so hiding a tab does not reload. A window reload restores the webview and re-runs the board.
- Page tools (agent): `PageEnv` finds elements with `document.querySelector` / `querySelectorAll` and walks `document.body` for snapshots (`V:webview/pageDomEnv.ts`: `querySelector`, `queryAll`, `documentBody`, `getVisibleText`, `observe`; `V:webview/pageTargets.ts:55-76` resolves a ref or a selector;
  `V:webview/pageSnapshot.ts:43-48` starts at `env.documentBody()`; `V:webview/pageWait.ts:18-28` counts visible matches through `queryAll`). **None of these see an element inside a shadow root, and none see a child of `<html>` that is not `<body>`.** Click and type (`V:webview/pageActions.ts:40-61,95-140`)
  work on any resolved node: scroll into view, focus, `mousedown` / `mouseup` / `click`, native value setter + `input` / `change` for inputs and **`<select>`** (`selectIndex`).
- Tests: the page commands are DOM-free over `FakeNode` (`V:test/webview/fakeDom.ts`), DOM-bound code is proved in the VS Code integration tests with fixture boards (`V:test/bridge/persephoneCore.integration.test.ts`, `test-fixtures/boards/`). The absent list is asserted in `V:test/webview/persephone/compose.test.ts:27`,
  `V:test/board/portableBoards.test.ts:54-58` and the `persephone-core` fixture (`test-fixtures/boards/persephone-core/index.html:76`, asserted at `persephoneCore.integration.test.ts:167`).
- Docs that say "absent": `doc/persephone-subset.md` lines 71-72 (the `minBridgeVersion: "1.49.0"` example) and the section 3 rows at 1029-1030; `src/agent/guides/guidePages.ts:189,249` (the `?.` advice and the absent list); `guides/boards.md:16,161`; `doc/research/persephone-compat.md:45`.

### Investigation 1: layout reservation

Persephone's chrome is outside the board's document (the board is an iframe), so the board gets a viewport that is already smaller. Inside one document the bars (30px toolbar, 30px footer; the harness below used 24px at the bottom) must take space the board's layout does not know about.

**Measured** (Microsoft Edge headless, Chromium like the webview; 800x600 window, inner height 507; harness bars 30px top and 24px bottom as `position: fixed` (the real footer is 30px too, see the plan; the table is unaffected); the harness is in the scratchpad and is not committed). "Top" = the board's first element starts below the toolbar, "bottom" = its last element ends above the footer, "end" = with the document scrolled to its end.
Layouts: **A** `html, body { height: 100% }` + flex column (header, scrolling main, footer) · **B** `.app { height: 100vh }` flex column · **C** `body { min-height: 100vh }` flex column · **D** `position: fixed; inset: 0` app panel · **E** `html, body { height: 100% }`, `body { position: relative }`, absolutely positioned top / bottom bars ·
**E2** same as E with the body not positioned (absolute against the initial containing block) · **F** short normal flow · **G** 100 rows of normal flow (document scrolls) · **H** `html, body { height: 100% }` + grid app `height: 100%` · **J** `position: fixed; top: 0` header over normal flow.

| Technique | A | B | C | D | E | E2 | F | G (end reachable) | H | J |
|---|---|---|---|---|---|---|---|---|---|---|
| T0 none (overlay) | overlaps | overlaps | overlaps | overlaps | overlaps | overlaps | top overlaps | overlaps | overlaps | overlaps |
| **T1** `:root { padding: 30px 0 24px; box-sizing: border-box }` | **ok** | page scrolls 54px, bottom below the fold until the end | same as B | overlaps | **ok** | overlaps | **ok** | **ok** (bottom padding at the end) | **ok** | header overlaps |
| T2 `html body { margin: 30px 0 24px }` | extra scroll 30px, bottom cut | breaks | breaks | overlaps | breaks | breaks | ok | ok | breaks | not run |
| T3 `:root { position: fixed; top: 30px; bottom: 24px }` | bottom cut | breaks | breaks | overlaps | breaks | top ok, bottom cut | ok | **unreachable** | breaks | not run |
| T4 `:root { margin-top: 30px; height: calc(100% - 54px) }` | **ok** | extra scroll 30px | same | overlaps | **ok** | overlaps | ok | end not reachable | **ok** | not run |
| T5 `:root` as an inset fixed scroll box (`overflow: auto; contain: paint`) | ok | breaks | breaks | **ok** | not run | **ok** | not run | **unreachable** (root fixed boxes add no scroll extent; `contain: paint` did not stop the overflow propagation in Chromium) | not run | top ok, content unreachable |

Reading:

- **T1 dominates** T2 to T5: the html element becomes the board's "viewport minus bars" for every height that resolves against it (`100%`, flex, grid, `position: relative` bodies), the bottom padding sits at the end of the scroll canvas so the last row of a long document stays reachable, and it keeps the **native viewport scroller** (`window.scrollY`, scroll events, `IntersectionObserver` with the viewport as root, anchors all keep working; T5 loses all of them and strands tall content).
- Every in-document technique **fails the same four families**, because they do not resolve against `html`: (a) `vh` sizing, `height: 100vh` and `min-height: 100vh` (B, C): the page gains a scrollbar of exactly bar-top + bar-bottom pixels and the board's own footer sits below the fold until the end of the scroll (`vh` cannot be redefined); (b) `position: fixed` panels and headers (D, J); (c) `position: absolute` against the initial
  containing block (E2); (d) `position: sticky; top: 0` headers stick under the toolbar while the page scrolls (by construction; not measured). Our own `.boards/tasks-board` uses `body { height: 100vh }` (`.boards/tasks-board/index.html:20`), so family (a) is common in agent-written boards.
- Cheap extra: `scroll-padding-top` / `scroll-padding-bottom` on the same rule so `scrollIntoView`, anchors and `focus()` do not park an element under a bar.

**Recommendation.** **T1**, applied through **one `<style data-persephone-chrome>` element in `<head>`** that exists only while at least one bar is visible, containing

```css
:root { box-sizing: border-box; padding-top: <toolbar>px; padding-bottom: <footer>px; scroll-padding: <toolbar>px 0 <footer>px; }
```

with only the visible bar's side present. `:root` (specificity 0,1,0) beats a board's `html { }`, `* { }` and `body`-level resets regardless of order, but not `!important`, `html.cls`, `:root.cls` or an inline `style` on `<html>`; hiding the chrome removes the element, so a board with no chrome sees **no change at all**. Fixed constants, not measured heights, so showing a bar never needs a layout
read and the number is the same in every theme. Bars are `position: fixed` (top / bottom, `left: 0; right: 0`), above board content (`z-index` very high, below the top layer so `<dialog>.showModal()` still covers them), pointer events on.
The host element is appended to **`document.documentElement`** (not `<body>`): board code that does `document.body.innerHTML = ""`, `body.replaceChildren()` or hydrates `body` cannot wipe it, and `body > *` / `body:empty` / `document.body.children` are unchanged.

**What the guide must tell board authors** (`guides["boards-api"]`, `guides/boards.md`, and the board guide in `guidePages.ts`):

- Declared chrome takes the top 30px and bottom 30px of the board's window; size the layout with `html, body { height: 100% }` plus flex / grid (works in both hosts), **not** with `vh` / `min-height: 100vh`, `position: fixed; inset: 0`, absolute positioning against the viewport, or sticky / fixed headers at `top: 0`; those collide with the bars here (in Persephone the board is already below the bar, so they work there).
- A board that wants the chrome should stay portable by not depending on any VS Code-only offset; no `--p-*` inset variable is added (Concerns 3).

### Investigation 2: isolation

Question: board CSS (a global `button { }`) must not restyle the chrome; `document.querySelectorAll("button")` in board code must not see it; the agent page tools must still reach the `data-name` targets.

| | Shadow DOM (open) | Light DOM |
|---|---|---|
| Board `button { }`, `input { }`, `* { }`, `:hover` rules | **cannot match** inside the shadow tree; only inherited properties cross (`color`, `font-*`, `line-height`, custom properties) | match; needs `all: initial` on every chrome element and still loses to a board rule of higher specificity (`.x button:hover`) unless every declaration is `!important` |
| `--p-*` variables | inherited into the shadow tree from `:root`, so theme switches (inline style on `<html>`, `V:webview/persephone/themeDom.ts`) apply with no code | same |
| Board `querySelectorAll("button")`, `body.innerText`, `document.body.children` | do not see it (host under `<html>`, children in the shadow root) | see it unless also kept outside `body` |
| Board key / click listeners on `document` or `window` | see events **retargeted to the host element** (`target` is not the inner `<input>`), so a board's own "ignore keys typed in inputs" guard (`e.target.tagName`) does not recognise the chrome input | see the real `<input>`; guards work |
| Agent page tools | need a change (below) | work unchanged **only if** the chrome is inside `body` (then it is exposed to the wipe problem above) |

**Recommendation: open shadow root**, host element `<persephone-board-chrome>` (custom tag, `display: contents`-free, `all: initial` host) under `<html>`, one root `<div data-name="board-toolbar">` and one `<div data-name="board-status-bar">` inside it (Persephone names, `P:BoardToolbar.ts:57`, `BoardEditorView.ts` footer name `board-status-bar`).

**What `pageDom.ts` / `pageTargets.ts` need.** Today (verified above) `PageEnv.querySelector/queryAll` call `Document.prototype.querySelector(All)`, snapshots start at `documentBody()`, `waitFor` text uses `body.innerText`, `observe` is a `MutationObserver` on `document`. A selector like `[data-name="board-toolbar-control-refresh"]` therefore finds nothing today. Minimal change, no new concept:

1. `PageEnv` gains `chromeRoots(): PageNode[]` (the two bar containers inside the shadow root; empty when no chrome is up). The real env reads a tiny module-level registry (`V:webview/persephone/chrome/chromeRegistry.ts`) the chrome host updates when it creates / removes the bars (same bundle, so a direct import).
2. `querySelector(selector)` = the document's first match, else the first match inside a chrome root (`root.querySelector`); `queryAll(selector)` = document matches then chrome matches. So a ref-less `click` / `type` / `waitFor` selector works, `matches` counts are right, `isVisible` already stops at the shadow root (`pageVisibility.ts` walks `parentNode` while `nodeType === 1`).
3. `takeSnapshot` with no selector walks `body` then each chrome root at depth 0, so refs (`e12`) are issued for toolbar controls and status items and listed after the board; with a selector it is unchanged. `getVisibleText` appends the chrome roots' text so `waitFor { text }` can see status text; `observe` also observes each chrome root (the 100 ms tick already covers a miss).
4. The `data-name` goes on the **interactive element** (see the DOM table in the plan), which differs from Persephone for select / input (Persephone puts it on a wrapper) so `type` and `click` land on a real control.

Click on a chrome button through `pageActions.clickTarget` works unchanged on the resolved node (focus, `mousedown`, `mouseup`, `click`). `type` into the toolbar input uses the native setter + `input` event, which the chrome listens to, so the 500 ms debounce and `onAction` fire as for a user.

### Investigation 3: icons

- Persephone resolves `{ name }` through a 121-entry registry of inline SVG builders (above). Unknown name -> a warning and the `circle` fallback.
- **Options.** (a) **Port the 121 SVGs** into a generated `iconSet.ts` (name -> viewBox + body string, about 60 KB of strings). (b) Map names to codicons: the webview has no codicon font today (`localResourceRoots` is the board folder and `dist/webview`, and `package.json` has no codicons dependency), the names do not line up (`delete` vs `trash`, `nav-panel`, `snip`,
  `board`, `persephone`, `mcp`, `memory`, `web-scraper`, `script-library`, `vlc`, `player`, `sort-alpha`, ... have no codicon), glyphs differ from what the board author saw in Persephone, and a board that names an icon would look different in the two hosts.
- **Recommendation: (a) port the SVGs**, copying only `ICONS` names and bodies (not the `SvgIconComponent` builder machinery; `createIconElement` is replaced by a 10-line builder that sets `viewBox`, `width` / `height` = 16 for `size-icon-md`, and the `<g>` body), with a test that fails when the list drifts from `icon-registry.ts`'s names when the env var `PERSEPHONE_SRC` points at a Persephone checkout (skipped otherwise; no test in this repo reads a sibling repo today, so no hardcoded path). Colours: bodies using `currentColor` follow
  the control's colour; the two icons with Persephone-internal `var(--color-misc-*)` (`board-color`) are mapped to `--p-*` (accent family) or left to render without a fill, decided in the task; fixed brand colours stay as they are. Icon size 16px (`--p-size-icon-md`) as the guide says.
- Unknown name: **identical**: warn `Ignored board toolbar icon for "<id>": Unknown toolbar icon "<name>".` and render the `circle` fallback (icon buttons) / no icon (text buttons and status items).
- `{ svg }`: port `sanitizeSvg` and its limits verbatim (it is DOM-only: `DOMParser`, `document.createElementNS`; works in the webview). `{ file }`: `new URL(file, document.baseURI)` after Persephone's path checks; `.svg` -> `fetch(url)` (allowed by `connect-src <cspSource>`) -> sanitise, cached per URL, cache dropped on reload (a reload reloads the page anyway); other types -> `<img src>`. Failures warn like Persephone.
- Cost: `bootstrap.js` is about 99 KB unminified today; the port adds roughly 60 KB of icon strings and about 25 KB of code unminified. It is parsed synchronously in `<head>` for every board. Measure in the task; if it matters, move the whole chrome behind a lazily appended second script (`dist/webview/chrome.js`, allowed by `script-src <cspSource>`) with the fragment queueing calls until it loads. Not needed for v1.

### Investigation 4: `board-menu` placement

VS Code has no Persephone "..." menu. **Recommendation:** when at least one `menu` with `placement: "board-menu"` and at least one item exists, draw a **"..." icon button at the right end of our toolbar** (`data-name="board-toolbar-more"`, title "More actions", icon `more-horiz`, the same name Persephone uses). Its popup lists the items of all board-menu controls in declaration order, each row
`data-name="board-control-<controlId>-<itemId>"`, disabled state per item and per control (`BoardToolbarControls.ts:182-188`), a pick emits `{ id, type: "menu", value: itemId }`. No "Reload board", "Open board log" or "Board properties" entries (those are Persephone host actions; a reload command from the page needs a host bridge call and is out of scope). The control
has **no element of its own** (Persephone: `board-menu` controls are `hidden` in the toolbar and absent from `elements`), so an agent reaches the items by opening `board-toolbar-more` first, as in Persephone (`G:...toolbar-and-footer.md:90-91`). A board-menu control counts towards the 8-control cap (`:89-90` of the guide).

### Investigation 5: keyboard and focus

- VS Code's webview host forwards **every `keydown` / `keyup` from the content window's bubbling listeners** (`webview/browser/pre/index.html`: `contentWindow.addEventListener('keydown', handleInnerKeydown)` at lines 1265-1266 and `forwardKeyEvent`, 609-628; on Electron copy / paste / cut are prevented and executed by VS Code,
  `isCopyPasteOrCut` branch at 616-620). So the chrome must **let modified key events bubble to `window`**, exactly like an `<input>` in a normal board; shadow roots do not stop them (keyboard events are composed).
- **Do not call `stopPropagation` on events that carry Ctrl, Meta or Alt, nor on Escape / F-keys**; VS Code keybindings (quick open, save, command palette, close tab) must keep working while focus is in the chrome input. This is the same behaviour a normal webview input has.
- Retargeting makes plain keystrokes in the chrome input look to a board's document-level hotkey handler like they come from a non-input element (`/`, `j`, `k`, Delete, arrow keys). In Persephone the board never sees chrome keys. **Recommendation:** on the chrome input and the menu, stop propagation of `keydown` / `keyup` / `keypress` that have **no** Ctrl / Meta / Alt (these are the only ones that matter to board hotkeys; VS Code
  does not bind plain printable keys while an input has focus), and of `pointerdown` / `mousedown` / `click` / `contextmenu` at the chrome root so board "click outside" handlers do not fire on bar clicks (the native webview context menu is not wanted there either). To be spiked in the test instance in step 6 of the plan: if forwarding of plain keys turns out to matter, fall back to letting everything bubble and document the caveat.
- Focus: opening a menu moves focus into the popup (arrow keys, Enter, Escape, Home / End), Escape and outside pointerdown close it and **return focus to the control** (`menuClosed`, `BoardToolbarControls.ts:454-460`); re-rendering after an `update` keeps the focused control, its caret / selection and scroll positions (`captureFocus` / `restoreFocus`).
  The chrome input never steals focus on a catalog update. Tab order: the host element is the last child of `<html>`, so the board comes first in the tab sequence and the bars last (Persephone: toolbar first); the board's own `tabindex` values are never touched. Accepted for v1.

### Investigation 6: reload and teardown

Confirmed: a reload assigns new `webview.html` (`V:host/boardWebviewSession.ts:60-71`; the `board-load` meta is unique per build so VS Code never ignores it, `boardLoader.ts:75`), which replaces the whole document, JS state, shadow root and style element; the board's top-level code runs again and re-declares. Hide / show of a tab keeps the page (`retainContextWhenHidden: true`). Persephone's equivalent text: "Reload, navigation away, frame disposal, or loss of trust
clears controls ... the next frame must call `set()` again" (`G:...toolbar-and-footer.md:121-123`). There is nothing to clear on the host. Teardown inside a live page is the lazy rule: removing the style element, the host element and every timer (input debounce, menu listeners) when both catalogs are empty. A board that calls `toolbar.set([])` and `statusBar.set([])` (or `setText("")`, `setStatusText("")`) returns to exactly its original layout.

### Investigation 7: manifest gate

Values verified in the table under "Guide and versions". Consequences for this repo: (1) the gate itself (`V:board/boardManifest.ts`, `doc/persephone-subset.md` section 4.3) needs no change: 1.67.0 >= every value; (2) `V:test/board/portableBoards.test.ts` `MEMBER_VERSION` (`:63-` and the test at `:121`) gets `toolbar: '1.30.0'` (undated base, floor), `statusBar: '1.30.0'` (1.27.0, floor), `setStatusText: '1.30.0'`, plus per-feature
checks: `segmented` 1.28.0 (floor), a text `button` / `menu` `label` and `placement: "board-menu"` **1.35.0**, `placement: "start"` and `input` **1.38.0**, `variant: "chip"` **1.42.0**, `breadcrumb` **1.49.0**; (3) `boards.create` templates stay at their current minimum unless a template uses the chrome; (4) the guides say: declare the highest of the features you use; a board that uses breadcrumbs and also wants
to run on an older Persephone cannot, which is Persephone's own rule (`toolbar-and-footer.md:29-31`).

## Implementation plan

Module layout (one job each; direct imports, no barrels; the page-side fragment is DOM-free and takes the DOM chrome as a port, as `theme` does):

```
src/webview/persephone/chrome-api.ts            fragment: toolbar / statusBar / setStatusText (DOM-free, over a ChromePort)
src/webview/persephone/chrome/uiCatalog.ts      port of P:ipc/board-bridge/ui-catalog.ts (types)
src/webview/persephone/chrome/boardChromeProtocol.ts   port of P:.../chrome/board-chrome-protocol.ts (validation, merge)
src/webview/persephone/chrome/chromeState.ts    catalog state (port of the BoardFrameChrome catalog half), DOM-free, observable
src/webview/persephone/chrome/chromeHost.ts     DOM: lazy host element, shadow root, <style> layout reservation, show / hide
src/webview/persephone/chrome/toolbarView.ts    toolbar records per control type, focus preservation
src/webview/persephone/chrome/statusBarView.ts  footer items + legacy text
src/webview/persephone/chrome/menuPopup.ts      menu popup (toolbar menus and the "..." menu)
src/webview/persephone/chrome/chromeIcons.ts    name / svg / file icon resolution, sanitiser port
src/webview/persephone/chrome/iconSet.ts        the 121 ported SVGs (generated once, checked in)
src/webview/persephone/chrome/chromeStyles.ts   CSS text for the shadow root
src/webview/persephone/chrome/chromeRegistry.ts the roots the agent page tools read
```

### Checklist

- [x] **1. Port the contract modules** (verbatim logic, add a provenance header with the Persephone path and date, as `executeHandle.ts` has):
  `src/webview/persephone/chrome/uiCatalog.ts`, `boardChromeProtocol.ts`. Replace the `../../../../ipc/...` import by the sibling file; export the same names (`normalizeToolbarControlSet`, `normalizeToolbarControlPatches`, `mergePatch`, `normalizeBoardStatusBarSet`, `normalizeBoardStatusBarPatches`, `mergeStatusBarPatch`, `normalizeBoardIcon`, the two limits).
- [x] **2. Catalog state** `chromeState.ts`: toolbar catalog, status catalog, `toolbarText`, `statusText`; `setToolbar`, `updateToolbar` (warnings exactly as `BoardFrameChrome.ts:91-115`: no catalog yet warns per patch), `setStatusBar`, `updateStatusBar` (silent without a catalog, warns for an unknown id), `setToolbarText`, `setStatusText`; a `subscribe`. No owner / generation (one document). Derived `toolbarVisible` / `footerVisible`: toolbar = any
  control that is not a `board-menu` menu (or a `board-menu` menu with at least one item, because it produces the "..." button) or non-empty text; footer = any item with `hidden !== true` or non-empty status text.
- [x] **3. The fragment** `src/webview/persephone/chrome-api.ts` (`createChromeApi: PersephoneFragment`): the exact page-side behaviour of `P:board-shim/chrome-api.ts:47-64` (coercions, the try / catch on `setStatusText`), validation through the ported module, `Listeners` with Persephone's labels and `log` = `deps.log.error`, `toolbar.onAction` payload filtering as `:26-33` (a `button` carries no value),
  `statusBar.onAction` id check as `:35`. Add `chrome: ChromePort` to `PersephoneDeps` (`types.ts`) and to `installPersephone.ts` (build the port lazily: **nothing touches the DOM until the first call that needs it**). Register the fragment in `composePersephone.ts` `FRAGMENTS`. Warnings: `deps.log.warn(message)` (reaches the debug log through the console capture).
- [x] **4. DOM host** `chromeHost.ts`: on first visible state create `<persephone-board-chrome>` under `document.documentElement` with an open shadow root (`all: initial` host, `position: fixed` bars, very high `z-index`), append the `<style data-persephone-chrome>` layout rule to `document.head` (T1 above, with `scroll-padding`), register the roots in `chromeRegistry.ts`; when both bars are invisible remove all of it and clear timers.
  Constants: toolbar 30px (24px controls, `padding: 2px 4px`, gap 4px, 1px bottom rule `--p-border`), footer 30px (same padding and gap, 1px top rule), fonts and sizes from `--p-font-sm` / `--p-size-control-sm` / `--p-size-icon-md`, background `--p-bg-dark`, text `--p-text`, font stack the same as `templates/_shared/board-base.css:24` (a test pins the two). Only `--p-*` variables, no colour literals except the documented fallbacks that `board-base.css` itself uses.
- [x] **5. Toolbar view** `toolbarView.ts` (+ `menuPopup.ts`): the seven control types with Persephone's DOM roles and behaviours: `button` (icon button or text button, `placement: "start"`), `toggle` (switch + label), `menu` (popup, `start`, `board-menu` -> "..." button `board-toolbar-more`), `select` (native `<select>` styled with `--p-*`; Concerns 1), `segmented` (joined buttons, icon and / or label, `title`, no emit on the selected value),
  `input` (500 ms debounce; clear button `data-name="board-toolbar-control-<id>-clear"` while it holds text and is enabled; immediate `""`; pending timer cancelled by an `update` that changes the value), `breadcrumb` (`splitWithSeparators`, `>` glyph, first-separator join, root emits `""`, current / disabled emit nothing, clip-start, `aria-disabled`, `title`). Layout groups: start controls, text slot (`setText`, truncated, hidden while a breadcrumb exists
  but kept), breadcrumbs (flexible), normal controls (left hairline), "...". Record rebuild rule of `accepts` (`BoardToolbarControls.ts:175-180`); host-owned value write-back after every user action; focus / selection / scroll preservation across re-render. **DOM table (what carries `data-name`):**

  | Control | `data-name` on | Notes |
  |---|---|---|
  | `button` | the `<button>` | `aria-label` = label ?? title ?? id; `title` = title ?? label ?? id (icon button) or title (text button) |
  | `toggle` | the switch `<button role="switch" aria-checked>` | label beside it |
  | `menu` | the `<button>` | popup rows `board-control-<id>-<itemId>`; `board-menu` menus have no element |
  | `select` | the `<select>` | |
  | `segmented` | the container; each segment a `<button data-value>` | |
  | `input` | the `<input>` | clear button `...-clear` |
  | `breadcrumb` | the container; segments `span[data-part="root" | "segment"]`, `data-index`, `data-current` | |
  | `board-toolbar`, `board-toolbar-start-controls`, `board-toolbar-breadcrumbs`, `board-toolbar-controls`, `board-toolbar-more` | structure, same names as Persephone | |

- [x] **6. Status bar view** `statusBarView.ts`: start group (text items truncate with an ellipsis; chip items do not stretch), the legacy `setStatusText` label, end group in this order (start, flexible spacer, legacy text, end); `data-name="board-status-bar-item-<id>"`, `data-type`, `data-variant`, `data-tone`, `data-align`; tones map to existing `--p-*` variables only: check the list in `src/theme/pThemeStyle.ts` / `doc/persephone-subset.md` section 5.2 and use the ones Persephone's footer CSS maps from (`BoardStatusBarItems.css:200-203`: text / text-light / error / primary); never invent a `--p-*` name (decided and noted in the doc); chip metrics (`padding: 0 7px`, `line-height: 16px`, 1px border `--p-border`, radius `--p-radius-sm`, fill `--p-panel`); button = ghost small button, `title` defaults to its text, icon optional, **only visible, enabled buttons emit**; hidden items not rendered.
- [x] **7. Icons** `chromeIcons.ts`, `iconSet.ts`: generate `iconSet.ts` once from `P:renderer/theme/icon-registry.ts` + `icons.ts` (121 names, viewBox + body) with a small script kept out of the repo's runtime (one-off, described in a comment); port `sanitizeSvg` and `confinedFilePath` / `SAFE_FILE_PATH` (page-side, against `document.baseURI`); unknown name -> warn + `circle`; `{ file }` svg through `fetch`, raster through `<img>`.
- [x] **8. Keyboard and pointer insulation** (Investigation 5) in `chromeHost.ts`; spike in the test instance, adjust or fall back as described.
- [x] **9. Agent page tools:** `src/webview/pageDom.ts` (`chromeRoots()` on `PageEnv`), `pageDomEnv.ts` (deep `querySelector` / `queryAll`, `getVisibleText`, `observe`), `pageSnapshot.ts` (append chrome roots), keep `pageTargets.ts` / `pageActions.ts` unchanged; update `V:test/webview/fakeDom.ts` with a `chromeRoots` field; unit tests below.
- [x] **10. Un-absent the members:** `doc/persephone-subset.md`: remove the two table rows at 1029-1030 (keep `setSecondaryViews`, `navigation`), fix the example at 71-72 (the member now exists; keep the `minBridgeVersion` advice), add **section 2.8 "US-059: `toolbar`, `statusBar`, `setStatusText`"** (signatures, the validation summary by reference to the ported file, the VS Code differences, the layout rule, the isolation, the "..." menu, versions); `src/agent/guides/guidePages.ts`
  (`boards-api`: members now provided, remove `toolbar.*`, `statusBar.*`, `setStatusText` from the absent list at `:249`, update `:189`, add the **host differences**: chrome only when used, 30px bars reserved by `html` padding, no `vh` / fixed / sticky, the "..." menu holds only board items, `data-name` addressing, native select, no Explorer / history / Persephone buttons, tooltip of the text slot); `guides/boards.md:16,161`; `doc/research/persephone-compat.md:45`;
  `README.md` only if it lists the absent members.
- [x] **11. Sample board** `samples/workspace/.boards/chrome-board/` (`board-manifest.json` with `permissions: {}` and `minBridgeVersion: "1.49.0"`, `index.html`, `board-base.css`, `icon.svg`): top-level `toolbar.set` with **all seven control types**, a `start` button, a `board-menu` menu, icon `{ name }`, `{ svg }` and `{ file }`; `setText`; `statusBar.set` with text, chip, button, `align: "end"`, `hidden` toggled by a toolbar control; `setStatusText`; a log of every `onAction`; layout `html, body { height: 100% }` flex column. A second page-less check: the board must work with `persephone.toolbar` removed (feature detection) only if the guide asks for it.
- [x] **12. Tests**
  - `src/test/webview/persephone/chromeProtocol.test.ts`: **validation parity**, table-driven over every warning text and normalisation rule above (caps, duplicates, per-type rules, icon forms, patches, merge, status items, patches); when the env var `PERSEPHONE_SRC` is set (never a hardcoded path; this repo is public), a drift test compares `boardChromeProtocol.ts` with Persephone's `board-chrome-protocol.ts` modulo the import line and header (skipped otherwise).
  - `chromeApi.test.ts` (fake `ChromePort`): coercions, `onAction` filtering, `update` before `set`, `statusBar.update` silent without a catalog, listener error isolation, `setStatusText(non-string)`.
  - `chromeState.test.ts`: lazy visibility rules (hidden items, `board-menu`-only toolbar, empty text, show -> hide -> show).
  - `pageDom` fake tests: deep selector, snapshot with chrome roots, `waitFor` text in the footer, no change when there are no roots.
  - Update the absent-list tests: `compose.test.ts:27` (drop `toolbar`, `statusBar`, add them to a provided-members check), `portableBoards.test.ts:54-58` (move the three names from `ABSENT` to `SUPPORTED`, add the `MEMBER_VERSION` entries and the feature versions), `test-fixtures/boards/persephone-core/index.html:76` (replace `'toolbar'` by another absent member, e.g. `'navigation'`; the assertion at `persephoneCore.integration.test.ts:167` keeps eight `'undefined'`).
  - **Integration** `src/test/bridge/persephoneChrome.integration.test.ts` + fixture `test-fixtures/boards/persephone-chrome/` (pattern of `persephoneCore.integration.test.ts`): the fixture board declares everything at top level; assert through the page commands that `board-toolbar-control-<id>` is clickable, that the click reaches `onAction` (the board stores a report), that a board without calls has no `persephone-board-chrome` element, no `<style data-persephone-chrome>` and the same `getBoundingClientRect` of its layout, and that `toolbar.set([])` removes everything again.
  - Agent test: `boards[x].pages[pN]` click by selector on a control, snapshot lists the controls with refs.
- [x] **13.** (partly, see the verification note at the end) Verify in the isolated test instance** (CDP screenshots, console, extension host): all seven controls in dark and light themes and a high-contrast theme, a narrow sidebar view, the layout cases A / E / G / H from the table with chrome up and down, `document.body.innerHTML = ""` does not remove the chrome, VS Code keybindings (Ctrl+P, Ctrl+S) from the focused input, paste into the input, `<dialog>` modal over the bars, reload clears and re-declares.
- [x] **14. Close-out docs:** `doc/active-work.md` entry, dashboard rules per `CLAUDE.md`; the README / guides touched above.

## Concerns / Open questions

1. **`select` control: native `<select>` vs Persephone's typeahead combobox.** Persephone's `SelectView` is a text input with a popover list and a filter (`P:renderer/uikit/Select/SelectProps.ts`, `filterMode`). Recommendation: native `<select>` for v1 (free keyboard support, accessibility, the agent's `type` already handles `<select>`, small), documented as a visual and typeahead difference. Behaviour (`onAction` with the option value, value written back) is identical. Alternative: port a small custom list; costs about 150 lines and
   styling for little gain. Decision needed.
2. **Chrome is absent until used (deliberate difference), the "..." menu and the Explorer / history / editor-switch buttons are not reproduced.** No "Reload board" / "Open board log" entries in "...". Confirm.
3. **No board-facing inset variable.** Boards that must use `position: fixed` or sticky headers would need `top: <toolbar height>`. Adding `--p-chrome-top` would be a CSS name Persephone does not define (CLAUDE.md: "never add a board-facing member Persephone does not have"; the guide advises `var(--x, 0px)` fallbacks would make it harmless, but it is still a divergence). Recommendation: do not add; the guide tells authors to avoid those layouts. Decision needed if a real board needs it.
4. **Render immediately vs after `load`.** Persephone queues the five catalog calls until `load` (first paint order). Here the DOM is ours, so rendering at call time is simpler and avoids a late layout shift; the observable API behaviour (call order, `onAction` after registration) is unchanged. The first `set()` can run before `<body>` exists: the host element goes under `<html>` and the style into `<head>`, both exist at that time (verified: the bootstrap runs in `<head>`). Confirm no board depends on the
   delay.
5. **Keyboard and pointer insulation is a spike item** (Investigation 5): stopping plain-key propagation at the chrome keeps board hotkeys from firing while typing in the toolbar input, at the price of those keys not being forwarded to VS Code (which does not bind them with an input focused). If the spike shows a downside, fall back to no insulation and document that board hotkeys should check `event.composedPath()[0]`.
6. **Narrow views.** A sidebar or panel view is about 300px wide; eight controls overflow. Persephone clips the group (`flex-shrink: 0` on the controls group, no scroll). Recommendation: the controls group scrolls horizontally with hidden scrollbars and the toolbar never wraps, so the 30px reservation holds. Alternative: wrap to two rows and reserve a variable height (needs a measured height, a `ResizeObserver` and a live layout rule update). Decision needed; default is the first.
7. **Persephone's text-slot tooltip** is the board path (`BoardToolbar.ts:170-172`); the page has no board path. Not reproduced (no tooltip); a boot-block field could carry the board's folder name later.
8. **`board-color` and any icon that uses `var(--color-misc-*)`** have no `--p-*` counterpart; mapped or flattened to `currentColor` in the task and listed in the guide as appearing differently.
9. **Bundle size** of the always-loaded bootstrap grows by about 85 KB unminified (icons + code). Measure; the lazy second script is the fallback (Investigation 3).
10. **Fixed 30px constants vs the real heights.** The reservation must equal the rendered bar height or content is clipped / a gap shows. Pin it with the integration test (measured `getBoundingClientRect().height` of both bars equals the constants in every theme and at 100% / 125% zoom).
11. **Board that sets `!important` padding on `html`, or `html.cls` rules, or an inline `style` padding on `<html>`** defeats the reservation (bars overlap). Rare; documented in the guide with the advice "keep `html` padding at zero".
12. **Persephone drift.** The pin stays 1.67.0 (`doc/persephone-subset.md` section 1). When it moves, re-diff `board-chrome-protocol.ts`, `BoardToolbarControls.ts`, `BoardStatusBarItems.ts` and the icon registry; the drift tests (step 12) make that mechanical.
13. **`persephone.view`** stays in `core-api.ts` (always `"main"`); the fragment does not redefine it (a duplicate key would throw in `composeApi`).

## Acceptance criteria

- [ ] `persephone.toolbar` (`set`, `update`, `setText`, `onAction`), `persephone.statusBar` (`set`, `update`, `onAction`) and `persephone.setStatusText` exist; `typeof` of each is what Persephone's shim defines; a duplicate key never throws at install.
- [ ] A Persephone board that calls `toolbar.set(...)`, `statusBar.set(...)` and `setStatusText(...)` **at top level** runs unchanged: it does not throw, its toolbar and footer appear, and `onAction` callbacks fire.
- [ ] Validation, caps (8 / 8), safe ids, duplicate handling, patch semantics, the 500 ms input debounce (immediate on clear), breadcrumb rules, `placement` rules and every warning text equal Persephone's; warnings appear in the board's debug log; the parity test passes.
- [ ] All seven control types, `placement: "start"` and `"board-menu"` (via a "..." button), status-bar text / button items, `variant: "chip"`, `align: "end"`, `hidden`, `tone`, and icons `{ name }` (121 names) / `{ svg }` / `{ file }` with Persephone's sanitising rules work; an unknown icon name warns and falls back to `circle`.
- [ ] The toolbar is visible only with at least one visible control or non-empty `setText()` text; the footer only with at least one visible item or non-empty `setStatusText()` text; clearing everything removes the elements, the layout `<style>` and all timers.
- [ ] A board that never calls these members has **no chrome element, no added `<style>`, and an identical layout** (same bounding boxes) to today.
- [ ] With chrome up, a layout of the families A / E / G / H (`html, body { height: 100% }`, flex or grid, relative body, normal flow) has no overlap with either bar and its last row is reachable; the guide lists the layouts that collide (`vh`, fixed, absolute against the viewport, sticky `top: 0`).
- [ ] The chrome is isolated: a board `button { ... }` rule does not restyle it, board `querySelectorAll("button")` does not return its controls, `document.body.innerHTML = ""` does not remove it.
- [ ] The agent clicks a toolbar control by `data-name="board-toolbar-control-<id>"` (and a status item by `board-status-bar-item-<id>`) through `boards[x].pages[pN]`, types into the toolbar input, selects in the select, and the snapshot lists the controls with refs.
- [ ] Keyboard: VS Code keybindings (Ctrl+P, Ctrl+S, Ctrl+Shift+P) work with focus in the chrome input; copy / paste work in it; a menu closes on Escape and returns focus.
- [ ] Reload clears the chrome and the board re-declares it; hiding and showing the tab does not.
- [ ] Only `--p-*` variables and the documented fallbacks are used; no other colour literals (checked by test).
- [ ] The three members are removed from the absent list in `doc/persephone-subset.md`, section 2.8 is added, `guides["boards-api"]` (`guidePages.ts`) and `guides/boards.md` describe the host differences, and the absent-list tests are updated.
- [ ] The sample board `chrome-board` exercises every control type and passes the portability test (`portableBoards.test.ts`) with the right `minBridgeVersion`.
- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass; no regression in the existing page-command, bridge and board tests.

## Implementation notes

Deviations from the plan and decisions taken while implementing (steps 1 to 12 and 14; step 13 is left for the main session).

- **Port shape.** `ChromePort` is `render(snapshot)` plus `setActions(sinks)` (`types.ts`); the fragment (`chrome-api.ts`) owns the validation and a `ChromeState`, the DOM host (`chromeHost.ts: createDomChromePort`) only draws snapshots.
  Nothing touches the DOM until a snapshot needs a bar. A render error is logged with `console.error` and never reaches the board's own call.
- **Two small DOM-free modules added** (one job each, so unit tests can reach them): `breadcrumbModel.ts` (the `splitWithSeparators` / parts / click rules of Persephone's `BreadcrumbView`) and `iconFilePath.ts` (the `{ file }` path rule applied to `<base href>`).
- **Formatting of the two verbatim copies.** `uiCatalog.ts` and `boardChromeProtocol.ts` keep Persephone's formatting so a drift test can compare them byte for byte (header and import block aside); `eslint.config.mjs` turns `curly` off for those two files only.
- **tsconfig.** The DOM-bound chrome files (`chromeHost`, `toolbarView`, `statusBarView`, `menuPopup`, `chromeIcons`) are excluded from the root (DOM-free) project like the other DOM files; `src/webview/tsconfig.json` compiles them.
- **Icons.** `iconSet.ts` was generated by a throwaway script (not kept). `board-color` maps to `--p-accent` / `--p-success` / `--p-warning` / `--p-error`; `persephone` (theme-aware in Persephone) is baked with the dark palette; `empty` is blank by design.
- **Tones.** Persephone's `accent` tone (`--color-primary-text`) and the current breadcrumb part (`--color-misc-blue`) have no `--p-*` counterpart; both use `--p-link`.
- **Clear button title** is the English literal "Clear" (Persephone localises it with `t("menus.clear")`).
- **Updates are applied in place** (select options, segments, status items) instead of rebuilding a record on every descriptor change, so focus and an open dropdown survive; a record is still rebuilt on Persephone's `accepts` rule (type, text-label presence, `board-menu`, `start`). Segment icons re-resolve only when the option list changes. An open "..." menu closes when its set of items changes.
- **Menu popup** is appended inside the toolbar element (so it is inside the registered chrome root and the agent reaches its rows); a press on the anchor is left to the anchor's click handler, which toggles.
- **Insulation (step 8)** is implemented as planned (plain keys and `pointerdown` / `mousedown` / `click` / `contextmenu` stop at the shadow root; Ctrl / Meta / Alt, Escape and F-keys bubble). The spike in the test instance (whether stopping plain keys loses a VS Code chord) belongs to step 13 and has not been run.
- **Test doubles.** `FakeEnv` gained a `chrome` field (its selector matcher still supports only tag, id and class selectors); `helpers.ts` gained `FakeChromePort`. The integration test fixture keeps the board's own button in its header so the footer measurement is not shifted.
- **Task document.** The H1 had backticks the frontmatter `title` does not have; the tasks-board guard test (title equals H1) failed, so the backticks were removed from the H1. Frontmatter status untouched.
- **Bundle size** (`dist/webview/bootstrap.js`, one synchronous script in every board's `<head>`): development build 197.8 KB before, 329.3 KB after (+131.5 KB: icons 55.6 KB, toolbar view 25.3 KB, protocol 17.7 KB, rest 33 KB); production (minified) build 98.8 KB before, 197.4 KB after (+98.6 KB). The plan estimated about +85 KB unminified. No lazy second script was added, as instructed.

### Verification in the test instance (main session, 2026-11-29)

- Verified with the sample `chrome-board` in the isolated instance: all seven controls render (start button, breadcrumb, text button, toggle, select, segmented with icon, input with clear button, "..." board menu); footer text, chip, button, end items, `hidden` toggled by the board; every user action reaches `onAction`; an agent `click` by `data-name` reaches `onAction`; the agent snapshot lists the chrome controls with refs; Ctrl+P works with focus in the toolbar input; dark and light themes follow the VS Code theme; a narrow sidebar view keeps one 30px row (the controls group clips; the breadcrumb group gets no width there); a board without calls (Network Board) shows no chrome.
- **Bug found and fixed:** host-owned values were lost. A record wrote the user's value only into its own copy, so the next render (any `statusBar.update`, `setText` or `setStatusText`) re-applied the catalog's stale value: the toggle snapped back, the select and segmented reset, the input was emptied (also mid-typing). Fix: `ChromeState.recordUserValue` stores the value in the catalog descriptor in place (no publish) when an action is delivered (`chrome-api.ts`), and `ControlRecord.update` skips a descriptor whose identity did not change (`toolbarView.ts`). Tests in `chromeState.test.ts` (host-owned values). `npm test`: 2136 passing.
- **Not verified:** high-contrast theme, paste into the input, `<dialog>` over the bars, `document.body.innerHTML = ""` and reload in the live instance (the last two are covered by the integration test).
- **Open:** the breadcrumb reads in reverse DOM order (current segment first) in snapshots and screen readers because of the clip-start layout; the bootstrap bundle doubled (see above).

### Follow-ups (2026-11-29)

- **Icon set out of the bootstrap.** `esbuild.js` (`writeIconSet`) now writes `dist/webview/chrome-icons.json` (name -> `[viewBox, body]`, the 118 icons beyond the core) from `iconSet.ts`, still the single source of truth. The three icons the chrome always needs
  (`circle` fallback, `close` of the input clear button, `more-horiz` of the "..." button) moved to `chrome/coreIcons.ts` and stay inline in the bootstrap; `iconSet.ts` spreads them back in (121 names, drift test unchanged). `chromeIcons.ts` fetches the JSON once per page
  on the first `{ name }` icon outside the core set, with the `fetch` captured at bootstrap (kept in `chromeIcons.ts` next to the other captured natives; `pageIntrinsics.ts` is DOM-free) and the URL derived from `document.currentScript.src` captured at bootstrap. No new board-visible globals.
  An unknown name still warns `Ignored board toolbar icon for "<id>": Unknown toolbar icon "<name>".` and shows `circle`. A load failure warns once (`Toolbar icon set could not be loaded (...); named icons show a placeholder.`) and every pending named icon renders the `circle`. Icon buttons already reserve the 16px box with the `circle` until the declared icon resolves, so no layout shift.
  The `.vsix` includes the file (`.vscodeignore` only drops maps and sources; CSP `connect-src <cspSource>` and `localResourceRoots` already cover `dist/webview`).
  **Bundle size** (production, `node esbuild.js --production`): `bootstrap.js` 197,808 B -> 144,356 B (-53.5 KB); `chrome-icons.json` 56,887 B loaded only by boards that use a non-core named icon.
- **Breadcrumb reading order.** The DOM order is now root first (the same as the screen): `toolbarView.ts` no longer reverses the parts and `chromeStyles.ts` clips the start with `justify-content: flex-end` + `overflow: hidden` (shrink-proof children) instead of `row-reverse`.
  `data-index`, `data-current` and the click rules are unchanged. Integration tests: DOM order, current segment inside the box, one icon-set fetch.
- **Simple Browser fallback (main session):** `VsCodeLinkOpener.openInBrowser` (`src/opening/linkOpener.ts`) no longer gates on `commands.getCommands()`. The built-in Simple Browser registers `simpleBrowser.show` only after it activates, so in a fresh window an `http(s)` `openRawLink` from a board without `openExternal` was refused silently. It now executes the command (which activates Simple Browser) and maps a failure to the `openExternal` denial. Verified in a fresh test instance: `openRawLink("https://example.com/")` from the Chrome Board opened a Simple Browser tab. Also verified there: lazy icons render, the breadcrumb snapshot reads `Root > src > boards`.
