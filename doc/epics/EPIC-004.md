---
id: EPIC-004
kind: epic
title: Board Views, Settings and Network
status: done
phase: 3
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# EPIC-004: Board Views, Settings and Network

## Context

**Roadmap phase:** [Phase 3 — Bridge and permissions](../roadmap.md#phase-3--bridge-and-permissions)
(second and last part). [EPIC-003](EPIC-003.md) delivered fs, execute, permissions and trust; this
epic adds the rest of the phase so Phase 3 is complete before Phase 4 starts (user decision,
2026-11-27: users see nothing until the extension is complete, so finish phases fully).

## Overview

Boards can live in the sidebar and the bottom panel, not only in editor tabs. Each board can
declare its own settings, read and change them through the bridge, and the user gets one
**Board Settings** page per board with its settings, its permissions (requested and granted, with
a way to revoke) and its details. Boards that ask for `network` can reach the internet, either
directly (CSP) or through a host-side `fetch` that is not blocked by CORS.

## Goals

- **Board views:** show any board in the sidebar or the bottom panel; the choice survives a restart.
- **Board settings:** manifest `settings` declarations, stored values, a `settings` bridge feature.
- **Board Settings page:** one place per board for settings, permissions and details.
- **Network:** the `network` permission (`"internet"` / `"full"`) works, with the trust prompt.
- Samples exercise each feature; the epic ends with an exit check and the user's own F5 session.

## Decisions (made while planning, 2026-11-27)

- **View slots.** VS Code views must be declared statically in `package.json`, but boards are
  discovered at run time. So the extension declares a fixed set of **slots**: 3 in the Persephone
  Boards sidebar container and 2 in a new bottom-panel container. Each slot is a
  `WebviewViewProvider`. An empty slot is hidden (a `when` context key per slot); a filled slot
  shows the board's name as its title. The user can drag a slot view anywhere VS Code allows
  (secondary side bar, another container); VS Code remembers that itself.
  - Commands: "Show Board in Sidebar" and "Show Board in Panel" (tree context menu and command
    palette with a board picker; take the first free slot, or ask which board to replace when all
    are full), and "Remove Board from View" in the view's title menu.
  - The slot → board choice is stored per workspace (`workspaceState`); a board that no longer
    exists leaves its slot visible with a short "unavailable" page (it loads again when the board
    comes back), not an error. The extension activates on startup (`onStartupFinished`) so filled
    slots come back after a restart. The same board may be in a sidebar slot and a panel slot, not
    twice in one area.
  - A board in a view runs with the same host, bridge, permission check and trust prompt as a tab
    board (host kind `view`: no `document` feature). Running processes and watchers are cleaned up
    when the view's webview is disposed, as for panels. `retainContextWhenHidden` follows the
    panel setting.
  - Any board can be shown in a view; the manifest gets no placement field for now.
- **Board settings declarations.** Manifest `settings` is an array of
  `{ id, type, default, label, description? }` with `type` `boolean` | `string` | `number`, optional
  `options` (a fixed list; shown as a dropdown) and `secret: true` for strings. The shape follows
  Persephone's declarations (`persephone/src/shared/board/board-settings-declarations.ts`) as a
  reference; parsing lives in `src/board/` (board rules in one place), and invalid entries become
  manifest warnings, not errors.
- **Settings storage.** Values are per board id and per user (`globalState`); `secret` values go to
  `SecretStorage`. A value that no longer matches its declaration falls back to the default.
- **`settings` bridge feature** (no permission needed; a board only sees its own settings):
  `getAll()`, `get(id)`, `set(id, value)` (checked against the declaration), `onChange(cb)`
  (fired for changes from the page or another panel of the same board), `openPage()`. Secret values
  are returned only to the board that owns them. Bridge version goes to 0.4.0.
- **Board Settings page.** An extension-owned webview (our code, not a board), one per board,
  opened from the tree context menu ("Board Settings..."), from a view's title menu and by
  `settings.openPage()`. Sections: details (name, id, version, source folder, file masks), settings
  form from the declarations, permissions (requested, granted, denied for this session) with
  "Revoke" and "Ask again". It replaces nothing: "Reset Board Permissions..." stays as the bulk
  command.
- **Network.** `network: false | "internet" | "full"` is already parsed in
  `src/board/boardPermissions.ts`. When granted:
  - the board CSP widens per mode (decided in US-020 review): `"internet"` widens only `img-src`,
    `media-src` and `font-src` to `https:` (display-only loads); page `fetch`/WebSocket stay blocked,
    because CSP cannot exclude local addresses, so data goes through the checked
    `network.fetch` below. `"full"` also widens `connect-src` to `https: http: wss: ws:`;
  - `boardApi.network.fetch(url, init)` runs the request in the host (not blocked by CORS): text or
    JSON bodies, a timeout and a response size cap, method/headers/body passed through.
    `"internet"` refuses loopback, private and link-local addresses after DNS resolution (so a
    board cannot reach the user's local services); `"full"` allows them.
  - The trust prompt names the network access in plain words.
- **Out of scope here:** reading or changing VS Code settings from boards (Phase 4's agent `call`
  covers settings), binary network bodies, a manifest view placement field, WebSocket proxying.

## Linked Tasks

| ID | Task | Module(s) | Status |
|----|------|-----------|--------|
| US-017 | Board views: sidebar and panel slots (`WebviewViewProvider`), show/remove commands, per-workspace slot choice, titles, trust flow and cleanup in views | `src/slots/` (new), `src/host/`, `src/bridge/`, `package.json` | Completed |
| US-018 | Board settings: manifest `settings` declarations, settings store (`globalState` + `SecretStorage`), `settings` bridge feature, bridge 0.4.0 | `src/board/`, `src/settings/` (new), `src/bridge/`, `src/webview/` | Completed |
| US-019 | Board Settings page: details, settings form, permissions with revoke / ask again; opened from tree, view title and `settings.openPage()` | `src/settings/` or a new page module, `src/permissions/`, `package.json` | Completed |
| US-020 | Network: CSP per grant, host `network.fetch` with address checks for `"internet"`, trust prompt wording | `src/network/` (new), `src/host/boardHtml.ts`, `src/bridge/`, `src/permissions/` | Completed |
| US-021 | Samples and exit check: a sidebar board, settings in a sample board, a network sample; full Phase 3 check | `samples/`, `.boards/` | Completed |

Order: one at a time (each touches `protocol.ts`, `boardApi.ts` and `extension.ts`). US-017 first
(the largest host change), then US-018, US-019 (needs US-018), US-020, and US-021 last.

## Exit check

1. `npm test` passes; `npm run lint` clean.
2. In the isolated test instance, "Show Board in Sidebar" on a sample board shows it in the
   Persephone Boards sidebar with the board's name as the title; after a window reload it is still
   there. "Show Board in Panel" does the same in the bottom panel. "Remove Board from View" hides
   the slot.
3. A board with `execute` in a view asks for trust once, runs its script, and its process is killed
   when the view is removed.
4. A sample board with declared settings shows them on its Board Settings page; changing a value
   there reaches the running board through `onChange`; a `secret` value is not shown in plain text
   and is not in `globalState`.
5. The Board Settings page shows granted permissions; "Revoke" removes the feature from the running
   board (reload) and the next open asks again.
6. A board with `network: "internet"` loads data from a public HTTPS API with
   `boardApi.network.fetch` and shows an internet image; a request to `localhost` through
   `network.fetch` is refused and a page `fetch` is blocked by the CSP; with `"full"` a page `fetch`
   works; a board without `network` gets a CSP block and no `network` feature.
7. In Restricted Mode, workspace boards in views get no privileged feature and no prompt.
8. No CSP violations (other than the expected one in step 6) or extension-host errors.
9. The user confirms in their own F5 session.

**2026-11-27:** steps 1-8 passed in the isolated test instance (details in
[US-021 Notes](../tasks/US-021-samples-exit-check/README.md#exit-check-results-2026-11-27)). Defects found and fixed
on the way: empty-content views (missing-CSP warning) after Remove and on first resolve, a running board whose
folder disappeared kept running in its slot, "Reset all settings" shown for boards without settings, probe chips
wrapping. Step 9: the user ran their F5 session and asked to complete the epic the same day; epic completed.

## Phase 3 is done when

This epic's exit check passes; the roadmap then marks Phase 3 done, and Phase 4 planning starts
with the MCP investigation recorded in the roadmap.
