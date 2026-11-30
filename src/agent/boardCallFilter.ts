// One job: what a board may not do through `persephone.call()`. A board with `appScripting` reaches the whole agent tree, as
// in Persephone (US-073 replaced US-054's blocked branches); the one exception is changing this extension's own settings or
// the Workspace Trust ones, which would let a board widen its own or another board's permissions. The check parses with the
// resolver's own `parsePath`, so filter and resolver cannot disagree on syntax. The protected table lives here and nowhere
// else. No `vscode` import.
import type { PathSegment } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';

/** Setting keys a board may read but never change: this extension's own settings and the Workspace Trust ones (self-escalation). */
export const PROTECTED_SETTING_PREFIXES: readonly string[] = ['persephoneBoards.', 'security.workspace.trust.'];

export interface BoardCallShape {
  path: string;
  args?: unknown[];
  value?: unknown;
}

export function blockedPathMessage(branch: string): string {
  return `persephone.call() cannot reach "${branch}" from a board.`;
}

const nameOf = (segment: PathSegment | undefined): string | undefined =>
  segment !== undefined && (segment.type === 'member' || segment.type === 'call') ? segment.name : undefined;

const keyOf = (segment: PathSegment | undefined): string | undefined =>
  segment !== undefined && segment.type === 'index' && typeof segment.key === 'string' ? segment.key : undefined;

function protectedSetting(key: unknown): string | undefined {
  if (typeof key !== 'string') {
    return undefined;
  }
  const lower = key.trim().toLowerCase();
  return PROTECTED_SETTING_PREFIXES.find((prefix) => lower.startsWith(prefix.toLowerCase()));
}

function checkSettings(segments: readonly PathSegment[], shape: BoardCallShape): string | undefined {
  const second = segments[1];
  const method = nameOf(second) ?? keyOf(second);
  if (method === 'update' || method === 'reset') {
    // The resolver prefers `request.args` over the inline literals of the segment.
    const args = shape.args ?? (second?.type === 'call' ? second.args : undefined);
    const prefix = protectedSetting(args?.[0]);
    return prefix === undefined ? undefined : `settings["${prefix}*"]`;
  }
  if (shape.value !== undefined) {
    // An assignment: `settings["<key>"] = value`, or the dotted member form of the same key.
    const key = keyOf(second) ?? segments.slice(1).map(nameOf).filter((part): part is string => part !== undefined).join('.');
    const prefix = protectedSetting(key);
    return prefix === undefined ? undefined : `settings["${prefix}*"]`;
  }
  return undefined;
}

/** The protected branch the call would change, or undefined when it is allowed. A path the resolver cannot parse is not this filter's to judge. */
export async function checkBoardPath(shape: BoardCallShape): Promise<string | undefined> {
  const { parsePath } = await loadAiVision();
  let segments: PathSegment[];
  try {
    segments = parsePath(shape.path);
  } catch {
    return undefined;
  }
  const first = nameOf(segments[0]) ?? keyOf(segments[0]);
  if (first === undefined) {
    return undefined;
  }
  if (first === 'settings') {
    return checkSettings(segments, shape);
  }
  return undefined;
}
