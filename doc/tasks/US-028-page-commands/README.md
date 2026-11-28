---
id: US-028
kind: task
title: "Page commands (`snapshot`, `click`, `type`, `eval`, `waitFor`)"
status: done
epic: EPIC-006
priority: high
dependsOn: [US-027]
created: 2026-11-27
updated: 2026-11-28
completed: 2026-11-28
tags: [debug, webview, snapshot, eval]
---

# US-028: Page commands (`snapshot`, `click`, `type`, `eval`, `waitFor`)

**Epic:** [EPIC-006](../../epics/EPIC-006.md) (its "Decisions" are binding: snapshot with refs, synthetic click/type,
eval through an injected inline `<script>` and a one-time token, eval kept by user decision). Builds on
[US-027](../US-027-debug-channel/README.md) (the `board-debug` channel, `HostCommand` / answer wire,
`DebugRequestTracker`, `LivePage.request`, `installDebugPage(env)`, `ping`, `debugSerialize.ts`). Followed by US-029
(the `boards` node wraps the host functions built here).

## Goal

A live board page can be read and driven from the extension host without a screenshot:

- **Page side** (`src/webview/`, DOM-free modules over a structural env; one real-DOM adapter): the commands
  `snapshot`, `click`, `type`, `waitFor`, `eval`, registered as handlers on the US-027 command listener.
- **Host side** (`src/debug/pageCommands.ts`): typed functions `snapshot(page, args)`, `click`, `type`, `waitFor`,
  `evalInPage` over `LivePage.request`, with per-command host timeouts above the page-side timeouts and one error type.
- No agent tree node, no bridge change, no `package.json` change (US-029 exposes these).

## Background

### Verified findings (2026-11-27)

State of US-027 at writing time: `src/debug/`, `src/webview/debug*.ts` **do not exist yet** (US-027 is
`implementing`). Everything below about them is the US-027 *document's* API (D3, D4, D7, D8) and must be re-verified
against the code before step 1 starts (see the first checklist item).

Code that exists and was checked:

