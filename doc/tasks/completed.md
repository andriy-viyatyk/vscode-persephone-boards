# Completed Tasks

Completed tasks, newest first.

| ID | Title | Epic | Notes |
|----|-------|------|-------|
| US-067 | Release workflow: a `v*` tag publishes the same `.vsix` to the Visual Studio Marketplace and Open VSX with Trusted Publishing (no tokens) and creates a GitHub Release; `release` skill and `doc/releasing.md` | — | No task document. Registrations set up 2026-11-29 (GitHub environment `release`, Marketplace policy, Open VSX trusted publisher) |
| US-066 | Drop the Marketplace `preview` flag; README links to the site (Persephone boards page, ai-vision, board catalog) and no "early development" status | — | No task document |
| US-036 | Boards tree marks a default editor ("default editor" before its description); Tasks board polish (fixed toolbar, details dialog, right-click menu, grouped indent, grey icon); Persephone activity-bar icon | — | No task document. Shipped with EPIC-008 (`53d9b74`) and later commits (icons in US-055); closed 2026-11-29 after checking each part in the code |
| [US-065](US-065-board-busy/README.md) | Board busy retention: `persephone.setBoardBusy` / `getBoardBusy`, busy rows blue with `busy ·` in the Boards tree, busy-board count badge on the activity-bar icon | — | Verified in VS Code 2026-11-29: busy row and badge on/off, a busy reload keeps the job and `getJobs()` re-finds it, a non-busy reload and closing the tab stop it; "D" + busy, count 2 and sidebar boards by tests |
| US-064 | Boards view: Search Boards title button (quick pick of all boards with Boards / Editors separators; searches name, description and file masks); default-editor "D" badge without colour | — | No task document. Verified in VS Code 2026-11-29: button, sections, filtering |
| US-063 | Boards view: each group splits into Boards (apps) and Editors (boards with `fileMasks`, collapsed) | — | No task document. Verified in VS Code 2026-11-29 |
| US-062 | Agent guide: always create a meaningful `icon.svg` for a new board; the board watcher also picks up `index.html` and icon files written after the manifest | — | No task document; the watcher fix came from the user's "no index.html" report |
| [US-061](US-061-auto-default-editor/README.md) | Boards with file masks become the default editor automatically | — | Verified in VS Code 2026-11-29: automatic User-scope association, board opens on click, Open With lists the board, a user override is not re-applied after reload, text fallback without the board; untrusted, agent create and cleanup by tests |
| US-060 | Boards view name "Persephone Boards" (header no longer "Persephone Boards: Boards") | — | No task document |
| [US-059](US-059-board-toolbar-footer/README.md) | Board toolbar and footer: `persephone.toolbar`, `persephone.statusBar`, `persephone.setStatusText` | — | Verified in VS Code 2026-11-29: all control types, actions and host-owned values, agent click and snapshot, Ctrl+P in the input, dark/light, narrow view, lazy icons, breadcrumb order; plus the Simple Browser fallback fix |
| [US-058](US-058-settings-workspace-boards/README.md) | Settings page: This Workspace board list | — | Verified in VS Code 2026-11-29: section, live update, invalid entry dimmed, Remove; Restricted Mode note by tests |
| [US-057](US-057-add-board-all-workspaces/README.md) | Board lists for This Workspace and All Workspaces (offer to add an opened board) | — | Verified in VS Code 2026-11-29: offer, Add Board pick, both lists add/remove, offer returns after remove, editor-title button; "Folders" group renamed "All Workspaces" |
| US-056 | Short README for the Extensions page; detailed user docs moved to `guides/` | — | No task document |
| US-055 | Icons: outline activity-bar icon; Persephone colour icon as the extension icon | — | No task document |
| [US-054](US-054-board-call/README.md) | Board `persephone.call(path, options?)` over the agent call tree (`appScripting`) | — | Verified in VS Code 2026-11-29: command, setting read, blocked path; no-flag and Restricted Mode by tests |
