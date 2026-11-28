// One job: detect an ai-vision image record in a call result and decode it. Pure, no `vscode` import.
import type { ICallResult } from './aiVisionLoader';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export interface OutcomeImage {
  bytes: Uint8Array;
  mimeType: string;
}

export interface SplitImage extends OutcomeImage {
  /** The record without its base64 `data`. */
  metadata: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A top-level `{ type: "image", data, mimeType }` result (the ai-vision rule) becomes bytes plus metadata; anything else is `undefined`. */
export function splitImage(result: ICallResult): SplitImage | undefined {
  const record = result.result;
  if (result.error !== undefined || !isPlainObject(record)) {
    return undefined;
  }
  const { data, mimeType, ...metadata } = record;
  if (record.type !== 'image' || typeof data !== 'string' || typeof mimeType !== 'string' || !mimeType.startsWith('image/')) {
    return undefined;
  }
  const bytes = new Uint8Array(Buffer.from(data, 'base64'));
  if (bytes.length === 0) {
    return undefined;
  }
  return { metadata: { ...metadata, mimeType }, bytes, mimeType };
}
