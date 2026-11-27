// Manifest shape and normalization rules adapted from persephone `src/shared/board/`
// (board-manifest-schema, board-stable-identity, board-manifest-queries) @ 7a20ab7d; may diverge.
// This extension does not aim for Persephone board compatibility: unknown and Persephone-only keys
// are simply left untouched in `raw`.
// Pure: no `vscode` import.
import type { BoardIssue } from './boardEntry';
import { normalizeContentMasks, normalizeFileMasks, normalizeFolderMasks } from './fileMask';
import { normalizeBoardSettings, type BoardSettingDeclaration } from './boardSettings';
import { normalizePermissions, permissionIssues, type NormalizedBoardPermissions } from './boardPermissions';

export const BOARD_MANIFEST_FILE = 'board-manifest.json';
export const BOARD_MANIFEST_SCHEMA_VERSION = 1;

export const BOARD_EDITOR_KINDS = ['simple', 'content-host', 'stream-host'] as const;
export type BoardEditorKind = (typeof BOARD_EDITOR_KINDS)[number];

export interface SecondaryViewDecl {
  id: string;
  html?: string;
  title?: string;
}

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
  secondaryViews: SecondaryViewDecl[];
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
 * Forgiving secondary-view normalization: drops non-object entries, empty ids, ids containing `::`
 * and duplicate ids (first wins); trims `html` / `title`.
 */
export function normalizeSecondaryViews(raw: unknown): SecondaryViewDecl[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: SecondaryViewDecl[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const decl = entry as Record<string, unknown>;
    const id = typeof decl.id === 'string' ? decl.id.trim() : '';
    if (!id || id.includes('::') || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const html = typeof decl.html === 'string' && decl.html.trim() ? decl.html.trim() : undefined;
    const title = typeof decl.title === 'string' && decl.title.trim() ? decl.title.trim() : undefined;
    out.push({ id, html, title });
  }
  return out;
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
    secondaryViews: [],
  };

  if (isObject && source.schemaVersion !== BOARD_MANIFEST_SCHEMA_VERSION) {
    warn(
      'schemaVersion',
      `schemaVersion is ${JSON.stringify(source.schemaVersion) ?? 'missing'}, expected ${BOARD_MANIFEST_SCHEMA_VERSION}; loading best-effort.`,
    );
  }

  for (const key of ['name', 'description', 'author', 'repository', 'version', 'minAppVersion', 'minBridgeVersion'] as const) {
    const value = source[key];
    if (typeof value === 'string') {
      manifest[key] = value;
    } else if (has(key)) {
      warn(key, `"${key}" should be a string; ignored.`);
    }
  }
  if (has('languages')) {
    manifest.languages = source.languages;
  }
  if (has('settings')) {
    const normalized = normalizeBoardSettings(source.settings);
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
  } else if (has('editorKind')) {
    warn('editorKind', `Unknown editorKind ${JSON.stringify(source.editorKind)}; treated as "simple".`);
  }
  if (source.editorSources === 'local' || source.editorSources === 'any') {
    manifest.editorSources = source.editorSources;
  } else if (has('editorSources')) {
    warn('editorSources', 'Unknown editorSources; treated as "local".');
  }
  if (Array.isArray(source.secondaryViews)) {
    manifest.secondaryViews = normalizeSecondaryViews(source.secondaryViews);
    if (manifest.secondaryViews.length !== source.secondaryViews.length) {
      warn('secondaryViews', 'Some "secondaryViews" entries were dropped (missing id, "::" in id or duplicate).');
    }
  } else if (has('secondaryViews')) {
    warn('secondaryViews', '"secondaryViews" should be an array; ignored.');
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
