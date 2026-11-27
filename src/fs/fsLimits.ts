// Size, count and time caps of the `fs` bridge feature. Pure: no `vscode` import.

/** Largest text read or written through the bridge (bytes); `maxBytes` of `readText` may only lower it. */
export const MAX_FS_TEXT_BYTES = 8 * 1024 * 1024;
export const MAX_DIR_ENTRIES = 10_000;
export const DEFAULT_FIND_RESULTS = 1000;
export const MAX_FIND_RESULTS = 5000;
export const MAX_FIND_PATTERN_LENGTH = 512;
export const MAX_FIND_EXCLUDES = 32;
export const FIND_TIMEOUT_MS = 15_000;
export const MAX_WATCHES_PER_PANEL = 16;
export const WATCH_DEBOUNCE_MS = 100;
export const MAX_BATCH_CHANGES = 200;
export const MAX_PATH_LENGTH = 1024;
