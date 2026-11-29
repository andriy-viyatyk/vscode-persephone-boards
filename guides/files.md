# Files

The file API follows the board's `fileSystem` permission: `readFile(path, { encoding? })` (a string, `"base64"` or `"binary"`
for a `Uint8Array`), `writeFile(path, data)` (creates parent folders), `trashFile(path)`, `listFolder(path, { recursive?, masks?,
limit?, cursor? })` (paged: follow `nextCursor`; `masks` match the file name), `watch(path, callback, { recursive? })` (returns a
disposer), `getFileAccess(path)` (`{ read, write }`, never prompts), `openFileDialog`, `saveFileDialog`, `openFolderDialog` (each
answers a path array, or `undefined` when cancelled), `rememberFolder(path)`, `rememberFile(path)` and `openRawLink(href)`.

- **Paths.** A relative path resolves against the board folder; an absolute path is used as given. The target is resolved
  through links first, so a link out of the allowed area is judged by its destination.
- **Scope.** `"full"` allows everything you can access. `"board"` allows the board folder, files and folders the board picked in
  a dialog during this session, and folders or files you let it remember. A remembered folder is read and list only, a remembered
  file is read and write for that file. A board that hosts a document may read and watch exactly that file even with
  `fileSystem: false`.
- **Errors.** `error.code` is `ENOENT` for a missing file, `EISDIR`, `permission-denied` outside the scope, and for `listFolder` /
  `watch`: `not-found`, `not-directory`, `invalid-argument`, `too-many-watches`, `cursor-expired`.
- **Limits.** 64 MiB per file; `.git` is the only protected write target; at most 64 watches per board; watch batches merge per
  path (`deleted` then `created` becomes `changed`) and carry `rescan: true` after an overflow, `ended` when the watch is over;
  watch events come from the disk watcher, so unsaved editor buffers are invisible.
- **Opening.** `openRawLink` opens a file path in an editor, an `http(s)` link in VS Code's Simple Browser (or your browser with
  `openExternal`), and other schemes only with `openExternal`. `<a href>` clicks are routed the same way. `openContent` shows
  text in a new document (the Markdown preview for `md-view`).

`samples/workspace/.boards/fs-probe/` is a diagnostic board for the scope checks (and a manual group for dialogs and remembered
folders).

---

[Back to the README](../README.md)
