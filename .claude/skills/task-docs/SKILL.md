---
name: task-docs
description: The YAML frontmatter format of this repo's task and epic documents (doc/tasks/US-XXX-*/README.md, doc/epics/EPIC-XXX.md). Use whenever you create a task or epic document, change a task's or epic's status, or complete one, so the frontmatter stays the machine-readable truth a tasks board can be built from.
---

# Task and epic frontmatter

Every task document (`doc/tasks/US-XXX-short-name/README.md`) and epic document
(`doc/epics/EPIC-XXX.md`) starts with a YAML frontmatter block. The frontmatter is the
**machine truth**: a tasks board (a Persephone board, the custom editor for
`doc/active-work.md`, see the roadmap) builds its grid from these fields alone, without
reading the document body. The dashboard (`doc/active-work.md`) and the epic's task table must
agree with it.

The workflow itself (when to create a task, the review gate, completion) is in `CLAUDE.md`. This
skill only defines the fields.

## Task document

```yaml
---
id: US-012
kind: task
title: Read-only fs bridge feature
status: planned
epic: EPIC-003
priority: high
dependsOn: [US-011]
created: 2026-11-28
updated: 2026-11-28
---

# US-012: Read-only fs bridge feature
```

| Field | Required | Format | Rules |
|---|---|---|---|
| `id` | yes | `US-###` | Matches the folder name prefix. Sequential, never reused. |
| `kind` | yes | `task` | |
| `title` | yes | one-line string | Equals the H1 text after `US-###: `. Quote it if it contains `: ` or starts with a backtick. |
| `status` | yes | enum, see below | |
| `epic` | if under an epic | `EPIC-###` | The epic must exist in `doc/epics/`. |
| `priority` | no | `high` \| `medium` \| `low` | |
| `dependsOn` | no | list of `US-###` | Tasks that must be implemented first. |
| `notBefore` | no | `YYYY-MM-DD` | Only for **Scheduled** tasks: must not start before this date. |
| `created` | yes | `YYYY-MM-DD` | The day the document was created. |
| `updated` | yes | `YYYY-MM-DD` | Bump on every status change or content change. |
| `completed` | when `done` | `YYYY-MM-DD` | The day the user's "let's complete the task" (or the epic's completion) ran. |
| `tags` | no | list of lowercase words | Free vocabulary (`bridge`, `editor`, `docs`, ...). |

Task `status`:

| Status | Meaning | Dashboard |
|---|---|---|
| `planned` | Document written, waiting for review ("let's implement" not given yet) | Planned or Active, `[ ]` |
| `ready` | Plan reviewed and approved; implementation not started | Active, `[ ]` |
| `implementing` | Implementation in progress | Active, `[ ]` |
| `implemented` | Built and agent-verified; waiting for the user's test or the epic's exit check | Active, `[ ]` |
| `done` | Completed by the user's "let's complete the task" or the epic's completion | `[x]`, then moved to a completed list |
| `abandoned` | Stopped without being delivered; keep the document and say why in it | removed from Active, listed as abandoned |

A Scheduled task is `planned` with `notBefore` set.

## Epic document

```yaml
---
id: EPIC-003
kind: epic
title: Bridge and permissions
status: active
phase: 3
created: 2026-11-28
updated: 2026-11-28
---

# EPIC-003: Bridge and permissions
```

| Field | Required | Format | Rules |
|---|---|---|---|
| `id` | yes | `EPIC-###` | Matches the file name. |
| `kind` | yes | `epic` | |
| `title` | yes | one-line string | Equals the H1 text after `EPIC-###: `. |
| `status` | yes | `planned` \| `active` \| `done` \| `abandoned` | `done` only after the exit check passed and the user completed it. |
| `phase` | yes | integer | The roadmap phase number. |
| `created`, `updated`, `completed` | as for tasks | `YYYY-MM-DD` | |
| `tags` | no | list | |

The epic's task list is derived from the tasks' `epic` field; the epic's Linked Tasks table is the
human-readable copy and must agree with it.

## Rules

- The frontmatter is the **first thing in the file**: `---` on line 1, then the fields, then
  `---`, then a blank line and the H1.
- Plain YAML only: scalars, `[a, b]` flow lists, no nested maps, no multi-line strings. A board
  parses it with a small reader, not a full YAML library.
- Do not repeat frontmatter facts as `**Status:**` / `**Priority:**` / `**Started:**` /
  `**Completed:**` lines in the body; they drift. Body links (the epic link, "Depends on" with
  reasons) are fine.
- Keep custom fields someone else added; do not invent new ones without adding them here.
- When a status changes, change `status` and `updated` in the same edit as the dashboard line.
- Small tasks without a document (CLAUDE.md "Auto-task creation") exist only on the dashboard and
  are not on the board.
