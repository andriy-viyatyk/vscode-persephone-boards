// Caps of `network.fetch`. Pure: no `vscode` import.
export const DEFAULT_TIMEOUT_MS = 30_000;
export const MAX_TIMEOUT_MS = 120_000;
/** Default and ceiling of a response body (after decompression); a call may only lower it. */
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
/** `window.persephone.fetch` response cap (contract decision 13: buffered up to 16 MiB; `network.fetch` keeps its 4 MiB). */
export const PERSEPHONE_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const MAX_HEADERS = 64;
export const MAX_HEADER_VALUE = 8192;
export const MAX_URL_LENGTH = 8192;
export const MAX_CONCURRENT_PER_PANEL = 6;
export const MAX_ID_LENGTH = 64;
