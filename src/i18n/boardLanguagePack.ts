// Board language packs: parsing and validation, ported from Persephone (`shared/i18n/board-pack.ts:32-91`,
// `shared/i18n/validate-pack.ts:11-22`). Pure: the loader reads the files, this module only judges their content.
import { PLURAL_CATEGORIES, type BoardI18nMessage, type BoardI18nTable } from './formatMessage';
import { baseLocaleCode } from './localeCode';

export interface BoardPack {
  messages: BoardI18nTable;
  warnings: string[];
}

export function messagePlaceholders(message: string): string[] {
  return [...message.matchAll(/\{([\w.-]+)\}/g)].map((match) => match[1]).sort();
}

function valuesOf(message: BoardI18nMessage): string[] {
  return typeof message === 'string' ? [message] : Object.values(message).filter((value): value is string => typeof value === 'string');
}

/** Every value of `candidate` uses exactly the placeholder names the values of `reference` use together. */
export function hasSamePlaceholders(candidate: BoardI18nMessage, reference: BoardI18nMessage): boolean {
  const expected = [...new Set(valuesOf(reference).flatMap(messagePlaceholders))].sort();
  return valuesOf(candidate).every((value) => JSON.stringify([...new Set(messagePlaceholders(value))].sort()) === JSON.stringify(expected));
}

/** A string, or a non-empty object of plural categories with string values; anything else is `undefined`. */
export function parsePackMessage(raw: unknown): BoardI18nMessage | undefined {
  if (typeof raw === 'string') {
    return raw;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (!entries.length || !entries.every(([category, value]) => (PLURAL_CATEGORIES as readonly string[]).includes(category) && typeof value === 'string')) {
    return undefined;
  }
  return Object.fromEntries(entries) as BoardI18nMessage;
}

/** Own property even for a key like `__proto__` (a plain assignment would change the prototype instead). */
function setOwn(table: BoardI18nTable, key: string, message: BoardI18nMessage): void {
  Object.defineProperty(table, key, { value: message, enumerable: true, writable: true, configurable: true });
}

/** Parse and normalise a pack file's text (or value). Never throws; bad content yields an empty pack and a warning. */
export function parseBoardLanguagePack(value: unknown, code: string): BoardPack {
  const warnings: string[] = [];
  let input = value;
  if (typeof value === 'string') {
    try {
      input = JSON.parse(value) as unknown;
    } catch {
      return { messages: {}, warnings: [`${code}.json: malformed JSON; pack ignored.`] };
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { messages: {}, warnings: [`${code}.json: expected a pack object; pack ignored.`] };
  }
  const rawMessages = (input as Record<string, unknown>).messages;
  if (!rawMessages || typeof rawMessages !== 'object' || Array.isArray(rawMessages)) {
    return { messages: {}, warnings: [`${code}.json: expected a messages object; pack ignored.`] };
  }
  const messages: BoardI18nTable = {};
  for (const [key, raw] of Object.entries(rawMessages as Record<string, unknown>)) {
    if (!key.trim()) {
      warnings.push(`${code}.json: invalid empty message key; ignored.`);
      continue;
    }
    if (key.startsWith('manifest.')) {
      if (key.length === 'manifest.'.length || typeof raw !== 'string' || messagePlaceholders(raw).length > 0) {
        warnings.push(`${code}.json: invalid manifest entry ${key}; expected a plain string without placeholders.`);
        continue;
      }
      setOwn(messages, key, raw);
      continue;
    }
    const message = parsePackMessage(raw);
    if (!message) {
      warnings.push(`${code}.json: invalid message ${key}; ignored.`);
      continue;
    }
    setOwn(messages, key, message);
  }
  return { messages, warnings };
}

/** A non-default pack loses keys the default pack does not have and keys whose placeholder names differ. */
export function validateBoardTranslationPack(packCode: string, pack: BoardPack, defaultTable: BoardI18nTable): BoardPack {
  const messages: BoardI18nTable = {};
  const warnings = [...pack.warnings];
  for (const [key, message] of Object.entries(pack.messages)) {
    if (key.startsWith('manifest.')) {
      setOwn(messages, key, message);
      continue;
    }
    const defaultMessage = Object.prototype.hasOwnProperty.call(defaultTable, key) ? defaultTable[key] : undefined;
    if (!defaultMessage) {
      warnings.push(`${packCode}.json: unknown key ${key}; ignored.`);
      continue;
    }
    if (!hasSamePlaceholders(message, defaultMessage)) {
      warnings.push(`${packCode}.json: placeholder mismatch for ${key}; ignored.`);
      continue;
    }
    setOwn(messages, key, message);
  }
  return { messages, warnings };
}

/** The pack codes to load, in order and without duplicates: the active code, its base, the default (`board-i18n.ts:30-33`). */
export function packCodesFor(activeCode: string, defaultCode: string): string[] {
  return [...new Set([activeCode, baseLocaleCode(activeCode), defaultCode])];
}
