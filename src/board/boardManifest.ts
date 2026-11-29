// Manifest shape and normalization rules follow persephone `src/shared/board/` (board-manifest-schema,
// board-stable-identity, board-manifest-queries; field table in doc/persephone-subset.md 4.2): a
// manifest valid here is valid there. Persephone-only declarations are ignored with a warning that
// names the feature; unknown keys stay untouched in `raw`.
// Pure: no `vscode` import.
import type { BoardIssue } from './boardEntry';
import { normalizeContentMasks, normalizeFileMasks, normalizeFolderMasks } from './fileMask';
import { normalizeBoardSettings, type BoardSettingDeclaration } from './boardSettings';
import { getBoardCompatibility, type BoardCompatibility } from './boardCompatibility';
import { normalizeVersionRequirement } from '../bridge/persephoneVersion';
import { normalizePermissions, permissionIssues, type NormalizedBoardPermissions } from './boardPermissions';

export const BOARD_MANIFEST_FILE = 'board-manifest.json';
export const BOARD_MANIFEST_SCHEMA_VERSION = 1;

export const BOARD_EDITOR_KINDS = ['simple', 'content-host', 'stream-host'] as const;
export type BoardEditorKind = (typeof BOARD_EDITOR_KINDS)[number];

/** Persephone-only declarations: ignored with a warning (once per field, only when the key is present). */
const PERSEPHONE_ONLY_FIELDS: readonly (readonly [string, string])[] = [
  ['service', 'service declaration'],
  ['serviceInterfaces', 'service interface declaration'],
  ['uses', 'service consumer declaration'],
  ['contentProviders', 'content provider declaration'],
  ['capabilities', 'capability declaration'],
  ['browserUrlMasks', 'browser feature'],
  ['folderEditorMasks', 'folder editor feature'],
  ['folderEditorPriority', 'folder editor feature'],
  ['secondaryViews', 'secondary view feature'],
  ['guides', 'guide folder feature'],
];

export interface BoardManifest {
  /** Copied unvalidated (any value); a warning is issued when it is not 1. */
  schemaVersion: unknown;
  name?: string;
  description?: string;
  author?: string;
  repository?: string;
  version?: string;
  standalone?: boolean;
  minAppVersion?: string;
  /** The trimmed requirement when usable (like `1.30.0`), else undefined. */
  minBridgeVersion?: string;
  /** Carried untyped; validated when i18n needs it. */
  languages?: unknown;
  /** Validated declarations (`[]` when absent or all invalid); see `boardSettings.ts`. */
  settings: BoardSettingDeclaration[];
  singleInstance?: boolean;
  singleInstanceMasks?: string[];
  permissions: NormalizedBoardPermissions;
  fileMasks: string[];
  folderMasks: string[];
  contentMasks: string[];
  /** >= 0; non-numeric, non-finite or <= 0 becomes 0. */
  editorPriority: number;
  editorName?: string;
  editorKind: BoardEditorKind;
  editorSources: 'local' | 'any';
}

export interface ParsedManifest {
  manifest: BoardManifest;
  issues: BoardIssue[];
  /** The parsed JSON object, never mutated. */
  raw: Record<string, unknown>;
  /** `editorPriority > 0`: the board asks to be a default editor. */
  wantsDefault: boolean;
}

export function isBoardEditorKind(value: unknown): value is BoardEditorKind {
  return typeof value === 'string' && (BOARD_EDITOR_KINDS as readonly string[]).includes(value);
}

/**
 * Parse and normalize a manifest JSON value. Never throws. A non-object input yields an empty
 * manifest and a warning (the registry decides what an invalid file means).
 */
