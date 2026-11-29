---
id: US-071
kind: task
title: "Agent page actions: the main set (pressKey, select, check, click options, waitFor state)"
status: done
priority: medium
created: 2026-11-30
updated: 2026-11-30
completed: 2026-11-30
tags: [agent, pages, boards]
---

# US-071: Agent page actions: the main set (pressKey, select, check, click options, waitFor state)

Standalone task (no epic). The scope was fixed by the user; do not widen it (see Out of scope).

## Goal

An agent that drives a live board page through `boards.pages["pN"]` can test the board's functionality with the
**main** Persephone browser-automation actions, under Persephone's names and signatures (a subset), so agent habits
carry over between Persephone and this extension:

1. `click(locator, options?)` gains `button`, `clickCount`, `modifiers` (`click(target: string)` keeps working unchanged).
2. `type` stays as it is (differences from Persephone recorded below).
3. NEW `pressKey(key, options?: { target? })`.
4. NEW `select(locator, values)`.
5. NEW `check(locator)` / `uncheck(locator)`.
6. `waitFor` gains `state: 'attached'|'detached'|'visible'|'hidden'`, plus Persephone's `timeout` and `textGone` spellings.
7. Locators: a string (ref or CSS) as today, plus Persephone's `{ ref }` object.
8. `$help`, member summaries, signatures and the agent guides document every new member.

Everything runs as synthetic DOM events inside the board webview (`isTrusted === false`); what that cannot match is recorded below.

## Out of scope (user decision)

hover, drag, setInputFiles, network logs, role/name/text/label locator objects (and the `text=` / `role=` string engines), `clear`,
`focus`, `keyDown`/`keyUp`, `fillForm`, `time` waits, `waitForFunction`, screenshots.

**Dependency boundary with US-072** (in-window screenshots): US-072 adds `screenshot` to the same `pages["pN"]` node. To avoid
collisions this task adds its members as one block next to `click`/`type` in `PAGE_MEMBERS` / `PageNode` / `PagesPort`
(US-072 adds its member near `frame`/after `reload`), puts all new page-side code in **new modules** (`pageKeyboard.ts`,
`pageForms.ts`; `pageActions.ts` only gets the click extension and a helper extraction), and edits `HELP` only on the lines of the members
it changes. Whoever lands second rebases the `HELP` / `PAGE_MEMBERS` hunks; the two tasks share no logic.

## Background (verified against the source)

### How a page action travels today

- Agent: `boards.pages["pN"].click(...)` in `src/agent/nodes/pagesNode.ts` (`createPageNode`). Arguments are validated with
  `src/agent/argChecks.ts` (`requireString`, `optionalOptions`, `requireOptions(bag, allowedKeys, example)` which refuses unknown
  keys, `optionalEnum`, `optionalInteger`, `optionalBoolean`), then forwarded through the `PagesPort` interface (same file).
- Host: `src/agent/vscode/pagesPort.ts` (`createVsCodePagesPort`) maps each port method to a function in `src/debug/pageCommands.ts`
  (`clickInPage`, `typeInPage`, `waitForInPage`, ...), which re-parses with the shared parsers in `src/debug/pageCommandProtocol.ts`
  (`parseTargetArgs`, `parseTypeArgs`, `parseWaitForArgs`) and calls `LivePage.request(command, args, timeoutMs)` over the debug
  channel (click/type 10 000 ms, waitFor `timeoutMs + HOST_TIMEOUT_MARGIN_MS`; see `src/test/debug/pageCommands.test.ts`).
- Page: `src/webview/pageCommands.ts` `createPageCommands(env)` owns the handler map `{ snapshot, click, type, waitFor, eval }` and the
  `RefTable`; each handler parses with the same protocol parsers and calls `pageActions.ts` (`clickTarget`, `typeInto`), `pageWait.ts`
  (`startWait`), `pageSnapshot.ts`, `pageEval.ts`. A thrown `PageCommandError(code, message)` becomes the error answer.
- All DOM access goes through the structural `PageEnv` (`src/webview/pageDom.ts`), implemented for real by `pageDomEnv.ts` (captures
  prototypes at bootstrap) and by `FakeEnv` in `src/test/webview/fakeDom.ts` for unit tests. `PAGE_COMMANDS` in the protocol file is an
  informational list (no other reference in `src/`); the handler map is the real registry.

### What a target string accepts today (verified)

`resolveTarget` (`src/webview/pageTargets.ts`): a string matching `REF_PATTERN = /^e[1-9]\d{0,5}$/` (`pageCommandProtocol.ts`) is a ref
from the last snapshot (errors `no-snapshot`, `stale-ref`); **anything else is a CSS selector**, run with `document.querySelector`
first and the board chrome roots (toolbar/footer shadow roots, `env.chromeRoots()`) second. The **first** match is used and `matches`
(the count) is reported so ambiguity is visible. Errors: `invalid-selector`, `not-found`. Max 1000 chars (`MAX_SELECTOR_CHARS`). There are no
`text=`/`role=` engines, no chains, no `nth`. `requireActionable` (`pageActions.ts`) demands: connected (`stale-ref`), `isVisible`
(`not-visible`), not disabled (`disabled`).

### Today's actions (verified, `pageActions.ts`)

- `clickTarget`: external-link guard (an `<a href>` that leaves the board gives `external-link`), `scrollIntoView`, `focus`, dispatch
  `mousedown`, `mouseup`, then `HTMLElement.click()` (`env.nativeClick`) so activation behaviour (checkbox toggle, label forwarding, form
  submit) runs; waits one macrotask (`nextTask`).
