// `persephone.openRawLink` validation and classification (a port of the checks of Persephone's `rpc/app.ts:65-123`, with
// the exact messages). Pure: no `vscode` import; the platform is a parameter.
import { fileURLToPath } from 'node:url';
import type { PathPlatform } from '../fs/boardPaths';
import { coded, errorMessage, plain } from '../files/fileErrors';
import { pathModule } from '../files/pathRules';

export interface RawLinkOptions {
  editor?: string;
  revealLine?: number;
  highlightText?: string;
  reuseKey?: string;
  inPlace: boolean;
}

export type RawLinkTarget =
  | { kind: 'path'; path: string }
  | { kind: 'png'; base64: string }
  | { kind: 'external'; url: string; scheme: 'http' | 'https' | 'mailto' };

export interface ParsedRawLink {
  target: RawLinkTarget;
  options: RawLinkOptions;
}

/** Decoded size cap of a `data:image/png` link. */
export const MAX_PNG_BYTES = 16 * 1024 * 1024;
const PNG_PREFIX = /^data:image\/png;base64,/i;

export function parseOpenRawLink(href: unknown, rawOptions: unknown, platform: PathPlatform = process.platform): ParsedRawLink {
  if (typeof href !== 'string' || !href.trim()) {
    throw coded('invalid-argument', 'A non-empty link is required.');
  }
  const trimmed = href.trim();
  const isAbsolutePath = pathModule(platform).isAbsolute(href);
  const isPng = PNG_PREFIX.test(trimmed);
  let url: URL | undefined;
  if (!isAbsolutePath && !isPng) {
    try {
      url = new URL(trimmed);
    } catch {
      // not a URL; rejected below
    }
  }
  if (!isAbsolutePath && !isPng && !url) {
    throw coded('invalid-argument', 'openRawLink accepts only absolute paths or valid absolute URLs.');
  }
  const options = parseOptions(rawOptions);
  if (isPng) {
    const base64 = trimmed.replace(PNG_PREFIX, '');
    if (Math.floor((base64.length * 3) / 4) > MAX_PNG_BYTES) {
      throw coded('invalid-argument', 'The PNG data is too large to open.');
    }
    return { target: { kind: 'png', base64 }, options };
  }
  if (isAbsolutePath) {
    return { target: { kind: 'path', path: href }, options };
  }
  const scheme = (url as URL).protocol.slice(0, -1).toLowerCase();
  if (scheme === 'file') {
    try {
      return { target: { kind: 'path', path: fileURLToPath(trimmed) }, options };
    } catch (error: unknown) {
      throw coded('invalid-argument', errorMessage(error) || 'Invalid file URL.');
    }
  }
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
    return { target: { kind: 'external', url: trimmed, scheme }, options };
  }
  throw plain('The Board does not own this link scheme.');
}

function parseOptions(value: unknown): RawLinkOptions {
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) {
    throw coded('invalid-argument', 'openRawLink options must be an object.');
  }
  const raw = (value ?? {}) as Record<string, unknown>;
  if (raw.editor !== undefined && typeof raw.editor !== 'string') {
    throw coded('invalid-argument', 'openRawLink editor must be a string.');
  }
  if (raw.revealLine !== undefined && (typeof raw.revealLine !== 'number' || !Number.isSafeInteger(raw.revealLine) || raw.revealLine < 1)) {
    throw coded('invalid-argument', 'openRawLink revealLine must be a positive integer.');
  }
  if (raw.highlightText !== undefined && typeof raw.highlightText !== 'string') {
    throw coded('invalid-argument', 'openRawLink highlightText must be a string.');
  }
  if (raw.reuseKey !== undefined && typeof raw.reuseKey !== 'string') {
    throw coded('invalid-argument', 'openRawLink reuseKey must be a string.');
  }
  if (raw.inPlace !== undefined && typeof raw.inPlace !== 'boolean') {
    throw coded('invalid-argument', 'openRawLink inPlace must be a boolean.');
  }
  if (raw.inPlace === true && raw.reuseKey !== undefined) {
    throw coded('invalid-argument', 'openRawLink inPlace cannot be combined with reuseKey.');
  }
  return {
    editor: raw.editor as string | undefined,
    revealLine: raw.revealLine as number | undefined,
    highlightText: raw.highlightText as string | undefined,
    reuseKey: raw.reuseKey as string | undefined,
    inPlace: raw.inPlace === true,
  };
}
