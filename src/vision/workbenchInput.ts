// One job: real mouse and keyboard input into the workbench page through `Input.*`. `parseKeySpec` is pure. Coordinates
// are CSS pixels of the window. No `vscode` import.
import { CdpError } from './cdpClient';
import { ScreenError, type SessionLike, type Viewport } from './screenCdp';
import type { RefEntry } from './workbenchOutline';

export const MAX_TYPED_CHARS = 10_000;

export type MouseButton = 'left' | 'right' | 'middle';
export type ModifierName = 'ctrl' | 'shift' | 'alt' | 'meta';

const MODIFIER_BITS: Record<ModifierName, number> = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
const BUTTON_BITS: Record<MouseButton, number> = { left: 1, right: 2, middle: 4 };

export function modifierBits(modifiers: readonly ModifierName[] = []): number {
  return modifiers.reduce((bits, name) => bits | MODIFIER_BITS[name], 0);
}

interface KeyDef {
  key: string;
  code: string;
  vk: number;
  /** Printable: types this character (shifted: `shifted`). */
  text?: string;
  shifted?: string;
}

const NAMED: Record<string, KeyDef> = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
};
const ALIASES: Record<string, string> = { esc: 'escape', return: 'enter', del: 'delete', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright' };

const PUNCTUATION: Record<string, KeyDef> = {
  ',': { key: ',', code: 'Comma', vk: 188, text: ',', shifted: '<' },
  '.': { key: '.', code: 'Period', vk: 190, text: '.', shifted: '>' },
  '/': { key: '/', code: 'Slash', vk: 191, text: '/', shifted: '?' },
  ';': { key: ';', code: 'Semicolon', vk: 186, text: ';', shifted: ':' },
  "'": { key: "'", code: 'Quote', vk: 222, text: "'", shifted: '"' },
  '[': { key: '[', code: 'BracketLeft', vk: 219, text: '[', shifted: '{' },
  ']': { key: ']', code: 'BracketRight', vk: 221, text: ']', shifted: '}' },
  '\\': { key: '\\', code: 'Backslash', vk: 220, text: '\\', shifted: '|' },
  '-': { key: '-', code: 'Minus', vk: 189, text: '-', shifted: '_' },
  '=': { key: '=', code: 'Equal', vk: 187, text: '=', shifted: '+' },
  '`': { key: '`', code: 'Backquote', vk: 192, text: '`', shifted: '~' },
};
const SHIFTED_DIGITS = ')!@#$%^&*(';

/** The accepted key names, for error messages. */
export const KEY_NAMES: string = [
  'A-Z',
  '0-9',
  'F1-F12',
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  ', . / ; \' [ ] \\ - = `',
].join(', ');

export interface ParsedKey {
  /** E.g. `Ctrl+Shift+P`. */
  normalized: string;
  key: string;
  code: string;
  vk: number;
  modifiers: number;
  /** `keyDown` (with `text`) or `rawKeyDown`. */
  downType: 'keyDown' | 'rawKeyDown';
  text?: string;
}

function keyDef(token: string): KeyDef | undefined {
  const lower = token.toLowerCase();
  const named = NAMED[ALIASES[lower] ?? lower];
  if (named) {
    return named;
  }
  if (/^[a-z]$/.test(lower)) {
    return { key: lower, code: `Key${lower.toUpperCase()}`, vk: lower.toUpperCase().charCodeAt(0), text: lower, shifted: lower.toUpperCase() };
  }
  if (/^[0-9]$/.test(lower)) {
    return { key: lower, code: `Digit${lower}`, vk: lower.charCodeAt(0), text: lower, shifted: SHIFTED_DIGITS[Number(lower)] };
  }
  const fn = /^f([0-9]{1,2})$/.exec(lower);
  if (fn && Number(fn[1]) >= 1 && Number(fn[1]) <= 12) {
    return { key: `F${fn[1]}`, code: `F${fn[1]}`, vk: 111 + Number(fn[1]) };
  }
  return PUNCTUATION[token];
}

function displayName(def: KeyDef): string {
  return /^[a-z]$/.test(def.key) ? def.key.toUpperCase() : def.key === ' ' ? 'Space' : def.key;
}

export function parseKeySpec(spec: string): ParsedKey {
  const tokens = spec.split('+').map((token) => token.trim());
  const keyToken = tokens.pop() ?? '';
  const names: ModifierName[] = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    const name: ModifierName | undefined =
      lower === 'ctrl' || lower === 'control' ? 'ctrl' : lower === 'shift' ? 'shift' : lower === 'alt' ? 'alt' : lower === 'meta' || lower === 'cmd' || lower === 'win' ? 'meta' : undefined;
    if (!name) {
      throw new ScreenError('bad-args', `Unknown modifier "${token}" in "${spec}". Modifiers: Ctrl, Shift, Alt, Meta. Example: screen.press("Ctrl+Shift+P")`);
    }
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  const def = keyToken === '' ? undefined : keyDef(keyToken);
  if (!def) {
    throw new ScreenError('bad-args', `Unknown key "${keyToken}" in "${spec}". Keys: ${KEY_NAMES}. Modifiers: Ctrl, Shift, Alt, Meta. Example: screen.press("Ctrl+Shift+P")`);
  }
  const modifiers = modifierBits(names);
  const order: ModifierName[] = ['ctrl', 'alt', 'shift', 'meta'];
  const labels: Record<ModifierName, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' };
  const normalized = [...order.filter((name) => names.includes(name)).map((name) => labels[name]), displayName(def)].join('+');
  const command = names.some((name) => name === 'ctrl' || name === 'alt' || name === 'meta');
  const shift = names.includes('shift');
  const printable = def.text !== undefined && !command;
  let text: string | undefined;
  let key = def.key;
  if (printable) {
    text = shift && def.shifted !== undefined ? def.shifted : def.text;
    if (shift && def.shifted !== undefined && def.text !== '\r') {
      key = def.shifted;
    }
  }
  return {
    normalized,
    key,
    code: def.code,
    vk: def.vk,
    modifiers,
    downType: printable ? 'keyDown' : 'rawKeyDown',
    ...(text !== undefined ? { text } : {}),
  };
}

export async function pressKey(session: SessionLike, key: ParsedKey): Promise<void> {
  const base = { modifiers: key.modifiers, key: key.key, code: key.code, windowsVirtualKeyCode: key.vk, nativeVirtualKeyCode: key.vk };
  await session.send('Input.dispatchKeyEvent', { type: key.downType, ...base, ...(key.text !== undefined ? { text: key.text, unmodifiedText: key.text } : {}) });
  await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

export interface ClickOptions {
  button?: MouseButton;
  doubleClick?: boolean;
  modifiers?: readonly ModifierName[];
}

/** Moves, presses and releases at a CSS point of the window. */
export async function clickAt(session: SessionLike, point: { x: number; y: number }, options: ClickOptions = {}): Promise<void> {
  const button = options.button ?? 'left';
  const modifiers = modifierBits(options.modifiers);
  const base = { x: point.x, y: point.y, button, modifiers };
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0, modifiers });
  const presses = options.doubleClick ? 2 : 1;
  for (let count = 1; count <= presses; count++) {
    await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base, buttons: BUTTON_BITS[button], clickCount: count });
    await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base, buttons: 0, clickCount: count });
  }
}

