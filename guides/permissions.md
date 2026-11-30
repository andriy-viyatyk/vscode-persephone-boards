# Board permissions

A board gets no permissions unless its manifest asks for them, and what it asks for beyond the basics is only available after
you allow it. Declare `minBridgeVersion` (at least `1.30.0`) next to an object `permissions`:

```json
"minBridgeVersion": "1.41.0",
"permissions": { "fileSystem": "board", "execute": true }
```

- `fileSystem`: `false` (default), `"board"` (read and write files in the board's own folder, files you pick in its dialogs, and
  folders you let it remember) or `"full"` (read and write any file you can access).
- `execute`: `true` allows running programs and scripts, including shell commands.
- `network`: `false` (default), `"internet"` (public internet addresses only) or `"full"` (any address, including this
  computer and your local network). See Network.
- `openExternal`: `true` allows opening links and files in your browser or another app.
- `appScripting`: `true` allows `persephone.call(path, options?)`, which runs this extension's agent tree from the board: VS Code commands,
  settings, terminals and tasks. That is full control of VS Code, as strong as `execute`: grant it only to boards you trust, and never ask
  for it in a board that opens untrusted documents. It reaches the whole tree, as in Persephone: it can also drive and read other
  boards (`boards.pages`) and the test window; only this extension's own settings and the Workspace Trust settings cannot be changed
  through it. The paths are specific to VS Code (see `guides["boards-api"]`); `samples/workspace/.boards/app-call-board` shows it.

The gate is not a feature flag: the members always exist, and a call without the permission fails with a
`permission-denied: "<flag>" ...` message (file and `fetch` promises reject, an `execute` handle fires its `error` event). A
board shows that message.

Asking for anything privileged shows a modal prompt, before the board loads, with the board name, its source folder and each
permission in plain words. **Allow** is remembered per board folder and request (a manifest that asks for something different
asks again); **Deny** or dismissing the prompt opens the board without the permission, for this session only. After a window
reload granted boards ask nothing; restored board tabs that were never allowed show a notification with a **Review...**
action instead of a prompt.

Boards from the workspace `.boards` folder and boards listed in the workspace board list
(`persephoneBoards.workspaceBoards`, see [Writing boards](boards.md#board-lists-this-workspace-and-all-workspaces)) are
**workspace boards**: they are limited in Restricted Mode (untrusted workspace) and get no extra permissions and no prompt
until you trust the workspace. Boards from your own board folders (`persephoneBoards.boardFolders`, All Workspaces) are
not affected, so adding a workspace board to All Workspaces moves it out of this limit; it still asks for its permissions
before it gets any. A grant is kept per board folder, so it survives moving a board between the lists. **Persephone Boards: Reset Board Permissions...** forgets one board or all (also the folders and files it
remembered); the board's tooltip in the Boards view shows what it was granted, asks for or was denied. The grant is tied to
the manifest, not to the board's code: edits to a granted board's files keep its grant.

The prompt words `network` as "Load data from the internet (not from this computer or your local network)" for
`"internet"` and "Connect to any network address, including this computer and your local network" for `"full"`.

---

[Back to the README](../README.md)
