---
id: US-037
kind: task
title: "Subset contract: pin the bridge version, the member list and the absent list"
status: done
epic: EPIC-008
priority: high
created: 2026-11-28
updated: 2026-11-28
completed: 2026-11-28
tags: [bridge, compat, docs]
---

# US-037: Subset contract: pin the bridge version, the member list and the absent list

**Epic:** [EPIC-008](../../epics/EPIC-008.md). Documentation and investigation only: no source change.
**Deliverable:** [doc/persephone-subset.md](../../persephone-subset.md), the contract the implementation tasks
US-038 to US-043 follow and US-044 turns into agent guides.

## Goal

Write down, verified against Persephone source, exactly what `window.persephone` contains in this extension, so that a board
written against it runs unchanged in Persephone:

- the Persephone bridge version we mirror and the rule for `persephone.version`;
- for every member we provide: signature, parameters, limits, return shape, sync or Promise, events and replay, errors
  (`.code` and message), the manifest permission that gates it, a Persephone `file:line` citation and the existing
  extension code it reuses;
- every other `persephone.*` member, listed as **absent**;
- the manifest semantics (flags, `minBridgeVersion` gate, settings declarations, path rules) for US-038;
- the `--p-*` theme (every colour and metric token, a `--vscode-*` source for each, the `getTheme()` shape);
- the CSP differences and a proposal for blob workers;
- the questions the source could not settle.

## Background

- Decision (user, 2026-11-28, [EPIC-008](../../epics/EPIC-008.md)): VS Code follows Persephone. Missing members are
  `undefined`, never stubs. Our own `boardApi` is removed in US-044.
- Persephone side read from `C:\projects\persephone` at bridge **1.67.0**: the page API (`src/board-shim.ts` and
  `src/board-shim/*-api.ts`), the host handlers (`src/main/board-host/rpc/*.ts`, `src/renderer/editors/board/frame/*.ts`),
  the manifest and permissions (`src/shared/board/*.ts`, `src/main/board-file-access.ts`), the theme
  (`src/renderer/theme/*`, `src/renderer/editors/board/board-theme.ts`), the CSP (`src/main/board-protocol-service.ts`) and the
  agent guides (`assets/guides/agents/boards/*.md`, including `bridge-versions.md`).
- Extension side compared: `src/webview/boardApi.ts`, `src/bridge/*`, `src/board/*`, `src/fs/*`, `src/execute/*`,
  `src/network/*`, `src/permissions/*`, `src/settings/*`, `src/host/boardHtml.ts`.
- Research and the member fit table: [research/persephone-compat.md](../../research/persephone-compat.md) (its "Revised direction"
  section is current). The contract supersedes its table where they differ (see "Findings that changed the plan").

## Implementation plan

- [x] Read the Persephone page shim (`board-shim.ts`, every `board-shim/*-api.ts`) and list every member `composeApi` receives.
- [x] Read the host handlers for each provided member (storage, page state, settings, vars, files, dialogs, watch, execute,
      fetch, content host, `openContent`, `openRawLink`, AI vision) and record limits, error codes and messages.
- [x] Read `main/board-file-access.ts` completely and write the path rules, scopes, picks, remembered grants and the hosted-document
      exception.
- [x] Read the manifest parser, permission normaliser, settings parser, version gate and mask normalisers; write the field table,
      the gate and the settings rules with their citations.
- [x] Read the theme sources (`p-vars.ts`, `token-vars.ts`, `tokens.ts`, `board-theme.ts`, `default-dark`, `light-modern`) and
      write the colour list with a `--vscode-*` source and fallback for each, the graph values and the metric tokens.
- [x] Read the board CSP and compare it with `src/host/boardHtml.ts`; write the differences and the worker proposal.
- [x] Read `ai-vision/remote` (installed 1.5.1) and Persephone's renderer side (`ai-vision-bridge.ts`, `BoardAiVisionChannel.ts`,
      `notify-bridge.ts`); write the remote protocol (register, notify, request, response, validation, limits).
- [x] Compare each provided member with the existing extension module and write the "VS Code mapping" and "Gap" lines.
- [x] Write [doc/persephone-subset.md](../../persephone-subset.md).
- [x] Link this task from the dashboard and update the epic's task table.

## Findings that changed the plan

These are in the contract; they are listed here so the reviewer sees them first. Each is something the research table or the
epic text did not say.

1. **`persephone.state` is not our `boardApi.state`.** Our old `state` (persistent key-value) is `persephone.storage`. Persephone's
   `persephone.state` is a frame-shared state for secondary views and is **absent** here (open question 3).