/** `{x, y}` must be finite and inside the viewport. */
export function checkPoint(point: { x: number; y: number }, viewport: Viewport): void {
  const { x, y } = point;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= viewport.width || y >= viewport.height) {
    throw new ScreenError(
      'bad-args',
      `The point (${String(x)}, ${String(y)}) is outside the test window, which is ${viewport.width}x${viewport.height} CSS pixels (0,0 is the top left). A screenshot pixel (px, py) is at origin + (px, py) / scale; see the metadata of screen.screenshot().`,
    );
  }
}

function quadCenter(quad: number[]): { x: number; y: number } | undefined {
  if (quad.length < 8 || !quad.every((value) => Number.isFinite(value))) {
    return undefined;
  }
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    area += quad[i * 2] * quad[j * 2 + 1] - quad[j * 2] * quad[i * 2 + 1];
  }
  if (Math.abs(area) < 1) {
    return undefined;
  }
  return { x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4, y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4 };
}

const STALE = (ref: string): ScreenError =>
  new ScreenError('stale-ref', `The element of ${ref} is gone or not visible (the window changed since the outline). Call screen.snapshot() again.`);

/** Finds the center of a ref's element and clicks it. */
export async function clickRef(session: SessionLike, ref: string, entry: RefEntry, options: ClickOptions = {}): Promise<{ x: number; y: number }> {
  await session.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: entry.backendNodeId }).catch(() => undefined);
  let quads: unknown;
  try {
    quads = ((await session.send('DOM.getContentQuads', { backendNodeId: entry.backendNodeId })) as { quads?: unknown } | undefined)?.quads;
  } catch (error) {
    if (error instanceof CdpError) {
      throw STALE(ref);
    }
    throw error;
  }
  const center = Array.isArray(quads) ? quads.map((quad) => (Array.isArray(quad) ? quadCenter(quad as number[]) : undefined)).find((found) => found !== undefined) : undefined;
  if (!center) {
    throw STALE(ref);
  }
  await clickAt(session, center, options);
  return center;
}

/** Types into whatever has focus; `submit` then presses Enter. */
export async function insertText(session: SessionLike, text: string, submit: boolean): Promise<void> {
  if (text.length < 1 || text.length > MAX_TYPED_CHARS) {
    throw new ScreenError('bad-args', `"text" must be 1 to ${MAX_TYPED_CHARS} characters, got ${text.length}. For a line break use screen.press("Enter").`);
  }
  await session.send('Input.insertText', { text });
  if (submit) {
    await pressKey(session, parseKeySpec('Enter'));
  }
}
