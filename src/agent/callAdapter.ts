// One job: run one `call` request against the tree and return plain text blocks. Transport-neutral
// (no `vscode` import): the chat tool uses it, and any later transport could too.
import type { IAiVisible, ICallRequest } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';
import { classifyCall } from './callClassifier';
import { parseCallInput } from './callInput';
import { capBlocks, MAX_RESULT_CHARS, resultToBlocks } from './resultText';
import type { SeenKindsSession } from './seenKindsSession';

export const MAX_REQUEST_LENGTH = 50_000;

export interface CallOutcome {
  blocks: string[];
  isError: boolean;
}

export interface CallAdapter {
  invoke(input: unknown): Promise<CallOutcome>;
}

export interface CallAdapterDeps {
  root: IAiVisible;
  isTrusted: () => boolean;
  session: SeenKindsSession;
  maxResultChars?: number;
}

export function restrictedModeRefusal(path: string): string {
  const shown = path === '' ? '(no path)' : path;
  return `Refused: "${shown}" would run a method or assign a value, and this workspace is not trusted (Restricted Mode). Trust the workspace to allow it. Reading and $help still work.`;
}

export function createCallAdapter(deps: CallAdapterDeps): CallAdapter {
  const maxChars = deps.maxResultChars ?? MAX_RESULT_CHARS;
  const fail = (message: string): CallOutcome => ({ blocks: [message], isError: true });
  return {
    async invoke(raw: unknown): Promise<CallOutcome> {
      try {
        const input = parseCallInput(raw);
        if ('error' in input) {
          return fail(input.error);
        }
        const seenKinds = deps.session.begin(input.path);
        const kind = await classifyCall(input, deps.root);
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
        const { resolveCall } = await loadAiVision();
        const result = await resolveCall(deps.root, request, seenKinds);
        return { blocks: capBlocks(resultToBlocks(result), maxChars), isError: result.error !== undefined };
      } catch (error) {
        return fail(`Error: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
