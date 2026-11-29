# Persephone Boards for VS Code — Agent Instructions

A VS Code extension with two halves in one package:

1. **Boards**: HTML/JS mini-apps in VS Code. They show in a Boards panel, open as editor tabs or
   sidebar views, and can be bound to file types as the default editor. Typical boards are simple
   tools an agent writes: file viewers, report boards, dev-tool boards that run scripts or shell
   commands through the host. The folder and `board-manifest.json` shape come from
   [persephone-boards](https://github.com/andriy-viyatyk/persephone-boards), and boards run in Persephone unchanged:
   `window.persephone` is a strict subset of Persephone's board API (see [doc/persephone-subset.md](doc/persephone-subset.md)
   and EPIC-008). Persephone-only members are absent (`undefined`) and Persephone-only manifest keys are parsed and
   ignored with a warning.
2. **Agent control**: one `call` tool, served as a VS Code chat tool (`persephone_call`, `#persephone`) and as the
   `persephone-vscode` MCP server (a per-window localhost server plus a stdio bridge), built on
   [ai-vision](https://github.com/andriy-viyatyk/ai-vision). It covers VS Code commands, settings,
   editors, terminals and diagnostics, plus board create/inspect/debug and CDP screenshots from an
   isolated test instance.

Direction, platform constraints and phases: [doc/roadmap.md](doc/roadmap.md). Read it before
planning any feature.

## Quick Start

1. Read this file completely
2. Read [doc/roadmap.md](doc/roadmap.md)
3. Check [doc/active-work.md](doc/active-work.md) for current work

## Delegate to Sonnet by default (IMPORTANT)

Use the [`sonnet-dev`](.claude/skills/sonnet-dev/SKILL.md) skill for task investigation, task
documents, implementation and completion doc updates: they run in Sonnet subagents
(`Agent` tool, `model: "sonnet"`). The main session spends its budget on:

- epic plans and epic documents
- reviewing every Sonnet task document against the source before implementation
- verifying results in the isolated VS Code test instance (CDP screenshots, console, extension host)
- fixing bugs and visual defects the user reports — do not delegate these

When the user asks to run an epic autonomously, the main session's plan review replaces the user's
"let's implement" gate below; decisions that are genuinely the user's (naming, publishing, scope)
are still asked.

## Task Workflow (IMPORTANT)

### Finding work

On "let's work on tasks": read [doc/active-work.md](doc/active-work.md) (Active/Planned, plus any
**Scheduled** entry whose date has passed; mention it). If it is empty, ask the user. Before
starting, ask: "The next task is '[Task Title]'. Proceed, or pick a different one?" and wait.

### Auto-task creation

Work given without a defined task:
- **Small** (single fix): no task document; add an entry to **Active** in the dashboard with the
  next `US-XXX` ID.
- **Large** (multiple files): create `doc/tasks/US-XXX-short-name/README.md` (from
  [the template](doc/tasks/_template/README.md)) and a linked **Active** entry.
- Relates to an active epic: list it under that epic.
- Before committing, make sure a dashboard entry exists.

### Dashboard rules (STRICT)

Keep [doc/active-work.md](doc/active-work.md) current at every stage, and change the task's or
epic's frontmatter `status` / `updated` in the same edit (the frontmatter is the machine truth; see
the [`task-docs`](.claude/skills/task-docs/SKILL.md) skill):
- **Task document created:** add a linked entry under **Active**, **Planned** or **Scheduled**
  (`**YYYY-MM-DD**` prefix).
- **Work starts on a Planned task:** move it to Active.
- **Task completed:** mark `[x]`. A standalone task moves to `doc/tasks/completed.md`. An epic task
  stays until its epic completes, then the whole epic block moves to `doc/epics/completed.md`.

### Creating a new task ("Let's create a task for ...")

Write a thorough task document **before** implementing:

