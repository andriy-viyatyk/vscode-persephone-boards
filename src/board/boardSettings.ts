// Board setting declarations (manifest `settings`): normalization, the read-time fallback and value
// validation. The declaration shape is this extension's own; Persephone's `enum` type, multiselect and
// labelled options are not adopted. Never throws: bad entries are dropped with a warning.
// Pure: no `vscode` import.

export type BoardSettingValue = boolean | string | number;
export type BoardSettingType = 'boolean' | 'string' | 'number';

export interface BoardSettingDeclaration {
  id: string;
  type: BoardSettingType;
  default: BoardSettingValue;
  /** Never empty (falls back to the id). */
  label: string;
  description?: string;
  /** String or number settings only. */
  options?: readonly (string | number)[];
  /** String settings only: the value lives in SecretStorage, never in the manifest or `globalState`. */
  secret?: true;
}

export interface BoardSettingsIssue {
  /** `settings` or `settings.<id>`. */
  field: string;
  message: string;
}

export const SETTING_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAX_SETTINGS = 50;
export const MAX_OPTIONS = 100;
export const MAX_LABEL_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 1000;
/** A string default (manifest) may not be longer than this. */
export const MAX_DEFAULT_LENGTH = 4096;
/** Stored string values: 64 KiB; secrets 8 KiB (UTF-8 bytes). */
export const MAX_STRING_VALUE_BYTES = 64 * 1024;
export const MAX_SECRET_VALUE_BYTES = 8 * 1024;

const SETTING_TYPES: readonly string[] = ['boolean', 'string', 'number'];

function matchesType(type: BoardSettingType, value: unknown): value is BoardSettingValue {
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return typeof value === type;
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Normalizes the options list; returns undefined when none remain. */
function normalizeOptions(
  raw: unknown,
  type: 'string' | 'number',
  report: (message: string) => void,
): readonly (string | number)[] | undefined {
  if (!Array.isArray(raw)) {
    report('"options" should be an array; ignored.');
    return undefined;
  }
  const out: (string | number)[] = [];
  let dropped = 0;
  for (const item of raw as unknown[]) {
    let value: string | number | undefined;
    if (type === 'string' && typeof item === 'string') {
      value = item.trim() || undefined;
    } else if (type === 'number' && typeof item === 'number' && Number.isFinite(item)) {
      value = item;
    }
    if (value === undefined || out.includes(value)) {
      dropped++;
      continue;
    }
    if (out.length >= MAX_OPTIONS) {
      report(`"options" has more than ${MAX_OPTIONS} entries; the rest were dropped.`);
      break;
    }
    out.push(value);
  }
  if (dropped > 0) {
    report(`${dropped} "options" entr${dropped === 1 ? 'y was' : 'ies were'} dropped (wrong type, empty or duplicate).`);
  }
  if (out.length === 0) {
    report('"options" has no usable entries; ignored.');
    return undefined;
  }
  return out;
}

export function normalizeBoardSettings(raw: unknown): { declarations: BoardSettingDeclaration[]; issues: BoardSettingsIssue[] } {
  const declarations: BoardSettingDeclaration[] = [];
  const issues: BoardSettingsIssue[] = [];
  if (raw === undefined) {
    return { declarations, issues };
  }
  if (!Array.isArray(raw)) {
    issues.push({ field: 'settings', message: '"settings" should be an array; ignored.' });
    return { declarations, issues };
  }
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
      drop(`Unsupported type ${JSON.stringify(type) ?? 'missing'} (use "boolean", "string" or "number"; for a choice use "string" with "options").`);
      return;
    }
    const settingType = type as BoardSettingType;
    let defaultValue = source.default;
    if (!matchesType(settingType, defaultValue)) {
      drop(`"default" is required and must be a ${settingType === 'number' ? 'finite number' : settingType}.`);
      return;
    }
    if (typeof defaultValue === 'string' && defaultValue.length > MAX_DEFAULT_LENGTH) {
      drop(`"default" is longer than ${MAX_DEFAULT_LENGTH} characters.`);
      return;
    }

    let secret = false;
    if (source.secret === true) {
      if (settingType === 'string') {
        secret = true;
      } else {
        warn('"secret" only applies to string settings; ignored.');
      }
    }

    let options: readonly (string | number)[] | undefined;
    if (source.options !== undefined) {
      if (settingType === 'boolean') {
        warn('"options" does not apply to a boolean setting; ignored.');
      } else if (secret) {
        warn('A secret setting cannot have "options"; ignored.');
      } else {
        options = normalizeOptions(source.options, settingType, warn);
      }
    }
    if (secret && defaultValue !== '') {
      warn('A secret must not have a default (manifests are plaintext); the default is now empty.');
      defaultValue = '';
    }
    if (options && !options.includes(defaultValue as string | number)) {
      drop('"default" is not one of the "options".');
      return;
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
      default: defaultValue as BoardSettingValue,
      label: label || id,
    };
    if (description) {
      declaration.description = description;
    }
    if (options) {
      declaration.options = options;
    }
    if (secret) {
      declaration.secret = true;
    }
    declarations.push(declaration);
  });
  if (capped) {
    issues.push({ field: 'settings', message: `More than ${MAX_SETTINGS} settings; the rest were dropped.` });
  }
  return { declarations, issues };
}

/** The stored value when it still fits the declaration (exact type, finite, in `options`); else undefined. */
export function usableStoredValue(declaration: BoardSettingDeclaration, stored: unknown): BoardSettingValue | undefined {
  if (!matchesType(declaration.type, stored)) {
    return undefined;
  }
  if (declaration.options && !declaration.options.includes(stored as string | number)) {
    return undefined;
  }
  return stored;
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
  const expected = declaration.type === 'number' ? 'a finite number' : `a ${declaration.type}`;
  if (!matchesType(declaration.type, value)) {
    return { ok: false, code: 'invalid-params', message: `Setting "${declaration.id}" must be ${expected}.` };
  }
  if (declaration.options && !declaration.options.includes(value as string | number)) {
    return {
      ok: false,
      code: 'invalid-params',
      message: `Setting "${declaration.id}" must be one of: ${declaration.options.map((option) => JSON.stringify(option)).join(', ')}.`,
    };
  }
  if (typeof value === 'string') {
    const limit = declaration.secret ? MAX_SECRET_VALUE_BYTES : MAX_STRING_VALUE_BYTES;
    if (utf8Length(value) > limit) {
      return { ok: false, code: 'limit-exceeded', message: `Setting "${declaration.id}" is larger than ${limit / 1024} KiB.` };
    }
  }
  return { ok: true, value };
}
