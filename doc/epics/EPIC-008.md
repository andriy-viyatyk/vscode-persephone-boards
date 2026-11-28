---
id: EPIC-008
kind: epic
title: Persephone-Compatible Board API
status: done
phase: 7
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [bridge, manifest, compat]
---

# EPIC-008: Persephone-Compatible Board API

## Context

**Roadmap phase:** [Phase 7 — Persephone-compatible boards](../roadmap.md#phase-7--persephone-compatible-boards).

This extension exists largely to introduce people to Persephone, so moving from VS Code to
Persephone must be painless: **a board built in VS Code must run in Persephone unchanged.** The
reverse is not a goal; Persephone has far more than VS Code can offer.

Decision (user, 2026-11-28): **VS Code follows Persephone, not the other way round.** Persephone
does not get a VS Code-specific API layer. Instead, this extension injects **`window.persephone`**,
a strict subset of Persephone's board API with the same names, signatures and manifest meaning. A
member VS Code can't provide is **absent** (`undefined`), and boards guard it with
`persephone.x?.()`, as Persephone's own guides already advise.

This replaces the 2026-11-27 decision "not compatible, own `boardApi` global". `boardApi` was never
published, so no alias is kept.

Research, with both host inventories and the full gap map: [doc/research/persephone-compat.md](../research/persephone-compat.md).

Verified facts (2026-11-28):

- **Persephone side:**
  - Board API global `window.persephone`, bridge version 1.67.0 (`C:\projects\persephone\src\shared\board-bridge-version.ts`). Members are composed in `src/board-shim.ts`, one fragment per file in `src/board-shim/*-api.ts`.
  - Agent guides in `assets/guides/agents/boards/*.md` describe the API; `bridge-versions.md` records when each member was added.
  - Manifest parser: `src/shared/board/board-manifest-schema.ts`. Permissions: `board-permissions.ts` and `board-grant.ts` (`fileSystem: false | "board" | "full"`). Settings: `board-settings-declarations.ts` (types `string | boolean | number | enum`, string `multiselect`).
  - File paths: a relative path resolves against the board root; an absolute path is allowed by the `full` scope, by a dialog pick, or by a remembered folder/file grant (`src/main/board-file-access.ts:186-215`).
  - Theme: only `--p-*` CSS variables (`src/renderer/theme/p-vars.ts`, `theme/token-vars.ts`) plus `persephone.onThemeChange`. There is no dark/light class.
  - CSP: same as ours, except `worker-src 'self'` and `connect-src 'self'` always.
  - Board AI vision: `persephone.aiVision.expose(root)` / `createElements(...)` (`src/board-shim/ai-vision-api.ts`). It is built on `ai-vision/remote`: the page posts the root's shape (`aiVision.register`) and the host forwards calls back as remote requests. The agent sees it as `pages[i].editor.app`.
- **This extension:**
  - Already depends on `ai-vision`, which exports `./remote` (`node_modules/ai-vision/package.json`).
  - The host side already has fs, execute, network, document sync, settings, state, the debug channel and page commands. Most of that stays; the webview-facing API and the manifest vocabulary change.

## Goals

- `window.persephone` in every board page, carrying the supported subset (listed in US-037), with
  `persephone.version` set to the Persephone bridge version we mirror.
- The manifest read with Persephone's meaning. The one deliberate difference: a missing
  `permissions` still grants nothing here.
- `--p-*` theme variables and metric tokens in every board, mapped from `--vscode-*`, so boards
  style the same way in both hosts.
- Board AI vision: `persephone.aiVision.expose(...)` makes a board's own model drivable by the
  agent through our `call` tree.
  (`persephone.call` itself was kept absent here; US-054 reversed that decision and provides it, gated by `appScripting`: see doc/persephone-subset.md section 2.7.)
- Samples, the Tasks board, templates and guides migrated. Our own `boardApi` is removed.
- **Exit:** the sample boards and the Tasks board work in the VS Code test instance **and**, copied
  unchanged, in Persephone.

## Decisions (made while planning, 2026-11-28)

- **Version.** `persephone.version` reports the Persephone bridge version whose subset we mirror
  (pinned in US-037, starting from 1.67.0). A board whose `minBridgeVersion` is above it is refused,
  with an issue that says why. A member that is absent here is listed in our guide's absent list.
- **Absent, not stubbed.** An unsupported member is `undefined`, never a function that throws, so
  `?.` feature checks work.
- **Permissions.**
  - Flags `fileSystem` (`false | "board" | "full"`), `execute`, `network` (`false | "internet" | "full"`) and `openExternal` are acted on. Other Persephone flags are parsed and ignored (their members are absent).
  - Our `"workspace"` scope and `fileSystemWrite` are removed.
  - Folder access outside the board uses Persephone's picks and `rememberFolder`/`rememberFile` grants.
  - Grants stay in our trust prompt and grant store (re-prompt on widening).
- **Settings.** Persephone types (`enum`, string `multiselect`). Secrets move to `persephone.var.*`
  (SecretStorage). Our `options` on string/number and `secret: true` are removed.
- **Editor boards.** `editorKind: "content-host"` boards use `persephone.host.*` over today's
  document sync; VS Code owns dirty, undo and save. `simple` editor boards use `getFilePath()` +
  `readFile`.
- **Theme.** One injected stylesheet maps every pushed `--p-*` colour to a `--vscode-*` variable,
  and sets the metric tokens to Persephone's values. `getTheme().isDark` comes from the body class.
- **Discovery stays ours** (workspace `.boards/`, configured folders, user storage). Persephone
  opens such a folder through its normal open + trust flow.

## Linked Tasks

Task documents are written when each task is investigated (sonnet-dev flow).

| Task | Title | Depends on | Status |
|---|---|---|---|
| [US-037](../tasks/US-037-subset-contract/README.md) | Subset contract: pin the bridge version; the exact member list (signatures, shapes, error codes) verified against Persephone source; the absent list. Contract: [persephone-subset.md](../persephone-subset.md) | — | done |
| [US-038](../tasks/US-038-manifest-permissions/README.md) | Manifest and permissions on Persephone semantics (flags, `minBridgeVersion` gate, `editorKind`, settings types, picks and remembered grants) | US-037 | done |
| [US-039](../tasks/US-039-persephone-core/README.md) | `window.persephone` core: injection, `version`/`view`/`locale`/`i18n`, `storage`, `pageState`, `settings`, `var`, `notify`, `clipboard`; theme (`theme`/`getTheme`/`tokens`/`onThemeChange`) and the `--p-*` stylesheet | US-038 | done |
| [US-040](../tasks/US-040-editor-boards/README.md) | Editor boards: `getFilePath`, `host.*` (content-host), `page.visible`/`onVisibilityChange`, `setModified`/`onSaveRequest` where VS Code allows | US-039 | done |
| [US-041](../tasks/US-041-files-opening/README.md) | Files and opening: `readFile`/`writeFile`/`listFolder`/`watch`/`trashFile`/`getFileAccess`, dialogs, `rememberFolder`/`rememberFile`, `openRawLink`, `openContent` | US-039 | done |
| [US-042](../tasks/US-042-processes-network/README.md) | Processes and network: `execute`/`executeNode`/`getJobs` with Persephone's job handle; `fetch` returning a `Response` | US-039 | done |
| [US-043](../tasks/US-043-board-ai-vision/README.md) | Board AI vision: `persephone.aiVision.expose`/`createElements` via `ai-vision/remote`; the exposed model mounted as `boards.pages["pN"].app` in the `call` tree | US-039 | done |
| [US-044](../tasks/US-044-migration/README.md) | Migration: samples, Tasks board, templates and `boards.create`, agent guides, README, CLAUDE.md design rules; remove `boardApi` | US-040–US-043 | done |
| US-045 | Exit check: samples and Tasks board in the VS Code test instance and, unchanged, in Persephone | US-044 | done |

## Persephone-side follow-ups (in the Persephone repo, implemented by the user)

Not blockers for this epic. They make the move smoother and are generic Persephone features:

1. **Project folder:** a board at `<root>/.boards/<name>` may read `<root>`, either under
   `"board"` or through a new scope, with something like `getProjectFolder()`. Until then our Tasks
   board needs `"full"` or a one-time folder pick.
2. **Boards panel lists `<Explorer root>/.boards/*`**, untrusted ones offered with "Trust".
3. **`worker-src blob:`** in the board CSP, so blob workers behave the same in both hosts. The
   other way to settle it: our guide forbids blob workers (decide in US-037).

## Exit check

- [x] Every member on the US-037 list behaves as in Persephone (shape and errors) in the VS Code
      test instance; every absent member is `undefined`.
- [ ] The five sample boards and the Tasks board, copied unchanged into Persephone and trusted,
      work there.
- [x] A board exposing `persephone.aiVision` is driven by the agent through `boards.pages[...].app`.
- [x] No `boardApi` left in source, samples, templates or guides; `npm test` passes.

**2026-11-28:** VS Code half verified in the isolated dev instance (US-039, US-040, US-043, US-044 verification
sections); `npm test` 1709 + 9 + 4 passing. The Persephone run (second item) was not performed by the agent; the user
asked to complete the epic.
