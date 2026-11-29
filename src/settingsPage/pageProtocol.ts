// The messages between the Board Settings page and the extension host, and their validation.
// The host treats every page message as untrusted; the page validates host messages too.
// Pure and DOM-free: compiled by the root program and by the webview program. No `vscode` import.
import { SETTING_ID_PATTERN } from '../board/boardSettings';

/** Parser cap: above the service's 64 KiB limit so the service reports the real limit. */
export const MAX_PAGE_STRING = 70 * 1024;

export type SettingValue = boolean | string | number;

export type PageCommand =
  | { type: 'ready' }
  | { type: 'setSetting'; id: string; value: SettingValue }
  | { type: 'resetSetting'; id: string }
  | { type: 'pickFolder'; id: string }
  | { type: 'resetAllSettings' }
  | { type: 'revokePermissions' }
  | { type: 'askAgain' }
  | { type: 'revealFolder' }
  | { type: 'openManifest' }
  | { type: 'manageTrust' };

export interface DetailsState {
  name: string;
  id: string;
  version?: string;
  author?: string;
  description?: string;
  repository?: string;
  /** "Workspace", "All Workspaces" or "User", plus a Restricted Mode note when it applies. */
  sourceText: string;
  folder: string;
  fileMasks: string[];
  status: 'ok' | 'invalid';
  error?: string;
  /** "field: message" */
  issues: string[];
}

export interface SettingRow {
  id: string;
  label: string;
  description?: string;
  type: 'boolean' | 'string' | 'number' | 'enum';
  /** Choices of an `enum` (no labels) or a `multiselect` string. */
  options?: { value: string; label?: string }[];
  /** `folderPath`, `multiline`, `multiselect` or any other trimmed manifest format. */
  format?: string;
  /** A `multiselect` value is its comma-joined string. */
  value: SettingValue;
  isDefault: boolean;
  /** Hint: the default as text. */
  defaultText?: string;
}

export interface PermissionsSection {
  requested: string[];
  state: 'none' | 'granted' | 'ungranted' | 'denied' | 'restricted';
  stateText: string;
  grantedAt?: string;
  stale: boolean;
  canRevoke: boolean;
  canAskAgain: boolean;
  canManageTrust: boolean;
}

export type PageState =
  | { kind: 'missing' }
  | {
      kind: 'board';
      details: DetailsState;
      /** Absent for an invalid board: it has no declarations and no request. */
      sections?: { settings: SettingRow[]; permissions: PermissionsSection };
    };

export type HostMessage =
  | { type: 'state'; state: PageState }
  | { type: 'settingError'; id: string; message: string }
  | { type: 'pageError'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates one page message; undefined when it is not exactly one of the known commands. */
export function parsePageCommand(raw: unknown): PageCommand | undefined {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    return undefined;
  }
  switch (raw.type) {
    case 'ready':
    case 'resetAllSettings':
    case 'revokePermissions':
    case 'askAgain':
    case 'revealFolder':
    case 'openManifest':
    case 'manageTrust':
      return { type: raw.type };
    case 'pickFolder':
    case 'resetSetting':
      return typeof raw.id === 'string' && SETTING_ID_PATTERN.test(raw.id) ? { type: raw.type, id: raw.id } : undefined;
    case 'setSetting': {
      if (typeof raw.id !== 'string' || !SETTING_ID_PATTERN.test(raw.id)) {
        return undefined;
      }
      const value = raw.value;
      const valid =
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.length <= MAX_PAGE_STRING);
      return valid ? { type: 'setSetting', id: raw.id, value: value as SettingValue } : undefined;
    }
    default:
      return undefined;
  }
}

function optionalString(record: Record<string, unknown>, key: string): boolean {
  return record[key] === undefined || typeof record[key] === 'string';
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validDetails(value: unknown): value is DetailsState {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.id === 'string' &&
    ['version', 'author', 'description', 'repository', 'error'].every((key) => optionalString(value, key)) &&
    typeof value.sourceText === 'string' &&
    typeof value.folder === 'string' &&
    stringArray(value.fileMasks) &&
    (value.status === 'ok' || value.status === 'invalid') &&
    stringArray(value.issues)
  );
}

function validRow(value: unknown): value is SettingRow {
  if (!isRecord(value)) {
    return false;
  }
  const scalar = (item: unknown): boolean =>
    typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item));
  return (
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    optionalString(value, 'description') &&
    optionalString(value, 'defaultText') &&
    optionalString(value, 'format') &&
    (value.type === 'boolean' || value.type === 'string' || value.type === 'number' || value.type === 'enum') &&
    (value.options === undefined ||
      (Array.isArray(value.options) &&
        value.options.every((item) => isRecord(item) && typeof item.value === 'string' && optionalString(item, 'label')))) &&
    scalar(value.value) &&
    typeof value.isDefault === 'boolean'
  );
}

const PERMISSION_STATES = ['none', 'granted', 'ungranted', 'denied', 'restricted'];

function validPermissions(value: unknown): value is PermissionsSection {
  return (
    isRecord(value) &&
    stringArray(value.requested) &&
    typeof value.state === 'string' &&
    PERMISSION_STATES.includes(value.state) &&
    typeof value.stateText === 'string' &&
    optionalString(value, 'grantedAt') &&
    typeof value.stale === 'boolean' &&
    typeof value.canRevoke === 'boolean' &&
    typeof value.canAskAgain === 'boolean' &&
    typeof value.canManageTrust === 'boolean'
  );
}

function validState(value: unknown): value is PageState {
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind === 'missing') {
    return true;
  }
  if (value.kind !== 'board' || !validDetails(value.details)) {
    return false;
  }
  if (value.sections === undefined) {
    return true;
  }
  const sections = value.sections;
  return isRecord(sections) && Array.isArray(sections.settings) && sections.settings.every(validRow) && validPermissions(sections.permissions);
}

/** Page-side validation of a host message; undefined for anything malformed. */
export function parseHostMessage(raw: unknown): HostMessage | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  if (raw.type === 'state') {
    return validState(raw.state) ? { type: 'state', state: raw.state } : undefined;
  }
  if (raw.type === 'settingError') {
    return typeof raw.id === 'string' && typeof raw.message === 'string' ? { type: 'settingError', id: raw.id, message: raw.message } : undefined;
  }
  if (raw.type === 'pageError') {
    return typeof raw.message === 'string' ? { type: 'pageError', message: raw.message } : undefined;
  }
  return undefined;
}
