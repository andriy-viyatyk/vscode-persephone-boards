// Pure text helpers for the `document` feature. No `vscode` import.
import { BridgeFailure } from './protocol';

/** Cap for text crossing the bridge, in UTF-16 code units (8 MiB). */
export const MAX_DOCUMENT_CHARS = 8 * 1024 * 1024;

/** `\r\n` and lone `\r` become `\n`. */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export function assertDocumentText(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BridgeFailure('invalid-params', 'text must be a string');
  }
  if (value.length > MAX_DOCUMENT_CHARS) {
    throw new BridgeFailure('limit-exceeded', `text is longer than ${MAX_DOCUMENT_CHARS} characters`);
  }
  return value;
}

export interface TextReplacement {
  /** Offsets into the old text: [start, end) is replaced by `text`. */
  start: number;
  end: number;
  text: string;
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * One replacement of the differing middle of two texts (common prefix and suffix trimmed). Never splits a
 * `\r\n` pair or a surrogate pair. Equal texts give an empty replacement.
 */
export function minimalReplace(oldText: string, newText: string): TextReplacement {
  const shortest = Math.min(oldText.length, newText.length);
  let prefix = 0;
  while (prefix < shortest && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix++;
  }
  // Do not end the prefix between the halves of a pair.
  while (
    prefix > 0 &&
    (isHighSurrogate(oldText.charCodeAt(prefix - 1)) ||
      (oldText[prefix - 1] === '\r' && (oldText[prefix] === '\n' || newText[prefix] === '\n')))
  ) {
    prefix--;
  }
  let suffix = 0;
  const maxSuffix = shortest - prefix;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix++;
  }
  // Do not start the suffix between the halves of a pair.
  while (
    suffix > 0 &&
    (isLowSurrogate(oldText.charCodeAt(oldText.length - suffix)) ||
      (oldText[oldText.length - suffix] === '\n' &&
        (oldText[oldText.length - suffix - 1] === '\r' || newText[newText.length - suffix - 1] === '\r')))
  ) {
    suffix--;
  }
  return { start: prefix, end: oldText.length - suffix, text: newText.slice(prefix, newText.length - suffix) };
}