- `typeInto`: input/textarea (native value setter, `input` with `insertText`, `change`), select (value, then label; `input` + `change`),
  contenteditable (`textContent`, `input`). `submit` dispatches `keydown`/`keypress`/`keyup` `Enter` and `requestSubmit`s the form when
  keydown was not prevented. Result `{ ok, target, matches?, valueLength }` (text never echoed).
- `env.dispatch(node, type, init)` (`pageDomEnv.ts`) builds a `MouseEvent` for `mousedown|mouseup|click` (`button: 0` fixed), a
  `KeyboardEvent` (`key` and `code` both set to `init.key`; no modifiers, no `keyCode`), an `InputEvent` for `input`, else a plain `Event`.
  `EventInit` (`pageDom.ts`) has only `key`, `inputType`, `data`.

### Persephone reference (verified in `C:\projects\persephone\src\renderer`)

- Names/signatures: `scripting/ai-vision/browser-automation-members.ts`; types `api/types/browser-editor.d.ts`
  (`IBrowserElementLocator = string | { ref: string } | IBrowserLocatorObject`; `IBrowserClickOptions` has `button`, `clickCount`,
  `modifiers`, `position`, `force`, `hoverFirst`, `checkClick`, `synthetic`, `nth`, `timeout`, `nativeMenu`, `tabId`).
