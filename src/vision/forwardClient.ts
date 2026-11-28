// One job: the forward client in the user's window. Builds the expression that calls the hook in the test instance,
// evaluates it through the inspector and turns the reply into a value or a `ForwardError`. The token exists only
// inside the evaluated expression: every message built here passes through `scrubToken`. No `vscode` import.
import type { CallKind } from '../agent/callClassifier';
import { ForwardError, scrubToken, type ForwardErrorCode } from './forwardError';
import { FORWARD_HOOK_NAME, FORWARD_PROTOCOL_VERSION } from './forwardHook';
import type { InspectorEvaluator } from './inspectorEvaluator';

export { ForwardError, scrubToken } from './forwardError';
export type { ForwardErrorCode } from './forwardError';

export const CLASSIFY_TIMEOUT_MS = 5000;
export const PROBE_TIMEOUT_MS = 2000;

export interface ForwardRequest {
  path: string;
  args?: unknown[];
  maxLength?: number;
}

export interface ForwardOutcome {
  blocks: string[];
  images: { bytes: Uint8Array; mimeType: string }[];
  isError: boolean;
}

export interface ForwardConnection {
  inspectPort: number;
  token: string;
}

export interface ForwardClientDeps {
  connection: () => ForwardConnection | undefined;
  state: () => string;
  evaluator: InspectorEvaluator;
}

export interface ForwardClient {
  classify(request: ForwardRequest, options?: { timeoutMs?: number }): Promise<CallKind>;
  invoke(request: ForwardRequest & { expect: 'read' | 'mutation'; timeoutMs: number }): Promise<ForwardOutcome>;
}

/** The payload (token included) is one JSON literal, so agent text cannot break out of it. */
export function buildForwardExpression(payload: unknown): string {
  // U+2028 / U+2029 are valid in JSON strings but were line terminators in older JavaScript: escape them.
  const literal = JSON.stringify(payload).split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
  const missing = `JSON.stringify({v:${FORWARD_PROTOCOL_VERSION},ok:false,code:'hook-missing'})`;
  const thrown = `JSON.stringify({v:${FORWARD_PROTOCOL_VERSION},ok:false,code:'internal',message:String(e&&e.message||e)})`;
  return `(async()=>{const h=globalThis.${FORWARD_HOOK_NAME};if(typeof h!=='function'){return ${missing}}try{return await h(${literal})}catch(e){return ${thrown}}})()`;
}

const HOOK_CODES: readonly string[] = ['bad-token', 'hook-missing', 'too-large', 'internal'];

function notRunning(state: string): ForwardError {
  switch (state) {
    case 'starting':
      return new ForwardError('not-running', 'The test instance is still starting (state starting). Retry in a moment; read testInstance.status.');
    case 'exited':
    case 'crashed':
      return new ForwardError(
        'not-running',
        `The test instance is not running (it ${state === 'exited' ? 'was closed' : 'crashed'}; state ${state}). Read testInstance.status, then start it again with testInstance.start().`,
      );
    default:
      return new ForwardError('not-running', `The test instance is not running (state ${state}). Start it with testInstance.start().`);
  }
}

function requestFields(request: ForwardRequest): Record<string, unknown> {
  return {
    path: request.path,
    ...(request.args !== undefined ? { args: request.args } : {}),
    ...(request.maxLength !== undefined ? { maxLength: request.maxLength } : {}),
  };
}

