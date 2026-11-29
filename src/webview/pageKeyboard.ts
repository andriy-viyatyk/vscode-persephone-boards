// One job: `pressKey` (a key or chord as synthetic keyboard events plus a small set of default actions) and the Tab focus
// order. Not trusted input: no text editing, caret movement or scrolling; see `doc/tasks/US-071-page-actions-main-set`.
import { PageCommandError, type ModifierName, type ParsedPressKeyArgs, type PressKeyResult } from '../debug/pageCommandProtocol';
import { KEY_TABLE, parseKeyChord, type KeyDefinition, type ParsedKeyChord } from '../debug/pageKeyTable';
import { modifierFlags } from './pageClick';
import type { EventInit, PageEnv, PageNode } from './pageDom';
import { refuseExternalLink, requireActionable } from './pageGuards';
import { nextTask } from './pageIntrinsics';
import { describeTarget, inputType, isContentEditable, isDisabled, isTextLikeInput } from './pageNaming';
import { resolveTarget, type RefTable } from './pageTargets';
import { isVisible, tagOf } from './pageVisibility';

const CANDIDATES = 'a[href], area[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';
const NATIVE_TABBABLE: ReadonlySet<string> = new Set(['button', 'input', 'select', 'textarea', 'summary']);
const ACTIVATABLE_BY_ENTER_INPUTS: ReadonlySet<string> = new Set(['button', 'submit', 'reset', 'image']);
const ACTIVATABLE_BY_SPACE_INPUTS: ReadonlySet<string> = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'image']);

function keyInit(definition: KeyDefinition, flags: EventInit, keypress = false): EventInit {
  const charCode = definition.key.length === 1 ? definition.key.charCodeAt(0) : definition.keyCode;
  return { ...flags, key: definition.key, code: definition.code, keyCode: keypress ? charCode : definition.keyCode, location: definition.location };
}

export interface ChordOutcome {
  /** False when a `keydown` handler called `preventDefault`. */
  keydownAllowed: boolean;
  keyupAllowed: boolean;
  /** Flags of the main key's events (modifiers held, plus an upper-case letter's Shift). */
  flags: EventInit;
}

/** Modifier keydowns, the main keydown, `keypress` (only where Chromium fires it), the main keyup, then the modifier keyups in reverse. */
export function dispatchChord(node: PageNode, chord: ParsedKeyChord, env: PageEnv): ChordOutcome {
  const held: ModifierName[] = [];
  for (const modifier of chord.modifiers) {
    held.push(modifier);
    env.dispatch(node, 'keydown', keyInit(KEY_TABLE.get(modifier) as KeyDefinition, modifierFlags(held)));
  }
  const flags: EventInit = { ...modifierFlags(held), ...(chord.shift ? { shiftKey: true } : {}) };
  const keydownAllowed = env.dispatch(node, 'keydown', keyInit(chord.main, flags));
  const noCommand = !flags.ctrlKey && !flags.metaKey && !flags.altKey;
  if ((chord.main.printable || chord.main.key === 'Enter') && noCommand) {
    env.dispatch(node, 'keypress', keyInit(chord.main, flags, true));
  }
  const keyupAllowed = env.dispatch(node, 'keyup', keyInit(chord.main, flags));
  for (let index = chord.modifiers.length - 1; index >= 0; index--) {
    held.pop();
    env.dispatch(node, 'keyup', keyInit(KEY_TABLE.get(chord.modifiers[index]) as KeyDefinition, modifierFlags(held)));
  }
  return { keydownAllowed, keyupAllowed, flags };
}

/** The Enter sequence of `type({ submit })`: the same events as `pressKey("Enter")`; true when `keydown` was not prevented. */
export function pressEnter(node: PageNode, env: PageEnv): boolean {
  return dispatchChord(node, parseKeyChord('Enter'), env).keydownAllowed;
}

function insideInert(node: PageNode): boolean {
  for (let current: PageNode | null = node; current && current.nodeType === 1; current = current.parentNode) {
    if (current.hasAttribute('inert')) {
      return true;
    }
  }
  return false;
}

function tabIndexOf(node: PageNode): number | undefined {
  const raw = node.getAttribute('tabindex');
  if (raw === null || !/^\s*-?\d+\s*$/.test(raw)) {
    return undefined;
  }
  return Number(raw);
}

/** The effective tab index (0 or greater), or `undefined` when the element is not a tab stop. */
function tabStopIndex(node: PageNode, env: PageEnv): number | undefined {
  const tag = tagOf(node);
  if (tag === 'input' && inputType(node) === 'hidden') {
    return undefined;
  }
  if (isDisabled(node) || insideInert(node) || !isVisible(node, env)) {
    return undefined;
  }
  const explicit = tabIndexOf(node);
  const native = NATIVE_TABBABLE.has(tag) || ((tag === 'a' || tag === 'area') && node.hasAttribute('href'));
  if (native) {
    return explicit === undefined ? 0 : explicit < 0 ? undefined : explicit;
  }
  if (explicit !== undefined) {
    return explicit < 0 ? undefined : explicit;
  }
  return isContentEditable(node) ? 0 : undefined;
}