- Persephone's **default is trusted CDP input**; `synthetic: true` opts into the "legacy DOM path" (`automation/mouse.ts`, `input.ts`,
  `synthetic.ts`). What that means for each action:
  - **click** synthetic (`mouse.ts` `clickElement`): only `el.click()`; `button`/`clickCount`/`modifiers` apply to the trusted path only.
    Our extended click therefore mirrors Persephone's *trusted* semantics (right button gives `contextmenu`, count 2 a double click,
    modifier flags) as far as DOM events allow. `nativeMenu` is the browser-guest menu opt-in: n/a (a synthetic `contextmenu` never opens a
    native menu, which equals Persephone's default "suppress the menu").
  - **pressKey** synthetic (`input.ts` `dispatchSyntheticKey`): splits on `+`, the last part is the key, prefixes mapped `Ctrl` to `Control`
    and `Cmd|Command` to `Meta`, non-modifier prefixes **silently dropped**; looks up `KEY_DEFINITIONS` (Escape, F1-F12, Backspace, Tab,
    Enter, `" "`/`Space`, Delete, Insert, Home, End, PageUp, PageDown, Arrow*, Shift/Control/Alt/Meta, a-z, A-Z, 0-9, and `; = , - . / \` [ \ ] '`);
    an **unknown key is not refused** (key code 0, empty `code`); dispatches `keydown`, `keypress`, `keyup` on
    `document.activeElement || body` with `ctrlKey/shiftKey/altKey/metaKey`, `keyCode`, `which`; **no modifier key events and no default
    actions**. The trusted path (default) emits modifier keyDown/keyUp around the main key and gets real default actions from Chromium.
  - **type** (`forms.ts`, `synthetic.ts`): trusted default uses `Input.insertText` after selecting the content; options `slowly`, `submit`,
    `synthetic`, `nth`, `timeout`, `force`; always *replaces* (a separate `clear` member); editable = text-like inputs (`text search email url
    tel password number`), `textarea`, contenteditable, plus native `date time datetime-local month week color range` via validated value
    assignment + `input`/`change`; `file` input refused.
  - **select** (`forms.ts` `selectOption`): `<select>` only ("Expected a <select> element."), values matched **by option `value` only**
    (`No option with value "x".`), `[]` refused, several values need `multiple`, sets `option.selected = requested.has(value)` on every
    option, dispatches `Event('input')` then `Event('change')` (bubbling), visible + enabled + stable checks but no hit test. Returns `void`.
  - **check/uncheck** (`mouse.ts` `checkState`): **only `<input type=checkbox|radio>`** ("check and uncheck require a checkbox or radio
    input."; a radio cannot be unchecked); clicks only when `checked !== desired`; if the input is not visible / receives no pointer events
    it clicks the **associated visible label** (`labels[0]` or `closest('label')`); then verifies `checked === desired` ("click did not
    change the checked state"). **`role=checkbox|switch` + `aria-checked` is NOT supported by check/uncheck** (only the read-only
    `isChecked` understands `aria-checked`), so it is out of scope here too.
  - **waitFor** (`AutomationSurface.waitFor`, `queries.ts` `waitFor`): `{ selector?, state?, text?, textGone?, time?, timeout? }`,
    **exactly one** of selector/text/textGone/time, `state` only with `selector`; `state` default `attached`; `visible` = first match
    visible, `hidden` = no match or first match not visible; `timeout` in **ms**, default 10 000, polling 100 ms; throws on timeout, returns `void`.

### Safety classification (verified)

`src/agent/callClassifier.ts`: a method member is a read only when `member.readOnly === true`, otherwise `{ kind: 'method', caution }`;
`src/agent/callResolve.ts:43` refuses `kind !== 'read'` when `!deps.isTrusted()` (Restricted Mode). Today `click`, `type`, `eval`, `reload`
are non-read members **with a `caution`** (tests in `src/test/agent/pagesNode.test.ts`: "the readOnly set is exactly console, snapshot,
waitFor; every other method has a caution", and a classification test over `click/type/eval/reload`).

**Decision:** `pressKey`, `select`, `check`, `uncheck` and the extended `click` are non-read (no `readOnly`), each with a `caution`,
refused in Restricted Mode, run without per-call confirmation (US-068), exactly like `click`/`type`. `waitFor` stays `readOnly: true`
(`state`/`textGone`/`timeout` are pure reads). The three assertions in `pagesNode.test.ts` (readOnly set, caution set, classification
list) must be updated to the new member names.

`src/agent/boardCallFilter.ts`: `BLOCKED_BOARDS_MEMBERS = ['pages', 'create', 'associate', 'dissociate']` blocks the whole `pages` branch
of `boards` for a board's `persephone.call()` and `createBoardRoot` hides it from the tree. The new members live under
`pages["pN"]`, so they are blocked from boards **with no code change**; add one assertion to the existing filter test (find it with
`grep -rn BLOCKED_BOARDS_MEMBERS src/test`) that `boards.pages["p1"].pressKey`, `.select`, `.check` are blocked.

## Design

### Locators (item 7)

Accepted by every action (`click`, `type`, `pressKey` `target`, `select`, `check`, `uncheck`): a `string` (ref or CSS, unchanged) or
`{ ref: "e12" }`. `waitFor` keeps its `selector` string. Normalised **on the agent side** in a new `src/agent/locatorArg.ts`
(`requireLocator(value, name, example): string`): a non-empty string passes through; an object with exactly the key `ref` whose value
matches `REF_PATTERN` becomes that string; any other object is refused with a message that role/name/text/label locators are not supported
here (use a ref from `snapshot()` or a CSS selector); a string starting with `text=`, `role=`, `label=`, `placeholder=`, `testid=`,
`title=`, `alt=` or `ref=` is refused with the same hint (today it would surface as `invalid-selector`). The page side and the protocol stay
string-only, so the wire format does not change.

### click options (item 1)

`click(locator, options?: { button?: 'left'|'right'|'middle'; clickCount?: number; modifiers?: ('Alt'|'Control'|'Meta'|'Shift')[]; force?: boolean })`.
`clickCount` is an integer 1..3 (Persephone: any positive integer; 3 is the last count with a distinct `detail`). `force` skips only the
`not-visible` and `disabled` checks (the connected check and the external-link guard always apply). Persephone's `nth`, `timeout`,
`position`, `hoverFirst`, `checkClick`, `synthetic`, `nativeMenu`, `tabId` are refused by `requireOptions` with the allowed list.

Event sequence (all `bubbles`, `cancelable`, `view`, with `ctrlKey/shiftKey/altKey/metaKey` from `modifiers`, `button`, `buttons`,
`detail` = the click number):

| button | sequence |
|---|---|
| left, count 1, no modifiers (default) | `mousedown`, `mouseup`, `click`: today's path (`focus`, `nativeClick()`), untouched |
| left, count N (2, 3) | N times (`mousedown`, `mouseup`, `click`) with `detail` 1..N, then `dblclick` (`detail` N) when N >= 2 |
| left with modifiers | as above, but each `click` is a dispatched `MouseEvent('click', { ctrlKey, ... })` instead of `el.click()` (which cannot carry modifiers); per the DOM spec an untrusted `click` MouseEvent still runs activation behaviour (checkbox toggle, label, form submit): **verify in the test instance on a checkbox, a label and a submit button** |
| right | `mousedown` (`button: 2`, `buttons: 2`), `mouseup`, `contextmenu` (`button: 2`); no `click`. Real Chromium order (and a possible `auxclick`) to be confirmed by recording real events in the test instance |
| middle | `mousedown` (`button: 1`, `buttons: 4`), `mouseup`, `auxclick` (`button: 1`); no `click` |

`EventInit` gains `button`, `buttons`, `detail`, `ctrlKey`, `shiftKey`, `altKey`, `metaKey`, `code`, `keyCode`, `location`; `dispatch` in
`pageDomEnv.ts` builds `contextmenu`/`auxclick`/`dblclick` as `MouseEvent` and sets `keyCode`/`which`/`code` on `KeyboardEvent`
(Chromium accepts `keyCode` in `KeyboardEventInit`). `FakeEnv.dispatch` already records `init`. The existing keydown `code: init.key`
(code equal to key) is corrected by the key table. `click(target: string)` without options takes exactly today's code path; the existing
`pageActions.test.ts` expectations (`['mousedown','mouseup','native-click']`) pass untouched.

### pressKey (item 3)

`pressKey(key: string, options?: { target?: Locator })`. Persephone's other options (`tabId`, `nth`, `timeout`, `synthetic`, `focus`) are
refused. Difference to record: Persephone's `target` default **clicks** the target first (`focus: 'click'`); ours only **focuses** it (the
equivalent of `focus: 'focus'`), so a `pressKey` never triggers a click handler as a side effect.

**Key parsing** (new pure module `src/debug/pageKeyTable.ts`, imported by the host parser and the page so both refuse the same keys):
split on `+` handling a trailing `+` (`"Control++"` is Control plus the plus key, `"+"` alone is the plus key; Persephone's `split("+")`
fails on both); prefixes aliased `Ctrl` to `Control`, `Cmd|Command` to `Meta` (Persephone's aliases); a prefix that is not
Shift/Control/Alt/Meta is **refused** (Persephone drops it silently, so `"Controll+A"` there presses a plain A). The table is Persephone's
`KEY_DEFINITIONS` (listed above) with `key`, `code`, `keyCode`, `printable`, `location` per entry; no extra aliases (Persephone has none).
Unknown key gives `invalid-params`: `unknown key "Entr"; named keys: Enter, Tab, Escape, Backspace, Delete, Space, Arrow*, Home, End, PageUp,
PageDown, F1-F12, or one character a-z, 0-9 or punctuation`. `"A"` or `Shift+a` gives `key: 'A'` with `shiftKey: true` (as Persephone's
`eventParams`). A character outside the table (for example an accented letter) is refused, not guessed (use `type`).

**Dispatch** (new `src/webview/pageKeyboard.ts`, `pressKeyOn(args, table, env)`):
1. Receiver: with `target`, `resolveTarget` + `requireActionable` (so `not-visible`/`disabled`/`stale-ref` behave like click) +
   `scrollIntoView` + `focus`; without, a new `env.activeElement()` (`body` when none). The events go to that node.
2. For each modifier in order a `keydown` (flags accumulated so far); then the main `keydown`; `keypress` **only** for printable keys and
   Enter with no Control/Meta/Alt held (what Chromium fires; Persephone's synthetic always fires it); main `keyup`; modifier `keyup`s in
   reverse.
3. If the main `keydown` was **not** default-prevented, run the default-action emulation below (`keyup` is dispatched either way).
4. `await nextTask(env)`; result `{ ok: true, key, target: <describeTarget of the receiver>, focused?: <description after Tab, or null> }`
   (page text, so it travels under `markPageContent` like click's `target`).

**Default actions emulated** (the user asked for a small set; each row says why):

| key (no Control/Meta/Alt) | receiver | emulation | why |
|---|---|---|---|
| `Enter` | text-like `<input>` (not textarea) inside a form | `env.requestSubmit(form)` | same as `type({ submit })` today; runs validation and the `submit` event |
| `Enter` | `<input>` without a form | nothing | real browser does nothing |
| `Enter` | `<textarea>`, contenteditable | nothing (no newline insertion: pressKey does not edit text) | editing is `type`'s job |
| `Enter` | `<button>`, `<input type=button\|submit\|reset>`, `<summary>`, `<a href>` | `nativeClick` (an `<a>` with an external href is refused with `external-link`, as in click) | keyboard activation is the most common keyboard test; reuses the click code |
| `Space` | `<button>`, `<input type=button\|submit\|reset\|checkbox\|radio>` | `nativeClick` after `keyup` when keyup was not prevented | what browsers do (activation on keyup for Space) |
| `Tab`, `Shift+Tab` | any | move focus to the next/previous tabbable element | synthetic keys never move focus; tab order is what a keyboard test checks |
| Escape, arrows, Home/End/PageUp/PageDown, Backspace, Delete, printable characters, F-keys | any | **events only** | text editing and caret movement need a selection model we do not have; a `<select>` ArrowUp/Down changes the value in Chromium but depends on popup state and platform, so use `select()`; radio-group arrows and `<dialog>` Escape are likewise not emulated; Ctrl+A/C/V touch neither the selection nor the clipboard (Persephone uses the real OS clipboard) |

**Tab order** (`pageKeyboard.ts`, pure over `PageEnv`; the candidate list reuses `env.queryAll` with
`a[href], area[href], button, input, select, textarea, summary, [tabindex], [contenteditable]` over the document and the chrome roots, so
the only new real-DOM member is `activeElement()`): keep elements that are `isVisible`, not `isDisabled`, not `input[type=hidden]`, not
inert, with `tabindex` absent or `>= 0` (`-1` skipped; contenteditable counts); radios: one stop per `name` group within the same form (the
checked one, else the first); order = positive `tabindex` ascending, then `tabindex=0`/native elements in document order. Next/previous
relative to the receiver (when it is not tabbable: the first/last by position); **wrap-around** at the ends (real Tab would leave the page
for VS Code's UI; wrapping keeps the test inside the board, recorded as a difference). Then `env.focus(next)`. No tabbable element: `focused: null`.

### select (item 4)

`select(locator, values: string | string[])`; no options (Persephone's `nth`, `timeout`, `force` are refused). Page side
(`src/webview/pageForms.ts`, `selectOptions`):
- `resolveTarget` + `requireActionable`; a non-`<select>` gives `not-selectable` (new code).
- Each value is matched like `type` does today (`selectIndex` in `pageActions.ts`, **moved** to `pageForms.ts` and shared): option `value`
  first, then the collapsed option label/text. A superset of Persephone's value-only match. A miss fails with the existing message that
  lists up to 20 options (`invalid-params`; nothing is changed). A matched **disabled** option, or one inside a disabled `<optgroup>`, is
  refused (`disabled`; Persephone selects it programmatically, we refuse because a user could not: recorded as a difference).
- Several values need `multiple` (as Persephone: "Cannot select multiple values on a single-select element."); `[]` refused; duplicates collapse.
- Apply: single select with the existing `env.setSelectedIndex`; multiple with new `env.setSelectedOptions(node, indices)` (every
  option's `selected`, via the native `HTMLOptionElement.prototype.selected` setter captured in `pageDomEnv.ts`). Then `focus`, `input`, `change`.
- Result `{ ok: true, target, matches?, selected: string[] }` (option values, capped at 20), an addition over Persephone's `void`; under
  `markPageContent`. `type` on a `<select>` keeps working (it calls the shared helper).

### check / uncheck (item 5)

`check(locator)` / `uncheck(locator)`; no options. `pageForms.ts` `setChecked(args, desired, table, env)`:
- `resolveTarget`; not an `<input type=checkbox|radio>` gives `not-checkable` (new code) with the hint "only native checkbox and radio inputs;
  for a custom control use click and read its state in snapshot". `role=checkbox|switch` is not supported because Persephone's
  `check`/`uncheck` do not support it either (verified); `snapshot` already prints `checked` for `aria-checked="true"`.
- Radio + `uncheck`: `invalid-params` "A radio button cannot be unchecked."
- Already in the requested state: no event, result `changed: false`.
- Otherwise click it through the shared click routine (`pageActions.ts` exports `performClick(node, env, options)`). If the input fails
  `requireActionable` for **not-visible only** (a custom-styled checkbox hidden behind its label), fall back to the associated label:
  `node.labels[0]` or the nearest `<label>` ancestor (walk `parentNode`, like `enclosingAnchor`), which must itself be visible; the label
  click forwards activation natively. No visible label: the original `not-visible`. Disabled: `disabled`.
- `await nextTask`, then verify `node.checked === desired`, else `state-unchanged` (new code): "click did not change the checked state (a
  handler cancelled it?)" (Persephone's condition).
- Result `{ ok: true, target, matches?, checked: boolean, changed: boolean }`.

### waitFor state (item 6)

Persephone `{ selector?, state?, text?, textGone?, time?, timeout? }` versus ours `{ text?, selector?, gone?, timeoutMs? }`. Proposal that
breaks no existing caller:

| Persephone | accepted as | rule |
|---|---|---|
| `state` | new `state` | requires `selector`; `state` together with `gone` is an error ("use state: 'hidden' or 'detached' instead of gone") |
| `textGone: "x"` | `text: "x", gone: true` | `textGone` together with `text` is an error (Persephone: exactly one mode) |
| `timeout` | alias of `timeoutMs` | same unit (ms); both given and different is an error; equal values are fine |
| `time` | not supported | out of scope; refused with "not supported; wait on a condition" |

Semantics with an explicit `state`: `attached` = `queryAll(selector).length > 0` (document + chrome roots), `detached` = none, `visible`
= at least one visible match, `hidden` = no visible match (includes detached; Persephone: first match not visible or absent). **Without
`state` the behaviour is exactly today's** (`selector` means "has a visible match"; `gone` inverts the whole condition), which equals
`state: 'visible'` and, with `gone`, `'hidden'`. The default differs from Persephone's `attached`; changing it would break existing callers
and guides, so it is documented in `$help` and the guide. `text` combined with `selector` (and `state`) stays allowed (a superset of
Persephone's exactly-one rule). Default timeout stays 5000 ms (Persephone 10 000), max 30 000. Results stay `{ ok, elapsedMs }` /
`{ ok: false, timedOut: true, message }` (Persephone throws). Page side: `pageWait.ts` `probe()` gets the state branch,
`ParsedWaitForArgs` gets `state?`, the timeout message names the state.

### type (item 2): kept as is; differences recorded

Ours: `type(target, text, { submit?, clear? })`, `clear` defaults to true; text-like inputs, textarea, select, contenteditable; result
`{ ok, target, matches?, valueLength }`. Persephone: `type(locator, text, { slowly?, submit?, synthetic?, nth?, timeout?, force? })`,
always replaces, validated native `date/time/color/range` assignment, `file` refused, returns `void`. Differences for the guide: no
`slowly` (no per-key stream); `clear: false` appends (Persephone has no such option); select is typeable here; `date`, `time`,
`datetime-local`, `month`, `week`, `color`, `range` inputs go through the plain value path **without validation** (the browser silently
sanitises an invalid value; `valueLength` shows it); a file input gives `not-editable`. Code changes: `{ ref }` accepted for the target, and
`submit` reuses the Enter sequence of the new key module so `type` and `pressKey` behave identically (same events, `keyCode` 13, same
`requestSubmit` rule); observable results and the existing "submit" test do not change.

### What cannot match Persephone's trusted input (`isTrusted === false`); record in the guide

- Every event has `isTrusted: false`: boards that check it ignore these events; browser features that need user activation (clipboard
  write, `window.open`, fullscreen, pickers, media play) may be refused.
- No real pointer: no `:hover`/`:active`, no `mousemove`/`mouseover`, no hit test (a click goes to the element even if another element
  covers it; Persephone's trusted click fails with "does not receive pointer events"), no `position`, no native context menu (equal to
  Persephone's default).
- No key default actions beyond the table: no text insertion/deletion, caret or selection movement, scrolling (Space/PageDown/arrows),
  clipboard, OS/VS Code shortcuts, or focus leaving the page. Persephone's trusted `pressKey`/`type` get all of these from Chromium.
- `keypress` only where Chromium fires it; `keyCode`/`which` come from the table; `isComposing`, `repeat` and `location` (except modifiers)
  are defaults.
- Focus: `el.focus()` fires `focus`/`focusin` only while the webview document has focus; in a background tab or hidden view the active
  element changes but the events may not fire (the same limitation click has today). Verify in the hidden-page case; keep the existing hidden-page note.
- Modified clicks do not get the browser's modified-click defaults (Ctrl+click opens a link in a tab, Shift+click range-selects); a link
  leaving the board is refused by the external-link guard anyway.

## Implementation plan

Paths relative to the repo root. Suggested split for `sonnet-dev`: protocol + webview first (pure, unit-testable), then host/agent
wiring, then docs.

### 1. Shared protocol and key table
- [x] `src/debug/pageKeyTable.ts` (new, pure): `KEY_TABLE` (Persephone's `KEY_DEFINITIONS`: `key`, `code`, `keyCode`, `printable`, `location` for modifiers) and `parseKeyChord(text)` returning `{ modifiers, main }` or throwing `PageCommandError('invalid-params', ...)` with the messages above.
- [x] `src/debug/pageCommandProtocol.ts`: add `pressKey`, `select`, `check`, `uncheck` to `PAGE_COMMANDS`; new codes `not-checkable`, `not-selectable`, `state-unchanged` in `PAGE_ERROR_CODES`; arg/result types and parsers `parseClickArgs` (extends `parseTargetArgs`: `button`, `clickCount` 1..3, `modifiers`, `force`), `parsePressKeyArgs`, `parseSelectArgs` (string or non-empty string array, max 50 values), `parseCheckArgs`; `parseWaitForArgs` learns `state`, `textGone`, `timeout` (keeps `timeoutMs`) per the table.
- [x] `src/test/debug/pageCommandProtocol.test.ts`: parser tests (defaults, rejections, `state` + `gone`, `textGone` + `text`, `timeout` vs `timeoutMs`, chords `Control++`, `Ctrl+Shift+a`, `Controll+A` refused, `Entr` refused).

### 2. Page side (webview)
- [x] `src/webview/pageDom.ts`: extend `EventInit`; add `PageEnv.activeElement(): PageNode | null` and `PageEnv.setSelectedOptions(node, indices)`.
- [x] `src/webview/pageDomEnv.ts`: `dispatch` builds `contextmenu`/`auxclick`/`dblclick` as `MouseEvent` with the init fields and sets `keyCode`/`which`/`code`/`location`/modifier flags on `KeyboardEvent`; `activeElement` (captured `Document.prototype` getter); `setSelectedOptions` (captured `HTMLOptionElement.prototype.selected` setter). Proved by the integration test, not by unit tests.
- [x] `src/test/webview/fakeDom.ts`: implement the new members (`activeElement` settable, `setSelectedOptions`); a hook so a test can make `nativeClick` not change `checked`.
- [x] `src/webview/pageActions.ts`: extract `performClick(node, env, options)` from `clickTarget` (guard, scroll, focus, sequence table); `clickTarget` keeps the plain path without options; `typeInto` uses the shared Enter sequence and the shared select helper; export `requireActionable` and `enclosingAnchor`. Do not rename existing exports (tests and US-072 import them).
- [x] `src/webview/pageKeyboard.ts` (new): `pressKeyOn`, default-action emulation, tab order and focus move.
- [x] `src/webview/pageForms.ts` (new): `selectIndex` (moved), `selectOptions`, `setChecked`.
- [x] `src/webview/pageWait.ts`: `state` branch in `probe`/`describe`; default unchanged.
- [x] `src/webview/pageCommands.ts`: register `pressKey`, `select`, `check`, `uncheck`; `click` handler uses `parseClickArgs`.

### 3. Host and agent
- [x] `src/debug/pageCommands.ts`: `clickInPage(page, target, options?)`, `pressKeyInPage`, `selectInPage`, `checkInPage(page, target, desired)` (timeout `DEFAULT_REQUEST_TIMEOUT_MS`); `waitForInPage` passes `state`.
- [x] `src/agent/vscode/pagesPort.ts`: map the new port methods.
- [x] `src/agent/locatorArg.ts` (new): `requireLocator`; unit-tested.
- [x] `src/agent/nodes/pagesNode.ts`: `PagesPort` (`click` gets `options`; new `pressKey`, `select`, `check`, `uncheck`; `waitFor` args get `state`), `createUnavailablePagesPort`, `PAGE_MEMBERS` (new members with `signature`, `summary`, `caution`; `waitFor` signature/summary updated, still `readOnly: true`), `PageNode`, implementations (`argChecks`, `resolve(id)`, `markPageContent(record, withNote(record, ...))`, `failure(error)`, `RECOVERY` hints for the new codes if useful), `HELP` lines, the node `summary` and file header comment ("click, type" lists), `waitFor` accepting both spellings per the table.
- [x] `src/agent/nodes/boardsNode.ts` (~l.156, 168, 386): list the new actions in the `boards` help, the page member summary and the "run without a prompt, refused in Restricted Mode" sentence.
- [x] `src/agent/guides/guidePages.ts`: the debug-loop section (~l.205-221: refs, click/type, the synthetic-events rule, the no-prompt/Restricted list), the `call` examples (~l.111-112) with a `pressKey`/`select`/`check` example, and a short "Driving a page" subsection: locators (`ref` | `{ ref }` | CSS; no role/text engines), the action table with Persephone signatures, `waitFor` states and the default-`visible` note, key chords, the difference list (type, pressKey defaults, select by label, check native inputs only) and the `isTrusted === false` list. Leave the `screen` node lines (~l.31, 338-354) alone.
- [x] `doc/persephone-subset.md` and `doc/roadmap.md` (the "Board DOM/console/input" row and EPIC-006 text list click/type/eval): add the new members and the note that they subset Persephone's browser automation.

### 4. Tests (existing style: mocha `suite`/`test` + `assert`, fakes, no VS Code)
- [x] `src/test/webview/pageActions.test.ts`: right gives `contextmenu` (`button: 2`) and no `click`; middle gives `auxclick`; `clickCount: 2` gives two sequences + `dblclick` `detail: 2`; modifiers on every event; `force` skips `not-visible`/`disabled`; external link still refused with options; default path unchanged.
- [x] `src/test/webview/pageKeyboard.test.ts` (new): chord sequences (modifier down/up around the key; `keypress` only for printable/Enter; `Ctrl+A` no keypress), prevented keydown gives no default action, Enter submit rules (form / no form / textarea), Enter/Space activation of button, link (external refused) and checkbox, Tab/Shift+Tab order (positive tabindex first, `-1`, disabled, hidden, radio group, wrap-around, empty page), `target` focusing, receiver = active element or `body`, unknown key refused before any event.
- [x] `src/test/webview/pageForms.test.ts` (new): select by value, by label, multiple, `multiple` required, miss lists options, disabled option, non-select `not-selectable`, `input` then `change`; check/uncheck (changes, no-op with no events, radio uncheck refused, `not-checkable`, hidden input + visible label fallback, `state-unchanged`).
- [x] `src/test/webview/pageWait.test.ts`: `state` attached/detached/visible/hidden (immediate and on mutation), default unchanged, timeout message.
- [x] `src/test/webview/pageCommands.test.ts`: handler list becomes `['check','click','eval','pressKey','select','snapshot','type','uncheck','waitFor']`; `invalid-params` for each new handler.
- [x] `src/test/debug/pageCommands.test.ts` (host wrappers over a fake page: forwarded arguments, timeouts, coded errors) and `src/test/agent/pagesNode.test.ts` (extend `FakePagesPort`): validation messages, `{ ref }` accepted and other objects refused with the hint, `waitFor` spellings and conflicts, untrusted envelope on the new results, hidden-page note, **updated readOnly set (still console, snapshot, waitFor), caution list, classification list (`pressKey`, `select`, `check`, `uncheck` are `'method'`)**, Restricted-Mode refusal through `createCallAdapter({ isTrusted: () => false })` for each new member.
- [x] Board-call filter test: `boards.pages["p1"].pressKey` etc. blocked for a board.
- [x] `src/test/debug/pageCommands.integration.test.ts` (real DOM in VS Code 1.106.3): one case per new action on a small fixture (right click gives contextmenu, dblclick, Tab moves `document.activeElement`, Enter in a form input fires `submit`, select multiple, hidden checkbox with a label, waitFor `detached`). Run `npm run typecheck`, `npm run lint`, `npm test`.
- [x] Manual check in the isolated test instance (CDP): record the real event order for right/middle/double/modified click in a fixture board and correct the sequence table if it differs; confirm activation behaviour for dispatched modifier clicks; confirm focus events for Tab in a visible and a hidden page.

## Concerns / Open questions

1. **Default actions beyond Enter-in-input and Tab.** The brief names those; the plan also emulates Enter on button/link/summary and Space on button/checkbox/radio (activation), reusing the click code. Slightly past the stated list; recommendation: keep, or drop the two table rows for the minimal set.
2. **Arrow keys in a `<select>`**: decided **not** emulated (popup-state and platform dependent; `select()` exists). Same for radio groups and `<dialog>` Escape.
3. **Tab wrap-around** (focus stays in the board) versus Persephone's real behaviour (focus leaves the page). Recommendation: wrap, documented.
4. **`pressKey` target focuses, does not click** (Persephone clicks by default). Deliberate; `focus: 'click'` is refused.
5. **Persephone option names we do not implement** (`nth`, action `timeout`, `position`, `hoverFirst`, `checkClick`, `synthetic`, `nativeMenu`, `tabId`, `slowly`) are **refused with the allowed-list message**, not ignored, so an agent's unmet intent (for example `nth: 2`) is visible. Alternative: accept-and-ignore `timeout`/`synthetic`/`tabId` for easier copy-paste. Decide in review; the plan assumes refuse.
6. **`waitFor` default state**: Persephone's is `attached`, ours is "visible" when only `selector` is given; kept for compatibility, documented. Default timeout also differs (5 s versus 10 s).
7. **`select` refuses disabled options and also matches by label**, both differences from Persephone (value-only, programmatic); chosen for a truthful test, flagged in the guide.
8. **Modifier clicks via a dispatched `MouseEvent('click')`** rely on browsers running activation behaviour for untrusted click events (spec-true, to verify in this VS Code's Electron). Fallback: `el.click()` without modifier flags on the click event only, and say so in the guide.
9. **Right/middle click event order** is not yet verified against real Chromium; the manual check decides the final table.
10. **`clickCount` capped at 3**; triple click has no DOM event beyond `detail: 3`.
11. **Result shapes** differ from Persephone's `void` (ours are `{ ok, target, ... }` for consistency with click/type and so the agent sees what was acted on); `waitFor` timeouts stay an answer, not an error.
12. **`type` on date/time/color/range** is not validated (see differences); a later task could port Persephone's validated path.
13. **Persephone string engines** (`text=Save`) are refused with a hint instead of a CSS `invalid-selector`; a behaviour change only for a selector that starts with such a prefix (negligible).
14. **US-072 merge order** (see Out of scope): shared files are `pagesNode.ts`, `pagesPort.ts`, possibly `pageCommandProtocol.ts`/`pageCommands.ts`, and `guidePages.ts`; hunks only, no logic overlap.

## Review decisions (main session, 2026-11-30)

The plan was reviewed against the source (argChecks members, `callResolve.ts` Restricted-Mode refusal, `REF_PATTERN`,
`pageActions.ts` exports, the `pagesNode.test.ts` readOnly assertion: all as described). The user asked for autonomous work, so the
concerns are decided here:

1. Keep the Enter/Space activation rows.
2. Arrow keys in `<select>`, radio groups and `<dialog>` Escape: not emulated (as planned).
3. Tab wraps around inside the board.
4. `pressKey` `target` focuses, never clicks.
5. Unimplemented Persephone option names are **refused** with the allowed-list message (as planned).
6. `waitFor` keeps today's default ("visible") and 5 s timeout; documented.
7. `select` matches value then label and refuses disabled options (as planned).
8. Modifier clicks use a dispatched `MouseEvent('click')`; the main session verifies activation in the test instance and switches to the fallback if needed.
9. The right/middle/double click order is checked by the main session in the test instance; the implementer follows the table.
10-14. As planned.

The implementer does not launch VS Code windows: the "manual check in the isolated test instance" items are done by the main session after implementation.

## Implementation notes (deviations from the plan)

- Two extra new page modules to avoid an import cycle (`pageActions` needs `pageForms` for `selectIndex`, `pageForms` needs the click routine):
  `src/webview/pageGuards.ts` (`requireActionable`, `enclosingAnchor`, `isExternalHref`, `refuseExternalLink`) and `src/webview/pageClick.ts`
  (`performClick`, `modifierFlags`). `pageActions.ts` re-exports `isExternalHref`, `enclosingAnchor`, `requireActionable` and `performClick`.
- `MODIFIER_NAMES`, `CLICK_BUTTONS`, `WAIT_STATES` live in `pageCommandProtocol.ts` (so `pageKeyTable.ts` imports from it, not the reverse);
  `parsePressKeyArgs` only checks the string, `parseKeyChord` is called by the host wrapper (`pressKeyInPage`) and the page.
- The key table adds the `+` key (code Equal, keyCode 187), which the plan's chord rules (`Control++`) need and Persephone's table lacks.
- `FakeEnv` selectors now support comma lists and `[attr]` presence (the Tab candidate list uses one).
- Test fixture `test-fixtures/boards/page-commands/index.html` gained a mouse area, a key log input, a multi select, a hidden checkbox with a label and a removable paragraph.
- Integration run in VS Code 1.106.3 logged the real event order of the dispatched clicks (right: mousedown, mouseup, contextmenu; middle: mousedown, mouseup,
  auxclick; double: two sequences then dblclick; modified: click with ctrlKey) and a modified click on a checkbox toggled it. The manual check in the isolated
  test instance (main session) still has to confirm real-Chromium order and the hidden-page focus behaviour.

## Verification (main session, 2026-11-30)

Dev instance (`npm run dev:start`) on a scratch workspace with a fixture board that logs every mouse, key, input, change, submit and
focusin event; calls through `npm run dev:call` (the `persephone_call` tool path):

- `click` right: mousedown b2, mouseup b2, contextmenu. Middle: mousedown b1, mouseup b1, auxclick. `clickCount: 2`: two sequences
  (detail 1, 2) then dblclick detail 2. A **real** CDP double click on the same button gave the identical order (the only difference:
  real focus lands after the first mousedown, ours before it). Real right/middle order could not be produced through the DevTools
  MCP (left/double only); the table follows the integration run in VS Code 1.106.3.
- `click("#agree", { modifiers: ["Control"] })`: every event has ctrlKey, the dispatched click toggled the checkbox (input + change): no fallback needed.
- `type` then `pressKey("Enter", { target: "#name" })`: keydown/keypress/keyup Enter, then `submit` (the form handler ran).
  `Tab` / `Shift+Tab` moved focus name, Submit, name (modifier keydown/keyup around the key). `Control+A`: Control down, A, Control up,
  no keypress. `Entr`: refused before any event with the key list.
- `select` by label and by value, multiple values, disabled option refused (`disabled`). `check` on a visually hidden checkbox clicked its
  label (changed: true); a second `check` was a no-op (changed: false, no events). `uncheck` on a radio refused. `uncheck({ ref: "e17" })` after `snapshot()` worked.
- `waitFor` `state: "detached"` immediate, `state: "attached"` with `timeout: 300` timed out with a state message.
- Refusals: `click(..., { nth: 2 })` lists the valid options; `{ role: "button" }` refused with the locator hint; `{ ref }` before a snapshot gives `no-snapshot`.
- Not checked live: Tab focus events in a hidden page (unit-tested only).

## Acceptance criteria

- [x] `click("e3")` and `click("#id")` behave exactly as before (existing tests unchanged and green); `click(locator, { button, clickCount, modifiers, force })` produces the event sequences in the table; invalid options are refused with a message and an example.
- [x] `pressKey("Enter" | "Tab" | "Shift+Tab" | "Escape" | "Control+A" | "ArrowDown", { target? })` dispatches the documented events with correct `key`/`code`/`keyCode`/modifier flags, performs only the documented default actions, and refuses unknown keys and prefixes before any event.
- [x] `select`, `check`, `uncheck` work on `<select>` and native checkbox/radio as specified, dispatch `input` + `change` (select) or a click (check), are no-ops when the state already matches, and fail with the named codes otherwise.
- [x] `waitFor({ selector, state })` supports all four states; `textGone` and `timeout` work as aliases; every pre-existing `waitFor` call keeps its meaning; conflicting spellings are refused.
- [x] `{ ref: "e12" }` is accepted wherever a target string is; any other object or `text=`/`role=` string is refused with a hint; the wire protocol stays string-only.
- [x] Every new or changed member has `signature`, `summary` (and `caution` for non-reads) in `PAGE_MEMBERS` and in `HELP`; `guidePages.ts` documents the actions, the Persephone differences and the synthetic-event limits; `boardsNode.ts` help lists the actions.
- [x] Classification: `pressKey`, `select`, `check`, `uncheck`, `click` are non-read with cautions and refused in Restricted Mode; `waitFor`, `snapshot`, `console` remain reads; a board's `persephone.call` cannot reach any of them (test).
- [x] Unit tests for every item pass; `npm run typecheck`, `npm run lint` and `npm test` (including the integration test) are green; the manual check in the isolated test instance is recorded in the task (event-order table confirmed or corrected).
- [x] No new `vscode` import in `src/agent/nodes`, `src/debug` or `src/webview`; new page-side code lives in new modules; US-072's `screenshot` can be added to the same node without touching them.
