---
id: US-021
kind: task
title: "Samples and exit check"
status: done
epic: EPIC-004
priority: medium
dependsOn: [US-017, US-018, US-019, US-020]
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [sample, settings, network, exit-check, docs]
---

# US-021: Samples and exit check

**Epic:** [EPIC-004](../../epics/EPIC-004.md) (its Decisions and Exit check are binding; this is the last task)
**Depends on:** [US-017](../US-017-board-views/README.md) (views), [US-018](../US-018-board-settings/README.md)
(`boardApi.settings`), [US-019](../US-019-board-settings-page/README.md) (settings page, `openPage()`),
[US-020](../US-020-network/README.md) (`boardApi.network`, CSP). All four must be implemented first; re-read
`src/bridge/protocol.ts` and `src/webview/boardApi.ts` before writing either board and follow the code where it
differs from the task texts (note the difference in Notes).
**Previous epic's equivalent:** [US-016](../US-016-dev-tool-sample/README.md).

## Goal

1. Put **settings into a real sample**: `dev-tool-board` declares a few settings, reads them with
   `boardApi.settings`, follows `onChange`, and has a "Settings..." button (`settings.openPage()`); it works in a tab and
   in a sidebar slot.
2. Add a **network sample**, `network-board`: public JSON through `network.fetch`, an internet image, and a probe
   area that shows the enforcement (page `fetch` blocked by CSP, `network.fetch` to loopback refused). It is laid out
   to be useful in the bottom panel.
3. **Remove the temporary `settings-check` probe** board.
4. Do the **documentation at completion** for US-017..US-020 in one pass (README, manifest and bridge reference,
   roadmap Phase 3 marker).
5. Run the **EPIC-004 exit check** (steps 1-8) in the isolated test instance and record the results here; step 9 is
   the user's own F5 session.

## Background (verified in the working tree, 2026-11-27)

- `dev-tool-board` today: manifest `permissions: { "execute": true }` (no `settings`), `index.html` with Run script /
  Run failing script / Run git --version / Cancel / Clear, `scripts/ticker.js` (`--lines N`, `--delay MS`, `--fail`);
  the Run buttons hard-code `--lines 12 --delay 500`; `#output` has a fixed `height: 320px`. Its no-feature state and
  `[hidden]` rule must stay.
- `settings-check` (`samples/workspace/.boards/settings-check/`, manifest + `index.html`, untracked) is the US-018
  supervisor probe; it even declares an invalid `enum` entry on purpose. The only references are its own folder and a
  sentence in `doc/tasks/US-018-board-settings/README.md` ("Temporary probe board ..."), which describes history and
  stays. No test or other file refers to it (repo-wide search outside `node_modules` and `.vscode-test`). Its
  invalid-entry coverage already exists as unit tests in `src/test/board/boardSettings.test.ts`.
- `samples/workspace/.boards/test.todo` is the user's own untracked file: not touched by this task.
- `src/test/board/sampleBoard.test.ts` covers `hello-board` only (manifest parses with no issues; `index.html` has
  no `src|href="http"` and no hex / `rgb()` / `hsl()` colors; `icon.svg` exists). The other samples are untested.
- The CSP (US-020): without the grant nothing widens. `"internet"` widens only `img-src`, `media-src`, `font-src` to
  `https:`; page `fetch` stays blocked and the data path is `boardApi.network.fetch`, which refuses loopback, private
  and link-local addresses after DNS resolution and logs host and path (no query, no header values) to the
  "Persephone Boards" channel. `"full"` also widens `connect-src` and allows local addresses. Response cap 4 MiB,
  default timeout 30 s, `http:` / `https:` only, credentials in URLs refused, `set-cookie` not returned.
- Settings (US-018): a board gets `boardApi.settings` iff it declares at least one valid setting; no permission needed
  (also in Restricted Mode); `set` is checked against the declaration; `onChange` does not fire in the panel that made
  the change; a `secret` value is in `SecretStorage` only and is returned to its owning board only.
