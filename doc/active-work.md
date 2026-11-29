# Active Work Dashboard

Overview of all active and planned epics and tasks.

- Direction and phases: [`/doc/roadmap.md`](roadmap.md)
- Epic docs live in [`/doc/epics/`](epics/)
- Completed tasks: [`/doc/tasks/completed.md`](tasks/completed.md); completed epics: [`/doc/epics/completed.md`](epics/completed.md)
- Ideas and future concepts: [`/doc/tasks/backlog.md`](tasks/backlog.md)

## Active

- [ ] US-036 Boards tree: mark a board that is the default editor ("default editor" before its description); Tasks board
  polish (fixed toolbar, details dialog, right-click menu, grouped indent, grey icon); Persephone activity-bar icon
- [ ] US-060 Boards view name "Persephone Boards", so the sidebar header reads "PERSEPHONE BOARDS" instead of
  "PERSEPHONE BOARDS: BOARDS"

## Planned

*(none)*

## Scheduled

Tasks that must not start before a date. When the date arrives, move the entry to **Active** (or
**Planned**) and investigate it as usual.

*(none)*

---

## How This Dashboard Works

### Structure

Each section (Active / Planned) lists epics as top-level items and tasks as sub-items:

```
- **EPIC-XXX** — [Title](epics/EPIC-XXX.md)
  - [ ] US-YYY: Task title
  - [x] US-ZZZ: Completed task title
- *(no epic)*
  - [ ] US-AAA: Standalone task
```

### Scheduled work

The **Scheduled** section holds tasks with a not-before date, written as `**YYYY-MM-DD**` at the
start of the entry and sorted by date. Agents reading the dashboard should mention any entry whose
date has passed. When it is due, move it to Active or Planned.

### Starting work

1. Move an epic or task from **Planned** to **Active**
2. Mark the task `[ ]` → `[x]` when done

### Completing a standalone task (no epic)

1. Mark task `[x]` in Active section
2. Move it to [`/doc/tasks/completed.md`](tasks/completed.md)
3. Remove from this dashboard

### Completing an epic

1. All tasks under the epic should be `[x]`
2. Move the entire epic block (with tasks) to [`/doc/epics/completed.md`](epics/completed.md)
3. Remove from this dashboard

### Creating new work

- **New epic:** Add to Planned with link to its doc in `/doc/epics/` — only when it is genuinely next
  up. A recorded idea belongs in [`/doc/tasks/backlog.md`](tasks/backlog.md).
- **New task (with epic):** Add as sub-item under the epic
- **New task (standalone):** Add under `*(no epic)*`

### Task ID Format

`US-XXX` — sequential number, starting at `US-001`. `EPIC-XXX` — sequential number, starting at `EPIC-001`.