2. **`fileSystem: "board"` includes write.** Persephone has no read-only level and no `fileSystemWrite`; `"workspace"` normalises
   to `false`. `"board"` and `openExternal` become privileged in the trust prompt.
3. **Object-form `permissions` require `minBridgeVersion` >= 1.30.0** or Persephone treats the board as incompatible. Our gate and
   every template must enforce and write it, or "runs unchanged in Persephone" fails for a reason nobody sees. `minAppVersion` is
   not enforced for local boards.
4. **`openContent` requires `editor`** (a Persephone editor id); the signature is `{ editor, language?, title?, content? }`.
5. **A missing file read rejects with `.code === "ENOENT"`**, not `not-found` (a dead branch in Persephone's `fileAccessError`).
   Boards that test the code depend on it.
6. **Permission errors split by path:** port RPCs (files, dialogs) are coded `permission-denied`; frame requests (`fetch`,
   `content.open`) are plain errors with the same message; `execute` reports it through the handle's `error` event.
7. **Our CSP is looser than Persephone's** for `network` boards (images, fonts, media, `connect-src` widening). Anything that works
   here must work there, so the widening is removed (US-042/US-039).
8. **Our limits that are stricter than Persephone's stay** (a board valid here is valid there): settings id pattern and caps,
   fetch method/header/size caps, the concurrency caps. Limits that are **looser** than Persephone's must be tightened: the state
   store size is measured with indentation like Persephone, `keys()` is sorted, and so on (listed per member).
9. **`P.view` is always `"main"`; `P.page` has only `visible`, `onVisibilityChange`, `setModified`; `P.host` has no `streamUrl`.**
10. **Simple editor boards cannot match `setModified`/`onSaveRequest`** under a `CustomTextEditorProvider`; the supported editor path
    is `editorKind: "content-host"` (open question 5).

## Concerns / Open questions

Full list with recommendations: section 8 of [persephone-subset.md](../../persephone-subset.md). The ones that need the user:

1. **Pin 1.67.0 now?** The number moves with Persephone; the contract states the rule for moving it.
2. **Privilege change:** `fileSystem: "board"` (read and write) and `openExternal` now ask for a grant; existing grants are invalidated
   once (the request hash changes). Acceptable?
3. **`persephone.state` absent:** keep it absent in this epic (recommended) or build a single-frame version later?
4. **`openContent` editor ids:** the proposed table (`monaco`/`text` -> text editor, `md-view` -> Markdown preview, others -> text,
   never reject).
5. **Simple editor boards:** content-host is the supported editor path in VS Code; a full dirty/save contract would need a
   `CustomEditorProvider` (outside this epic).
6. **Protected-write names** (`.git`, `.vscode`, `.claude`, `.boards`, `board-manifest.json`): keep only `.git` (recommended, matches
   Persephone) or keep all as a documented VS Code restriction.
7. **Workers:** forbid Web Workers in portable boards and keep `worker-src blob:` in VS Code, and schedule the Persephone CSP
   follow-up (`worker-src 'self' blob:`) so blob workers become portable. Needs the user's decision.
8. **To measure in the test instance (US-039):** when the `--vscode-*` variables exist relative to the first script, whether
   `data-vscode-theme-id` is present on `<body>`, `color-mix()` serialisation, whether file workers can start, and whether a
   nested same-origin frame loads.
9. **`var.show()`** rejects until the Board Settings page has a Variables section; **`executeNode`** runs on VS Code's Electron Node,
   not Node 24.

## Acceptance criteria

- [x] The pinned version (1.67.0), its source, and the rule for `persephone.version` are stated.
- [x] Every member provided (US-039 to US-043 groups) has signature, parameters, limits, return shape, sync/async, events and replay,
      errors, permission gate, a Persephone `file:line` citation and a VS Code mapping with its gap.
- [x] The absent list covers every `composeApi` key not provided, with its source file.
- [x] The manifest section covers the fields we act on, Persephone's normalisation, the `minBridgeVersion` gate, our one stricter rule,
      the fate of `fileSystem: "workspace"`, `fileSystemWrite`, settings `options` and `secret`, the settings declarations as
      Persephone parses them (including the stable identity), and the path rules from `board-file-access.ts`.
- [x] The theme section lists every `--p-*` colour with a `--vscode-*` source and fallback, the graph values, the metric tokens, the
      `getTheme()`/`tokens` shapes and the mechanism.
- [x] The CSP differences and a worker decision proposal are written.
- [x] The remote protocol of `persephone.aiVision` is described from `ai-vision/remote` and Persephone's renderer side.
- [x] Open questions are listed with recommendations.
- [x] The dashboard entry links this document and stays `[ ]` (verified at the epic's exit check, per `CLAUDE.md`).