1. **CSP** (`src/host/boardHtml.ts` `buildBoardCsp`): `script-src ${cspSource} 'unsafe-inline' 'wasm-unsafe-eval'`. A
   grep of `src/` for `nonce` finds it only in `waitingPage` (the waiting page) and `src/settingsPage/pageHtml.ts`; the
   board CSP has no nonce and no hash (the file's own comment says a nonce would disable `'unsafe-inline'`). So an
   inline `<script>` appended to a board page runs; `eval`, `new Function`, `setTimeout('string')` do not (no
   `'unsafe-eval'`); `blob:` is not allowed in `script-src` (only `worker-src`), so no blob-script route either.
   Whether VS Code adds its own CSP on top of the webview content is **not verifiable offline** -> integration test.
2. **Dev dependencies** (`package.json`): `@types/mocha`, `@types/node`, `@types/vscode`, `@vscode/test-*`, esbuild,
   eslint, typescript, ai-vision. **No jsdom, no DOM in tests.** Existing webview unit tests (`src/test/webview/boardApi.test.ts`,
   `acquireGuard.test.ts`) run under the root `tsconfig.json`, which has **no DOM lib** and excludes exactly four webview
   files (`bootstrap.ts`, `vscodeApi.ts`, `themeWatcher.ts`, `settingsPage.ts`). `src/webview/tsconfig.json` compiles
   `./**/*.ts` with `lib: DOM` and includes shared files from outside by name. Consequences: page logic must use
   structural interfaces (no `Element`, `Document` types); any file that touches real DOM globals must be added to the
   root `tsconfig.json` `exclude` (like `bootstrap.ts`), or the root compile fails.
3. **Bootstrap** (`src/webview/bootstrap.ts`): classic script, first in `<head>`, so it runs before every board script and
   can capture pristine intrinsics. `window.boardApi` is defined there. The in-page anchor fix (`a[href^="#"]` click
   handler) lives there too; a synthetic click on an in-page link goes through it.
4. **Result cap**: the chat adapter caps a whole result at `MAX_RESULT_CHARS = 60_000` (`src/agent/resultText.ts`).
   Page-side caps below stay far under it.
5. `src/test/agent/fakeTimers.ts` is the existing fake `Timers` shape (`setTimeout` / `clearTimeout` / `fireAll`);
   `src/agent/waitFor.ts` defines the `Timers` interface and `waitWithTimeout`. Both are reused for unit tests of
   timeout logic (page-side env timers use the same two-method shape).
6. Fixtures live in `test-fixtures/boards/<name>/` (`board-manifest.json` with `"permissions": {}` + `index.html`); the
   `main` test launch runs every `out/test/**/*.test.js`, so `src/test/debug/` needs no config change.

Behaviour that cannot be verified offline (each is covered by the integration test, and listed in Concerns): an inline
script appended at runtime runs synchronously; a `SyntaxError` in it reaches the window `error` event synchronously with
`event.error instanceof SyntaxError`; hidden-webview layout (are rects zero?); throttled timers in hidden webviews;
what a synthetic `click()` on an `https:` link does inside a webview.

### Design decisions

**D1. File layout (one job per module).**

| File | Job | DOM access |
|---|---|---|
| `src/debug/pageCommandProtocol.ts` (shared, pure) | command names, arg / result types, error codes, default and max caps; `parseCommandArgs` validators | none |
| `src/webview/pageDom.ts` (types only) | structural `PageNode` and `PageEnv` interfaces | none |
| `src/webview/pageVisibility.ts` | `isVisible(node, env)` and the skip rules | none (via env) |
| `src/webview/pageSnapshot.ts` | build the tree text and the ref table | none (via env) |
| `src/webview/pageTargets.ts` | `RefTable` (issue / resolve refs) and `resolveTarget(target, env)` | none (via env) |
| `src/webview/pageActions.ts` | `click`, `type` | none (via env) |
| `src/webview/pageWait.ts` | `waitFor` (polling + observer, injected timers) | none (via env) |
| `src/webview/pageEval.ts` | eval wrapping, injection, token, result and error capture | none (via env) |
| `src/webview/pageCommands.ts` | `createPageCommands(env, deps): Record<string, CommandHandler>`; arg validation, error mapping | none |
| `src/webview/pageDomEnv.ts` | builds the real `PageEnv` from `window` / `document` (captures prototypes at install) | real DOM (excluded from root tsconfig) |
| `src/debug/pageCommands.ts` (host) | typed wrappers and timeout policy | `vscode`-free |

`pageDom.ts` / `pageCommandProtocol.ts` are added to the `include` of `src/webview/tsconfig.json` where needed
(`pageCommandProtocol.ts`; the others are already under `./**/*.ts`), and `src/webview/pageDomEnv.ts` to the `exclude` of
the root `tsconfig.json`. `bootstrap.ts` gets two lines: build the env with `createPageDomEnv()` and pass the handlers to
`installDebugPage`.

**D2. Wiring into US-027's listener (the one change to a US-027 file, done after US-027 lands).** `installDebugPage(env)`
dispatches `ping` itself. It gets an optional `commands?: Record<string, CommandHandler>` option (a handler is
`(args: unknown) => unknown | Promise<unknown>`; a thrown `PageCommandError { code, message }` becomes
`{ ok: false, error }`, anything else becomes `{ code: 'internal' }`) and an optional `ignoreError?(event): boolean` hook the
window `error` listener consults (needed by eval, D9). No other change to the wire: `DebugAnswer.error` stays
`{ code, message }`; an eval stack travels inside `message` (capped).

**D3. Targets.** A `target` is a string. If it matches `^e[1-9]\d{0,5}$` it is a **ref**, otherwise a **CSS selector**
(`querySelector`, first match). A selector that is a valid tag selector named `e1` is not a real case. The result of
`click` / `type` reports `matches` (number of elements the selector matched) when a selector was used, so an ambiguous
selector is visible. Open shadow roots and iframes are **not** entered (snapshot prints `iframe src=...` and stops);
`querySelector` does not pierce shadow DOM.

**D4. Refs.** `RefTable` is per page load, in page memory:

- The counter **never resets within a load**: snapshot 1 issues `e1..e12`, snapshot 2 issues `e13..`. Each new snapshot
  *replaces* the table. A ref below the current snapshot's first number is therefore recognised as old and errors
  `stale-ref` instead of silently pointing at a different element (resetting to `e1` would reuse numbers).
- `stale-ref` also when the element is no longer connected (`isConnected === false`); visibility is not checked here (the action checks it: `not-visible`).
- `no-snapshot` when a ref is used before any snapshot in this load (covers "reload, then click `e5` from memory").
  A reload resets the page, hence the counter; `no-snapshot` is what protects the first post-reload use.
- The table holds elements strongly until the next snapshot (a few dozen elements; replaced on every snapshot).
- Error messages say what to do: `ref e5 is from an older snapshot; call snapshot again`.

**D5. What gets a ref (interactive or likely target).** An element is given a ref if it is visible and any of:
`a[href]`, `button`, `input` (not `type=hidden`), `select`, `textarea`, `summary`, (`label` is skipped: its control gets the ref), `[contenteditable]` (not `false`),
`[tabindex]` with a value `>= 0`, an ARIA interactive role (`button link checkbox radio switch tab menuitem
menuitemcheckbox menuitemradio option combobox textbox searchbox slider spinbutton treeitem`), an `onclick` attribute, or
`cursor: pointer` on the element **when its parent does not also have `cursor: pointer`** (finds `div`s with
`addEventListener('click')`, which no static rule can see, without ref-ing every child of a pointer-cursor container).
Disabled elements still get a ref and show `disabled`. Headings, text, images and other structure get **no** ref:
target them by selector (`h1`, `#total`); `waitFor` and `eval` cover reading them. The cap is 300 refs per snapshot; past it
the note `refs capped at 300` is printed.

**D6. Visibility ("hidden elements skipped").** `isVisible(node)` is false (the element and its whole subtree are skipped)
when any of:
`hidden` attribute, `aria-hidden="true"`, `inert`, `<input type=hidden>`, tags `script style template noscript head
meta link title base`, computed `display: none`, computed `visibility: hidden | collapse` (this is **not inherited
skipping**: a visible child of a `visibility:hidden` parent is visible in CSS; the walker evaluates each element's own
computed value and skips only that element, descending to children), or an element rect with `width === 0 && height === 0`
**and no visible descendants** (descendants of a zero-size inline wrapper are measured on their own, so a zero-size
wrapper is simply collapsed, not skipped). `opacity: 0` and off-screen position are **not** hidden (the element is still interactive). **Hidden page rule:** if the `body` rect is `0 x 0` (a
hidden webview may report no layout; unverified) the size rule is switched off for the whole snapshot and the header says
`(page not laid out, size check skipped)`, so a hidden tab still produces a useful snapshot. Computed style and rect
come from `env.getStyle(node)` / `env.getRect(node)`, so the rules are unit-tested with fakes.

**D7. Snapshot format.** Header line, then an indented outline; wrapper elements without a role, text, state or ref (a bare
`div` / `span`) are **collapsed** (children printed at the parent's indent) to keep output small.

```
snapshot #2 "Counter" 7 refs  e8-e14
- heading "Tasks" level=1
- textbox "New task" [e8] value="Buy milk" placeholder="..."
- button "Add" [e9]
- list
  - listitem "Buy milk"
    - checkbox "done" [e10] checked
    - link "docs" [e11] href="docs.html#x"
- combobox "Filter" [e12] value="all" options=["all","open"]
- button "Save" [e13] disabled
- text "3 items left"
... truncated: 41 more lines (call snapshot with a selector or a smaller maxDepth)
```

Rules: line = `- <role|tag> "<name>" [eN] <state...>`. **Role**: explicit `role` attribute, else a small implicit map (a, button,
input by type, select, textarea, h1-h6 as `heading level=N`, ul/ol/li, table/tr/td/th, img, nav, main, form, label...),
else the lowercase tag for elements that print (collapsed ones do not). **Name** (not the full accname algorithm; stated
in the guide): `aria-label`, `aria-labelledby` (first id, text), `<label for>` / wrapping `<label>` text, `alt`, `title`,
`placeholder`, else own text content of the element, whitespace-collapsed and cut at 80 chars with `...`; controls named
by content (button, link, heading, option) do not also print their text as a child. **State** (only when set):
`value="..."` (cut at 80; **never printed for `type=password`**),
`checked`, `selected`, `disabled`, `readonly`, `required`, `expanded=true|false`, `pressed`, `href="..."` (cut at 120),
`src` for `iframe`. Free text nodes under an element print as `- text "..."` (cut at 120) when non-empty and the parent is
not name-by-content. `<select>` prints `value` and up to 10 `options` (labels). `<table>`: rows and cells as ordinary
nested lines (no special grid form).
Options: `selector` (root of the snapshot, default `body`; `not-found` / `invalid-selector` errors),
`maxDepth` (default 12, max 40; depth counts *printed* levels, so collapsed wrappers are free), `maxLength` (default
8000 chars, max 40000). Truncation is **line-aligned**: lines are emitted until the next would exceed `maxLength`, then
the note above with the number of omitted lines is appended, and refs are issued **only for printed lines** (a ref the
agent cannot see is never handed out; D4's range in the header covers only printed refs). The hard stop is also applied to
node *visits* (100k nodes) so a huge DOM cannot stall the page; the note then reads `stopped after 100000 nodes`.
Result: `{ text, refs, truncated, title }`; `text` holds the whole outline (the header included).
Page content is untrusted data; the host wrapper returns it as-is and US-029 marks it as page output.

**D8. `click` and `type` (synthetic).**

- Both resolve the target (D3/D4), then require: connected (`stale-ref`), visible (`not-visible`, with the D6 rules and a
  hint to scroll or open a section), not `disabled` (`disabled`).
- `click`: `scrollIntoView({ block: 'center' })` (best effort), `focus()` when focusable, dispatch `mousedown`, `mouseup`
  (bubbling `MouseEvent`s with `view`, `button: 0`), then `element.click()` (which also activates links, toggles
  checkboxes and submits forms natively). Result `{ ok: true, target: '<tag> "name"', matches?, defaultPrevented? }`.
  After the dispatch it waits one macrotask (`timers.setTimeout(0)`) so synchronous handler effects have settled;
  anything slower is `waitFor`'s job. Real pointer / hover / drag / keyboard are out of scope (epic: not trusted input).
- `type(target, text, { submit?, clear? })`: allowed on `input` (text-like types: text, search, email, url, tel, password,
  number, and untyped), `textarea`, `[contenteditable]`, and `select`. Anything else: `not-editable` (checkbox / radio /
  button inputs say "use click"). `clear` defaults to **true** (replace the value; `clear: false` appends). Steps: focus, set
  the value through the **native prototype setter** (`HTMLInputElement.prototype.value` descriptor, captured by the env
  adapter) so framework-controlled inputs notice, dispatch `input` (bubbling, `InputEvent` with `inputType:
  'insertText'`, `data: text`) then `change`. `contenteditable`: set `textContent`, dispatch `input`. `select`: `text`
  matches an `<option>` value first, then its label (exact, case-sensitive); no match -> `invalid-params` listing the
  options; sets `selectedIndex`, dispatches `input` and `change`. No per-key `keydown` / `keyup` stream.
- `submit: true`: dispatch `keydown`, `keypress`, `keyup` with `key: 'Enter'` on the element; if `keydown` was not
  default-prevented and the element is an `input` inside a `form`, call `form.requestSubmit()` (untrusted key events do
  **not** trigger the browser's implicit submission, so it is done explicitly; the form's `submit` handlers and validation
  run). A `textarea` / contenteditable gets the key events only. Result `{ ok: true, target, valueLength }`: **the typed value
  is not echoed** (it may be a secret the agent was handed), only its length; password inputs are never printed by snapshot
  either.
- An `<a href="https://...">` clicked by `click()`: what the webview does with it is unverified (Concerns 4).

**D9. `eval`.**

*Wrapping (expression or statements).* The code string is never compiled by us (`eval` / `new Function` are blocked); it is
embedded in an inline script text, and the *browser* compiles it. Two forms are tried in order:

1. expression form: `__pbNAME(async function(){ return (CODE\n) })`
2. statement form: `__pbNAME(async function(){ CODE\n })` (needs an explicit `return` to produce a value)

`CODE` starts on the first line of the script so reported line numbers match the agent's code (columns on line 1 are
shifted). A trailing `//` comment is safe (newline before `)`); `await` works in both (async function). `{a:1}` is an object
(expression form wins), `const x = 1; x` is a statement body returning `undefined` (documented: use `return x`),
`1; 2` falls back to statements. The expression form is tried first because it needs no `return` for the common agent case
(`document.title`, `boardApi.theme.kind`); the statement form is the retry only when the expression form failed to parse.

*How a parse failure is told apart.* Appending the script runs it synchronously: the thunk is handed to our delivery
function, so `delivered === true` after the append when parsing worked. If not delivered, one of: a `SyntaxError` event
(captured by a temporary `error` listener, using `event.error instanceof SyntaxError`) -> try the next form (after the
second form, report `eval-syntax` with the second form's message); a `securitypolicyviolation` for `inline` or neither signal
-> `eval-unavailable` ("inline scripts are blocked in this page; the CSP changed"). During the injection window the
SyntaxError event must not be recorded by the US-027 capture (it is the agent's typo, not a board error): `ignoreError` (D2)
returns true for exactly the event whose `error` is the captured one while the eval module's `injecting` flag is set.

*Token and routing.* Per call: `name = '__pb' + hex(16 random bytes)` from `env.random` (captured `crypto.getRandomValues` at
install). `env` defines `window[name] = deliver` (`configurable: true, enumerable: false`), appends the script, then
`delete window[name]` **immediately** after the append returns, then removes the script element; `deliver` is one-shot (a
second call is ignored). Only our own code runs during that synchronous window; the user's code runs later, when the
closure invokes the thunk. So the token is exposed to nobody who can act on it, and no board code can call `deliver` or
see a result. `deliver` receives the **thunk, not the result**: the closure calls `await thunk()` itself inside its own
`try` / `catch` with our captured `Promise`, serialises the raw value with `debugSerialize` and posts the answer through the
US-027 channel, which the board cannot post to (locked `acquireVsCodeApi`). What this does **not** claim: hardening against
a board that deliberately attacks its own eval; any forgery would only change the board's own eval output and carries no
host privilege.

*Redefined globals.* The wrapper text uses only language syntax plus the one token identifier (`async function` returns a
native promise regardless of `window.Promise`; no `JSON`, `Promise`, `Object`, `setTimeout` in it). The closure
uses intrinsics captured at install (the bootstrap runs before board code): `Promise`, `Array.isArray`, timers, `random`,
`document.createElement`, `Node.prototype.appendChild` / `remove` and `Document.prototype.querySelector` /
`querySelectorAll` via `Function.prototype.call`. A board that replaces `document.querySelector`, `JSON`, `console` or
`Promise` does not break the commands. (A board that removes `document.head` falls back to `document.documentElement`.)

*Result.* `{ type, text, truncated }`: `type` from `typeof` and a few probes taken in our closure (`undefined`, `null`,
`boolean`, `number`, `string`, `bigint`, `symbol`, `function`, `array`, `element`, `error`; a promise result is awaited first), `text` from `formatArgs([value])`-equivalent of US-027's serializer with the eval
limits (depth 3, 20 keys / items, strings cut at 8000, `[Circular]`, getters not invoked, throwing getters `[Unserializable]`;
a top-level string is raw, its `type` says `string`). Total `text` cap 8000 chars (`EVAL_RESULT_MAX`) with
`... (+N chars)`.
*Errors.* A thrown value (or rejected promise) -> `{ code: 'eval-error', message: '<Name: message>\n<stack>' }` from
`describeError` (stack capped at 4000, includes `cause`); a thrown non-Error is formatted like a value. Stack frames point
at `<anonymous>` (inline script); noted in the guide.
*Timeout.* `timeoutMs` default 5000, max 30000 (larger is clamped). Page-side `timers.setTimeout` races the thunk; on expiry
the answer is `timeout` and **the code keeps running** (cannot be cancelled; documented). A synchronous infinite loop freezes the page;
the host's own request timeout then fires (`timeoutMs + 2000`), the page never answers; stated in the guide.
*Rights.* Same as the board's own scripts; `boardApi` stays behind the manifest permissions (epic Decisions).

**D10. `waitFor({ text?, selector?, gone?, timeoutMs })`.** At least one of `text` / `selector` (else `invalid-params`).
`text`: substring (case-sensitive) of the page's **visible text** from `env.getVisibleText()` (`body.innerText`; hidden
subtrees excluded by the browser). `selector`: at least one **visible** match (D6 rules). Both given: both must hold. `gone: true`
inverts the whole condition (success when the text is absent / the selector matches nothing visible). Checked immediately,
then on every DOM mutation (`env.observe` = `MutationObserver` over `document` with `subtree`, `childList`, `attributes`,
`characterData`) and on a 100 ms interval fallback (needed for class-driven visibility and as a backstop; the interval is
throttled to about 1 s in a hidden page, unverified). `timeoutMs` default 5000, max 30000. Result `{ ok: true, elapsedMs }`;
failure `timeout` with `message` `text "x" not found after 5000 ms (selector ".y": 0 visible matches)`. The page cancels its
observer and interval on success, timeout, and `dispose`. `waitFor` does not wait for network or animations.

**D11. Error codes and timeouts.**

| Code | Where | Meaning |
|---|---|---|
| `invalid-params` | page | missing / wrong arg, bad option value, no matching `<option>` |
| `invalid-selector` | page | `querySelector` threw |
| `no-snapshot` | page | a ref was used before any snapshot in this load |
| `stale-ref` | page | ref from an older snapshot or the element left the DOM |
| `not-found` | page | selector matched nothing (also `snapshot` root) |
| `not-visible` | page | target hidden (D6) |
| `disabled` | page | target is disabled |
| `not-editable` | page | `type` on a non-editable element |
| `timeout` | page | `waitFor` / `eval` page-side timeout |
| `eval-error` | page | the code threw or rejected |
| `eval-syntax` | page | neither form parsed |
| `eval-unavailable` | page | injection blocked or not run |
| `unknown-command` | page (US-027) | the page has no such handler (older bootstrap) |
| `page-reloaded`, `page-closed`, `page-unavailable`, and the tracker's timeout code | host (US-027) | the page went away or never answered |

The host wrapper turns every failure (answer error or rejection) into one `PageCommandError { code, message }`, passing
codes through unchanged; the tracker's own timeout code is normalised to `no-answer` (`the page did not answer within N ms
(it may be frozen, hidden without layout, or reloading)`), so the agent can tell it from the page-side `timeout`.
**Timeout rule:** page-side timeout `T` (waitFor / eval; default 5000, max 30000) < host request timeout `T + 2000`
(`HOST_TIMEOUT_MARGIN_MS`). `snapshot`, `click`, `type` are synchronous in the page: host request timeout 10 000 ms
(US-027's default), asserted by a test.

**D12. Testability without a DOM.** `PageNode` is a plain structural interface (`nodeType`, `tagName`, `childNodes`,
`parentNode`, `getAttribute`, `hasAttribute`, `textContent`, and optional `value` / `checked` / `disabled` / `selected` /
`href` / `type` / `options` / `isConnected`); `PageEnv` supplies everything environmental: `getStyle`, `getRect`,
`getVisibleText`, `querySelector`, `queryAll`, `focus`, `scrollIntoView`, `dispatch(node, type, init)`, `nativeClick`,
`setValue`, `requestSubmit`, `observe`, `injectScript`, `defineGlobal` / `deleteGlobal`, `timers`, `now`, `random`. Unit tests
build trees with a ~60-line helper `src/test/webview/fakeDom.ts` (`el('button', { 'aria-label': 'Add' }, children)`) and a
`FakeEnv` that records dispatched events and holds scripted style / rect per node. **jsdom is not added** (open question 1).
`pageDomEnv.ts` is the only code that touches real DOM; it is proved by the integration test, not by unit tests.

## Review decisions (main session, 2026-11-27)

- **Concern 1: no jsdom.** Structural fakes for unit tests, the integration test for real-DOM behaviour, as planned.
- **Concern 4: `click` refuses external navigation.** A click whose target is (or is inside) an `<a href>` that would
  leave the page (absolute `http:` / `https:` / `mailto:` or any non-`#` URL outside the board folder) answers the
  error `external-link` with the href, and nothing is dispatched. The agent reads the `href` from the snapshot instead.
  No `allowExternal` option. Add the code to the D11 table.
- **Concern 5 accepted as stated** (refs held from before a reload); the US-030 guide says "snapshot again after a
  reload". No host-side rewriting.
- **Concern 2:** if the SyntaxError signal is unreliable in the integration test, use the stated keyword fallback
  and record the result in Notes.

## Implementation plan

### 0. Preconditions

- [x] When US-027 is `implemented`, re-read `src/debug/debugProtocol.ts`, `src/debug/livePage.ts`, `src/debug/debugRequests.ts`,
      `src/webview/debugPage.ts`, `src/webview/debugSerialize.ts` and reconcile this document with them: the name of the
      tracker's timeout code, `LivePage.request(command, args, timeoutMs)` signature, the exact `formatArgs` / `describeError` /
      limits API (this document needs a per-call limits override for the 8000-char eval cap and the `[value]` top-level string form),
      the `HostCommand` / `DebugAnswer` types and how `installDebugPage` dispatches `ping`. Do not start step 3 before this.

### 1. Shared contract (`src/debug/pageCommandProtocol.ts`, pure, no `vscode`)

- [x] Command names, `SnapshotArgs`, `TargetArgs`, `TypeArgs`, `WaitForArgs`, `EvalArgs`, result types, `PageCommandErrorCode`
      union (D11), constants (`SNAPSHOT_DEFAULT_MAX_LENGTH` 8000, `..._MAX` 40000, `SNAPSHOT_MAX_DEPTH` 12 / 40, `MAX_REFS` 300,
      `MAX_NODE_VISITS` 100_000, `EVAL_RESULT_MAX` 8000, `WAIT_DEFAULT_MS` 5000, `WAIT_MAX_MS` 30000, `HOST_TIMEOUT_MARGIN_MS` 2000,
      `REF_PATTERN`), validators `parseSnapshotArgs` ... `parseEvalArgs` (clamp numbers, reject wrong types with `invalid-params`).
- [x] Add it to `include` in `src/webview/tsconfig.json`.

### 2. Page-side modules (`src/webview/`, DOM-free)

- [x] `pageDom.ts`: `PageNode`, `PageEnv`, `PageCommandError` class (code, message).
- [x] `pageVisibility.ts`: `isVisible`, `isSkippedTag`, `isHiddenPage(env)` (D6).
- [x] `pageTargets.ts`: `RefTable` (D4), `isRefTarget`, `resolveTarget(target, table, env)` returning `{ node, matches? }` or throwing the D11 codes.
- [x] `pageSnapshot.ts`: role/name/state helpers, ref rule (D5), collapse, depth, line-aligned truncation, visit cap, `takeSnapshot(args, table, env)` (D7).
- [x] `pageActions.ts`: `clickTarget`, `typeInto` (D8), including the select, contenteditable, submit and no-echo rules.
- [x] `pageWait.ts`: `waitForCondition(args, env)`; cancellation on settle (D10).
- [x] `pageEval.ts`: `evalInPage(args, env, serializer)`: form 1, form 2, token window, syntax detection, timeout, result / error shaping (D9); exposes `isInjectedError(event)` for the `ignoreError` hook.
- [x] `pageCommands.ts`: `createPageCommands(env, deps)` returns the handler map (D2) and owns the `RefTable`.
- [x] `pageDomEnv.ts`: `createPageDomEnv()` building the real `PageEnv`; **captures prototypes and intrinsics at install** (D9); uses `body.innerText`, `getComputedStyle`, `getBoundingClientRect`, `MutationObserver`, native value setters, `HTMLFormElement.prototype.requestSubmit`.
- [x] `debugPage.ts` (US-027 file, edited after it lands): `commands?` and `ignoreError?` options (D2); keep `ping` and `unknown-command` behaviour and tests intact.
- [x] `bootstrap.ts`: after `installDebugPage` setup, `createPageDomEnv()` + `createPageCommands(...)` passed in; wrapped in the same try / catch so a failure never blocks the bridge.
- [x] Root `tsconfig.json`: add `src/webview/pageDomEnv.ts` to `exclude`; confirm `npm run typecheck` passes both halves.

### 3. Host side (`src/debug/pageCommands.ts`)

- [x] `snapshotPage(page, args?)`, `clickInPage(page, target)`, `typeInPage(page, target, text, options?)`, `waitForInPage(page, args)`,
      `evalInPage(page, code, options?)`: validate with the shared parsers, compute the host timeout (D11), call
      `page.request(command, args, timeoutMs)`, normalise errors to `PageCommandError`.
- [x] Decide in step 0 whether these are free functions over a `Pick<LivePage, 'request'>` (preferred: unit-testable with a fake page and no `vscode`) or methods on `LivePage`; do not grow `livePage.ts`.
- [x] No agent tree node, no `package.json` change.

### 4. Tests

Unit (`src/test/webview/`, `src/test/debug/`; helper `src/test/webview/fakeDom.ts`):

- [x] `pageSnapshot.test.ts`: the D7 example reproduced exactly; roles and names (aria-label, labelledby, label for, alt, title, placeholder,
      content, 80-char cut); each state; password value never printed; collapse of bare wrappers; `selector` root and its errors; `maxDepth`;
      line-aligned truncation with the omitted count and refs only for printed lines; ref cap 300; visit cap; ref rule table (D5) row by row,
      including the pointer-cursor parent rule; a `label` gets no ref.
- [x] `pageVisibility.test.ts`: `hidden`, `aria-hidden`, `inert`, `type=hidden`, `display:none`, `visibility:hidden` (child still visible), zero size
      with and without visible descendants, `opacity:0` visible, and the "body is 0x0" page-level switch-off.
- [x] `pageTargets.test.ts`: ref vs selector tell-apart; counter continues across snapshots; old ref is `stale-ref`; detached is `stale-ref`;
      use before any snapshot is `no-snapshot`; `invalid-selector`; `not-found`; `matches` count.
- [x] `pageActions.test.ts`: click event sequence and result; `not-visible` / `disabled` / `stale-ref`; type on input / textarea / contenteditable /
      select (value then label, no match lists options) / checkbox (`not-editable`); `clear` default and `clear: false`; native setter used;
      `input` then `change`; `submit` key sequence and `requestSubmit` only when not default-prevented and inside a form; value not echoed.
- [x] `pageWait.test.ts` (fake timers + fake observer): immediate success, success on mutation, success on interval, `gone`, text + selector both,
      timeout message, cancellation (no leaked observer / timer after settle), `invalid-params` without text and selector, clamping of `timeoutMs`.
- [x] `pageEval.test.ts` (fake env whose `injectScript` simulates the browser: it parses a tiny grammar of the wrapper, or simply calls the registered
      `deliver` with a scripted thunk and can be set to "SyntaxError" or "blocked"): expression form first, statement form on a SyntaxError, both failing
      is `eval-syntax`, no signal is `eval-unavailable`; token window: the global is defined only during `injectScript` and deleted right after, a second
      `deliver` call is ignored, two concurrent evals use different names; thrown Error -> `eval-error` with stack, thrown string, rejected promise;
      async value awaited; timeout leaves the thunk running; result type / text / truncation; a replaced `Promise` / `JSON` in the fake global does not matter;
      `isInjectedError` true only during the window for the captured error.
- [x] `pageCommands.test.ts`: handler map names; arg validation; `PageCommandError` becomes `{ code, message }`; the `RefTable` is shared by
      `snapshot` and `click`.
- [x] `src/test/debug/pageCommandProtocol.test.ts`: parsers clamp and reject; `REF_PATTERN`; the timeout rule (`WAIT_MAX_MS + margin` is above every page timeout).
- [x] `src/test/debug/pageCommands.test.ts` (host, fake `request`): each wrapper's command name and args; host timeout is `T + 2000` for `waitFor` / `eval`
      and 10 000 otherwise; error normalisation incl. `no-answer`; no call when validation fails.
- [x] `debugPage.test.ts` (US-027 file, extend): handler map dispatch, thrown `PageCommandError`, unknown command still `unknown-command`, `ignoreError` consulted.

Integration, real page (`src/test/debug/pageCommands.integration.test.ts`, `BoardHost` + `PageRegistry`, like the US-027 integration test):

- [x] Fixture `test-fixtures/boards/page-commands/` (`"permissions": {}`): heading, a counter button with a `#count` span, a text input with a form and a
      submit handler that writes `#submitted`, checkbox, select, a `<a href="#x">`, a `div` with an `addEventListener('click')` and `cursor:pointer`,
      one element hidden by each D6 rule (`hidden`, `aria-hidden`, `display:none`, `visibility:hidden`, zero size, `type=hidden`), a `#late` element
      appended after 300 ms (waitFor), a password input, an `iframe` with `srcdoc`, and an inline script that **redefines** `Promise`, `JSON.stringify`,
      `Array.isArray`, `document.querySelector` and `console.log`.
- [x] Tests: `snapshot` shows visible elements with refs and omits hidden ones (each rule), the password value is absent, refs match the printed lines;
      `click` by ref increments `#count` (confirmed by `eval` and a second `snapshot`); `click` by selector; the pointer-cursor div gets a ref and its handler fires;
      `type` fills the input, `input` / `change` fired (the fixture counts them), `submit: true` runs the form handler; `type` on select by label;
      `waitFor` text / selector / `gone`, success of `#late` and a timeout case with the exact `timeout` code; `stale-ref` after a second snapshot and after
      removing the element, `no-snapshot` after `board.reload()`; `not-visible`, `disabled`, `not-found`, `invalid-selector`.
- [x] Eval tests: expression (`1+1`, `document.title`), statements with `return`, `await new Promise(...)`-style async (using a timer helper defined by the fixture, since it redefines `Promise`), object result with cycle / getter, large string truncated at 8000,
      thrown `TypeError` with stack, rejected promise, syntax error (`eval-syntax`), a never-resolving promise with `timeoutMs: 500` -> `timeout` while the page stays usable,
      the redefined-globals fixture still works, **no board console / error entry is produced by a syntax-error eval** (assert via `page.read()`), the token name is
      not left on `window` (eval `Object.keys(window).filter(k => k.startsWith('__pb'))` is empty), and a CSP check: no `securitypolicyviolation` entry.
- [x] Hidden page: open a second panel in the same column so the fixture tab is hidden; `snapshot`, `click`, `waitFor` still answer, the `(page not laid out)` header
      appears only if the body is 0x0 (record what actually happens in Notes).
- [x] `https:` link click: record the observed behaviour with a fixture link to `https://example.invalid/` **only if** it can be asserted without opening an external browser; otherwise leave Concern 4 as documented.

### 5. Docs and checks

- [x] `npm run typecheck`, `npm run lint`, `npm test` pass.
- [x] Record the verified browser behaviours (sync injection, SyntaxError event, hidden layout, throttling, link click) under **Notes** so US-030's guide can state them.
- [x] Dashboard line linked (done with this document); on implementation start move to `implementing`; roadmap and epic tables need no change.

## Concerns / Open questions

1. **jsdom is not added.** Page logic is tested through structural fakes; the real-DOM adapter and every browser quirk
   rest on one integration test. Adding `jsdom` (dev dependency, ~MBs, a DOM global in a mocha `tdd` run) would test the same
   code against real parsing and `MutationObserver`, but it does not model layout, `innerText`, `getComputedStyle` of
   inherited styles or CSP, which are the risky parts here. **Decision needed from the user if wanted.**
2. **Browser behaviours I could not verify offline** (all in the integration test): inline script appended at runtime runs
   synchronously under this CSP; the parse `SyntaxError` reaches the window `error` event synchronously with a usable
   `event.error`; `delete window[name]` right after the append; hidden-webview rects and `innerText`; hidden-page timer
   throttling for the `waitFor` interval; VS Code adding its own policy to the webview. If the SyntaxError signal is not
   reliable, the fallback is a one-line change: try the statement form only when the code contains `return` / `;` /
   a leading `const|let|var|function|if|for|while|try`, and report `eval-unavailable` otherwise.
3. **Statement bodies return nothing without `return`.** DevTools shows the last expression's value; we cannot (no `eval`
   completion value). The guide must say "expression, or statements with `return`". Cheap improvement if wanted: if the statement
   form returns `undefined`, nothing more is possible without parsing; accepted.
4. **`click` on an `https:` link.** `element.click()` activates the link. Inside a VS Code webview an `<a href="https://...">`
   click is handled by VS Code (opens externally after its own confirmation) or ignored for untrusted events;
   unverified. If it turns out to open the user's browser unprompted, `click` should refuse `a[href]` with an absolute `http(s)` URL
   unless an `allowExternal` option is set. Decision deferred to the test result; `click` is user-confirmed anyway (epic).
5. **Counter-based refs and a reload.** After a reload the counter restarts at `e1` while an agent may hold `e5` from before;
   `no-snapshot` catches it only until the first new snapshot. If the agent snapshots and then uses an old ref from the
   previous load, the ref may point at a different element. Mitigation available: the host wrapper can prepend the page's reload count to
   its answers or reject refs older than the last `noteReload`; US-029 owns that wrapper. Not built here; stated so it is a conscious gap.
6. **Eval is arbitrary code in the board.** Kept by user decision. It carries the board's own rights only, but the agent can read
   everything the page can (DOM, `localStorage` of the board's origin, its `boardApi` results). It is confirm-gated and Restricted-Mode refused
   by US-029's classifier; `eval` is **not** a read method. A thunk that never returns cannot be cancelled (timeout only abandons it).
7. **Console noise from agent actions.** `eval` / `click` handlers run board code that logs; those entries land in the same buffer
   (intended: the agent reads `console` after acting). The `SyntaxError` of a mistyped eval is suppressed by `ignoreError`; a
   runtime error inside the agent's code is *returned* and also not logged (caught in our closure).
8. **Snapshot is not the accessibility tree.** Name computation is simplified (D7); `aria-describedby`, `aria-owns`, CSS
   `content`, shadow DOM and cross-origin iframes are ignored. Good enough for boards (small hand-written pages); the guide says so.
9. **Cursor-pointer heuristic cost.** `getComputedStyle` on every visible element in a 100k-node page is slow; the 100k visit cap and
   the 300-ref cap bound it, and `selector` narrows it. Revisit only if a real board is slow.
10. **Extension host restart** and the **other US-027 concerns** (sanitised cross-origin script errors, hidden pages, memory) apply unchanged.

## Acceptance criteria

- [x] `snapshot` on a real board page prints the D7 format: roles / names / states / hrefs, refs on interactive elements and
      pointer-cursor click targets only, hidden elements (each D6 rule) absent, passwords not printed, truncation note when over `maxLength`, refs only for printed lines.
- [x] `click` and `type` by ref and by selector change the page as a user's action would (button handler, `input` / `change`, form submit with `submit: true`,
      select by label), with the documented errors (`stale-ref`, `no-snapshot`, `not-found`, `invalid-selector`, `not-visible`, `disabled`, `not-editable`), and typed text is never echoed back.
- [x] `waitFor` resolves for text, selector and `gone`, and fails with `timeout` and a useful message; no timer or observer remains after it settles.
- [x] `eval` handles an expression and statements with `return`, `await`, returns a capped serialised result with type, reports a thrown error with its stack,
      reports `eval-syntax` without adding a board console / error entry, survives a board that redefines `Promise`, `JSON`, `Array.isArray`, `document.querySelector`,
      `console.log`, leaves no token global, and times out cleanly. The integration test proves the inline script is not blocked by the board CSP.
- [x] Every page-side timeout is smaller than its host request timeout (`T + 2000`); a frozen page ends as `no-answer`, not a hang.
- [x] Page-side logic (snapshot, visibility, targets, actions, wait, eval) is unit-tested over the structural fake DOM with no new dependency; the real-DOM adapter is covered by the integration test, hidden-page case included.
- [x] Host wrappers in `src/debug/pageCommands.ts` are typed, validate arguments, normalise errors, and have unit tests; no agent tree node, no `package.json` change, bridge protocol and `BRIDGE_API_VERSION` unchanged.
- [x] `npm run typecheck` (both halves), `npm run lint`, `npm test` pass; no extension-host errors during the integration run.

## Reconciliation with the implemented US-027 (step 0, 2026-11-27)

- Tracker timeout code is `timeout` and the page-side `timeout` code is the same string, so the host could not tell them apart.
  `DebugRequestError` got a third constructor argument `fromPage` (set by `DebugRequestTracker.resolve` for page answers); the host wrapper
  maps `timeout` with `fromPage === false` to `no-answer`, a page `timeout` passes through.
- `LivePage.request(command, args, timeoutMs)` as planned; the host wrappers are free functions over `PageRequester` (`Pick<LivePage, 'request'>`).
- `installDebugPage(env, options?)` takes `{ commands, ignoreError }` as a second parameter (not inside `env`); `ping` and `unknown-command` unchanged;
  a command is looked up with `hasOwnProperty` (no `toString` / `constructor`), sync handlers answer synchronously, async ones when they settle.
- `formatArgs` needed no limits override beyond a per-call `FormatLimits` (`maxText` unbounded then clamped to 8000 by the eval module, `maxNestedString` 8000);
  `debugSerialize.ts` now captures `JSON.stringify` and `Array.isArray` at module load, so a board replacing them cannot change what the agent reads.
- `PageCommandError` lives in `src/debug/pageCommandProtocol.ts` (shared, pure) instead of `pageDom.ts`: the host wrapper and the page both throw it.
- Added modules not in D1: `pageNaming.ts` (role / name / state / ref rule, shared by snapshot and actions) and `pageIntrinsics.ts` (captured `Promise`,
  `Promise.prototype.then`, `Array.isArray`; `nextTask`). The snapshot builder does not use the plan's `PageEnv.getStyle`-only form for the root: `documentBody()` and `title()` were added.
- `createPageCommands(env)` returns `{ handlers, ignoreError, dispose }` (dispose cancels pending waits) rather than the bare handler map.
- Every page build carries a unique `board-load` meta (US-027 Notes), so the post-reload checks use a plain `host.reload()`.
- Review decision applied: `click` refuses an `<a href>` (or a target inside one) that leaves the page (`external-link`; any scheme, `//`, `/`-rooted or `..` path); added to the error codes.

## Notes (implementation, 2026-11-27)

Verified in a real VS Code 1.101 webview (integration test `src/test/debug/pageCommands.integration.test.ts`, fixture `test-fixtures/boards/page-commands/`):

- **Inline script injection works under the board CSP** and runs synchronously: the thunk is delivered before `appendChild` returns, `delete window[name]`
  right after is enough (`Object.keys` / `getOwnPropertyNames` of `window` show no `__pb*`), and no `securitypolicyviolation` entry appears. VS Code adds no extra policy that blocks it.
- **SyntaxError signal is reliable**: a parse failure reaches the window `error` event synchronously with a message (`Uncaught SyntaxError: ...`) inside the injection window;
  `eval-syntax` is reported for `foo(` and `var = ;` and the board buffer gets **no** console / error entry (`page.read({ sinceSeq })` is empty). The keyword fallback was not needed.
- **Expression form first, statements second** works: `1+1`, `document.title`; `const a = 20; const b = 22; return a + b`; `await sleep(50); return "waited"`.
- **Replaced globals**: a board that replaces `Promise` (subclass), `JSON.stringify`, `Array.isArray` and `document.querySelector` does not affect the commands; counters in the fixture
  show zero calls to the replaced versions from the page-command code (counted by direct caller `bootstrap.js` plus a page-command function name in the stack).
- **Hidden page** (a second tab in the same column, `retainContextWhenHidden`): layout is retained (body rect 1152 x 603, `innerText` 223 chars), so the
  `(page not laid out, size check skipped)` header did **not** appear; `snapshot`, `click`, `waitFor` and `eval` all answered; `waitFor` for text that appears after 300 ms resolved in 304-312 ms
  (no visible timer throttling in a hidden webview of the same window). The 0x0-body path is therefore only covered by unit tests.
- **VS Code sets `title` to the href on every `<a>`** in a webview, so naming prefers content over `title` (fixed after the first real run: links were named `#section`). VS Code also gives `body` `role="document"`; the body wrapper is never printed.
- **Text of a `visibility:hidden` element** is excluded (text takes its parent's computed visibility); found by the real run.
- **`external-link`**: a click on `<a href="https://example.invalid/">` answers `external-link` and dispatches nothing (nothing opens); an in-page `#section` link clicks fine and `location.href` is unchanged.
  The planned "observe what an https click does" check is moot because of the review decision.
- A syntax-error eval, an `eval-error` and a never-resolving promise with `timeoutMs: 500` answer `eval-syntax`, `eval-error` (with the TypeError stack), `timeout` (page stays usable).
- Stack frames of eval errors point at `<anonymous>` / the inline script; a board console entry is not produced for errors caught by the runner.
- Results: `npm run typecheck`, `npm run lint` clean; `npm test`: main launch 1022 passing, 0 failing (plus 31 and 4 in the two workspace launches).
- Not asserted automatically: "no extension-host errors in the output channel during the integration run" (same as US-027).
