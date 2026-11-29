// One job: classify a call as read / method / assign by walking the path to its target without
// invoking anything. Shared by the adapter (Restricted Mode gate) and the chat tool (progress text),
// so they cannot disagree. Anything the walk cannot follow falls back to the syntax-based result, so
// the worst case is an extra Restricted Mode refusal, never a missing one.
import type { AgentMember } from './agentMember';
import type { PathSegment } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';
import type { CallInput } from './callInput';

export type CallKind = 'read' | 'method' | 'assign';

export interface CallClassification {
  kind: CallKind;
  /** The description a member supplies through `describeArgs` (only for a non-read). */
  detail?: { title?: string; text: string };
  /** The `caution` of the method the path ends in, when the walk reached it (only for a non-read). */
  caution?: string;
}

export async function classifyCall(input: CallInput, root: unknown): Promise<CallKind> {
  return (await classifyCallDetailed(input, root)).kind;
}

export async function classifyCallDetailed(input: CallInput, root: unknown): Promise<CallClassification> {
  const read: CallClassification = { kind: 'read' };
  const fallback: CallClassification = { kind: 'method' };
  if (input.value !== undefined) {
    return { kind: 'assign' };
  }
  const { parsePath, getAiVision } = await loadAiVision();
  let segments: PathSegment[];
  try {
    segments = parsePath(input.path);
  } catch {
    // A syntax error: the resolver reports it and runs nothing.
    return read;
  }
  if (segments.some((segment) => segment.type === 'help' || segment.type === 'describe')) {
    return read;
  }
  const hasCall = input.args !== undefined || segments.some((segment) => segment.type === 'call');
  if (!hasCall) {
    return read;
  }
  // `guides["boards"]` with `args: []`: the resolver only indexes a path that ends in an index and ignores `args`
  // there, so nothing is invoked. Models often send `args: []` on a read; it must not count as a method.
  if (segments.length > 0 && segments[segments.length - 1].type === 'index' && !segments.some((segment) => segment.type === 'call')) {
    return read;
  }
  try {
    let current: unknown = root;
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const isLast = i === segments.length - 1;
      if (current === null || (typeof current !== 'object' && typeof current !== 'function')) {
        return fallback;
      }
      const descriptor = getAiVision(current);
      if (segment.type === 'index') {
        const next = descriptor?.index ? descriptor.index(segment.key) : undefined;
        if (next === undefined || next instanceof Promise) {
          return fallback;
        }
        current = next;
        continue;
      }
      if (segment.type !== 'member' && segment.type !== 'call') {
        return fallback;
      }
      const member = descriptor?.members.find((candidate) => candidate.name === segment.name) as AgentMember | undefined;
      if (!member) {
        return fallback;
      }
      if (isLast) {
        if (member.kind === 'property') {
          // The resolver refuses a call on a property without running anything.
          return read;
        }
        const caution = member.caution ? { caution: member.caution } : {};
        if (member.classifyArgs) {
          // The resolver prefers `request.args` over the segment's own args.
          const args = input.args ?? (segment.type === 'call' ? segment.args : undefined) ?? [];
          if ((await member.classifyArgs(args)) === 'read') {
            return read;
          }
          const detail = member.describeArgs?.(args);
          return { kind: 'method', ...(detail ? { detail } : {}), ...caution };
        }
        return member.readOnly === true ? read : { kind: 'method', ...caution };
      }
      // Mid-path calls and methods are never invoked here.
      if (segment.type === 'call' || member.kind !== 'property') {
        return fallback;
      }
      const provided = descriptor?.provide?.(segment.name);
      const next = provided ? provided.value : (current as Record<string, unknown>)[segment.name];
      if (next === undefined || next instanceof Promise) {
        return fallback;
      }
      current = next;
    }
  } catch {
    return fallback;
  }
  return fallback;
}
