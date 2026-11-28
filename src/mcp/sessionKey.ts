// One job: the "session allow" key of a call (the target method with indexes and arguments removed) and the rule for which
// keys may be allowed for a whole session. Pure: `parsePath` comes from ai-vision and is injected. No `vscode` import.
import type { PathSegment } from '../agent/aiVisionLoader';
import type { CallClassification } from '../agent/callClassifier';
import type { CallInput } from '../agent/callInput';

/**
 * The low-risk keys the user may allow for the session: the build and debug loop of `guides["boards"]`
 * (create, open, reload, click, type). Everything else (commands.execute, terminals, tasks, settings, extensions, editors, tabs,
 * associate, eval, testInstance, screen, every assignment) asks every time.
 * A test checks that each key resolves to a method in the real tree.
 */
export const SESSION_ELIGIBLE_KEYS: readonly string[] = [
  'boards.create',
  'boards[].open',
  'boards[].reload',
  'boards[].pages[].click',
  'boards[].pages[].type',
  'boards[].pages[].reload',
  'boards.pages[].click',
  'boards.pages[].type',
  'boards.pages[].reload',
];

/** `boards["a"].pages["p1"].click` gives `boards[].pages[].click`; an assignment is prefixed `=`. No key for a path that does not parse. */
export function sessionKeyOf(input: CallInput, parsePath: (path: string) => PathSegment[]): string | undefined {
  let segments: PathSegment[];
  try {
    segments = parsePath(input.path);
  } catch {
    return undefined;
  }
  let key = '';
  for (const segment of segments) {
    if (segment.type === 'member' || segment.type === 'call') {
      key += key === '' ? segment.name : `.${segment.name}`;
    } else if (segment.type === 'index') {
      key += '[]';
    } else {
      return undefined;
    }
  }
  return input.value !== undefined ? `=${key}` : key;
}

export function isSessionEligible(key: string | undefined, classification: CallClassification): boolean {
  return key !== undefined && classification.kind === 'method' && classification.detail === undefined && SESSION_ELIGIBLE_KEYS.includes(key);
}
