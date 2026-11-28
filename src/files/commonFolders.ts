// Dialog start folders: `CommonFolder` names to paths and the default-path rule of Persephone's
// `main/dialog-folder-memory.ts:56-105`. Pure over injected facts. No `vscode` import.
import type { PathPlatform } from '../fs/boardPaths';
import { pathModule } from './pathRules';

export const COMMON_FOLDERS = [
  'userData',
  'appData',
  'documents',
  'exe',
  'home',
  'desktop',
  'temp',
  'pictures',
  'music',
  'videos',
  'downloads',
] as const;
export type CommonFolder = (typeof COMMON_FOLDERS)[number];

export type DialogKind = 'open' | 'save' | 'folder';

export interface CommonFolderRoots {
  home: string;
  tmp: string;
  /** The VS Code user folder. */
  userData: string;
  /** The VS Code installation folder. */
  appRoot: string;
  /** The folder of `userData`'s parent (Windows: `%APPDATA%`). */
  appData: string;
}

export function isCommonFolder(value: unknown): value is CommonFolder {
  return typeof value === 'string' && (COMMON_FOLDERS as readonly string[]).includes(value);
}

export function commonFolderPath(name: CommonFolder, roots: CommonFolderRoots, platform: PathPlatform): string {
  const pm = pathModule(platform);
  switch (name) {
    case 'home':
      return roots.home;
    case 'temp':
      return roots.tmp;
    case 'userData':
      return roots.userData;
    case 'appData':
      return roots.appData;
    case 'exe':
      return roots.appRoot;
    case 'documents':
      return pm.join(roots.home, 'Documents');
    case 'desktop':
      return pm.join(roots.home, 'Desktop');
    case 'pictures':
      return pm.join(roots.home, 'Pictures');
    case 'music':
      return pm.join(roots.home, 'Music');
    case 'videos':
      return pm.join(roots.home, 'Videos');
    case 'downloads':
      return pm.join(roots.home, 'Downloads');
  }
}

function hasDirectory(value: string | undefined, platform: PathPlatform): boolean {
  if (!value) {
    return false;
  }
  const dir = pathModule(platform).dirname(value);
  return dir !== '.' && dir !== '';
}

export interface DefaultPathInput {
  defaultPath?: string;
  location?: CommonFolder;
  /** The remembered directory of this dialog kind, already checked to still exist. */
  remembered?: string;
  roots: CommonFolderRoots;
  platform: PathPlatform;
}

/** An explicit directory in `defaultPath` wins; else the remembered directory (a bare name goes under it); else `location`; else the raw value. */
export function resolveDefaultPath(input: DefaultPathInput): string | undefined {
  const { defaultPath, location, remembered, roots, platform } = input;
  const pm = pathModule(platform);
  const placeIn = (dir: string): string => (defaultPath ? pm.join(dir, defaultPath) : dir);
  if (hasDirectory(defaultPath, platform)) {
    return defaultPath;
  }
  if (remembered) {
    return placeIn(remembered);
  }
  if (location) {
    return placeIn(commonFolderPath(location, roots, platform));
  }
  return defaultPath;
}

export interface DialogParams {
  title?: string;
  defaultPath?: string;
  location?: CommonFolder;
  filters?: Array<{ name: string; extensions: string[] }>;
  multiSelections?: boolean;
}

/** Persephone hands the params to Electron unchecked; here unknown or wrongly typed fields are ignored. */
export function coerceDialogParams(value: unknown): DialogParams {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const raw = value as Record<string, unknown>;
  const params: DialogParams = {};
  if (typeof raw.title === 'string') {
    params.title = raw.title;
  }
  if (typeof raw.defaultPath === 'string') {
    params.defaultPath = raw.defaultPath;
  }
  if (isCommonFolder(raw.location)) {
    params.location = raw.location;
  }
  if (raw.multiSelections === true) {
    params.multiSelections = true;
  }
  if (Array.isArray(raw.filters)) {
    const filters: NonNullable<DialogParams['filters']> = [];
    for (const filter of raw.filters) {
      const record = filter as { name?: unknown; extensions?: unknown } | null;
      if (record && typeof record.name === 'string' && Array.isArray(record.extensions)) {
        filters.push({
          name: record.name,
          extensions: record.extensions.filter((item): item is string => typeof item === 'string').map((item) => item.replace(/^\./, '')),
        });
      }
    }
    params.filters = filters;
  }
  return params;
}