1. Create `doc/tasks/US-XXX-short-name/README.md`, starting with the YAML frontmatter defined by the
   [`task-docs`](.claude/skills/task-docs/SKILL.md) skill (`status: planned`).
2. Investigate deeply: the relevant source, the VS Code API docs for anything new, and the matching
   Persephone code when porting board behaviour.
3. Sections: **Goal**, **Background**, **Implementation plan** (a checklist with file paths),
   **Concerns / Open questions**, **Acceptance criteria**.
4. Add the dashboard entry (linked), under its epic if any; update the epic's task table.
5. Present the document to the user and highlight the concerns.
6. **Wait for review. Do NOT implement** until the user says "let's implement".

### Epics

Each roadmap phase becomes an epic (`doc/epics/EPIC-XXX.md`) when work on it starts. The epic doc
has Status, Overview, Goals, Linked Tasks (table) and an exit check. Tasks under an epic stay `[ ]`
(implemented, unverified) until the epic's exit check passes.

### During implementation

- Update the task's progress checklist.
- Ask when uncertain.
- Do NOT commit automatically; wait for the user to request commits.

### Completing a task (user-initiated)

Do not run completion steps automatically; the user tests first. On "let's complete the task":
verify the acceptance criteria, update the README / developer docs touched by the change, then
update the dashboard. Ask before deleting a task folder.

### Commit messages: co-author attribution

Attribute every agent that produced any part of the work:

- Claude (main session or any subagent, whatever the model) → `Co-Authored-By: Claude <noreply@anthropic.com>`
  — one line, no model name.
- Codex → `Co-authored-by: Codex <noreply@openai.com>`

## Commands

- `npm run typecheck` / `npm run lint` / `npm run compile` (esbuild to `dist/`) / `npm run watch`
- `npm test` (compiles, lints, runs the smoke test in VS Code 1.106.3)
- `npm run package` (`.vsix`)
- Releasing: push a `vX.Y.Z` tag; the [`release`](.claude/skills/release/SKILL.md) skill has the steps
  ([doc/releasing.md](doc/releasing.md))

## Design rules

- **Board rules in one place.** Manifest parsing, permission defaults and file-mask matching live in
  one module (`src/board/`). No ad-hoc manifest reads elsewhere. A manifest without `permissions`
  gets **no** permissions.
- **The webview is untrusted.** Every privileged action (fs, process, network, VS Code API) runs in
  the extension host, behind the board's manifest `permissions`.
- **One job per module.** See the roadmap's architecture table; a new feature gets a new
  collaborator rather than growing an existing file.
- **Agent surface = ai-vision tree.** Add capability as nodes with `$help` under `call`, never as
  extra tools. The chat tool and the `persephone-vscode` MCP server (EPIC-009) are two
  transports over the same tree; neither gets capabilities of its own. The MCP server is off by default and listens on 127.0.0.1 only with a token; enabling it is the user's grant, and its calls run
  without per-call confirmation, as in Persephone (Restricted Mode still refuses non-reads in an untrusted workspace).
- **Vision never uses the user's own VS Code.** CDP only attaches to the isolated test instance
  (own `--user-data-dir`, random localhost port, user-approved launch).
- **Board API = Persephone's names and signatures.** Never add a board-facing member Persephone does not have;
  absent members are `undefined`, and the host differences are documented in `guides["boards-api"]`.
- **Board styling.** Boards use the Persephone `--p-*` variables and link `board-base.css` (master in
  `templates/_shared`, copied into every board; a test fails on drift); see
  [doc/persephone-subset.md](doc/persephone-subset.md) section 5. The extension's own webviews (such as the Board
  Settings page) keep the VS Code `--vscode-*` variables. Never hardcode colors in either.
- **TypeScript**, direct imports (no barrels), descriptive names.
- **Layout.** `src/extension.ts` only wires modules; webview code goes in `src/webview/`; the MCP server, bridge and
  setup command in `src/mcp/`; tests in `src/test/`.
