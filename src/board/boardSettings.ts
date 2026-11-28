// Board setting declarations (manifest `settings`): normalization, the read-time fallback and value
// validation. Follows persephone `shared/board/board-settings-declarations.ts`: types `boolean`,
// `string`, `number` and `enum`, `format` (`folderPath`, `multiline`, `multiselect`) and the identity
// precondition. Our stricter limits stay (a board valid here is valid in Persephone). Never throws: bad
// entries are dropped with a warning. Pure: no `vscode` import.
import { compareVersions, normalizeVersionRequirement } from '../bridge/persephoneVersion';

export type BoardSettingValue = boolean | string | number;
export type BoardSettingType = 'boolean' | 'string' | 'number' | 'enum';

/** One choice of an `enum` (no label) or a `multiselect` string setting. */
export interface BoardSettingOption {
  value: string;
  label?: string;
}

export interface BoardSettingDeclaration {
  id: string;
  type: BoardSettingType;
  default: BoardSettingValue;
  /** Never empty (falls back to the id). */
  label: string;
  description?: string;
  /** Trimmed `format` of any type; the settings page knows `folderPath`, `multiline` and `multiselect`. */
  format?: string;
  /** `enum` and `format: "multiselect"` only. */
  options?: readonly BoardSettingOption[];
}

export interface BoardSettingsIssue {
  /** `settings` or `settings.<id>`. */
  field: string;
  message: string;
}

/** The manifest identity and version requirement the declarations depend on. */
export interface BoardSettingsContext {
  author?: string;
  name?: string;
  minBridgeVersion?: string;
}

export const SETTING_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAX_SETTINGS = 50;
export const MAX_OPTIONS = 100;
export const MAX_LABEL_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 1000;
/** A string default (manifest) may not be longer than this. */
export const MAX_DEFAULT_LENGTH = 4096;
/** Stored string values: 64 KiB (UTF-8 bytes). */
export const MAX_STRING_VALUE_BYTES = 64 * 1024;

const SETTING_TYPES: readonly string[] = ['boolean', 'string', 'number', 'enum'];
const FORMAT_VERSION_FLOORS: Readonly<Record<string, string>> = { multiline: '1.42.0', multiselect: '1.43.0' };

export function isMultiselectSetting(declaration: Pick<BoardSettingDeclaration, 'type' | 'format'>): boolean {
  return declaration.type === 'string' && declaration.format === 'multiselect';
}

function matchesType(type: BoardSettingType, value: unknown): value is BoardSettingValue {
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (type === 'enum') {
    return typeof value === 'string';
  }
  return typeof value === type;
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Non-empty trimmed tokens of a comma-joined multiselect value. */
export function multiselectTokens(value: string): string[] {
  return value
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token !== '');
}

function missingIdentity(context: BoardSettingsContext): string[] {
  const missing: string[] = [];
  if (!context.author?.trim()) {
    missing.push('author');
  }
  if (!context.name?.trim()) {
    missing.push('name');
  }
  return missing;
}

/** Persephone's identity-precondition message (`Board settings require a stable board identity; missing author and name.`), or undefined when the identity is complete. */
export function missingIdentityMessage(context: BoardSettingsContext): string | undefined {
  const missing = missingIdentity(context);
  return missing.length > 0 ? `Board settings require a stable board identity; missing ${missing.join(' and ')}.` : undefined;
}

/** Enum options: non-empty string array, trimmed, empty dropped, duplicates removed. */
function enumOptions(raw: unknown, warn: (message: string) => void): BoardSettingOption[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: BoardSettingOption[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'string') {
      continue;
    }
    const value = item.trim();
    if (!value || out.some((option) => option.value === value)) {
      continue;
    }
    if (out.length >= MAX_OPTIONS) {
      warn(`"options" has more than ${MAX_OPTIONS} entries; the rest were dropped.`);
      break;
    }
    out.push({ value });
  }
  return out;
}

