// One job: run one `call` request against the tree and return plain text blocks. Transport-neutral
// (no `vscode` import): the chat tool uses it, and any later transport could too.
import { markAppResult, type AppPageLookup } from './appResultMarker';
import type { IAiVisible, PathSegment } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';
import { resolveCallRequest } from './callResolve';
import type { OutcomeImage } from './resultImage';
import { MAX_IMAGE_BYTES, splitImage } from './resultImage';
import { capBlocks, MAX_RESULT_CHARS, resultToBlocks } from './resultText';
import type { SeenKindsSession } from './seenKindsSession';

export { restrictedModeRefusal } from './callResolve';

export const MAX_REQUEST_LENGTH = 50_000;

export interface CallOutcome {
  blocks: string[];
  /** Decoded image results (normally empty); the transport sends them as image parts. */
  images: OutcomeImage[];
  isError: boolean;
}

export interface CallAdapter {
  /** `readsOnly`: refuse anything that is no longer a read, in the same function as the classification (the forwarded-call hook). */
  invoke(input: unknown, options?: { readsOnly?: boolean }): Promise<CallOutcome>;
}

export interface CallAdapterDeps {
  root: IAiVisible;
  isTrusted: () => boolean;
  session: SeenKindsSession;
  maxResultChars?: number;
  /** Page id to `{ id, board }`, for the untrusted envelope of results under `pages["pN"].app` (US-043). */
  pageLookup?: AppPageLookup;
}

function safeParse(parse: (path: string) => PathSegment[], path: string): PathSegment[] {
  try {
    return parse(path);
  } catch {
    return [];
  }
}

export function createCallAdapter(deps: CallAdapterDeps): CallAdapter {
  const maxChars = deps.maxResultChars ?? MAX_RESULT_CHARS;
  const fail = (message: string): CallOutcome => ({ blocks: [message], images: [], isError: true });
  return {
    async invoke(raw: unknown, options: { readsOnly?: boolean } = {}): Promise<CallOutcome> {
      try {
        const resolvedCall = await resolveCallRequest(deps, raw, { readsOnly: options.readsOnly, maxLength: { max: MAX_REQUEST_LENGTH } });
        if ('failure' in resolvedCall) {
          return fail(resolvedCall.failure);
        }
        const { input, result: resolved } = resolvedCall;
        const { parsePath } = await loadAiVision();
        const result = markAppResult(resolved, safeParse(parsePath, input.path), deps.pageLookup);
        const image = splitImage(result);
        if (image === undefined) {
          return { blocks: capBlocks(resultToBlocks(result), maxChars), images: [], isError: result.error !== undefined };
        }
        if (image.bytes.length > MAX_IMAGE_BYTES) {
          return fail(`Image too large: ${image.bytes.length} bytes (limit 8 MiB)`);
        }
        const described = { ...result, result: { ...image.metadata, bytes: image.bytes.length } };
        return {
          blocks: capBlocks(resultToBlocks(described), maxChars),
          images: [{ bytes: image.bytes, mimeType: image.mimeType }],
          isError: false,
        };
      } catch (error) {
        return fail(`Error: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
