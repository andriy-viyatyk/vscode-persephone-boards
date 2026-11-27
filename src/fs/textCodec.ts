// Strict UTF-8 text for the `fs` bridge. Pure.
import { BridgeFailure } from '../bridge/protocol';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const BOM = [0xef, 0xbb, 0xbf];

export function hasBom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2];
}

/** Strict UTF-8 without NUL bytes; the BOM is removed and reported. Otherwise `not-text`. */
export function decodeText(bytes: Uint8Array): { text: string; bom: boolean } {
  if (bytes.includes(0)) {
    throw new BridgeFailure('not-text', 'the file is not text (it contains NUL bytes)');
  }
  try {
    // ignoreBOM false (the default): the decoder strips a leading BOM from the result.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, bom: hasBom(bytes) };
  } catch {
    throw new BridgeFailure('not-text', 'the file is not valid UTF-8 text');
  }
}

export function assertWellFormed(text: string): void {
  if (LONE_SURROGATE.test(text)) {
    throw new BridgeFailure('invalid-params', 'text contains a lone surrogate (not well-formed UTF-16)');
  }
}

export function encodeText(text: string, options: { bom: boolean }): Uint8Array {
  const body = new TextEncoder().encode(text);
  if (!options.bom) {
    return body;
  }
  const out = new Uint8Array(body.length + 3);
  out.set(BOM, 0);
  out.set(body, 3);
  return out;
}