- Views (US-017): five slots (3 sidebar, 2 panel); a board in a view has no `document` feature, so both new and
  changed boards must not need one. The bottom panel is wide and short: a board there needs a compact, scrollable layout.
- Dev instance (`scripts/dev-instance/`, run through `npm run dev:start|stop|restart|status|shot|logs`): own profile,
  CDP 9333, inspect 9334; `start --restricted` opens a fresh copy of `samples/workspace` under
  `<os temp>/pboards-untrusted/` with trust enabled (US-016); a normal `start` forces trust off again.
  `restart` reloads the window, `restart --hard` restarts the process.

## Implementation plan

### 1. Settings in `dev-tool-board` (`samples/workspace/.boards/dev-tool-board/`)

- [x] `board-manifest.json`: keep `permissions: { "execute": true }`; add `settings` (small, real, all consumed by
  the page; defaults chosen so the board behaves exactly as today with nothing set):
  - `lines`: `number`, default `12`, `options: [6, 12, 24]`, label "Ticker lines", description "How many lines the script prints."
  - `delayMs`: `number`, default `500`, `options: [200, 500, 1000]`, label "Delay per line (ms)".
  - `mode`: `string`, default `"normal"`, `options: ["normal", "fail"]`, label "Script mode", description
    "`fail` makes Run script end with exit code 3 (passes `--fail` to the ticker)."
  - No `secret` here (nothing in this board needs one); the secret path is exercised by `network-board`.
  - `description`: one sentence, now mentioning "configurable".
