// Scope enforcement: lexical (board path grammar) then `realpath` containment, over an injected probe. Pure:
// no `vscode` import.
import { BridgeFailure } from '../bridge/protocol';
import {
  anchorBoardPath,
  basenameFsPath,
  dirnameFsPath,
  isCaseInsensitive,
  isInside,
  isProtectedWritePath,
  joinFsPath,
  relativeUnder,
  toBoardPath,
  type AnchoredPath,
  type FsRoot,
  type FsScope,
  type PathPlatform,
} from './boardPaths';
import { mapFsError } from './fsErrors';

/** The two file-system calls the guard needs (Node `fs.promises` in production, a fake in tests). */
export interface PathProbe {
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<{ isSymbolicLink(): boolean }>;
}

export interface GuardRoots {
  boardRoot(): FsRoot;
  workspaceRoots(): readonly FsRoot[];
}

export interface ResolvedPath {
  anchor: AnchoredPath;
  /** Normalised board path (what error messages quote). */
  boardPath: string;
  /** The checked real path: all I/O uses it. */
  fsPath: string;
  /** The lexical file-system path (links not resolved), for `lstat`. */
  candidatePath: string;
}

function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export class PathGuard {
  constructor(
    private readonly probe: PathProbe,
    private readonly roots: GuardRoots,
    private readonly platform: PathPlatform,
    private readonly warn?: (message: string) => void,
  ) {}

  async resolve(input: unknown, options: { scope: FsScope; mode: 'read' | 'write' }): Promise<ResolvedPath> {
    const { scope, mode } = options;
    const anchor = anchorBoardPath(input, {
      platform: this.platform,
      scope,
      boardRoot: this.roots.boardRoot(),
      workspaceRoots: this.roots.workspaceRoots(),
    });
    const boardPath = toBoardPath(anchor, anchor.segments);
    if (mode === 'write') {
      this.refuseProtected(anchor.absolute ? [...anchor.boardPrefix.split('/').filter(Boolean), ...anchor.segments] : anchor.segments);
    }
    if (anchor.anchorFsPath === undefined) {
      throw new BridgeFailure('permission-denied', 'file access is only available for local folders');
    }
    const candidatePath = joinFsPath(anchor.anchorFsPath, anchor.segments, this.platform);
    let fsPath: string;
    try {
      fsPath = await this.realpathExisting(candidatePath);
    } catch (error) {
      throw mapFsError(error, boardPath, this.warn);
    }
    if (scope !== 'full') {
      const realRoots = await this.realRootsOf(scope, anchor.root);
      const container = realRoots.find((realRoot) => isInside(fsPath, realRoot, { caseInsensitive: isCaseInsensitive(this.platform) }));
      if (container === undefined) {
        throw new BridgeFailure('permission-denied', 'path resolves outside the allowed folder (symbolic link?)');
      }
      if (mode === 'write') {
        this.refuseProtected(relativeUnder(container, fsPath, this.platform) ?? []);
      }
    } else if (mode === 'write') {
      this.refuseProtected(fsPath.split(/[\\/]+/).filter(Boolean));
    }
    return { anchor, boardPath, fsPath, candidatePath };
  }

  /** Is this real path inside the scope? (post-filter for `findFiles`). `full` accepts everything. */
  async contains(scope: FsScope, realPath: string): Promise<boolean> {
    if (scope === 'full') {
      return true;
    }
    const realRoots = await this.realRootsOf(scope, undefined);
    return realRoots.some((realRoot) => isInside(realPath, realRoot, { caseInsensitive: isCaseInsensitive(this.platform) }));
  }

  /** Real path of an existing directory or file (used by the find post-filter). */
  realpath(path: string): Promise<string> {
    return this.probe.realpath(path);
  }

  private refuseProtected(segments: readonly string[]): void {
    const name = isProtectedWritePath(segments);
    if (name !== undefined) {
      throw new BridgeFailure('permission-denied', `writes to ${name} are not allowed`);
    }
  }

  private async realRootsOf(scope: FsScope, anchorRoot: FsRoot | undefined): Promise<string[]> {
    const roots = scope === 'board' ? [this.roots.boardRoot()] : [...this.roots.workspaceRoots()];
    const real: string[] = [];
    for (const root of roots) {
      if (root.fsPath === undefined) {
        continue;
      }
      try {
        real.push(await this.probe.realpath(root.fsPath));
      } catch (error) {
        if (root === anchorRoot) {
          this.warn?.(`fs root not accessible: ${error instanceof Error ? error.message : String(error)}`);
          throw new BridgeFailure('io-error', 'root folder is not accessible');
        }
      }
    }
    return real;
  }

  /** `realpath` of the longest existing prefix, with the missing tail appended. A dangling link is refused. */
  private async realpathExisting(path: string): Promise<string> {
    try {
      return await this.probe.realpath(path);
    } catch (error) {
      if (!isMissing(error)) {
        throw error;
      }
    }
    let stat: { isSymbolicLink(): boolean } | undefined;
    try {
      stat = await this.probe.lstat(path);
    } catch (error) {
      if (!isMissing(error)) {
        throw error;
      }
    }
    if (stat?.isSymbolicLink()) {
      throw new BridgeFailure('permission-denied', 'path is a symbolic link that points nowhere');
    }
    const parent = dirnameFsPath(path, this.platform);
    if (parent === path) {
      throw Object.assign(new Error('no existing ancestor'), { code: 'ENOENT' });
    }
    const realParent = await this.realpathExisting(parent);
    return joinFsPath(realParent, [basenameFsPath(path, this.platform)], this.platform);
  }
}