/** The tab order: positive tab indexes ascending, then the rest in document order; one stop per radio group. */
export function tabStops(env: PageEnv): PageNode[] {
  const stops: { node: PageNode; index: number; order: number }[] = [];
  env.queryAll(CANDIDATES).forEach((node, order) => {
    const index = tabStopIndex(node, env);
    if (index !== undefined) {
      stops.push({ node, index, order });
    }
  });
  const groups: { form: PageNode | null; name: string; members: PageNode[] }[] = [];
  for (const { node } of stops) {
    const name = node.getAttribute('name');
    if (tagOf(node) === 'input' && inputType(node) === 'radio' && name) {
      const form = node.form ?? null;
      const group = groups.find((candidate) => candidate.form === form && candidate.name === name);
      if (group) {
        group.members.push(node);
      } else {
        groups.push({ form, name, members: [node] });
      }
    }
  }
  const chosen = new Set<PageNode>(groups.map((group) => group.members.find((member) => member.checked === true) ?? group.members[0]));
  const radios = new Set<PageNode>(groups.flatMap((group) => group.members));
  const kept = stops.filter((stop) => !radios.has(stop.node) || chosen.has(stop.node));
  const positive = kept.filter((stop) => stop.index > 0).sort((a, b) => a.index - b.index || a.order - b.order);
  return [...positive, ...kept.filter((stop) => stop.index === 0)].map((stop) => stop.node);
}

/** Moves focus to the next (or previous) tab stop, wrapping around inside the page; the described target, or null when nothing is tabbable. */
function moveFocus(from: PageNode, backwards: boolean, env: PageEnv): string | null {
  const stops = tabStops(env);
  if (stops.length === 0) {
    return null;
  }
  const at = stops.indexOf(from);
  let next: PageNode;
  if (at < 0) {
    next = backwards ? stops[stops.length - 1] : stops[0];
  } else {
    next = stops[(at + (backwards ? -1 : 1) + stops.length) % stops.length];
  }
  env.focus(next);
  return describeTarget(next, env);
}

/** Keyboard activation: the native click only (the key events were already sent), after the external-link guard. */
function activate(node: PageNode, env: PageEnv, described: string): void {
  refuseExternalLink(node, described);
  env.nativeClick(node);
}

/** What a browser does for the key on the receiver, for the small set emulated. Returns `focused` for Tab. */
function applyDefaultAction(node: PageNode, chord: ParsedKeyChord, outcome: ChordOutcome, env: PageEnv): { focused?: string | null } {
  const { flags } = outcome;
  if (flags.ctrlKey || flags.metaKey || flags.altKey || !outcome.keydownAllowed) {
    return {};
  }
  const key = chord.main.key;
  const tag = tagOf(node);
  if (key === 'Tab') {
    return { focused: moveFocus(node, chord.shift, env) };
  }
  if (chord.shift || isDisabled(node)) {
    return {};
  }
  if (key === 'Enter') {
    if (tag === 'input' && isTextLikeInput(node)) {
      if (node.form) {
        env.requestSubmit(node.form);
      }
    } else if (
      tag === 'button' ||
      tag === 'summary' ||
      (tag === 'input' && ACTIVATABLE_BY_ENTER_INPUTS.has(inputType(node))) ||
      (tag === 'a' && node.hasAttribute('href'))
    ) {
      activate(node, env, describeTarget(node, env));
    }
  } else if (key === ' ' && outcome.keyupAllowed) {
    if (tag === 'button' || (tag === 'input' && ACTIVATABLE_BY_SPACE_INPUTS.has(inputType(node)))) {
      activate(node, env, describeTarget(node, env));
    }
  }
  return {};
}

export async function pressKeyOn(args: ParsedPressKeyArgs, table: RefTable, env: PageEnv): Promise<PressKeyResult> {
  const chord = parseKeyChord(args.key);
  let node: PageNode | null;
  let matches: number | undefined;
  if (args.target !== undefined) {
    const resolved = resolveTarget(args.target, table, env);
    node = resolved.node;
    matches = resolved.matches;
    requireActionable(node, env, describeTarget(node, env));
    env.scrollIntoView(node);
    env.focus(node);
  } else {
    node = env.activeElement() ?? env.documentBody();
    if (!node) {
      throw new PageCommandError('not-found', 'the page has no element to receive the key');
    }
  }
  const described = describeTarget(node, env);
  const outcome = dispatchChord(node, chord, env);
  const action = applyDefaultAction(node, chord, outcome, env);
  await nextTask(env);
  return {
    ok: true,
    key: args.key,
    target: described,
    ...(matches !== undefined ? { matches } : {}),
    ...(action.focused !== undefined ? { focused: action.focused } : {}),
  };
}