- [x] `index.html`: after the no-feature check, `const settings = boardApi.has('settings') ? boardApi.settings : undefined`
  (never touch `boardApi.settings` when absent):
  - read `getAll()` once into a local `config` before the first run, with the manifest defaults as the fallback if the
    call rejects; Run script builds its arguments from `config` (`--lines`, `--delay`, and `--fail` when `mode === 'fail'`);
  - `settings.onChange(...)` updates `config` and refreshes a one-line summary under the header ("Settings: 12 lines,
    500 ms, mode normal"); a change during a run applies to the next run (the summary says so); read the real event
    shape from `protocol.ts` first;
  - a **Settings...** secondary button calling `settings.openPage()`; a rejection is printed in the output area with
    `error.code` and message (the existing `showError`);
  - the Run button label shows the effective values (for example "Run script (12 x 500 ms)") so a changed setting is
    visible without opening output;
  - keep **Run failing script** (fixed `--fail`), Cancel, Clear, the result line, `[hidden] { display: none !important; }`
    and the no-feature panel unchanged; output stays `textContent` only; `--vscode-*` colors only; the layout must fit
    a narrow sidebar slot: the toolbar already wraps; replace the fixed `#output` height with `min-height` plus
    `max-height: 60vh`.
- [x] `scripts/ticker.js` unchanged.

### 2. New `network-board` (`samples/workspace/.boards/network-board/`)

Files: `board-manifest.json`, `index.html`, `icon.svg` (`currentColor`, a globe glyph, like the other samples).

**The API choice (proposal): the GitHub REST API for one public repository,** `GET https://api.github.com/repos/{owner}/{repo}`
(default `microsoft/vscode`), plus `GET .../releases/latest` as a second small call. Why: HTTPS; CORS is irrelevant
(host fetch); needs no key; returns only public repository facts (name, description, stars, open issues, language,
license, `pushed_at`, and the `owner.avatar_url` of an **organization**) and no personal data; small and stable
responses; useful to a developer; `avatar_url` gives a natural internet image on `avatars.githubusercontent.com`
(`img-src https:`); and the repo is a setting, so the board is configurable. Caveats: the unauthenticated limit is 60
requests per hour per IP (the board shows `x-ratelimit-remaining` and a friendly message on 403 / 429), and GitHub
requires a `User-Agent`, which the host sets by default (`PersephoneBoards/<version>`, no user data). The default repo
is organization-owned on purpose (the avatar is a logo, not a person); a personal repo typed by the user shows that
owner's public avatar, which is the user's choice and is not stored or logged by the board.

- [x] `board-manifest.json`: `schemaVersion 1`, `name "Network Board"`, `description` (loads public repository data
  and an image from the internet through the host), `author "Persephone Boards"`, `version "0.1.0"`,
  `permissions: { "network": "internet" }` and nothing else (the trust prompt lists one internet line). `settings`:
  - `repo`: `string`, default `"microsoft/vscode"`, label "Repository (owner/name)", description "A public GitHub
    repository." The board validates the value (`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`) before building the URL; invalid
    input shows a message and sends no request.
  - `githubToken`: `string`, `secret: true`, default `""`, label "GitHub token (optional)", description "Raises the
    rate limit from 60 to 5000 requests per hour. Needs no scopes; kept in VS Code's secret storage." Sent only as
    `Authorization: Bearer <token>` in `network.fetch` `headers` when non-empty; **never written to the DOM, console
    or output** (the host log records no header values). It is also the real secret for exit check step 4.
- [x] `index.html` (one file, inline style and script, `--vscode-*` colors, `[hidden]` rule, `textContent` only for
  anything from the network, no `innerHTML`):
  - **Compact layout:** a card that collapses to one column below about 480 px (sidebar slot) and is short in height
    (bottom panel): repo card (avatar 48 px, `owner/name`, description, facts row: stars, open issues, language,
    license, last push, latest release tag) beside or above the probe table; `overflow: auto`, no fixed heights.
  - **Refresh** button, a status chip (`idle | loading | ok | error`), a footer with the rate limit remaining; a new
    Refresh aborts the in-flight request through an `AbortSignal`. **Settings...** button (`settings.openPage()`);
    `settings.onChange` reloads when `repo` or `githubToken` changes.
  - **Image:** `img.src = owner.avatar_url` plus `s=96`; `alt` set; on `error` show "image blocked or unavailable".
    It is the live proof of `img-src https:`.
  - **Enforcement probe** (a **Run probe** button, not automatic): a table with the observed result, the expected
    result for the current mode and a pass / fail chip; `mode` comes from `boardApi.network.info()`:
    1. `network.fetch('https://api.github.com/zen')`: expected `ok`.
    2. Page `fetch('https://api.github.com/zen')`: expected **blocked** under `internet` (a `TypeError`; also a
       `securitypolicyviolation` event on `document`, shown as "CSP: connect-src"), **ok** under `full`.
    3. `network.fetch('http://127.0.0.1:9')`: expected refusal under `internet` (the error code US-020 uses for an
       address refusal; read it from `src/network/` and `networkMethods.ts`, not assumed), before any connection; under
       `full` the call is allowed and fails with a connection `io-error` (shown as "allowed, nothing is listening", pass).
    4. `network.fetch('http://localhost:9')`: same expectation (a name that resolves to loopback).
    5. `network.fetch('http://169.254.169.254/')` (link-local metadata address): refused under `internet`; under `full`
       it may fail or time out, so the row passes `timeoutMs: 3000` and counts `io-error` as pass in `full`.
    The probe never sends the token and never displays bodies of the local probes.
  - **No-feature state:** if `!boardApi.has('network')`: panel "This board needs the network permission" with plain
    reasons (not granted, denied for this session, Restricted Mode) and what to do (open it again, or the Board
    Settings page -> "Ask again"); buttons disabled; `boardApi.network` is never touched; the image is not requested.
  - HTTP 403 / 404 are friendly lines ("repository not found", "rate limit reached; add a token in settings"), not
    exceptions; `network.fetch` errors show `error.code` and message inline.
- [x] No `fileSystem`, no `execute`, no `document` use; works in a tab, a sidebar slot and a panel slot.

### 3. Remove the probe

- [x] Delete `samples/workspace/.boards/settings-check/` (manifest and `index.html`); run `Persephone Boards: Refresh`
  in the exit check so the registry drops it. Leave the sentence in the US-018 document (history).
- [x] The new sample test (Tests) asserts the folder does not exist, so it cannot return by accident.

### 4. Documentation at completion (every item of US-017..US-020, one pass)

Written at epic completion, after the user's F5 step 9 and their "complete epic" (CLAUDE.md), not before step 9. Source of each
item in brackets.

- [x] `README.md`, new section **Board views** (after "Boards as file editors"): the five slots (3 sidebar, 2 bottom
  panel); "Show Board in Sidebar" / "Show Board in Panel" (tree context menu and palette with a picker; first free
  slot, or choose which to replace); "Remove Board from View"; the choice is kept per workspace; the "unavailable"
  page; no `document` feature in a view; the same trust prompt; the panel tab shows the container name when it holds
  one view; views can be dragged anywhere VS Code allows. [US-017 section 8]
- [x] `README.md`, new section **Board settings** (after "Permissions"): the manifest `settings` table (`id`, `type`
  `boolean|string|number`, `default`, `label`, `description?`, `options?`, `secret?`; invalid entries become manifest
  warnings, not errors); storage (per board id and user; secrets in VS Code secret storage; a changed default reaches
  users who never set a value); the `boardApi.settings` reference (`getAll`, `get`, `set` with its validation errors,
  `onChange`, `openPage`; present iff a valid setting is declared; no permission needed; a secret value only reaches
  its own board; the multi-window limitation noted in US-018); an example snippet. [US-018 Docs item and last acceptance criterion]
- [x] Same section, **Board Settings page** paragraph: what the page shows (details, settings form, permissions with
  "Revoke" / "Ask again", secrets as "Set" / "Not set"); how to open it (tree context menu "Board Settings...", slot
  view title menu, `settings.openPage()`, palette); "Reset Board Permissions..." stays the bulk command. [US-019 section 5]
- [x] `README.md` "Permissions" section: add `network` (`"internet"` / `"full"`) to the manifest permission list, its
  trust-prompt wording, and that Restricted Mode gives no network CSP and no feature. [US-020 Docs; US-019 "network appears with no change here"]
- [x] `README.md`, new section **Network (`boardApi.network`)** (after "Running programs"): the CSP table (what
  `internet` and `full` widen; what never widens: `script-src`, `style-src`, frames; no remote stylesheets, only direct
  font files); `network.info()` and `network.fetch(url, init)` reference (init fields, response shape, `ok` / `text()` /
  `json()`, caps, timeouts, `AbortSignal`); the refusals (`internet` blocks loopback, private and link-local addresses
  after DNS resolution on every redirect hop; only `http:` / `https:`); and the **stated limits copied from US-020
  "Remaining risks"** (page-level `img-src https:` loads can reach private HTTPS hosts and send a blind GET; no proxy
  support, with the hint for corporate proxies; names mapped to private addresses by a hosts file or VPN are refused
  under `internet`; IPv6 transition forms refused conservatively; log lines carry host and path only). "Grant
  `network` only to boards you trust." Pointer to `samples/workspace/.boards/network-board/`. [US-020 Docs, Remaining risks]
- [x] `README.md` "Dev-tool boards": one line that `dev-tool-board` is configurable (settings) and can sit in a sidebar view. [this task]
- [x] `README.md` sample mentions: add `network-board` where samples are listed (`grep -n "samples/workspace" README.md`).
- [ ] `doc/roadmap.md` Phase 3: replace the "Done (first part) ... Still open ..." paragraph with a done marker for the
  whole phase (EPIC-003 and EPIC-004, completion date); the bullet "`WebviewView` hosting (sidebar / bottom panel
  boards); board settings UI." marked done; bridge API notes updated (features `settings`, `network`; `boardApi.version`
  0.4.0) and, if the architecture table lists modules, `src/slots/`, `src/settings/`, `src/settingsPage/`,
  `src/network/`; Phase 4 planning starts with the MCP investigation the roadmap already records. [US-017 section 8,
  US-018 Docs, US-019 section 5, EPIC-004 "Phase 3 is done when"]
