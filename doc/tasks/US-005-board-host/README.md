---
id: US-005
kind: task
title: BoardHost — open a board in a WebviewPanel
status: done
epic: EPIC-001
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-005: BoardHost — open a board in a WebviewPanel

## Context

**Epic:** [EPIC-001](../../epics/EPIC-001.md)

## Goal

`BoardHost` opens a `BoardEntry` in an editor-tab `WebviewPanel`: one panel per board (a second open
reveals the first), the board's own `index.html` rendered under a deliberately chosen CSP, local files
resolved through `asWebviewUri`, and panels restored after a window reload through a
`WebviewPanelSerializer`.

This task is **panel lifecycle + HTML/CSP/loading + serializer** only. The RPC protocol, theme delivery,
persisted board state and the board-facing API (`window.boardApi`) are
[US-006](../US-006-board-bridge/README.md). US-005 leaves a clean seam for it (see "Seam with US-006").

## Background

### Direction (decided by the user, 2026-11-27)

This extension does **not** aim for compatibility with Persephone boards. Boards here are VS Code
boards: viewers, reports, dev tools, possibly running scripts through the host later; most will be
written by agents for this extension. They style themselves with `--vscode-*` variables directly. Real
persephone-boards boards were used only to learn which CSP problems typical board HTML causes.

### Inputs from US-003

`BoardEntry` (`doc/tasks/US-003-board-registry/README.md`, D5): `key`, `id`, `folder: Uri`, `name`,
`status`, `manifest?`, `hasEntryHtml`, `iconUri?`. The entry document is always `<folder>/index.html`.
`BoardRegistry` offers `get(key)`, `list()`, `refresh()`, `onDidChange`.

### Finding 1 — Option (a) wins; option (b) (nested iframe) does not work. MEASURED.

A throwaway spike extension (kept in the session scratchpad, not in the repo) opened the same test board
(css + classic script + inline script + `fetch("./data.json")` + `Worker("./w.js")` + `localStorage`) in
two panels of an isolated VS Code 1.146.0 instance (own profile, CDP on a spare port):

| | (a) host rewrites `index.html` into `webview.html` with `<base href=asWebviewUri(folder)/>` | (b) outer html with `<iframe src=asWebviewUri(index.html)>` |
|---|---|---|
| Page loads | yes | the iframe `load` event fires but the frame is **blank**: CDP shows the target url `https://file+.vscode-resource.vscode-cdn.net/.../index.html`, `location.origin === "null"`, document `<html><head></head><body></body></html>`. The board script never ran |
| Relative `<link>` / `<script src>` | yes (css applied, script ran) | n/a |
| Inline `<script>` (with `'unsafe-inline'`) | yes | n/a |
| `fetch("./data.json")` | yes | n/a |
| `localStorage` | works, in the panel's `vscode-webview://<id>` origin | n/a |
| `acquireVsCodeApi` | available in the board document (direct host messaging, no relay) | only in the outer frame (needs a relay) |
| `--vscode-*` theme variables | yes (`--vscode-editor-background` resolved; 961 `--vscode-*` properties set inline on `<html>`) | outer frame only |
| `<body>` theme class | `vscode-dark` | — |
| `Worker("./w.js")` | **fails**: "Script at `https://file+.vscode-resource.vscode-cdn.net/...` cannot be accessed from origin `vscode-webview://<id>`" | n/a |
| host to webview and back `postMessage` | yes (ping/pong verified) | host to outer worked; no usable inner frame |

Conclusion: **use (a)**. It is also simpler: no relay hop, the bootstrap talks to the host with
`acquireVsCodeApi()` directly, theme variables are inherited, one document-level CSP. Consequences of (a)
that boards and agents must know (record them in the agent-facing board guide later):

- The page origin is `vscode-webview://<random id>` while resources come from
  `https://file+.vscode-resource.vscode-cdn.net`: cross-origin, so `Worker("./x.js")` on a local file is
  blocked. Likely fix (not Phase 1): the bootstrap wraps `Worker` to fetch the script and start it from a
  `blob:` URL (needs `worker-src blob:`; relative imports inside such a worker then break).
- Measured: classic script, css, inline script, `fetch`, `localStorage`, `Worker`. NOT measured: `<img>`,
  `@font-face`, `<script type="module">`, `<a href="#x">`. Verify in implementation.
