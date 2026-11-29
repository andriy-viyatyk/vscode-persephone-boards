// One job: the `{ file }` icon path rule of Persephone's `board-toolbar-icon.ts:10,104-115` (`SAFE_FILE_PATH`, `confinedFilePath`),
// applied to the page's `<base href>` (the board folder's webview URI) instead of a disk path: board-root-relative only, no absolute path,
// no drive letter, no `..`, no NUL, and the resolved URL must stay inside the board folder. DOM-free (uses the global `URL`).

const SAFE_FILE_PATH = /^(?![\\/])(?!(?:[a-z]:|[a-z]:[\\/]))(?!.*(?:^|[\\/])\.\.(?:[\\/]|$)).+$/i;

/** The absolute URL of `file` under `baseHref`; throws Persephone's texts when the path is not allowed. */
export function confinedIconUrl(baseHref: string, file: string): string {
  if (!SAFE_FILE_PATH.test(file) || file.includes('\0')) {
    throw new Error('Toolbar icon file must be a board-root-relative path.');
  }
  const base = new URL(baseHref.endsWith('/') ? baseHref : baseHref.slice(0, baseHref.lastIndexOf('/') + 1));
  const resolved = new URL(file.replace(/\\/g, '/'), base);
  if (resolved.origin !== base.origin || !resolved.pathname.startsWith(base.pathname)) {
    throw new Error('Toolbar icon file escapes the board root.');
  }
  return resolved.href;
}