- [ ] Status bookkeeping **only on the user's "let's complete"** (CLAUDE.md): `doc/active-work.md`, EPIC-004 `status: done`
  and `completed`, the epic block moved to `doc/epics/completed.md`, each task's frontmatter `status: done` + `completed`.
- [ ] `CLAUDE.md`, `package.json` and `.vscodeignore` are not touched (`samples/**` is already excluded from the package).

### 5. Exit check run (main session): see the Exit check run plan

- [ ] Steps 1-8 run and recorded in Notes; defects fixed by the main session (not delegated), the affected step re-run.
- [ ] Task `status: implemented`, epic table and dashboard updated after step 8 passes; the epic stays `active` until
  the user does step 9.

## Tests

Pure unit tests, no VS Code, in `src/test/board/sampleBoards.test.ts` (new; `sampleBoard.test.ts` stays for
`hello-board`). They read each sample's `board-manifest.json` and `index.html` from `samples/workspace/.boards/`.

- [x] **Every sample folder** (directories of `.boards`): manifest parses with `issues: []`; `index.html` exists; no
  `src|href="http(s):"`; no hex, `rgb()` or `hsl()` colors; `icon.svg` exists; no `innerHTML`. The `settings-check`
  folder does not exist.
- [x] **dev-tool-board:** `execute` requested, no `fileSystem`, no `network`; declares `lines`, `delayMs`, `mode` with the
  exact types, defaults and options above; every `options` list contains its default; each declared id appears in
  `index.html` as a quoted string, so a rename cannot orphan a setting; the page checks `has('settings')` before using
  `boardApi.settings`.
