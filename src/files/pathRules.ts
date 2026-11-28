// Port of Persephone's path rules (`main/board-file-access.ts:257-304`): request validation, Windows component
// normalisation, comparison keys, containment and the existing-or-new target resolution. The platform is a parameter so
// the Windows rules run in tests anywhere. No `vscode` import.
import * as nodePath from 'node:path';
import { isCaseInsensitive, isInside, type PathPlatform } from '../fs/boardPaths';
import { deniedError } from './fileErrors';

export type FileIntent = 'read' | 'write' | 'folder' | 'list';

export interface PathProbe {
  realpath(path: string): Promise<string>;
}

export function pathModule(platform: PathPlatform): nodePath.PlatformPath {
  return platform === 'win32' ? nodePath.win32 : nodePath.posix;
}

export function normalizeWindowsComponents(value: string): string {
  const normalized = value.replace(/\//g, '\\');
  const prefix = nodePath.win32.parse(normalized).root;
  const rest = normalized
    .slice(prefix.length)
    .split('\\')
    .filter(Boolean)
    .map((component) => {
      const withoutTrailingSpaces = component.replace(/ +$/g, '');
      if (withoutTrailingSpaces === '.' || withoutTrailingSpaces === '..') {
        return withoutTrailingSpaces;
      }
      return component.replace(/[ .]+$/g, '');
    });
  return prefix + rest.join('\\');
}

/** Blank or non-string: a plain `Error`; device prefixes, a bad drive designator or a later `:`: the denial. */
export function validateRequestedPath(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('A file path is required');
  }
  const slashNormalized = value.replace(/\//g, '\\');
  if (slashNormalized.startsWith('\\\\?\\') || slashNormalized.startsWith('\\\\.\\')) {
    throw deniedError();
  }
  const driveDesignator = /^[A-Za-z]:/.test(slashNormalized) ? 2 : 0;
  if (driveDesignator && !nodePath.win32.isAbsolute(slashNormalized)) {
    throw deniedError();
  }
  if (slashNormalized.slice(driveDesignator).includes(':')) {
    throw deniedError();
  }
}

/** Comparison key: resolved, and case-folded where the platform folds. */
export function comparePathKey(path: string, platform: PathPlatform): string {
  const resolved = pathModule(platform).resolve(path);
  return isCaseInsensitive(platform) ? resolved.toLowerCase() : resolved;
}

export function isPathInside(parent: string, child: string, platform: PathPlatform): boolean {
  return isInside(comparePathKey(child, platform), comparePathKey(parent, platform), { caseInsensitive: false });
}

export async function realpathNative(value: string, probe: PathProbe, platform: PathPlatform): Promise<string> {
  return pathModule(platform).normalize(await probe.realpath(value));
}

function errnoCode(error: unknown): unknown {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/** Reads and lists realpath the target; a write falls back to the nearest existing ancestor plus the missing names. */
export async function resolveExistingOrNewTarget(
  value: string,
  intent: FileIntent,
  probe: PathProbe,
  platform: PathPlatform,
): Promise<string> {
  const pm = pathModule(platform);
  const normalized = platform === 'win32' ? normalizeWindowsComponents(value) : pm.normalize(value);
  if (intent !== 'write') {
    return realpathNative(normalized, probe, platform);
  }
  try {
    return await realpathNative(normalized, probe, platform);
  } catch (error: unknown) {
    if (errnoCode(error) !== 'ENOENT') {
      throw error;
    }
  }
  const missing: string[] = [];
  let ancestor = normalized;
  for (;;) {
    try {
      const realAncestor = await realpathNative(ancestor, probe, platform);
      return pm.resolve(realAncestor, ...missing.reverse());
    } catch (error: unknown) {
      if (errnoCode(error) !== 'ENOENT') {
        throw error;
      }
      const parent = pm.dirname(ancestor);
      if (parent === ancestor) {
        throw error;
      }
      missing.push(pm.basename(ancestor));
      ancestor = parent;
    }
  }
}
