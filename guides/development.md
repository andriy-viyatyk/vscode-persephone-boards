# Development

Task tracking lives in [doc/active-work.md](../doc/active-work.md). Agent instructions are in
[CLAUDE.md](../CLAUDE.md).

Tooling needs Node >= 22.

- `npm install` (or `npm ci` for a reproducible install)
- `F5` in VS Code opens an Extension Development Host with the extension loaded from source
- `npm test` runs the integration smoke test in a downloaded VS Code 1.106.3 (`.vscode-test/`)
- `npm run dev:start` launches an isolated dev instance with the extension loaded; see [doc/dev-instance.md](../doc/dev-instance.md)
- `npm run package` builds `persephone-boards-<version>.vsix`

---

[Back to the README](../README.md)
