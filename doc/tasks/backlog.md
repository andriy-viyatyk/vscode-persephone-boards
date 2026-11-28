# Task Backlog

Ideas and future tasks not yet planned for implementation. The roadmap's
[Later](../roadmap.md#later) section lists the larger ones.

- [ ] **Board catalog** — install and update boards from a catalog repo's releases (our own, not
  persephone-boards).
- [ ] **Marketplace / Open VSX publishing.**
- [ ] **Proxy support for `network.fetch`** — honour `http.proxy` / `HTTPS_PROXY` (CONNECT tunnel) without
  losing the address check (US-020 ships without proxy support).
- [ ] **Agent `shell.run` via child process** — reliable command output for agents (reusing the pure parts of `src/execute/`); not in EPIC-005.
- [ ] **MCP server for agents outside VS Code chat** — now [EPIC-009](../epics/EPIC-009.md) (2026-11-28); dropped from the roadmap (2026-11-27): agents use the
  `persephone_call` chat tool. If needed later, it serves the same `call` tree. Design notes from the investigation:
  one server per window on 127.0.0.1 with a random port and token, registered with
  `registerMcpServerDefinitionProvider`, URL and token put into the window's terminals with
  `environmentVariableCollection` so one `.mcp.json` entry with `${VAR}` placeholders works for Claude Code; Codex has
  no documented env expansion in `url` (a stdio bridge script is one option).
- [ ] **`testInstance.stop({ force })` for orphans** — kill a leftover test instance whose pid is in the profile lock, only after checking its command line carries our profile path (US-032 only reports orphans).
- [ ] **Label workbench webviews with page ids in `screen.snapshot()`** — `webview "p1 Hello Board"` needs one forwarded `boards.pages` read plus one `frame` read per page per outline; left out of US-034 so the outline does not depend on the forward path (US-034 Concern 8).
