// Board path grammar: parsing, normalisation, scope roots, containment and write protection. Pure: no `vscode`
// import. The platform is a parameter so the Windows rules are testable anywhere.
import * as nodePath from 'node:path';
import { BridgeFailure } from '../bridge/protocol';
import { MAX_PATH_LENGTH } from './fsLimits';

export type FsScope = 'board' | 'workspace' | 'full';
export type PathPlatform = NodeJS.Platform;

/** Parts of a URI the path rules need (so the module does not import `vscode`). */
export interface UriParts {
  scheme: string;
  authority: string;
  path: string;
}

/** A folder a scope can reach. `fsPath` is set only for `file:` folders (others cannot be proven contained). */
export interface FsRoot {
  name: string;
  uri: UriParts;
  fsPath: string | undefined;
}

/** Names whose write is refused wherever they appear (lowercase). See US-013 Concerns 1. */
export const PROTECTED_WRITE_SEGMENTS: readonly string[] = ['.git', '.vscode', '.claude', '.boards'];
export const PROTECTED_WRITE_FILES: readonly string[] = ['board-manifest.json'];

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const WINDOWS_BAD_CHARS = /[<>"|?*]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const DRIVE_PREFIX = /^[A-Za-z]:\//;

export function isCaseInsensitive(platform: PathPlatform): boolean {
  return platform === 'win32' || platform === 'darwin';
}

function pathModule(platform: PathPlatform): nodePath.PlatformPath {
  return platform === 'win32' ? nodePath.win32 : nodePath.posix;
}

export interface ParsedBoardPath {
  absolute: boolean;
  /** Absolute only: '' (POSIX root), 'C:' or '//server/share'. */
  prefix: string;
  /** Normalised: no '.', no '..', no empty segments. */
  segments: string[];
}

function checkSegment(segment: string, platform: PathPlatform): void {
  if (segment.includes(':')) {
    throw new BridgeFailure('invalid-params', 'path segments may not contain ":"');
  }
  if (platform === 'win32') {
    if (segment.endsWith('.') || segment.endsWith(' ')) {
      throw new BridgeFailure('invalid-params', 'path segments may not end with "." or a space');
    }
    if (WINDOWS_RESERVED.test(segment)) {
      throw new BridgeFailure('invalid-params', 'path contains a reserved device name');
    }
    if (WINDOWS_BAD_CHARS.test(segment)) {
      throw new BridgeFailure('invalid-params', 'path contains a character that is not allowed in a file name');
    }
  }
}

/** Validates and normalises one board path (before any disk access). */
export function parseBoardPath(input: unknown, options: { platform: PathPlatform }): ParsedBoardPath {
  if (typeof input !== 'string') {
    throw new BridgeFailure('invalid-params', 'path must be a string');
  }
  if (input.length > MAX_PATH_LENGTH) {
    throw new BridgeFailure('invalid-params', `path is longer than ${MAX_PATH_LENGTH} characters`);
  }
  if (CONTROL_CHARS.test(input)) {
    throw new BridgeFailure('invalid-params', 'path contains a control character');
  }
  if (input.includes('\\')) {
    throw new BridgeFailure('invalid-params', 'path must use "/" as the separator (no backslash)');
  }
  const { platform } = options;
  let absolute = false;
  let prefix = '';
  let rest = input;
  if (platform === 'win32' && DRIVE_PREFIX.test(input)) {
    absolute = true;
    prefix = input.slice(0, 2);
    rest = input.slice(3);
  } else if (platform === 'win32' && input.startsWith('//')) {
    const parts = input.slice(2).split('/');
    if (!parts[0] || !parts[1]) {
      throw new BridgeFailure('invalid-params', 'a network path needs a server and a share name');
    }
    checkSegment(parts[0], platform);
    checkSegment(parts[1], platform);
    absolute = true;
    prefix = `//${parts[0]}/${parts[1]}`;
    rest = parts.slice(2).join('/');
  } else if (input.startsWith('/')) {
    absolute = true;
  }
  const raw = rest.split('/');
  const segments: string[] = [];
  for (const segment of raw) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (segments.length === 0) {
        throw new BridgeFailure('permission-denied', 'path leaves the allowed folder');
      }
      segments.pop();
      continue;
    }
    checkSegment(segment, platform);
    segments.push(segment);
  }
  return { absolute, prefix, segments };
}

/** The lowercase protected name of the first offending segment, if any. */
export function isProtectedWritePath(segments: readonly string[]): string | undefined {
  for (const segment of segments) {
    const lower = segment.toLowerCase();
    if (PROTECTED_WRITE_SEGMENTS.includes(lower) || PROTECTED_WRITE_FILES.includes(lower)) {
      return lower;
    }
  }
  return undefined;
}

function toSlashes(value: string): string {
  const slashed = value.replace(/\\/g, '/');
  return slashed.length > 1 ? slashed.replace(/\/+$/, '') : slashed;
}