- `<base href>` also rewrites `href="#anchor"` links to base+hash. Mitigation in the bootstrap: a
  capture-phase click handler for `a[href^="#"]` that scrolls to the id and `preventDefault()`s (untested).
- A nested `<iframe>` in a board that points at a local file will be blank by the same mechanism as
  option (b). Boards must be single-document.

### Finding 2 — CSP: what typical board HTML needs

Survey of 24 boards in `C:\projects\persephone-boards\boards\*\index.html`: 22 use only external
`<script src>`/`<link>`; `drawio-viewer/index.html` has an inline `<style>` (line 8) and an inline
`<script>` (line 205) setting globals; 9 boards have inline `<style>` blocks; none uses `on*=` attributes or
`style=""` attributes; `pdf-viewer` embeds an `<iframe>` and a module Worker (both hit the limits above).
Persephone serves boards with `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'`, `style-src 'self'
'unsafe-inline'`, `connect-src 'self'`, `frame-src 'self'`, `worker-src 'self'`
(`persephone/src/main/board-protocol-service.ts:66-85`), and libraries using `eval`/`new Function` (jszip,
pptx-preview, the drawio viewer) are blocked there too.

For boards that **agents write for this extension**, a single-file board with an inline `<script>` and
`<style>` is the most likely shape. Decision:

```
default-src 'none';
script-src  ${cspSource} 'unsafe-inline' 'wasm-unsafe-eval';
style-src   ${cspSource} 'unsafe-inline';
img-src     ${cspSource} data: blob:;
font-src    ${cspSource} data:;
media-src   ${cspSource} blob:;
connect-src ${cspSource};
worker-src  blob:;
```

- **No nonce.** A nonce in `script-src` makes browsers ignore `'unsafe-inline'`, which would break every
  author inline script. Our bootstrap is an external file from `webview.cspSource`
  (`dist/webview/bootstrap.js`) and needs no nonce.
- Rejected for Phase 1: the host adds a per-load nonce to every `<script>`/`<style>` of the board HTML by
  rewriting. Fragile, and still does not allow inline event handlers. The real security properties are: no
  network (`default-src 'none'`, local-only `connect-src`, no remote script/img/frame sources),
  `localResourceRoots` limited to the board folder, and every privileged action host-side behind manifest
  `permissions` (US-006 and later). Revisit when boards can run commands.
- No `unsafe-eval`, no `frame-src`, no remote hosts: a board that needs a library vendors it. A board's own
  CSP `<meta>` combines with ours (intersection).
- The CSP is one function in `src/host/boardHtml.ts`, unit-tested as a string.

### Finding 3 — VS Code API facts (read in `@types/vscode` 1.101 `index.d.ts`; behaviour measured on 1.146)

- `WebviewOptions.localResourceRoots` (d.ts:9864-9870): fixed at creation. Use
  `[entry.folder, Uri.joinPath(extensionUri, "dist", "webview")]`.
- `Webview.html`: "a complete, valid html document"; assigning it reloads the webview (d.ts:9895-9925).
- `webview.cspSource` (d.ts:9988) is the source for the CSP directives.
- `retainContextWhenHidden` (d.ts:10008-10018): without it a hidden webview's content is suspended/destroyed
  and rebuilt when shown; with it "a high memory overhead".
- `registerWebviewPanelSerializer` (d.ts:11664-11678): reviving extensions "should have an
  `onWebviewPanel:viewType` activation event and make sure that `registerWebviewPanelSerializer` is called
  during activation"; one serializer per `viewType`. `deserializeWebviewPanel(panel, state)`
  (d.ts:10154-10166): state is what the webview last gave `vscode.setState`; "the serializer must restore the
  webview's `.html` and hook up all webview events"; called when a serialized webview first becomes visible
  (d.ts:10149).
- `WebviewPanel.iconPath?: Uri | {light, dark}`, `onDidDispose`, `onDidChangeViewState`, `reveal`.
- `engines.vscode` is `^1.101.0` (package.json).

### Decision: `retainContextWhenHidden`

Boards are mini-apps with arbitrary in-memory DOM state (a view mid-scroll, a running tool output). A board
destroyed on every tab switch loses it, and agents will not write boards defensively around that. The cost is
memory, with a handful of open boards expected. **Phase 1: `true`**, one constant. It does not survive a window
reload, so the serializer is still needed, and persisted state (US-006) is what survives close/reload.

### Decision: panel identity and restore

