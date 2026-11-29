// The `screenshot` page command shared by the host and the webview bundle: arguments, answer, caps and the argument parser.
// Pure: no `vscode`, no DOM. The caps duplicate `src/vision/screenshotCapture.ts` (the webview project cannot import it);
// a test asserts they are equal.
import { MAX_SELECTOR_CHARS, PageCommandError } from './pageCommandProtocol';

export const SHOT_COMMAND = 'screenshot';
export const SHOT_DEFAULT_MAX_EDGE = 1568;
export const SHOT_MIN_MAX_EDGE = 256;
export const SHOT_MAX_MAX_EDGE = 4096;
export const SHOT_DEFAULT_JPEG_QUALITY = 80;
export const SHOT_FALLBACK_JPEG_QUALITY = 85;
/** A PNG over this many bytes is retaken as JPEG. */
export const SHOT_SOFT_LIMIT_BYTES = 2 * 1024 * 1024;
/** Above this the picture is rendered again at half the scale. */
export const SHOT_HARD_LIMIT_BYTES = 6 * 1024 * 1024;
export const SHOT_MAX_HALVINGS = 2;
/** The longest side of a full page capture, in CSS pixels. */
export const SHOT_MAX_FULL_PAGE_EDGE = 16_384;
/** The host rejects a decoded picture above this (the same cap as `MAX_IMAGE_BYTES`). */
export const SHOT_MAX_ANSWER_BYTES = 8 * 1024 * 1024;
/** Host timeout: the library's 8 s plus the cold load of the script and fonts. */
export const SHOT_HOST_TIMEOUT_MS = 30_000;
export const SHOT_RENDER_TIMEOUT_MS = 8000;

/** Codes of this command (besides the shared `PAGE_ERROR_CODES`): `not-visible` is reused for a hidden page. */
export const SHOT_ERROR_CODES = ['shot-unavailable', 'shot-failed', 'busy'] as const;

export const SHOT_FORMATS = ['png', 'jpeg'] as const;
export type ShotFormat = (typeof SHOT_FORMATS)[number];
export const SHOT_CAPTURED = ['viewport', 'fullPage', 'element'] as const;
export type ShotCaptured = (typeof SHOT_CAPTURED)[number];

export interface ShotArgs {
  target?: string;
  fullPage?: boolean;
  format: ShotFormat;
  /** 1-100, jpeg only. */
  quality?: number;
  maxEdge: number;
}

export interface ShotRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the page answers; the host validates every field (the page is untrusted). */
export interface ShotPageAnswer {
  /** Base64, no `data:` prefix. */
  data: string;
  mimeType: string;
  width: number;
  height: number;
  scale: number;
  cssSize: { width: number; height: number };
  devicePixelRatio: number;
  format: ShotFormat;
  quality?: number;
  captured: ShotCaptured;
  region: ShotRegion;
  truncated?: boolean;
  notes: string[];
}

/** The host's validated view of an answer. */
export interface ShotAnswer {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  /** From the image header, not from the page. */
  width: number;
  height: number;
  scale: number;
  cssSize: { width: number; height: number };
  devicePixelRatio: number;
  format: ShotFormat;
  quality?: number;
  captured: ShotCaptured;
  region: ShotRegion;
  truncated?: boolean;
  notes: string[];
}

const KNOWN_KEYS: ReadonlySet<string> = new Set(['target', 'fullPage', 'format', 'quality', 'maxEdge']);

function bad(message: string): never {
  throw new PageCommandError('invalid-params', message);
}

export function parseShotArgs(raw: unknown): ShotArgs {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    bad('screenshot: arguments must be an object');
  }
  const record = (raw ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!KNOWN_KEYS.has(key)) {
      bad(`screenshot: unknown option "${key}"`);
    }
  }
  const args: ShotArgs = { format: 'png', maxEdge: SHOT_DEFAULT_MAX_EDGE };
  if (record.target !== undefined && record.target !== null) {
    if (typeof record.target !== 'string' || record.target === '') {
      bad('"target" must be a non-empty string');
    }
    if ((record.target as string).length > MAX_SELECTOR_CHARS) {
      bad(`"target" is longer than ${MAX_SELECTOR_CHARS} characters`);
    }
    args.target = record.target as string;
  }
  if (record.fullPage !== undefined && record.fullPage !== null) {
    if (typeof record.fullPage !== 'boolean') {
      bad('"fullPage" must be a boolean');
    }
    args.fullPage = record.fullPage as boolean;
  }
  if (args.target !== undefined && args.fullPage === true) {
    bad('"target" and "fullPage" cannot be combined');
  }
  if (record.format !== undefined && record.format !== null) {
    if (!(SHOT_FORMATS as readonly unknown[]).includes(record.format)) {
      bad('"format" must be "png" or "jpeg"');
    }
    args.format = record.format as ShotFormat;
  }
  if (record.quality !== undefined && record.quality !== null) {
    const quality = record.quality;
    if (typeof quality !== 'number' || !Number.isInteger(quality) || quality < 1 || quality > 100) {
      bad('"quality" must be an integer from 1 to 100');
    }
    if (args.format !== 'jpeg') {
      bad('"quality" applies to format "jpeg" only');
    }
    args.quality = quality as number;
  }
  if (record.maxEdge !== undefined && record.maxEdge !== null) {
    const maxEdge = record.maxEdge;
    if (typeof maxEdge !== 'number' || !Number.isInteger(maxEdge) || maxEdge < SHOT_MIN_MAX_EDGE || maxEdge > SHOT_MAX_MAX_EDGE) {
      bad(`"maxEdge" must be an integer from ${SHOT_MIN_MAX_EDGE} to ${SHOT_MAX_MAX_EDGE}`);
    }
    args.maxEdge = maxEdge as number;
  }
  return args;
}