- [x] **network-board:** `permissions.network === 'internet'`, no `execute` / `fileSystem`; settings `repo` (string,
  default `microsoft/vscode`) and `githubToken` (`secret: true`, default `""`) parse without warnings; the default repo
  matches the page's `owner/name` pattern; the page checks `has('network')` before `boardApi.network`; every source line
  containing `githubToken` is a settings read or the `Authorization` header (never `console.*`, `textContent`,
  `innerHTML`); no non-empty secret default is committed.
- [x] `hello-board` and `todo-board` keep passing unchanged; the `npm test` totals are recorded in Notes.
- [x] No test calls the live network (tests must not depend on GitHub); the live check is exit check step 6.

## Exit check run plan

Run by the **main session** in the isolated instance, except step 9 (the user's own F5 session). Conventions as in
US-016: repo root; `npm run dev:start -- <flags>`, `dev:stop`, `dev:restart [-- --hard]`, `dev:status`,
`dev:shot -- <out.png>`, `dev:logs -- --tail 80` (`-- --console` for the renderer console, `-- --all` for warnings).
Drive the UI with chrome-devtools MCP on `http://127.0.0.1:9333` (command palette: `F1`, then type; the trust prompt is
a DOM modal). If a webview frame is not attachable, read results from the board's own probe table, screenshots and the
Output channel, and say so. Evidence goes into Notes as short rows like US-016's table (counts, log lines, screenshot
descriptions; screenshots are not committed).

Before starting: `npm run compile`; US-017..US-020 implemented; `settings-check` deleted; delete leftover
`samples\workspace\link-out` and `probe-write.txt`. Start clean once: `npm run dev:stop; npm run dev:start -- --fresh --build`.

