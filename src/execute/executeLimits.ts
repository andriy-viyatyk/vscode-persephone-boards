// Size, count and time caps of the process runner and `persephone.execute`. Pure: no `vscode` import.

export const DEFAULT_TIMEOUT_MS = 300_000;
export const MAX_TIMEOUT_MS = 86_400_000;
/** Per stream; output beyond it is dropped (the process keeps running). */
export const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
export const MAX_RUNS_TOTAL = 32;
export const MAX_ENV_ENTRIES = 64;
export const MAX_ENV_VALUE_LENGTH = 8192;
export const OUTPUT_FLUSH_MS = 25;
export const MAX_BATCH_BYTES = 64 * 1024;
export const KILL_GRACE_MS = 3000;
export const STREAM_CLOSE_GRACE_MS = 500;
export const LOG_OUTPUT_BYTES = 64 * 1024;

// `window.persephone.execute` (US-042). No timeout and no output cap exist on that path (contract decision 12); the
// chunks are coalesced, and the page acknowledges what it consumed so the host never queues without bound.
/** Chunks of one stream are coalesced for this long before they are posted. */
export const JOB_FLUSH_MS = 16;
/** A coalesced chunk is posted at once when it reaches this size. */
export const JOB_BATCH_BYTES = 64 * 1024;
/** Bytes posted and not yet acknowledged: above this the child's pipes are paused (the OS then blocks the child). */
export const JOB_WINDOW_HIGH = 4 * 1024 * 1024;
/** The pipes resume once the unacknowledged bytes fall below this. */
export const JOB_WINDOW_LOW = 1024 * 1024;
/** Live `persephone.execute` jobs per panel (the total cap is `MAX_RUNS_TOTAL`). */
export const MAX_JOBS_PER_PANEL = 8;
/** The page stops retaining output of a one-shot getter beyond this per stream (decision 12). Imported by the page. */
export const PAGE_BUFFER_CAP_BYTES = 64 * 1024 * 1024;
