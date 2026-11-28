// One job: wrap what the test instance returned for a forwarded call in the untrusted envelope. Pure.
// Text: `{ forwarded, untrusted, result, notes? }` (`untrusted` is always the second key). An inner image becomes a
// top-level image record, so the outer adapter turns it into an image part (the base64 never reaches text).
import { FORWARDED_CONTENT_NOTICE } from './pageContent';

export interface ForwardedOutcome {
  blocks: string[];
  images: { bytes: Uint8Array; mimeType: string }[];
  isError: boolean;
}

function parseBlock(block: string): unknown {
  try {
    return JSON.parse(block);
  } catch {
    return block;
  }
}

const RESERVED = new Set(['type', 'forwarded', 'untrusted', 'notes', 'data', 'mimeType', 'bytes', 'error', 'result']);

export function shapeForwardedResult(innerPath: string, outcome: ForwardedOutcome): Record<string, unknown> {
  const [first, ...rest] = outcome.blocks;
  const parsed = first === undefined ? undefined : parseBlock(first);
  const notes = rest.length > 0 ? { notes: rest } : {};
  const image = outcome.images[0];
  if (image && !outcome.isError) {
    // The inner adapter described the image in block 1 (the metadata plus `bytes`); keep that, drop its envelope keys.
    const described = parsed;
    const metadata: Record<string, unknown> = {};
    if (typeof described === 'object' && described !== null && !Array.isArray(described)) {
      for (const [key, value] of Object.entries(described)) {
        if (!RESERVED.has(key)) {
          metadata[key] = value;
        }
      }
    }
    return {
      type: 'image',
      forwarded: innerPath,
      untrusted: FORWARDED_CONTENT_NOTICE,
      ...metadata,
      ...notes,
      data: Buffer.from(image.bytes).toString('base64'),
      mimeType: image.mimeType,
    };
  }
  return {
    forwarded: innerPath,
    untrusted: FORWARDED_CONTENT_NOTICE,
    ...(outcome.isError ? { error: true } : {}),
    ...(parsed !== undefined ? { result: parsed } : {}),
    ...notes,
  };
}