/** Multiselect options: strings or `{ value, label? }`; any malformed entry returns an error message. */
function multiselectOptions(raw: unknown, warn: (message: string) => void): { options: BoardSettingOption[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: 'Multiselect settings require at least one valid option.' };
  }
  const out: BoardSettingOption[] = [];
  for (const item of raw as unknown[]) {
    let value: string;
    let label: string | undefined;
    if (typeof item === 'string') {
      value = item.trim();
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const option = item as { value?: unknown; label?: unknown };
      if (typeof option.value !== 'string' || (option.label !== undefined && typeof option.label !== 'string')) {
        return { error: 'Multiselect options must be strings or objects with string values and labels.' };
      }
      value = option.value.trim();
      label = typeof option.label === 'string' ? option.label.trim() : undefined;
      if (option.label !== undefined && !label) {
        return { error: 'Multiselect option labels must not be empty.' };
      }
    } else {
      return { error: 'Multiselect options must be strings or objects with string values and labels.' };
    }
    if (!value) {
      return { error: 'Multiselect option values must not be empty.' };
    }
    if (out.some((option) => option.value === value)) {
      return { error: 'Multiselect option values must be unique after trimming.' };
    }
    if (out.length >= MAX_OPTIONS) {
      warn(`"options" has more than ${MAX_OPTIONS} entries; the rest were dropped.`);
      break;
    }
    out.push(label ? { value, label } : { value });
  }
  return { options: out };
}

export function normalizeBoardSettings(
  raw: unknown,
  context: BoardSettingsContext = {},
): { declarations: BoardSettingDeclaration[]; issues: BoardSettingsIssue[] } {
  const declarations: BoardSettingDeclaration[] = [];
  const issues: BoardSettingsIssue[] = [];
  if (raw === undefined) {
    return { declarations, issues };
  }
  const identityMessage = missingIdentityMessage(context);
  if (identityMessage) {
    issues.push({ field: 'settings', message: identityMessage });
    return { declarations, issues };
  }
  if (!Array.isArray(raw)) {
    issues.push({ field: 'settings', message: '"settings" should be an array; ignored.' });
    return { declarations, issues };
  }
  const minBridge = normalizeVersionRequirement(context.minBridgeVersion);
  const seen = new Set<string>();
  let capped = false;
  (raw as unknown[]).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push({ field: 'settings', message: `settings[${index}] is not an object; dropped.` });
      return;
    }
    const source = item as Record<string, unknown>;
    const id = typeof source.id === 'string' ? source.id.trim() : '';
    if (!SETTING_ID_PATTERN.test(id)) {
      issues.push({
        field: 'settings',
        message: `settings[${index}] has an invalid "id" (letters, digits, "." "_" "-", 1-64 characters, starting with a letter or digit); dropped.`,
      });
      return;
    }
    const field = `settings.${id}`;
    const drop = (message: string): void => {
      issues.push({ field, message: `${message} Setting dropped.` });
    };
    const warn = (message: string): void => {
      issues.push({ field, message });
    };
    if (seen.has(id)) {
      drop('Duplicate setting id; the first one wins.');
      return;
    }
    const type = source.type;
    if (typeof type !== 'string' || !SETTING_TYPES.includes(type)) {
      drop(`Unsupported type ${JSON.stringify(type) ?? 'missing'} (use "boolean", "string", "number" or "enum").`);
      return;
    }
    const settingType = type as BoardSettingType;
    if (source.secret === true) {
      drop('"secret" settings are not supported; use persephone.var for secrets. This setting is ignored.');
      return;
    }
    const defaultValue = source.default;
    if (!matchesType(settingType, defaultValue)) {
      drop(`"default" is required and must be a ${settingType === 'number' ? 'finite number' : settingType === 'enum' ? 'string' : settingType}.`);
      return;
    }
    if (typeof defaultValue === 'string' && defaultValue.length > MAX_DEFAULT_LENGTH) {
      drop(`"default" is longer than ${MAX_DEFAULT_LENGTH} characters.`);
      return;
    }
    const format = typeof source.format === 'string' && source.format.trim() ? source.format.trim() : undefined;
    const multiselect = format === 'multiselect';
    if (multiselect && settingType !== 'string') {
      drop('The multiselect format is only valid for string settings.');
      return;
    }

    let options: BoardSettingOption[] | undefined;
    if (settingType === 'enum') {
      options = enumOptions(source.options, warn);
      if (!options || options.length === 0) {
        drop('Enum settings require non-empty string options.');
        return;
      }
      if (!options.some((option) => option.value === defaultValue)) {
        drop('The enum default must be one of its options.');
        return;
      }
    } else if (multiselect) {
      const parsed = multiselectOptions(source.options, warn);
      if ('error' in parsed) {
        drop(parsed.error);
        return;
      }
      options = parsed.options;
      const values = new Set(options.map((option) => option.value));
      if (multiselectTokens(defaultValue as string).some((token) => !values.has(token))) {
        drop('Every non-empty multiselect default token must match one of its options.');
        return;
      }
    } else if (source.options !== undefined) {
      warn('"options" only applies to enum and multiselect settings; use type "enum".');
    }

    const floor = format ? FORMAT_VERSION_FLOORS[format] : undefined;
    if (floor && (!minBridge || compareVersions(minBridge, floor) > 0)) {
      warn(`"format" ${format} needs minBridgeVersion ${floor} to stay portable.`);
    }

    if (declarations.length >= MAX_SETTINGS) {
      capped = true;
      return;
    }
    seen.add(id);
    const label = typeof source.label === 'string' ? source.label.trim().slice(0, MAX_LABEL_LENGTH) : '';
    const description = typeof source.description === 'string' ? source.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : '';
    const declaration: BoardSettingDeclaration = {
      id,
      type: settingType,
      default: defaultValue,
      label: label || id,
    };
    if (description) {
      declaration.description = description;
    }
    if (format) {
      declaration.format = format;
    }
    if (options) {
      declaration.options = options;
    }
    declarations.push(declaration);
  });
  if (capped) {
    issues.push({ field: 'settings', message: `More than ${MAX_SETTINGS} settings; the rest were dropped.` });
  }
  return { declarations, issues };
}

