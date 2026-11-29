# Running programs

A board with `"execute": true` that you granted can run programs and Node scripts. **It can run anything your
account can: grant it only to boards you trust** (the prompt says so; in Restricted Mode workspace boards do not get it).

```js
const job = persephone.execute('git --version', { name: 'git version' });   // one command line, run through the default shell
job.on('stdout', (chunk) => append(decoder.decode(chunk, { stream: true })));   // chunk is a Uint8Array
job.on('exit', ({ code, signal }) => done(code));
job.on('error', ({ message }) => show(message));          // spawn failures and permission-denied end up here
// A script bundled with the board, run on VS Code's own Node (no Node install needed):
const ticker = persephone.executeNode('scripts/ticker.js', ['--lines', '12']);
```

- **Options.** `execute(commandLine, { cwd?, env?, shell?, name? })`; `executeNode(script, args?, options?)` takes a script path
  relative to the board folder or absolute. The handle: `on("stdout" | "stderr", cb)`, `on("exit", cb)`, `on("error", cb)`,
  `getText()` (buffered), `write(data)`, `endStdin()`, `kill()`. `getJobs()` lists the live jobs.
- **Environment.** Your VS Code environment minus `VSCODE_*` and `ELECTRON_*`, plus `env`; `PERSEPHONE_BOARD_DATA` points to a
  per-board data folder. Secrets in your environment reach the program, as in a terminal.
- **Limits.** 8 live jobs per board (32 in VS Code); 64 MiB per stream in buffered mode (`getText`: the job is killed and the
  handle fires `error`); a streamed output has no cap and the host pauses the child when the page falls behind. There is no
  timeout.
- **Lifetime.** `kill()` ends the whole process tree. Closing the tab, reloading the page, revoking the grant and shutting
  VS Code down kill everything the board started. A killed process reports a non-zero `code` (check your own `cancelled` flag
  first, as the sample does).
- **Log.** The "Persephone Boards" output channel shows a start line (board name, command line, working folder, env variable
  names) and an exit line per job. Arguments after secret-looking flags and `Bearer ...` are replaced with `***`: a best
  effort. Env values and input are never logged.
- `executeNode` runs on VS Code's Node (`process.versions.node`); a board that needs `node:sqlite` is Persephone-first.

## Dev-tool boards

A board that runs scripts or shell commands (a build button, a test runner, a log tail) asks for `execute` and
uses `persephone.execute` / `executeNode`; the reference is above. The sample is configurable through board settings
and can sit in a sidebar view.

```json
"permissions": { "execute": true }
```

The user is asked once per board and requested permissions ("Run programs and scripts on this computer"); **Persephone Boards:
Reset Board Permissions...** makes it ask again. Without the grant the first run shows the `error` event text
(`permission-denied: "execute" ...`); the board does not need a "needs permission" panel. A board with `execute` can run anything
your account can: grant it only to boards you trust.

A complete example: `samples/workspace/.boards/dev-tool-board/` (streaming, Cancel, exit code, enum settings, the denial text).

---

[Back to the README](../README.md)
