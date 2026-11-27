# Dev test instance

An isolated VS Code (own `--user-data-dir` and `--extensions-dir` under `.vscode-test/dev-instance/`)
with this extension loaded from source (`--extensionDevelopmentPath`). It never touches your own VS Code.
Fixed ports: **9333** (CDP, matches `.mcp.json`) and **9334** (extension-host inspector). Needs Node >= 22
and a local VS Code (override with `VSCODE_EXECUTABLE`). Dev tooling only; the product's `TestInstance`
(roadmap Phase 6) uses a random port.

Run `npm run compile` (or keep `npm run watch` going) first.

| Command | Does |
|---|---|
| `npm run dev:start` | Launch, wait until the workbench page and ext host answer. A second call prints "already running". Options: `--workspace <dir>`, `--no-extension`, `--fresh`, `--build`, `--timeout <s>` |
| `npm run dev:status` | pid, ports, ext-host pid, CDP targets (exit 1 when not running) |
| `npm run dev:restart` | Reload the window (palette "Developer: Reload Window", fallback Ctrl+R); waits for a new ext-host pid. `--build` compiles first; `--hard` = stop + start |
| `npm run dev:shot -- [out.png]` | PNG of the workbench via CDP (default under `.vscode-test/dev-instance/screenshots/`); prints the path. `--clip x,y,w,h` |
| `npm run dev:logs` | Error/warning lines of `exthost.log` and `renderer.log` plus the "Persephone Boards" channel log of the newest launch. `--tail N`, `--since <ISO\|minutes>`, `--all`, `--console` |
| `npm run dev:call -- '<json>'` | Invoke the `persephone_call` chat tool through `lm.invokeTool` (extension-host inspector + a Development-mode hook), e.g. `'{"path":"commands.search","args":["split"]}'`. Mutating calls show VS Code's confirmation dialog in the dev window; answer it there (Enter = Yes) |
| `npm run dev:stop` | Kill the process tree, verify both ports closed, remove state. Idempotent; never kills a process that is not ours |

Exit codes: 0 ok, 1 failure, 2 usage.

## Logging

Log through `vscode.window.createOutputChannel('Persephone Boards', { log: true })`: it writes a file
that `dev:logs` shows. Plain `console.log` only reaches `dev:logs --console`, a replayed snapshot of the
ext-host buffer (empty after a reload). Uncaught throws and unhandled rejections appear in `exthost.log`
with stacks. Console output inside webviews (boards) is not covered: use the `chrome-devtools` MCP.

## Using the MCP

The `chrome-devtools` MCP (`.mcp.json`) attaches to `http://127.0.0.1:9333` after `dev:start`:
`list_pages`, `take_screenshot`, `take_snapshot`, `click`, `evaluate_script`. Use the scripts for
lifecycle, logs and a dependency-free screenshot; use the MCP for interaction.

## Seeded settings

Written once to `user/User/settings.json`: no welcome page, workspace trust off, telemetry and updates
off, no window restore, and the Chat side bar hidden (`workbench.secondarySideBar.defaultVisibility:
hidden`, `chat.disableAIFeatures: true`). `--fresh` re-seeds. Default workspace: `samples/workspace`.
