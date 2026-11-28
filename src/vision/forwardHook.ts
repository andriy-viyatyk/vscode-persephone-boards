// One job: the hook inside the test instance that runs a forwarded call. Installed as a global function only in a
// process the launcher started (the per-launch token is in its environment). The token is checked first, in constant
// time, and never appears in a response, a log line or an error. No `vscode` import: the target is injected.
import { createHash, timingSafeEqual } from 'crypto';
import type { CallOutcome } from '../agent/callAdapter';
import type { CallKind } from '../agent/callClassifier';
import type { CallInput } from '../agent/callInput';
import { parseCallInput } from '../agent/callInput';
import { scrubToken } from './forwardError';
import { TEST_TOKEN_ENV } from './testInstanceLauncher';

export const FORWARD_HOOK_NAME = '__persephoneBoardsForward';
export const FORWARD_PROTOCOL_VERSION = 1;
export const MAX_FORWARD_RESPONSE_CHARS = 12_000_000;
export const MIN_TOKEN_CHARS = 32;
export const MAX_FORWARD_PATH_CHARS = 10_000;

export interface ForwardTarget {
  classify(input: CallInput): Promise<CallKind>;
  invoke(input: unknown, options: { readsOnly: boolean }): Promise<CallOutcome>;
}

export interface ForwardHookDeps {
  /** `process.env`. */
  env: Record<string, string | undefined>;
  target: ForwardTarget;
  /** `globalThis`. */
  globalObject: Record<string, unknown>;
  log: (message: string) => void;
}

/** Compares through SHA-256 digests, so the comparison is constant time whatever the lengths are. */
export function tokensEqual(supplied: unknown, expected: string): boolean {
  if (typeof supplied !== 'string') {
    return false;
  }
  const a = createHash('sha256').update(supplied).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

interface ValidRequest {
  op: 'classify' | 'invoke';
  path: string;
  args?: unknown[];
  maxLength?: number;
  expect?: 'read' | 'mutation';
}

function validate(raw: Record<string, unknown>): ValidRequest | string {
  if (raw.v !== FORWARD_PROTOCOL_VERSION) {
    return 'unsupported protocol version';
  }
  if (raw.op !== 'classify' && raw.op !== 'invoke') {
    return '"op" must be "classify" or "invoke"';
  }
  if (typeof raw.path !== 'string' || raw.path.length > MAX_FORWARD_PATH_CHARS) {
    return `"path" must be a string of at most ${MAX_FORWARD_PATH_CHARS} characters`;
  }
  if (raw.args !== undefined && !Array.isArray(raw.args)) {
    return '"args" must be an array';
  }
  if (raw.maxLength !== undefined && (typeof raw.maxLength !== 'number' || !Number.isInteger(raw.maxLength) || raw.maxLength < 1)) {
    return '"maxLength" must be a positive integer';
  }
  if (raw.op === 'invoke' && raw.expect !== 'read' && raw.expect !== 'mutation') {
    return '"expect" must be "read" or "mutation" for invoke';
  }
  return {
    op: raw.op,
    path: raw.path,
    ...(raw.args !== undefined ? { args: raw.args as unknown[] } : {}),
    ...(raw.maxLength !== undefined ? { maxLength: raw.maxLength as number } : {}),
    ...(raw.op === 'invoke' ? { expect: raw.expect as 'read' | 'mutation' } : {}),
  };
}

export function registerForwardHook(deps: ForwardHookDeps): { dispose(): void } {
  const token = deps.env[TEST_TOKEN_ENV];
  if (typeof token !== 'string' || token === '') {
    return { dispose() {} };
  }
  if (token.length < MIN_TOKEN_CHARS) {
    deps.log(`forward hook ignored: the launch token is shorter than ${MIN_TOKEN_CHARS} characters`);
    return { dispose() {} };
  }

  const respond = (body: Record<string, unknown>): string => {
    const text = JSON.stringify({ v: FORWARD_PROTOCOL_VERSION, ...body });
    if (text.length > MAX_FORWARD_RESPONSE_CHARS) {
      return JSON.stringify({
        v: FORWARD_PROTOCOL_VERSION,
        ok: false,
        code: 'too-large',
        message: `The result is ${(text.length / 1_000_000).toFixed(1)} MB (limit ${MAX_FORWARD_RESPONSE_CHARS / 1_000_000} MB). Narrow the path or lower maxLength.`,
      });
    }
    return text;
  };
  const fail = (code: string, message?: string): string => respond({ ok: false, code, ...(message ? { message } : {}) });

  async function handle(raw: unknown): Promise<string> {
    const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    if (!tokensEqual(record.token, token as string)) {
      return fail('bad-token');
    }
    try {
      const request = validate(record);
      if (typeof request === 'string') {
        return fail('bad-request', request);
      }
      if (request.op === 'classify') {
        const input = parseCallInput({ path: request.path, ...(request.args ? { args: request.args } : {}) });
        if ('error' in input) {
          return fail('bad-request', input.error);
        }
        return respond({ ok: true, kind: await deps.target.classify(input) });
      }
      const outcome = await deps.target.invoke(
        { path: request.path, ...(request.args ? { args: request.args } : {}), ...(request.maxLength !== undefined ? { maxLength: request.maxLength } : {}) },
        { readsOnly: request.expect === 'read' },
      );
      return respond({
        ok: true,
        blocks: outcome.blocks,
        images: outcome.images.map((image) => ({ mimeType: image.mimeType, bytes: image.bytes.length, data: Buffer.from(image.bytes).toString('base64') })),
        isError: outcome.isError,
      });
    } catch (error) {
      return fail('internal', scrubToken(error instanceof Error ? error.message : String(error), token));
    }
  }

  deps.globalObject[FORWARD_HOOK_NAME] = handle;
  deps.log('forward hook installed (this window was started as a test instance)');
  return {
    dispose() {
      if (deps.globalObject[FORWARD_HOOK_NAME] === handle) {
        delete deps.globalObject[FORWARD_HOOK_NAME];
      }
    },
  };
}