- `viewType = "persephoneBoards.board"`. One panel per `entry.key` (`Map<string, BoardPanel>`); `open(entry)`
  reveals an existing one (`panel.reveal(undefined, false)`).
- Webview state (written by the bootstrap with `vscode.setState`) is `{ boardKey, boardId }`, written as soon
  as the bootstrap runs. US-006 may add namespaced fields to the same object.
- `deserializeWebviewPanel`: wait until the registry has scanned (cold start: `await registry.refresh()` when
  `list()` is empty, or a `whenReady` promise), find by `key`, else by `id` (board moved); if found, adopt the
  panel exactly as `open` does; if not found, render a small "Board not found" page (keep the tab so the user
  sees why) and attach no bridge.
- `package.json` needs `activationEvents: ["onWebviewPanel:persephoneBoards.board"]` (US-001 owns the file;
  this task makes the one-line edit). The d.ts states the requirement; verify by a real reload (acceptance).

## Seam with US-006

`BoardHost` does not know the RPC protocol:

```ts
interface BoardPanelHooks {
  /** Extra <head> markup, placed after CSP + base and before the bootstrap script. */
  headFragments?(entry: BoardEntry): string[];
  /** Called once per live panel (open or restore); the disposable is disposed with the panel. */
  attach?(panel: vscode.WebviewPanel, entry: BoardEntry): vscode.Disposable;
}
```

`extension.ts` builds `new BoardHost(registry, context, hooks)`; US-006 supplies `attach` (one `BoardBridge`
per panel) and `headFragments` (the boot-context element). US-005 alone is complete without the hooks: the
board renders.

## Implementation plan

All paths relative to the repo root. **One agent implements US-005, then US-006, then US-004, in sequence.** Prerequisites:
US-001 scaffold, US-003 registry (`src/board/` exists; no legacy permissions mode, absent permissions mean all flags false;
nothing here reads permissions).

- [x] `src/host/boardHtml.ts` (pure, no `vscode` import): `buildBoardCsp(cspSource)`;
      `injectHead(html, fragment)` (after `<head …>`, else after `<html …>`, else prepend; same rule as
      Persephone `board-protocol-service.ts:154-168`); `buildBoardDocument({ html, cspSource, baseHref,
      bootstrapSrc, extra })` producing: CSP `<meta>` first, `<base href="…/">` (must end with `/`),
      `extra`, then `<script src="bootstrapSrc"></script>` (classic, synchronous, no `defer`, so it runs
      before board scripts); `errorPage(title, message)` (escape interpolated text); strip a leading BOM.
- [x] `src/host/boardPanel.ts`: `BoardPanel` wraps one `WebviewPanel` for one entry: options
      (`enableScripts: true`, `retainContextWhenHidden: true`, `localResourceRoots`), loads html, `title =
      entry.name`, `iconPath = entry.iconUri` (fallback bundled icon), `reload()` (re-read `index.html`,
      reassign `webview.html`), `reveal()`, `dispose()`, `onDidDispose`. Reads `index.html` through
      `vscode.workspace.fs.readFile`, decodes UTF-8.
- [x] `src/host/boardHost.ts`: `BoardHost implements vscode.Disposable`: `open(entryOrKey)`, `reload(key)`,
      `get(key)`, `list()` (open panels), the panel map, the serializer, the hooks, `dispose()`. Refuses
      `status !== "ok"` or `!hasEntryHtml` with `window.showErrorMessage` and no panel.
- [x] `src/webview/vscodeApi.ts`: the single place that calls `acquireVsCodeApi()` (callable once per document),
      exports the instance, then **replaces `window.acquireVsCodeApi`** with a function that throws
      `Error("boards use window.boardApi; acquireVsCodeApi is reserved by the host")` (defined with
      `Object.defineProperty`, non-writable, non-configurable). Without this, a board calling it gets VS Code's
      cryptic "An instance of the VS Code API has already been acquired". Must be imported first by the bootstrap
      (the bootstrap script runs before any board script).
- [x] `src/webview/bootstrap.ts` (Phase 1 content), written as a short ordered list of steps in one `main()`
      with a clearly commented **"extension point: bridge and `window.boardApi` (US-006)"** line after the
      state/anchor steps, so US-006 only adds calls there and does not rewrite the file: (1) import `vscodeApi`;
      (2) read `<meta name="board-key">` / `<meta name="board-id">` (host-written, escaped; no inline script) and
      `vscodeApi.setState({ boardKey, boardId })`; (3) install the `a[href^="#"]` click fix; (4) extension point.
      Built by US-001's second esbuild entry (`dist/webview/bootstrap.js`, iife, browser); add
      `src/webview/tsconfig.json` (`lib: ["DOM"]`, no node types).