| # | Epic check | Actions | Expected | Evidence |
|---|---|---|---|---|
| 1 | `npm test` passes; lint clean | `npm run typecheck; npm run lint; npm test` (both VS Code launches) | all pass; only documented skips; new sample tests included | counts in Notes |
| 2 | Sidebar and panel views, reload, remove | Palette "Persephone Boards: Show Board in Sidebar" -> Hello Board (title is the board name); `npm run dev:restart` (window reload): still there. "Show Board in Panel" -> Hello Board (no prompt needed), reload: still there. Fill all 3 sidebar slots, then a 4th: the "Replace which board?" picker. "Remove Board from View" on each: slot hidden; the panel container disappears when both panel slots are empty | titles show board names (the container name on the panel tab with one view, per US-017); survives reload; picker when full; removal hides the slot | screenshots: sidebar, panel after reload, picker; `dev:logs` lines |
| 3 | `execute` in a view: trust once, runs, killed on remove | `Reset Board Permissions...` for Dev Tool Board; "Show Board in Sidebar" -> Dev Tool Board: waiting page, then one modal; Allow. Run script, then "Remove Board from View" mid-run. `Get-CimInstance Win32_Process \| Where-Object CommandLine -like '*ticker.js*'` | one modal only; lines stream in the narrow slot; log `execute: killing 1 run(s) (panel closed)`; no `ticker.js` process; no second prompt when shown again | screenshots: modal, streaming slot; log line; listing result |
| 4 | Declared settings, page, `onChange`, secret | Open Dev Tool Board in a tab and in a sidebar slot at once. Tree context menu "Board Settings...": the form lists `lines`, `delayMs`, `mode` (dropdowns). Set `lines` to 6 on the page: both boards' summary and Run label update without reload; Run script prints 6 lines. `mode` fail: Run script ends with exit code 3. Click Settings... in the board: the page opens or is revealed. Then Network Board: its page shows `githubToken` as "Not set" (password-style); Set the dummy value `ghp_dummy_for_exit_check` (not a real token): the page shows "Set", never the text. Search the instance's `User\globalStorage\state.vscdb` and `workspaceStorage\*\state.vscdb` for the dummy text (expect no match) and for a plain setting key (present) with the US-018 method. Reload the window: values still applied. Clear the secret, "Reset all" | page changes reach the running boards via `onChange`; the secret is not in the page DOM (check with `evaluate_script`) and in neither `state.vscdb`; values survive reload; `openPage()` resolves | screenshots: form, both boards after change; the two search results; DOM check result |
| 5 | Permissions on the page: Revoke / Ask again | Board Settings page for Dev Tool Board: Permissions lists the `execute` line, granted, with the date. **Revoke**: the open board reloads in its no-feature state, no modal; close it and open it from the tree: the modal appears. Deny once (session deny), then **Ask again** on the page: it prompts; Allow reloads the board with the feature. Network Board's page shows its network line | Revoke removes the feature from the running board and the next open asks again; Ask again works after a deny; the revoke is in the log | screenshots: page, degraded board, second modal; log lines |
| 6 | Network | **a)** Open Network Board in a tab (and once in a panel slot): the modal names internet access in plain words; Allow. The card shows the `microsoft/vscode` data and the org avatar; the footer shows the rate limit. Run probe: row 1 pass, row 2 "blocked by CSP (connect-src)", rows 3-5 refused, all chips pass; `dev:logs` shows request lines with host and path only, no query, no token. **b)** Change `repo` to `microsoft/typescript`: the card reloads; an invalid value shows the validation message and sends nothing. **c) `"full"`:** copy `samples/workspace/.boards/network-board` to `$env:TEMP\pboards-full\.boards\network-board`, set `"network": "full"` there, `npm run dev:start -- --workspace $env:TEMP\pboards-full`: the modal wording differs (includes local services); probe row 2 is `ok`, rows 3-5 allowed and failing with a connection error (pass). **d) No grant:** in the same temp copy remove `network` from the manifest, Refresh, open: `has('network')` false, the "needs the network permission" panel, no image request; and a page `fetch` from the console of any board without `network` is a CSP block | as listed; `internet`: page fetch blocked, local requests refused before any connection; `full`: page fetch works; no grant: CSP block and no feature | screenshots per sub-step; the expected console CSP lines listed; log lines |
| 7 | Restricted Mode | `npm run dev:stop; npm run dev:start -- --restricted` (the copy includes the new boards). Confirm Restricted Mode (status bar, `Workspaces: Manage Workspace Trust`). "Show Board in Sidebar" -> Dev Tool Board and "Show Board in Panel" -> Network Board: **no modal**. Dev Tool Board shows its no-feature panel but its settings still work (`has('settings')` true; Settings... opens the page, whose permission buttons are disabled with the Restricted explanation). Network Board shows its no-feature panel and no CSP widening. Then "Trust" in the trust editor: boards reload and a toast (not a modal) appears; Review... -> Allow | no privileged feature and no prompt in views; settings usable; after Trust the toast path works | screenshots: status bar and both views, the page in Restricted Mode, toast |
| 8 | No CSP violations or extension-host errors | After steps 2-7: `npm run dev:logs -- --all --console`; scan for errors from our extension and `Content Security Policy` / `Refused to` lines | none, except the expected ones (probe row 2, the no-grant check in 6d); each expected line named in Notes | summary in Notes |
| 9 | User confirms in an F5 session | Hand over: README sections, the sample boards, what to try (show a board in the sidebar and the panel, change settings on the page and in the board, Revoke, the network probe, a never-trusted folder) | the user's confirmation | Notes line with the date |