/** `real` equals `root` or lies below it (separator boundary, so `/ws2` is not under `/ws`). */
export function isInside(real: string, root: string, options: { caseInsensitive: boolean }): boolean {
  let a = toSlashes(real);
  let b = toSlashes(root);
  if (options.caseInsensitive) {
    a = a.toLowerCase();
    b = b.toLowerCase();
  }
  if (b === '' || b === '/') {
    return a.startsWith('/') || b === '';
  }
  return a === b || a.startsWith(`${b}/`);
}

/** The segments of `child` below `base` (case rules per platform), or undefined when it is not below. */
export function relativeUnder(base: string, child: string, platform: PathPlatform): string[] | undefined {
  const caseInsensitive = isCaseInsensitive(platform);
  if (!isInside(child, base, { caseInsensitive })) {
    return undefined;
  }
  const baseLength = toSlashes(base).replace(/\/$/, '').length;
  return toSlashes(child).slice(baseLength).split('/').filter(Boolean);
}

/** Where a parsed path is anchored once the scope has chosen its root. */
export interface AnchoredPath {
  scope: FsScope;
  /** The folder the path is under; undefined for an absolute path (scope `full`). */
  root: FsRoot | undefined;
  /** File-system path of the anchor (a root's folder, or the drive / UNC / POSIX root); undefined for a non-`file:` root. */
  anchorFsPath: string | undefined;
  /** How results below the anchor are spelled: '' | folder name (multi-root) | 'C:' | '//server/share'. */
  boardPrefix: string;
  absolute: boolean;
  segments: string[];
}

export interface RootsContext {
  platform: PathPlatform;
  scope: FsScope;
  boardRoot: FsRoot;
  workspaceRoots: readonly FsRoot[];
}

function folderNamesMessage(roots: readonly FsRoot[]): string {
  return roots.map((root) => root.name).join(', ');
}

/** Parse, then choose the root by scope (single / multi-root, absolute, board). */
export function anchorBoardPath(input: unknown, context: RootsContext): AnchoredPath {
  const parsed = parseBoardPath(input, { platform: context.platform });
  const { scope } = context;
  if (parsed.absolute) {
    if (scope !== 'full') {
      throw new BridgeFailure('permission-denied', 'absolute paths need fileSystem "full"');
    }
    const anchorFsPath = parsed.prefix === '' ? '/' : parsed.prefix.startsWith('//') ? parsed.prefix : `${parsed.prefix}/`;
    return { scope, root: undefined, anchorFsPath, boardPrefix: parsed.prefix, absolute: true, segments: parsed.segments };
  }
  if (scope === 'board') {
    const root = context.boardRoot;
    return { scope, root, anchorFsPath: root.fsPath, boardPrefix: '', absolute: false, segments: parsed.segments };
  }
  const roots = context.workspaceRoots;
  if (roots.length === 0) {
    throw new BridgeFailure('not-found', 'no workspace folder is open');
  }
  if (roots.length === 1) {
    const root = roots[0];
    return { scope, root, anchorFsPath: root.fsPath, boardPrefix: '', absolute: false, segments: parsed.segments };
  }
  const [first, ...below] = parsed.segments;
  const matches = roots.filter((root) => root.name === first);
  if (first === undefined || matches.length === 0) {
    throw new BridgeFailure(
      'invalid-params',
      `with several workspace folders open a path must start with a folder name (${folderNamesMessage(roots)})`,
    );
  }
  if (matches.length > 1) {
    throw new BridgeFailure('invalid-params', `ambiguous workspace folder name "${first}": two open folders have it`);
  }
  const root = matches[0];
  return { scope, root, anchorFsPath: root.fsPath, boardPrefix: root.name, absolute: false, segments: below };
}

/** The board-path spelling of `segments` below an anchor (inverse of `anchorBoardPath`). */
export function toBoardPath(anchor: Pick<AnchoredPath, 'boardPrefix' | 'absolute'>, segments: readonly string[]): string {
  if (anchor.absolute) {
    if (segments.length === 0) {
      return anchor.boardPrefix === '' ? '/' : anchor.boardPrefix.startsWith('//') ? anchor.boardPrefix : `${anchor.boardPrefix}/`;
    }
    return `${anchor.boardPrefix}/${segments.join('/')}`;
  }
  return [anchor.boardPrefix, ...segments].filter(Boolean).join('/');
}

/** Joins a board path's segments onto the anchor's file-system path with the platform's separators. */
export function joinFsPath(anchorFsPath: string, segments: readonly string[], platform: PathPlatform): string {
  return pathModule(platform).join(anchorFsPath, ...segments);
}

export function dirnameFsPath(fsPath: string, platform: PathPlatform): string {
  return pathModule(platform).dirname(fsPath);
}

export function basenameFsPath(fsPath: string, platform: PathPlatform): string {
  return pathModule(platform).basename(fsPath);
}

/** `dir` + `relative` as board paths ("" and "." are the root). */
export function joinBoardPath(dir: string, relative: string): string {
  if (dir === '' || dir === '.') {
    return relative === '.' ? '' : relative;
  }
  if (relative === '' || relative === '.') {
    return dir;
  }
  return dir.endsWith('/') ? `${dir}${relative}` : `${dir}/${relative}`;
}

/** Ordinal (locale-independent) compare for deterministic listings. */
export function compareOrdinal(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