- [x] `src/extension.ts`: construct `BoardHost`, push to `context.subscriptions`.
- [x] Command `persephoneBoards.openBoard` (argument: `BoardEntry`, a key string, or the item US-004 passes;
      no argument shows a quick pick of `registry.list()`); declare in `package.json` `contributes.commands`.
      US-004 only calls it.
- [x] `package.json`: `activationEvents: ["onWebviewPanel:persephoneBoards.board"]`.
- [x] Fallback icon `media/board.svg`.
- [x] Unit test for `vscodeApi.ts` (jsdom-free: fake `window`): second call of `window.acquireVsCodeApi` throws the
      clear message; the property cannot be reassigned.
- [x] Unit tests (`src/test/`): CSP string has no `*`, no `unsafe-eval`, no nonce; `injectHead` with/without
      `<head>`; base ends with `/`; error page escaping.
- [x] Integration tests (`@vscode/test-electron`): open a fixture board twice, assert one tab
      (`window.tabGroups`, `TabInputWebview` with the viewType) and that `reveal` does not duplicate; invalid
      entry yields no tab and an error.
- [x] Integration/agent check: a fixture board script calling `acquireVsCodeApi()` reports the clear error text (not
      the VS Code one) through a DOM marker or console message.
- [x] Agent check in the isolated test instance (US-002): the sample board renders. Note from the spike: the
      outer webview target (`vscode-webview://…/index.html`) shows an empty body through CDP; assert through
      the board's own `postMessage`/console, or use the inner frame via `Page.getFrameTree`.

## Concerns / Open questions

Decisions (accepted 2026-11-27, no longer open): **`retainContextWhenHidden` is the constant `true`**;
**`'unsafe-inline'` for script and style is accepted** (no nonce).

Open:

1. **Cross-origin Workers blocked** (measured). Hurts boards bundling worker-based libraries; blob-URL
   `Worker` wrapper is the likely fix, later.
2. **Nested local iframes are blank** (measured by analogy with option (b)); boards are single-document. State it in the Phase 5 agent guide.
3. **`<base>` and `#anchor` links**: fix included, untested in the spike.
4. **Serializer activation event**: confirm by a real reload.
5. **Cold start race**: the serializer can run before the registry scanned; handled by awaiting it.
6. **Webview origin is per panel instance**, so `localStorage` is not a persistence mechanism across reload; board state goes through US-006.
7. **Remote workspaces / WSL** not tested; design uses `Uri` + `workspace.fs` + `asWebviewUri`, which are remote-aware.

## Acceptance criteria

- [x] `persephoneBoards.openBoard` with a valid entry opens an editor tab titled `entry.name` with its icon, showing `index.html` with its CSS, scripts and `fetch` of local files working.
- [x] Opening the same board again reveals the existing tab; a different board opens a second tab; closing frees the entry and reopening works.
- [x] `localResourceRoots` contain only the board folder and `dist/webview`; a board referencing a file outside its folder fails to load (agent-checked).
- [x] CSP is exactly Finding 2; a plain board with inline script/style, local images/fonts and `fetch` logs no CSP violation.
- [x] Invalid entry / no `index.html`: no tab, a visible error.
- [x] A board calling `acquireVsCodeApi()` gets "boards use window.boardApi; acquireVsCodeApi is reserved by the host".
- [x] After "Developer: Reload Window" open board tabs return with their boards loaded; a vanished board shows the "not found" page.
- [x] `BoardHost.reload(key)` re-reads `index.html`.
- [x] Unit and integration tests pass; lint/typecheck clean; `BoardHost` imports no bridge code.
- [x] This document's findings table is kept; roadmap architecture row for `BoardHost` still accurate.

## Implementation progress

Implemented; completed 2026-11-27 (EPIC-001 exit check, see US-007 Notes).

## Related

- [US-006 Board bridge](../US-006-board-bridge/README.md), [US-003 Board registry](../US-003-board-registry/README.md), [EPIC-001](../../epics/EPIC-001.md)
- Persephone, inspiration only: `src/main/board-protocol-service.ts:66-85` (its CSP), `:154-168` (`injectHead`), `:333-343` (injection order).
