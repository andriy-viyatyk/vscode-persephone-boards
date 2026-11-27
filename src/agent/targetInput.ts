// One job: the pure rules for the file/document argument of the editors and tabs nodes: URI or path,
// backslash normalisation, absolute-inside-workspace conversion, and matching a target against open
// resources. No `vscode` import (the `vscode` side is `vscode/targetResolver.ts`).
import { isCaseInsensitive, relativeUnder, type FsRoot, type PathPlatform } from '../fs/boardPaths';

export type TargetClass = { kind: 'uri'; value: string } | { kind: 'path'; value: string };

/** What identifies an open resource: the uri string, the file-system path (`file:` only) and the workspace path. */
export interface ResourceId {
  uri: string;
  fsPath?: string;
  path?: string;
}

// At least two characters before the colon, so a drive letter ("C:\x") is a path, not a scheme.
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]+:/;
const DRIVE = /^[A-Za-z]:\//;

export function classifyTarget(input: string): TargetClass {
  const trimmed = input.trim();
  if (SCHEME.test(trimmed)) {
    return { kind: 'uri', value: trimmed };
  }
  return { kind: 'path', value: trimmed.replace(/\\/g, '/') };
}

function isAbsolute(path: string): boolean {
  return DRIVE.test(path) || path.startsWith('/');
}

/**
 * An absolute path inside a workspace folder becomes the workspace path (folder name first when several
 * folders are open); anything else is returned unchanged.
 */
export function toWorkspacePath(path: string, roots: readonly Pick<FsRoot, 'name' | 'fsPath'>[], platform: PathPlatform): string {
  if (!isAbsolute(path)) {
    return path;
  }
  let best: { segments: string[]; name: string; length: number } | undefined;
  for (const root of roots) {
    if (root.fsPath === undefined) {
      continue;
    }
    const segments = relativeUnder(root.fsPath, path, platform);
    if (segments && segments.length > 0 && (!best || root.fsPath.length > best.length)) {
      best = { segments, name: root.name, length: root.fsPath.length };
    }
  }
  if (!best) {
    return path;
  }
  return (roots.length > 1 ? [best.name, ...best.segments] : best.segments).join('/');
}

function sameText(a: string, b: string, caseInsensitive: boolean): boolean {
  return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** Does `input` (a uri string, an fs path with either separator, or a workspace path) name this resource? */
export function matchesResource(input: string, resource: ResourceId, platform: PathPlatform): boolean {
  const target = classifyTarget(input);
  if (target.kind === 'uri') {
    return target.value === resource.uri;
  }
  const caseInsensitive = isCaseInsensitive(platform);
  const wanted = target.value.replace(/\/+$/, '');
  if (resource.path !== undefined && sameText(wanted.replace(/^\.\//, ''), resource.path, caseInsensitive)) {
    return true;
  }
  return resource.fsPath !== undefined && sameText(wanted, resource.fsPath.replace(/\\/g, '/'), caseInsensitive);
}

export function findResource<T extends ResourceId>(input: string, resources: readonly T[], platform: PathPlatform): T | undefined {
  return resources.find((resource) => matchesResource(input, resource, platform));
}

/** The refusal text of a read outside the workspace folders and the open documents. */
export function outsideReadMessage(input: string, reason: string): string {
  return `Cannot read "${input}": ${reason}. editors.read reaches workspace folders and documents that are already open; to read anything else call editors.open("<path>") first, then editors.read("<uri from editors.documents>").`;
}