export function parseBoardManifest(rawInput: unknown): ParsedManifest {
  const issues: BoardIssue[] = [];
  const warn = (field: string | undefined, message: string): void => {
    issues.push({ level: 'warning', field, message });
  };
  const isObject = !!rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput);
  const source: Record<string, unknown> = isObject ? (rawInput as Record<string, unknown>) : {};
  if (!isObject) {
    warn(undefined, 'Manifest is not a JSON object.');
  }
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(source, key);

  const manifest: BoardManifest = {
    schemaVersion: source.schemaVersion,
    settings: [],
    permissions: normalizePermissions(source.permissions),
    fileMasks: [],
    folderMasks: [],
    contentMasks: [],
    editorPriority: 0,
    editorKind: 'simple',
    editorSources: 'local',
  };

  if (isObject && source.schemaVersion !== BOARD_MANIFEST_SCHEMA_VERSION) {
    warn(
      'schemaVersion',
      `schemaVersion is ${JSON.stringify(source.schemaVersion) ?? 'missing'}, expected ${BOARD_MANIFEST_SCHEMA_VERSION}; loading best-effort.`,
    );
  }

  for (const key of ['name', 'description', 'author', 'repository', 'version', 'minAppVersion'] as const) {
    const value = source[key];
    if (typeof value === 'string') {
      manifest[key] = value;
    } else if (has(key)) {
      warn(key, `"${key}" should be a string; ignored.`);
    }
  }
  if (has('minBridgeVersion')) {
    manifest.minBridgeVersion = normalizeVersionRequirement(source.minBridgeVersion);
    if (manifest.minBridgeVersion === undefined) {
      warn('minBridgeVersion', '"minBridgeVersion" is not a usable version (expected like "1.30.0"); ignored.');
    }
  }
  if (has('languages')) {
    manifest.languages = source.languages;
  }
  if (has('settings')) {
    const normalized = normalizeBoardSettings(source.settings, {
      author: manifest.author,
      name: manifest.name,
      minBridgeVersion: manifest.minBridgeVersion,
    });
    manifest.settings = normalized.declarations;
    for (const issue of normalized.issues) {
      warn(issue.field, issue.message);
    }
  }
  if (typeof source.standalone === 'boolean') {
    manifest.standalone = source.standalone;
  } else if (has('standalone')) {
    warn('standalone', '"standalone" should be a boolean; ignored.');
  }
  if (typeof source.singleInstance === 'boolean') {
    manifest.singleInstance = source.singleInstance;
  }
  if (Array.isArray(source.singleInstanceMasks)) {
    manifest.singleInstanceMasks = normalizeFileMasks(source.singleInstanceMasks);
  }

  const maskFields = [
    ['fileMasks', normalizeFileMasks],
    ['folderMasks', normalizeFolderMasks],
    ['contentMasks', normalizeContentMasks],
  ] as const;
  for (const [field, normalize] of maskFields) {
    const value = source[field];
    if (Array.isArray(value)) {
      const normalized = normalize(value);
      manifest[field] = normalized;
      const dropped = value.length - normalized.length;
      if (dropped > 0) {
        warn(field, `${dropped} "${field}" entr${dropped === 1 ? 'y was' : 'ies were'} dropped (invalid, empty or duplicate).`);
      }
    } else if (has(field)) {
      warn(field, `"${field}" should be an array of strings; ignored.`);
    }
  }

  if (typeof source.editorPriority === 'number') {
    manifest.editorPriority =
      Number.isFinite(source.editorPriority) && source.editorPriority > 0 ? source.editorPriority : 0;
  } else if (has('editorPriority')) {
    warn('editorPriority', '"editorPriority" should be a number; treated as 0.');
  }
  if (typeof source.editorName === 'string' && source.editorName.trim()) {
    manifest.editorName = source.editorName.trim();
  }
  if (isBoardEditorKind(source.editorKind)) {
    manifest.editorKind = source.editorKind;
    if (manifest.editorKind === 'stream-host') {
      warn(
        'editorKind',
        'stream-host boards are not supported in VS Code; this board is not offered as a file editor.',
      );
    }
  } else if (has('editorKind')) {
    warn('editorKind', `Unknown editorKind ${JSON.stringify(source.editorKind)}; treated as "simple".`);
  }
  if (source.editorSources === 'local' || source.editorSources === 'any') {
    manifest.editorSources = source.editorSources;
  } else if (has('editorSources')) {
    warn('editorSources', 'Unknown editorSources; treated as "local".');
  }
  for (const [field, feature] of PERSEPHONE_ONLY_FIELDS) {
    if (has(field)) {
      warn(field, `"${field}" is a Persephone ${feature}; it has no effect in VS Code.`);
    }
  }

  if (isObject && !manifest.permissions.declared) {
    warn('permissions', 'No permissions declared; the board gets none.');
  }
  for (const issue of permissionIssues(source.permissions)) {
    warn(issue.field, issue.message);
  }

  return { manifest, issues, raw: source, wantsDefault: manifest.editorPriority > 0 };
}

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Trimmed `name`, or the folder basename. Never empty unless both are. */
export function boardDisplayName(manifest: Pick<BoardManifest, 'name'> | undefined, folderName: string): string {
  return trimmed(manifest?.name) || folderName;
}

/** `author/name` when both are non-empty after trimming, else undefined. */
export function boardStableIdentity(manifest: Pick<BoardManifest, 'author' | 'name'> | undefined): string | undefined {
  const author = trimmed(manifest?.author);
  const name = trimmed(manifest?.name);
  return author && name ? `${author}/${name}` : undefined;
}

/** Explicit `standalone`, else true when the board declares no file masks. */
export function isBoardStandalone(manifest: Pick<BoardManifest, 'standalone' | 'fileMasks'>): boolean {
  return manifest.standalone ?? manifest.fileMasks.length === 0;
}

/** Persephone's compatibility verdict for a parsed manifest (the one place the two rules meet the manifest). */
export function boardManifestCompatibility(manifest: Pick<BoardManifest, 'minBridgeVersion' | 'permissions'>): BoardCompatibility {
  return getBoardCompatibility({
    minBridgeVersion: manifest.minBridgeVersion,
    requiresMinBridgeVersion: manifest.permissions.declared,
  });
}

/**
 * Parse the text of a `board-manifest.json` (BOM allowed). Undefined when it is not valid JSON or not an object; the
 * registry keeps its own, more specific error messages for boards it lists.
 */
export function parseBoardManifestText(text: string): ParsedManifest | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return undefined;
  }
  return parseBoardManifest(json);
}
