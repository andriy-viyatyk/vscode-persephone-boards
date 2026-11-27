---
name: sonnet-dev
description: The default way to do task work in this repo. Delegate task investigation, task documents, implementation and completion doc updates to Sonnet subagents; Claude (the main session) plans epics, reviews every task document against the source, supervises, and verifies the result in the isolated VS Code test instance. Use for any task big enough to need a document, and whenever the user says "use sonnet" or asks for autonomous epic work.
---

# Sonnet-delegated development

Sonnet does the reading and the typing. You (the main session) decide whether the plan is right
and whether the result works. **Target: you do 10–20% of the work** — epic plans, plan reviews,
verification, and bugs the user reports.

Delegation uses the `Agent` tool with `model: "sonnet"` and `subagent_type: "general-purpose"`.
A subagent starts with **no** context: it does not see this conversation, and only what the prompt
says reaches it. `CLAUDE.md` is loaded for it, but name every other file it must read.

## Who owns what

| Work | Owner |
|---|---|
| Epic plan and epic document | **You** |
| Task investigation and writing the task document | Sonnet (session A) |
| Reviewing the task document against the source | **You** |
| Applying review corrections | Sonnet (session A, continued via `SendMessage`) |
| Implementation | Sonnet (session B, a fresh agent) |
| Verification in the isolated test instance (screenshots, console, extension host) | **You** |
| Fix-ups from verification | Sonnet (session B, continued) — or you, for a few lines |
| Bugs and visual defects the user reports | **You**, directly |
| Completion doc updates (README, developer docs) | Sonnet, on your instruction |

## Output contract — the economic rule

Everything a subagent returns lands in your context. Every prompt ends with an output contract:
the real artifact goes to disk, the reply is tiny. Never ask it to "show the plan" — ask it to write
the document and reply with the path and a ≤10-line summary.

## The steps

### 1. Investigate (session A)

Spawn a Sonnet agent. Brief it with: the task ID and title, the epic document path, the roadmap,
the files/folders and sibling repos you already know are relevant (e.g. `C:\projects\persephone`
for board code, `C:\projects\persephone-boards` for board format, `C:\projects\ai-vision`), the
epic decisions it must respect, and this contract:

> Read `CLAUDE.md`, `doc/roadmap.md`, and `doc/epics/EPIC-XXX.md` first. Write the task document to
> `doc/tasks/US-XXX-short-name/README.md`, starting with the YAML frontmatter from
> `.claude/skills/task-docs/SKILL.md` (`status: planned`), with the sections CLAUDE.md requires (Goal, Background,
> Implementation plan as a checklist with file paths, Concerns / Open questions, Acceptance
> criteria). Investigate thoroughly; every claim about existing code, VS Code APIs or Persephone
> behaviour must be verified against the source or official docs — no guessed paths or APIs. Record
> findings in the document as you verify them, not at the end. Do not implement. Do not commit.
> Update the task's line in `doc/active-work.md` to link the document. Reply with only the document
> path and a ≤10-line summary.

Record the agent's ID — you continue it in step 3.

### 2. Review the plan — where your budget goes

Read the document in full and **verify its load-bearing claims** against the source and VS Code
API (`node_modules/@types/vscode` once it exists). Typical defects: an API that does not exist or
behaves differently, a manifest field Persephone does not have, a missing CSP/permission concern,
a design-rule breach (board rules outside the one module, privileged work in the webview, a god
file, extra MCP tools). Write findings as corrections, must-fix first, each citing the proof.

If the user is supervising, show the review. In **autonomous mode** (the user asked to run the
epic autonomously) your review replaces the user's "let's implement" gate — but still stop and ask
for a decision that is genuinely the user's (naming, publishing, scope changes).

### 3. Corrections (session A)

`SendMessage` to the session-A agent with the findings, plus:

> Apply these corrections to the task document. For each finding, fix it or reply why it does not
> apply — do not skip one silently. Do not implement. Reply with only a ≤10-line list of changes.

Check with `git diff -- doc/tasks/<folder>/README.md` (the diff, not the whole document).

### 4. Implement (session B, fresh agent)

A new Sonnet agent, so it starts clean with the reviewed plan as the complete handoff:

> Read `CLAUDE.md`, then `doc/tasks/US-XXX-short-name/README.md` in full. It is a reviewed plan —
> implement it as written, ticking its checklist as you go. Follow CLAUDE.md's design rules. Do not
> commit. Run `npm run compile`, `npm run lint` and `npm test` (whichever exist) and fix what they
> report. Do not launch VS Code windows yourself unless the plan says so. Reply with only a ≤15-line
> summary: files changed, commands run with results, anything not completed.

Run long agents in the background and do other planning meanwhile; do not poll.

### 5. Verify — this is yours

1. `git status --short`: did it touch what the plan said, and nothing else?
2. Re-run the build/lint/test commands yourself if the summary is vague.
3. Read only the risky files you flagged in step 2.
4. **See it work.** Launch the isolated test instance (CDP on `127.0.0.1:9333`, extension host
   inspector on 9334, `--extensionDevelopmentPath=<repo>`, own `--user-data-dir`), then use the
   `chrome-devtools` MCP: screenshot, console messages, snapshot. Check the acceptance criteria that
   are visible. Close the instance when done. The user pre-approved launching it any time.
5. Defects go back to the session-B agent via `SendMessage` with the evidence (screenshot finding,
   console error); a few-line fix you may do yourself.
6. Report what you verified and what you did not — never imply more.

### 6. Completion

Per CLAUDE.md: epic tasks stay `[ ]` until the epic's exit check passes; completion steps run when
the user says so. Doc updates at completion may be delegated to Sonnet with an output contract.

## Rules that survive delegation

Restate in prompts, and hold yourself accountable:

- **Never commit** unless the user asks.
- **Do not launch** the user's own VS Code or attach to it; the test instance is yours, not Sonnet's,
  unless a plan step explicitly needs it.
- **Board rules in one module; webview untrusted; one job per module** (CLAUDE.md design rules).
- **Theme colours only via `--vscode-*` variables** in webviews.

## When not to delegate

- Epic planning and epic documents.
- A bug or visual defect the user reports.
- A few lines in a file you already have open.
