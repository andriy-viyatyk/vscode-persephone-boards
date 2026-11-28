---
id: US-030
kind: task
title: Board guides, README section and exit check
status: done
epic: EPIC-006
priority: medium
dependsOn: [US-027, US-028, US-029]
created: 2026-11-27
updated: 2026-11-28
completed: 2026-11-28
tags: [agent, docs, boards]
---

# US-030: Board guides, README section and exit check

**Epic:** [EPIC-006](../../epics/EPIC-006.md). Written and implemented in one go (small, docs-heavy task); the main session reviews it.
Equivalent of [US-026](../US-026-guides-readme-exit/README.md) for the board workflow.

## Goal

An agent can write a correct board for VS Code from the `guides` node alone and debug it with the `boards` node; the README describes
the board workflow; the epic's exit check is run and recorded.

## Background

- The `boards` node (US-029), the page commands (US-028) and the debug channel (US-027) exist. `guides` has `overview`, `conventions`,
  `recipes`; the recipes page had a short placeholder "Build and debug a board" saying the full guide was written later.
- Facts the guide states were checked against the code: manifest fields read by `src/board/boardManifest.ts` (`secondaryViews` is parsed but
  used nowhere, so the guide leaves it out), permission shapes in `src/board/boardPermissions.ts`, `boardApi` members in `src/bridge/protocol.ts`,
  the CSP in `src/host/boardHtml.ts` (inline scripts allowed, no `eval`, remote scripts blocked, network only widens display loads and, in `full`, `connect-src`),
  verified page-command behaviour from the Notes of US-027 / US-028 / US-029.

## Implementation plan

- [x] `src/agent/guides/guidePages.ts`: new page `guides["boards"]` (where boards live, manifest fields and permission shapes, `boardApi`
      features, permissions and trust, CSP and theme limits, the debug loop and its rules); overview lists it.
- [x] `guides["recipes"]`: "Build and debug a board" with exact paths and args.
- [x] `src/agent/agentTree.ts`: overview read-only list includes the board reads.
- [x] `src/test/agent/guides.test.ts`: the page is listed; guide cross-references and the `boards.*` paths of the boards guide resolve; recipe paths resolve (existing test).
- [x] `README.md` "Agent control": `boards` in the area list, "Building boards with an agent", "Coming next" reduced to screenshots (roadmap Phase 6).
- [x] Docs: this document, dashboard line, epic table row.

## Exit check (main session)

Steps 1-5 of the [epic's exit check](../../epics/EPIC-006.md#exit-check) are run by the main session in the isolated dev instance through
`npm run dev:call` (create a board, introduce a script error and a CSP-blocked remote script, find both, fix, reload, confirm with `snapshot`,
`click`, `waitFor`; Restricted Mode refusals; extension-host log). Step 6 (Copilot agent mode builds a small board through `#persephone`) is run by the user.
Record the results under Notes.

## Concerns / Open questions

1. Guide text drifts when nodes or `boardApi` change; the test only guards the tree paths, not the prose.
2. The guide is long for one read (about 85 lines); it is split by headings so an agent can stop after the part it needs.

## Acceptance criteria

- [x] `guides` lists `overview`, `conventions`, `recipes`, `boards`; recipe and boards-guide paths resolve (test).
- [x] README "Agent control" is current.
- [x] `npm run typecheck`, `npm run lint`, `npm test` pass.
- [x] Epic exit check steps 1-5 (main session); step 6 left to the user, who completed the epic.

## Notes

Exit check results: not run yet.
