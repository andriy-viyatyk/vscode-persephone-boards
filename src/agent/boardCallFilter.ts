// One job: what a board may not reach through `persephone.call()` (US-054). Two layers: `checkBoardPath` rejects a blocked
// path before it is classified or resolved (it parses with the resolver's own `parsePath`, so filter and resolver cannot
// disagree on syntax), and `createBoardRoot` hides the two window-driving nodes from the tree a board resolves against, so
// a syntax form this filter missed still cannot reach them. The blocked table lives here and nowhere else. No `vscode` import.
import type { IAiVisible, IAiVisionDescriptor, PathSegment } from './aiVisionLoader';
import { loadAiVision } from './aiVisionLoader';

/** Root nodes that drive another VS Code window and take screenshots. */
export const BLOCKED_ROOT_NODES: readonly string[] = ['testInstance', 'screen'];

/**
 * Members of `boards` (and of one board) that script another board or write board files and editor associations:
 * `pages` (eval, click, type, snapshot, console of any live page), `create`, `associate`, `dissociate`.
 */
export const BLOCKED_BOARDS_MEMBERS: readonly string[] = ['pages', 'create', 'associate', 'dissociate'];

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

/** The blocked branch the call reaches, or undefined when it is allowed. A path the resolver cannot parse is not this filter's to judge. */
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
  if (BLOCKED_ROOT_NODES.includes(first)) {
    return first;
  }
  if (first === 'boards') {
    for (let i = 1; i < segments.length; i++) {
      const name = nameOf(segments[i]) ?? keyOf(segments[i]);
      if (name !== undefined && BLOCKED_BOARDS_MEMBERS.includes(name)) {
        return i === 1 ? `boards.${name}` : `boards[...].${name}`;
      }
    }
    return undefined;
  }
  if (first === 'settings') {
    return checkSettings(segments, shape);
  }
  return undefined;
}

/** The tree a board resolves against: the agent root without the blocked root nodes (members, provide and overview lines). */
export function createBoardRoot(agentRoot: IAiVisible): IAiVisible {
  const descriptor = agentRoot.aiVision;
  const hidden = new Set(BLOCKED_ROOT_NODES);
  const dropLines = (text: string | undefined): string | undefined =>
    text === undefined
      ? undefined
      : text
          .split('\n')
          .filter((line) => !BLOCKED_ROOT_NODES.some((name) => line.startsWith(`- ${name}:`)))
          .join('\n');
  const filtered: IAiVisionDescriptor = {
    ...descriptor,
    members: descriptor.members.filter((member) => !hidden.has(member.name)),
    provide: (name) => (hidden.has(name) ? undefined : descriptor.provide?.(name)),
    ...(descriptor.overview !== undefined ? { overview: dropLines(descriptor.overview) } : {}),
    ...(descriptor.help !== undefined
      ? { help: typeof descriptor.help === 'function' ? () => dropLines((descriptor.help as () => string)()) ?? '' : dropLines(descriptor.help) }
      : {}),
  };
  return { aiVision: filtered };
}
