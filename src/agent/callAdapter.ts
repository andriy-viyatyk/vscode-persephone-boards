// One job: run one `call` request against the tree and return plain text blocks. Transport-neutral
// (no `vscode` import): the chat tool uses it, and any later transport could too.
import { markAppResult, type AppPageLookup } from './appResultMarker';
import type { IAiVisible, ICallRequest, PathSegment } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';
import { classifyCall } from './callClassifier';
import { parseCallInput } from './callInput';
import type { OutcomeImage } from './resultImage';
import { MAX_IMAGE_BYTES, splitImage } from './resultImage';
import { capBlocks, MAX_RESULT_CHARS, resultToBlocks } from './resultText';
import type { SeenKindsSession } from './seenKindsSession';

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

export function restrictedModeRefusal(path: string): string {
  const shown = path === '' ? '(no path)' : path;
  return `Refused: "${shown}" would run a method or assign a value, and this workspace is not trusted (Restricted Mode). Trust the workspace to allow it. Reading and $help still work.`;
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
        const input = parseCallInput(raw);
        if ('error' in input) {
          return fail(input.error);
        }
        const seenKinds = deps.session.begin(input.path);
        const kind = await classifyCall(input, deps.root);
        if (kind !== 'read' && options.readsOnly) {
          return fail('Refused: the forwarded call was checked as a read, but it is no longer one (the tree changed). Check it again.');
        }
        if (kind !== 'read' && !deps.isTrusted()) {
          return fail(restrictedModeRefusal(input.path));
        }
        const request: ICallRequest = { path: input.path };
        if (input.args !== undefined) {
          request.args = input.args;
        }
        if (input.value !== undefined) {
          request.value = input.value;
        }
        if (input.maxLength !== undefined) {
          request.maxLength = Math.min(Math.max(input.maxLength, 1), MAX_REQUEST_LENGTH);
        }
        const { resolveCall, parsePath } = await loadAiVision();
        const resolved = await resolveCall(deps.root, request, seenKinds);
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
