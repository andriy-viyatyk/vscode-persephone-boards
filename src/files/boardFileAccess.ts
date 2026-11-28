// One board's file access decisions: a port of Persephone's `BoardFileAccessService` (`main/board-file-access.ts:25-255`)
// over plain-function dependencies. Relative paths resolve against the board root; an absolute path needs `"full"`, a
// dialog pick of this session, a remembered folder (read + list) or a remembered file (read + write); every target is
// realpath-resolved first. The one stricter rule is ours: no write inside `.git`. No `vscode` import.
import type { EffectiveGrant } from '../permissions/effectiveGrant';
import type { SessionPicks } from '../permissions/sessionPicks';
import { PROTECTED_WRITE_SEGMENTS, type PathPlatform } from '../fs/boardPaths';
import { coded, deniedError, errorMessage, isDenied } from './fileErrors';
import {
  comparePathKey,
  isPathInside,
  pathModule,
  realpathNative,
  resolveExistingOrNewTarget,
  validateRequestedPath,
  type FileIntent,
  type PathProbe,
} from './pathRules';

export interface StatLike {
  isFile(): boolean;
  isDirectory(): boolean;
}

export interface AccessProbe extends PathProbe {
  stat(path: string): Promise<StatLike>;
}

export interface BoardFileAccessDeps {
  boardRoot(): string;
  /** The live grant, read on every call. */
  grant(): EffectiveGrant;
  picks: SessionPicks;
  /** The `file:` path of the hosted document, if any. */
  hostedFilePath(): string | undefined;
  probe: AccessProbe;
  platform: PathPlatform;
}

export type RememberKind = 'folder' | 'file';
export type RememberPlan = { kind: 'covered' } | { kind: 'declined' } | { kind: 'ask'; path: string };

export const GIT_WRITE_MESSAGE = 'Writes inside ".git" are not allowed in VS Code boards.';

function errnoCode(error: unknown): unknown {
  return (error as NodeJS.ErrnoException | null)?.code;
}

export class BoardFileAccess {
  constructor(private readonly deps: BoardFileAccessDeps) {}

  /** The canonical path of an allowed request, or the error Persephone throws. */
  async authorize(requestedPath: string, intent: FileIntent): Promise<string> {
    const { platform, probe } = this.deps;
    validateRequestedPath(requestedPath);
    const root = await realpathNative(this.deps.boardRoot(), probe, platform);
    const pm = pathModule(platform);
    const candidate = await resolveExistingOrNewTarget(
      pm.isAbsolute(requestedPath) ? requestedPath : pm.resolve(root, requestedPath),
      intent,
      probe,
      platform,
    );
    const grant = this.deps.grant();
    await this.verifyFileGrantIdentity(candidate, intent, grant.fileGrants);
    if (!this.allowedByScope(root, candidate, grant, intent)) {
      throw deniedError();
    }
    if (intent === 'write') {
      this.refuseProtectedWrite(candidate);
    }
    return candidate;
  }

  /** The hosted document is readable whatever `fileSystem` says; everything else is a normal read. */
  async authorizeHostedRead(requestedPath: string): Promise<string> {
    const hosted = await this.hostedMatch(requestedPath);
    return hosted ?? this.authorize(requestedPath, 'read');
  }

  /** The canonical hosted path when `requestedPath` is exactly the hosted document, else undefined. */
  async hostedMatch(requestedPath: string): Promise<string | undefined> {
    const hostedPath = this.deps.hostedFilePath();
    if (!hostedPath) {
      return undefined;
    }
    const { platform, probe } = this.deps;
    try {
      validateRequestedPath(requestedPath);
      validateRequestedPath(hostedPath);
      const pm = pathModule(platform);
      const root = await realpathNative(this.deps.boardRoot(), probe, platform);
      const requested = pm.isAbsolute(requestedPath) ? requestedPath : pm.resolve(root, requestedPath);
      const requestedCanonical = await realpathNative(requested, probe, platform);
      const hostedCanonical = await realpathNative(hostedPath, probe, platform);
      return comparePathKey(requestedCanonical, platform) === comparePathKey(hostedCanonical, platform) ? requestedCanonical : undefined;
    } catch {
      return undefined; // invalid or missing candidates cannot use the hosted-document exception
    }
  }

  /** `getFileAccess`: a denial or a missing path is `false`, anything else is rethrown. */
  async canAccess(requestedPath: string, intent: 'read' | 'write'): Promise<boolean> {
    try {
      await this.authorize(requestedPath, intent);
      return true;
    } catch (error: unknown) {
      if (isDenied(error) || errnoCode(error) === 'ENOENT') {
        return false;
      }
      throw error;
    }
  }

  /** Dialog gate: any `fileSystem` other than `false`. */
  requireDialogPermission(): void {
    if (this.deps.grant().effective.fileSystem === false) {
      throw coded('permission-denied', errorMessage(deniedError()));
    }
  }

  /** Records what a dialog returned as session picks (canonical paths); a no-op for `undefined`. */
  async recordPicks(values: string | string[] | undefined, folder: boolean): Promise<void> {
    this.requireDialogPermission();
    if (values === undefined) {
      return;
    }
    const { platform, probe } = this.deps;
    const root = await realpathNative(this.deps.boardRoot(), probe, platform);
    const pm = pathModule(platform);
    for (const value of Array.isArray(values) ? values : [values]) {
      validateRequestedPath(value);
      const intent: FileIntent = folder ? 'folder' : 'write';
      const candidate = await resolveExistingOrNewTarget(pm.isAbsolute(value) ? value : pm.resolve(root, value), intent, probe, platform);
      await this.verifyFileGrantIdentity(candidate, intent, this.deps.grant().fileGrants);
      if (folder) {
        this.deps.picks.addFolder(candidate);
      } else {
        this.deps.picks.addFile(candidate);
      }
    }
  }