/** True when `value` is acceptable for the declaration's type and options (not its size). */
function fitsDeclaration(declaration: BoardSettingDeclaration, value: unknown): value is BoardSettingValue {
  if (!matchesType(declaration.type, value)) {
    return false;
  }
  if (declaration.type === 'enum') {
    return declaration.options?.some((option) => option.value === value) ?? false;
  }
  if (isMultiselectSetting(declaration) && declaration.options) {
    const values = new Set(declaration.options.map((option) => option.value));
    return multiselectTokens(value as string).every((token) => values.has(token));
  }
  return true;
}

/** The stored value when it still fits the declaration (type, enum / multiselect options); else undefined. */
export function usableStoredValue(declaration: BoardSettingDeclaration, stored: unknown): BoardSettingValue | undefined {
  return fitsDeclaration(declaration, stored) ? stored : undefined;
}

/** Effective value: the stored one when valid for the declaration, otherwise the default. */
export function effectiveValue(declaration: BoardSettingDeclaration, stored: unknown): BoardSettingValue {
  return usableStoredValue(declaration, stored) ?? declaration.default;
}

export type SettingValueCheck =
  | { ok: true; value: BoardSettingValue }
  | { ok: false; code: 'invalid-params' | 'limit-exceeded'; message: string };

/** Checks a value coming from an untrusted page against its declaration. */
export function validateSettingValue(declaration: BoardSettingDeclaration, value: unknown): SettingValueCheck {
  const expected = declaration.type === 'number' ? 'a finite number' : declaration.type === 'enum' ? 'a string' : `a ${declaration.type}`;
  if (!matchesType(declaration.type, value)) {
    return { ok: false, code: 'invalid-params', message: `Setting "${declaration.id}" must be ${expected}.` };
  }
  if (!fitsDeclaration(declaration, value)) {
    const choices = (declaration.options ?? []).map((option) => JSON.stringify(option.value)).join(', ');
    return {
      ok: false,
      code: 'invalid-params',
      message: isMultiselectSetting(declaration)
        ? `Setting "${declaration.id}" must be a comma-separated list of: ${choices}.`
        : `Setting "${declaration.id}" must be one of: ${choices}.`,
    };
  }
  if (typeof value === 'string' && utf8Length(value) > MAX_STRING_VALUE_BYTES) {
    return { ok: false, code: 'limit-exceeded', message: `Setting "${declaration.id}" is larger than ${MAX_STRING_VALUE_BYTES / 1024} KiB.` };
  }
  return { ok: true, value };
}