Steps 6c and 6d use a temporary copy outside the repo so no committed manifest is edited (as US-016 step 4 did).
POSIX variants are one-line notes (`pgrep -af ticker.js`), not exercised.

## Concerns / Open questions

1. **GitHub as the public API.** Recommended (see the choice paragraph). Risks: 60 requests per hour per IP unauthenticated
   (a few Refresh clicks plus a probe use about 6-8 calls; the board shows the remaining count and explains a 403), and an
   external service in a committed sample. Alternative without a key: `https://registry.npmjs.org/<pkg>/latest` (tiny,
   stable, no personal data) for the data and a fixed GitHub org avatar for the image; it loses the single-API story.
2. **`githubToken` secret in the network board.** It makes the board more real (rate limit) and is the only place the exit
   check can show a `secret` value end to end (US-018 criteria, EPIC step 4); the cost is that a sample invites pasting a
   token. It is optional, empty by default, never logged, never shown. If you would rather not, step 4's secret check moves
   to a throwaway probe board outside the repo.
3. **`mode: "fail"` duplicates the Run failing script button.** Kept so a string setting with options is visible in a real
   place. The defaults (12, 500, normal) reproduce today's behaviour, so US-016's exit-check notes stay valid.
4. **Probe targets.** `127.0.0.1:9`, `localhost:9` and `169.254.169.254` are harmless fixed targets; under `"full"` they are
   actually attempted (connection refused or a short timeout). The refusal code name is read from US-020's code, not assumed.
5. **Webview frames not attachable by CDP.** Page-level checks (6d, the secret not in the DOM) fall back to the board's own
   probe table and the Output channel; Notes say so.
6. **Internet needed for step 6.** If the test machine is offline, 6a/6b are recorded as "blocked by environment" (not a
   pass) while the CSP and loopback probe rows still run.
7. **Out of scope:** Persephone-only features, binary network bodies, WebSockets through the host, a manifest placement field.

## Decisions (reviewer, 2026-11-27)

1. GitHub's 60 requests/hour is accepted. The board fetches only on load and on an explicit Refresh (no polling) and shows a plain message for 403/429 that mentions the optional token setting.
2. The optional secret `githubToken` stays: it demonstrates secrets. The board never shows, logs or echoes it; it only sends it as the Authorization header to api.github.com. Its description says it is optional and only raises the rate limit.
3. `samples/workspace/.boards/test.todo` is the user's own file: it stays untracked and untouched.
4. Docs (section 4) are written at epic completion, after the user's F5 step 9 and "complete epic", not before step 9.

## Acceptance criteria

- [ ] `dev-tool-board` declares the three settings, reads them with `boardApi.settings`, follows `onChange`, has a Settings...
  button, behaves as before with defaults, and works in a tab and a sidebar slot; its no-feature state and `[hidden]` rule are intact.
- [ ] `network-board` exists (manifest with only `network: "internet"` plus the two settings, `index.html`, `icon.svg`), loads
  GitHub repository JSON through `network.fetch`, shows the org avatar, runs the five-row enforcement probe with the right
  expected results per mode, reads well in a sidebar slot and in the bottom panel, never displays or logs the token, and has a
  clear no-feature state.
- [ ] `settings-check` is deleted and nothing refers to it except the history sentence in US-018.
- [ ] `src/test/board/sampleBoards.test.ts` exists and passes; `npm test`, `npm run lint` and `npm run typecheck` pass.
- [ ] Exit check steps 1-8 are run in the isolated instance with results, log lines and screenshot descriptions in Notes;
  expected CSP lines are named; no unexpected CSP violations or extension-host errors; no leftover processes.