  async planRemember(kind: RememberKind, requestedPath: string): Promise<RememberPlan> {
    const { platform, probe } = this.deps;
    if (await this.isRemembered(kind, requestedPath)) {
      return { kind: 'covered' };
    }
    const mode = this.deps.grant().effective.fileSystem;
    if (mode === 'full') {
      return { kind: 'covered' };
    }
    const picked = await this.pickedPath(kind, requestedPath);
    if (!picked) {
      throw coded(
        'permission-denied',
        kind === 'folder'
          ? 'Only a folder picked by this board can be remembered.'
          : 'Only a file picked or delivered as a source to this board can be remembered.',
      );
    }
    if (mode !== 'board') {
      return { kind: 'declined' };
    }
    const pm = pathModule(platform);
    if (kind === 'folder') {
      const folderStat = await probe.stat(picked).catch((): undefined => undefined);
      if (!folderStat?.isDirectory()) {
        throw coded('not-directory', 'The selected folder is no longer a folder.');
      }
    } else {
      const selected = await probe.stat(picked).catch((): undefined => undefined);
      if (selected && !selected.isFile()) {
        throw coded('permission-denied', 'Only regular files can be remembered.');
      }
      if (!selected) {
        const parent = await probe.stat(pm.dirname(picked));
        if (!parent.isDirectory()) {
          throw coded('not-directory', "The selected file's parent path is not a folder.");
        }
      }
    }
    return { kind: 'ask', path: picked };
  }

  private async pickedPath(kind: RememberKind, requestedPath: string): Promise<string | undefined> {
    const { platform, probe } = this.deps;
    const pm = pathModule(platform);
    const root = await realpathNative(this.deps.boardRoot(), probe, platform);
    const candidate = await resolveExistingOrNewTarget(
      pm.isAbsolute(requestedPath) ? requestedPath : pm.resolve(root, requestedPath),
      kind === 'folder' ? 'folder' : 'write',
      probe,
      platform,
    );
    if (kind === 'folder') {
      return this.deps.picks.hasFolder(candidate) ? candidate : undefined;
    }
    if (this.deps.picks.hasFile(candidate)) {
      return candidate;
    }
    // A delivered source in Persephone is the hosted document here.
    const hosted = await this.hostedMatch(candidate);
    if (hosted === undefined) {
      return undefined;
    }
    const isFile = await probe.stat(hosted).then((stat) => stat.isFile(), () => false);
    return isFile ? hosted : undefined;
  }

  private async isRemembered(kind: RememberKind, requestedPath: string): Promise<boolean> {
    const { platform, probe } = this.deps;
    if (typeof requestedPath !== 'string' || !pathModule(platform).isAbsolute(requestedPath)) {
      return false;
    }
    const canonical = await realpathNative(requestedPath, probe, platform).catch((): undefined => undefined);
    if (!canonical) {
      return false;
    }
    const grant = this.deps.grant();
    return kind === 'folder' ? this.coversFolder(grant.folderGrants, canonical) : this.isGrantedFile(grant.fileGrants, canonical);
  }

  private allowedByScope(root: string, candidate: string, grant: EffectiveGrant, intent: FileIntent): boolean {
    const { platform, picks } = this.deps;
    const mode = grant.effective.fileSystem;
    if (mode === 'full') {
      return true;
    }
    if (mode !== 'board') {
      return false;
    }
    if (isPathInside(root, candidate, platform)) {
      return true;
    }
    if (picks.insideFolder(candidate) || picks.hasFile(candidate)) {
      return true;
    }
    if ((intent === 'read' || intent === 'list' || intent === 'folder') && this.coversFolder(grant.folderGrants, candidate)) {
      return true;
    }
    return (intent === 'read' || intent === 'write') && this.isGrantedFile(grant.fileGrants, candidate);
  }

  private coversFolder(folders: readonly string[], candidate: string): boolean {
    return folders.some((folder) => isPathInside(folder, candidate, this.deps.platform));
  }

  private isGrantedFile(files: readonly string[], candidate: string): boolean {
    const key = comparePathKey(candidate, this.deps.platform);
    return files.some((file) => comparePathKey(file, this.deps.platform) === key);
  }

  /** A remembered file must still be a regular file at the same real path (`:170-184`). */
  private async verifyFileGrantIdentity(candidate: string, intent: FileIntent, fileGrants: readonly string[]): Promise<void> {
    const { platform, probe } = this.deps;
    const fileGrant = fileGrants.find((file) => this.isGrantedFile([file], candidate));
    if (!fileGrant || intent === 'folder' || intent === 'list') {
      return;
    }
    try {
      const stat = await probe.stat(candidate);
      if (!stat.isFile()) {
        throw deniedError();
      }
      const real = await realpathNative(candidate, probe, platform);
      if (comparePathKey(real, platform) !== comparePathKey(fileGrant, platform)) {
        throw deniedError();
      }
    } catch (error: unknown) {
      if (errnoCode(error) !== 'ENOENT' || intent !== 'write') {
        throw error;
      }
      const pm = pathModule(platform);
      const parent = await realpathNative(pm.dirname(candidate), probe, platform);
      if (comparePathKey(pm.join(parent, pm.basename(candidate)), platform) !== comparePathKey(fileGrant, platform)) {
        throw deniedError();
      }
    }
  }

  private refuseProtectedWrite(candidate: string): void {
    const segments = candidate.split(/[\\/]+/).map((segment) => segment.toLowerCase());
    if (segments.some((segment) => PROTECTED_WRITE_SEGMENTS.includes(segment))) {
      throw coded('permission-denied', GIT_WRITE_MESSAGE);
    }
  }
}
