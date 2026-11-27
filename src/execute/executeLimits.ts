// Size, count and time caps of the `execute` bridge feature. Pure: no `vscode` import.

export const DEFAULT_TIMEOUT_MS = 300_000;
export const MAX_TIMEOUT_MS = 86_400_000;
/** Per stream; output beyond it is dropped (the process keeps running). */
export const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
export const MAX_RUNS_PER_PANEL = 8;
export const MAX_RUNS_TOTAL = 32;
export const MAX_ARGS = 256;
export const MAX_ARG_LENGTH = 8192;
/** The Windows limit is 32 767 characters. */
export const MAX_COMMAND_LINE_CHARS = 30_000;
export const MAX_COMMAND_LENGTH = 8192;
export const MAX_INPUT_BYTES = 1024 * 1024;
export const MAX_ENV_ENTRIES = 64;
export const MAX_ENV_VALUE_LENGTH = 8192;
export const OUTPUT_FLUSH_MS = 25;
export const MAX_BATCH_BYTES = 64 * 1024;
export const KILL_GRACE_MS = 3000;
export const STREAM_CLOSE_GRACE_MS = 500;
export const LOG_OUTPUT_BYTES = 64 * 1024;
