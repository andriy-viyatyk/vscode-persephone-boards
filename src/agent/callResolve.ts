// One job: the part of a `call` that every transport shares, up to and including the resolver: parse the input,
// classify it, refuse a non-read in Restricted Mode, build the resolver request and resolve it. The call adapter
// (text for an agent) and the board call port (a plain value, US-054) both run it, so the rules cannot drift.
// No `vscode` import.
import type { IAiVisible, ICallRequest, ICallResult } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';
import { classifyCall } from './callClassifier';
import { parseCallInput, type CallInput } from './callInput';
import type { SeenKindsSession } from './seenKindsSession';

export function restrictedModeRefusal(path: string): string {
  const shown = path === '' ? '(no path)' : path;
  return `Refused: "${shown}" would run a method or assign a value, and this workspace is not trusted (Restricted Mode). Trust the workspace to allow it. Reading and $help still work.`;
}

export interface ResolveDeps {
  root: IAiVisible;
  isTrusted: () => boolean;
  session: SeenKindsSession;
}

export interface ResolveOptions {
  /** Refuse anything that is no longer a read, in the same function as the classification (the forwarded-call hook). */
  readsOnly?: boolean;
  /** The resolver's `maxLength`: the requested one clamped to `1..max`, or `fallback` (clamped too) when none was requested. */
  maxLength?: { max: number; fallback?: number };
  hints?: 'never';
}

export type ResolvedCall = { failure: string } | { input: CallInput; result: ICallResult };

/** `failure` is the refusal or input error text; the resolver's own errors are in `result.error`. A throw is a bug of a node. */
export async function resolveCallRequest(deps: ResolveDeps, raw: unknown, options: ResolveOptions = {}): Promise<ResolvedCall> {
  const input = parseCallInput(raw);
  if ('error' in input) {
    return { failure: input.error };
  }
  const seenKinds = deps.session.begin(input.path);
  const kind = await classifyCall(input, deps.root);
  if (kind !== 'read' && options.readsOnly) {
    return { failure: 'Refused: the forwarded call was checked as a read, but it is no longer one (the tree changed). Check it again.' };
  }
  if (kind !== 'read' && !deps.isTrusted()) {
    return { failure: restrictedModeRefusal(input.path) };
  }
  const request: ICallRequest = { path: input.path };
  if (input.args !== undefined) {
    request.args = input.args;
  }
  if (input.value !== undefined) {
    request.value = input.value;
  }
  if (options.hints !== undefined) {
    request.hints = options.hints;
  }
  const requested = input.maxLength ?? options.maxLength?.fallback;
  if (requested !== undefined && options.maxLength) {
    request.maxLength = Math.min(Math.max(requested, 1), options.maxLength.max);
  }
  const { resolveCall } = await loadAiVision();
  return { input, result: await resolveCall(deps.root, request, seenKinds) };
}