async function exchange(
  evaluator: InspectorEvaluator,
  connection: ForwardConnection,
  fields: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const { token } = connection;
  const expression = buildForwardExpression({ v: FORWARD_PROTOCOL_VERSION, token, ...fields });
  const clean = (text: string): string => scrubToken(text, token);
  let outcome;
  try {
    outcome = await evaluator.evaluate(connection.inspectPort, expression, { timeoutMs });
  } catch (error) {
    if (error instanceof ForwardError) {
      throw new ForwardError(error.code, clean(error.message));
    }
    throw new ForwardError('unreachable', clean(error instanceof Error ? error.message : String(error)));
  }
  if ('exception' in outcome) {
    throw new ForwardError('evaluate-exception', clean(`The test instance threw while running the call: ${outcome.exception}`));
  }
  const unexpected = (detail: string): ForwardError =>
    new ForwardError(
      'bad-response',
      `The test instance answered something unexpected: is it running a different version of this extension? ${clean(detail).slice(0, 200)}`,
    );
  if (typeof outcome.value !== 'string') {
    throw unexpected(`(not a string: ${typeof outcome.value})`);
  }
  let reply: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(outcome.value);
    if (typeof parsed !== 'object' || parsed === null || (parsed as Record<string, unknown>).v !== FORWARD_PROTOCOL_VERSION) {
      throw new Error('wrong shape');
    }
    reply = parsed as Record<string, unknown>;
  } catch {
    throw unexpected(outcome.value);
  }
  if (reply.ok === true) {
    return reply;
  }
  const code = typeof reply.code === 'string' && HOOK_CODES.includes(reply.code) ? (reply.code as ForwardErrorCode) : 'internal';
  const hookMessage = typeof reply.message === 'string' ? clean(reply.message) : '';
  switch (code) {
    case 'hook-missing':
      throw new ForwardError(code, 'The extension in the test instance has not activated yet (or was reloaded). Wait a moment and retry.');
    case 'bad-token':
      throw new ForwardError(code, "The test instance rejected this launch's token (the ports belong to another launch). Stop and start it again.");
    default:
      throw new ForwardError(code, hookMessage || `The test instance reported an error (${code}).`);
  }
}

export function createForwardClient(deps: ForwardClientDeps): ForwardClient {
  async function roundTrip(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    const state = deps.state();
    const connection = deps.connection();
    if (state !== 'running' || !connection) {
      throw notRunning(state);
    }
    return exchange(deps.evaluator, connection, payload, timeoutMs);
  }
  return {
    async classify(request, options = {}) {
      const reply = await roundTrip({ op: 'classify', ...requestFields(request) }, options.timeoutMs ?? CLASSIFY_TIMEOUT_MS);
      if (reply.kind !== 'read' && reply.kind !== 'method' && reply.kind !== 'assign') {
        throw new ForwardError('bad-response', 'The test instance answered something unexpected (no call kind): is it running a different version of this extension?');
      }
      return reply.kind;
    },
    async invoke(request) {
      const reply = await roundTrip({ op: 'invoke', expect: request.expect, ...requestFields(request) }, request.timeoutMs);
      const { blocks, images } = reply;
      if (!Array.isArray(blocks) || !blocks.every((block) => typeof block === 'string') || !Array.isArray(images) || typeof reply.isError !== 'boolean') {
        throw new ForwardError('bad-response', 'The test instance answered something unexpected (malformed result): is it running a different version of this extension?');
      }
      const decoded: ForwardOutcome['images'] = [];
      for (const image of images as Array<Record<string, unknown> | null>) {
        if (typeof image?.data !== 'string' || typeof image.mimeType !== 'string') {
          throw new ForwardError('bad-response', 'The test instance answered something unexpected (malformed image).');
        }
        decoded.push({ bytes: new Uint8Array(Buffer.from(image.data, 'base64')), mimeType: image.mimeType });
      }
      return { blocks: blocks as string[], images: decoded, isError: reply.isError };
    },
  };
}

/** The readiness probe: does the hook answer `classify("")`? Any failure means "not up yet". */
export async function probeForwardHook(evaluator: InspectorEvaluator, connection: ForwardConnection): Promise<boolean> {
  try {
    const client = createForwardClient({ connection: () => connection, state: () => 'running', evaluator });
    return (await client.classify({ path: '' }, { timeoutMs: PROBE_TIMEOUT_MS })) === 'read';
  } catch {
    return false;
  }
}
