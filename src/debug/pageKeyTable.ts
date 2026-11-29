// One job: the key table of `pressKey` and the chord parser (`Control+Shift+a`), shared by the host argument parser and
// the page so both refuse the same keys. The table is Persephone's `KEY_DEFINITIONS`. Pure: no `vscode`, no DOM.
import { PageCommandError, type ModifierName } from './pageCommandProtocol';

export interface KeyDefinition {
  key: string;
  code: string;
  keyCode: number;
  /** Produces a character (fires `keypress`). Enter also fires `keypress` but is not printable. */
  printable: boolean;
  /** DOM `location`: 1 for the left modifier keys, 0 otherwise. */
  location: number;
}

function define(key: string, code: string, keyCode: number, printable = false, location = 0): KeyDefinition {
  return { key, code, keyCode, printable, location };
}

const NAMED_KEYS: KeyDefinition[] = [
  define('Escape', 'Escape', 27),
  define('Backspace', 'Backspace', 8),
  define('Tab', 'Tab', 9),
  define('Enter', 'Enter', 13),
  define(' ', 'Space', 32, true),
  define('Delete', 'Delete', 46),
  define('Insert', 'Insert', 45),
  define('Home', 'Home', 36),
  define('End', 'End', 35),
  define('PageUp', 'PageUp', 33),
  define('PageDown', 'PageDown', 34),
  define('ArrowLeft', 'ArrowLeft', 37),
  define('ArrowUp', 'ArrowUp', 38),
  define('ArrowRight', 'ArrowRight', 39),
  define('ArrowDown', 'ArrowDown', 40),
  define('Shift', 'ShiftLeft', 16, false, 1),
  define('Control', 'ControlLeft', 17, false, 1),
  define('Alt', 'AltLeft', 18, false, 1),
  define('Meta', 'MetaLeft', 91, false, 1),
];
for (let number = 1; number <= 12; number++) {
  NAMED_KEYS.push(define(`F${number}`, `F${number}`, 111 + number));
}

const PUNCTUATION: [string, string, number][] = [
  [';', 'Semicolon', 186],
  ['=', 'Equal', 187],
  [',', 'Comma', 188],
  ['-', 'Minus', 189],
  ['.', 'Period', 190],
  ['/', 'Slash', 191],
  ['`', 'Backquote', 192],
  ['[', 'BracketLeft', 219],
  ['\\', 'Backslash', 220],
  [']', 'BracketRight', 221],
  ["'", 'Quote', 222],
  ['+', 'Equal', 187],
];

/** Every key by its `key` value (`a`, `A`, `Enter`, ` `). */
export const KEY_TABLE: ReadonlyMap<string, KeyDefinition> = (() => {
  const table = new Map<string, KeyDefinition>();
  for (const entry of NAMED_KEYS) {
    table.set(entry.key, entry);
  }
  for (const [key, code, keyCode] of PUNCTUATION) {
    table.set(key, define(key, code, keyCode, true));
  }
  for (let index = 0; index < 26; index++) {
    const lower = String.fromCharCode(97 + index);
    const upper = String.fromCharCode(65 + index);
    table.set(lower, define(lower, `Key${upper}`, 65 + index, true));
    table.set(upper, define(upper, `Key${upper}`, 65 + index, true));
  }
  for (let digit = 0; digit <= 9; digit++) {
    table.set(String(digit), define(String(digit), `Digit${digit}`, 48 + digit, true));
  }
  return table;
})();

const NAMED_BY_LOWER = new Map<string, KeyDefinition>(
  [...NAMED_KEYS.filter((entry) => entry.key.length > 1)].map((entry) => [entry.key.toLowerCase(), entry]),
);

const MODIFIER_ALIASES: Record<string, ModifierName> = {
  shift: 'Shift',
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  meta: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
};

export interface ParsedKeyChord {
  /** The modifiers to hold, in the order given, without duplicates. */
  modifiers: ModifierName[];
  /** The main key, with `key` already upper-cased when Shift is held over a letter. */
  main: KeyDefinition;
  /** `shiftKey` for the main key's events (a held Shift, or an upper-case letter). */
  shift: boolean;
}

const KEY_HELP =
  'named keys: Enter, Tab, Escape, Backspace, Delete, Space, Arrow*, Home, End, PageUp, PageDown, F1-F12, or one character a-z, 0-9 or punctuation';

function bad(message: string): never {
  throw new PageCommandError('invalid-params', message);
}

function lookupMain(text: string): KeyDefinition {
  const exact = KEY_TABLE.get(text);
  if (exact) {
    return exact;
  }
  if (text === 'Space') {
    return KEY_TABLE.get(' ') as KeyDefinition;
  }
  const named = NAMED_BY_LOWER.get(text.toLowerCase());
  if (named) {
    return named;
  }
  if (text.toLowerCase() === 'space') {
    return KEY_TABLE.get(' ') as KeyDefinition;
  }
  return bad(`unknown key ${JSON.stringify(text)}; ${KEY_HELP}`);
}

/** `Enter`, `Shift+Tab`, `Control+Shift+a`, `Control++` (Control and the plus key), `+`. Throws `invalid-params`. */
export function parseKeyChord(text: string): ParsedKeyChord {
  if (typeof text !== 'string' || text === '') {
    return bad('"key" is required');
  }
  let mainText: string;
  let prefixes: string[];
  if (text === ' ') {
    mainText = ' ';
    prefixes = [];
  } else if (text.endsWith('+')) {
    mainText = '+';
    const rest = text.slice(0, -1);
    if (rest === '') {
      prefixes = [];
    } else if (rest.endsWith('+')) {
      prefixes = rest.slice(0, -1).split('+');
    } else {
      return bad(`malformed key ${JSON.stringify(text)}; join modifiers and the key with "+", for example "Control+Shift+a"`);
    }
  } else {
    const parts = text.split('+');
    mainText = parts[parts.length - 1];
    prefixes = parts.slice(0, -1);
  }
  const modifiers: ModifierName[] = [];
  for (const prefix of prefixes) {
    const modifier = MODIFIER_ALIASES[prefix.toLowerCase()];
    if (!modifier) {
      return bad(`unknown modifier ${JSON.stringify(prefix)} in ${JSON.stringify(text)}; modifiers: Shift, Control (Ctrl), Alt, Meta (Cmd, Command)`);
    }
    if (!modifiers.includes(modifier)) {
      modifiers.push(modifier);
    }
  }
  if (mainText === '') {
    return bad(`malformed key ${JSON.stringify(text)}; the key after "+" is missing`);
  }
  let main = lookupMain(mainText);
  const held = modifiers.includes('Shift');
  const isUpperLetter = main.key.length === 1 && main.key >= 'A' && main.key <= 'Z';
  if (held && main.key.length === 1 && main.key >= 'a' && main.key <= 'z') {
    main = KEY_TABLE.get(main.key.toUpperCase()) as KeyDefinition;
  }
  return { modifiers, main, shift: held || isUpperLetter || main.key === 'Shift' };
}