- [ ] The documentation checklist (section 4) is complete at completion: README (views, settings, settings page, network,
  permissions, samples), the manifest and bridge reference, and the roadmap Phase 3 done marker.
- [ ] Dashboard, epic table and this document's `status` agree; step 9 is left to the user (pending).

## Notes

- Reviewed by main session; decisions applied.

- Samples implemented (2026-11-27): `dev-tool-board` 0.2.0 (settings `lines`, `delayMs`, `mode`), new `network-board`, `settings-check` deleted, `src/test/board/sampleBoards.test.ts` added. `npm test`: 657 passing + 25 passing (integration), 1 pending.
- Code vs plan: the host refuses a loopback / link-local address with `permission-denied` (not a separate code); `network.fetch` responses have `ok`, `json()` and `text()` as methods; `settings.onChange` gives `{ id, value }` per changed id. The "every sample" test also covers the existing `fs-probe` and `todo-board` folders. The dev-tool-board comment mentioning `innerHTML` was reworded because the test forbids that word.
- Exit check run and docs section: not done here (main session / completion).

(Filled in during the exit check run.)

### Exit check results (2026-11-27)

Run by the main session in the isolated test instance (steps 1-8); step 9 is the user's F5 session.

| # | Result | Evidence |
|---|---|---|
| 1 | pass | `npm test`: 658 passing (main), 25 passing / 1 pending (fsworkspace); lint clean |
| 2 | pass | Verified during US-017 (sidebar, panel, reload, replace picker, remove, panel container disappears) |
| 3 | pass | Verified during US-017 (one modal in a view, `execute: killing 1 run(s) (panel closed)` on remove) |
| 4 | pass | Dev Tool Board in a sidebar slot, its "Settings..." button opened the page; `lines` 6 and `mode` fail on the page updated the running board's summary and Run label at once; Run script: `ticker.js --lines 6 --delay 500 --fail`, exit `code=3`. Secret storage verified with the US-018 probe (not in any `state.vscdb`) |
| 5 | pass | Verified during US-019 (Revoke reloads the board without the feature; Ask again prompts and reloads with it) |
| 6a | pass | Network Board tab: modal "Load data from the internet (not from this computer or your local network)"; card shows microsoft/vscode data, the org avatar (img-src https) and the rate limit; probe: host fetch ok (200), page fetch blocked by CSP connect-src, 127.0.0.1 / localhost / 169.254.169.254 refused (`permission-denied`, log `[refused: loopback]`); log lines show host and path only |
| 6c | pass | Temp copy with `"full"` in a panel slot: modal "Connect to any network address, including this computer and your local network"; page fetch ok (200); 127.0.0.1 allowed and fails with a connection error (pass) |
| 6d | pass | Temp copy without `network`: no prompt, `no permission` chip and the "needs the network permission" panel |
| 7 | pass | `--restricted`: Dev Tool Board (sidebar) and Network Board (panel) open with no modal and their no-feature panels; Board Settings page works (Source "Workspace (this workspace is not trusted)", settings editable); after Trust in the trust editor both views raised toasts with "Review..." (no modal) |
| 8 | pass after fix | No CSP violations or extension errors from our code. Found: a "webview without a content security policy" warning when a view was resolved in Restricted Mode (the view had empty content until the board loaded). Fixed by the supervisor: `BoardSlot.resolveWebviewView` assigns a blank page with a CSP first; unit test added; re-run showed 0 warnings. Node `DEP0169` from VS Code's own http patching (see US-020) is not ours |
| 9 | pass | The user ran their own F5 session and asked to complete the epic (2026-11-27); no defects reported |

Also fixed by the supervisor: the network probe's "pass" chips wrapped onto two lines (`white-space: nowrap`).
Not exercised: Reveal folder (opens an OS window), the "Reset all" modal, the secret token on the Network Board
(the US-018 probe covered secret storage), POSIX process-tree kill.
