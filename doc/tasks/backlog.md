# Task Backlog

Ideas and future tasks not yet planned for implementation. The roadmap's
[Later](../roadmap.md#later) section lists the larger ones.

- [ ] **Board catalog** — install and update boards from a catalog repo's releases (our own, not
  persephone-boards).
- [ ] **Marketplace / Open VSX publishing.**
- [ ] **Proxy support for `network.fetch`** — honour `http.proxy` / `HTTPS_PROXY` (CONNECT tunnel) without
  losing the address check (US-020 ships without proxy support).
- [ ] **Agent `shell.run` via child process** — reliable command output for agents (reusing the pure parts of `src/execute/`); not in EPIC-005.
