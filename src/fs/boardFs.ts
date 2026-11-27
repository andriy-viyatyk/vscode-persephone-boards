// The `fs` operations of one panel, over `workspace.fs` and `workspace.findFiles`, behind the path guard.
import * as nodeFs from 'node:fs/promises';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { FsAccess, FsFindParams, BoardFsPort } from '../bridge/fsMethods';
import { BridgeFailure, type BoardFsEntry, type BoardFsInfo, type BoardFsStat } from '../bridge/protocol';
import {
  compareOrdinal,
  dirnameFsPath,
  joinBoardPath,
  relativeUnder,
  type PathPlatform,
} from './boardPaths';
import { mapFsError, isNotFound } from './fsErrors';
import {
  DEFAULT_FIND_RESULTS,
  FIND_TIMEOUT_MS,
  MAX_DIR_ENTRIES,
  MAX_FS_TEXT_BYTES,
} from './fsLimits';
import { PathGuard, type PathProbe, type ResolvedPath } from './pathGuard';
import { assertWellFormed, decodeText, encodeText, hasBom } from './textCodec';
import { FsWatchRegistry } from './fsWatchRegistry';
import type { FsRootsProvider } from './workspaceRoots';

export interface BoardFsDeps {
  entry: BoardEntry;
  roots: FsRootsProvider;
  /** Host -> webview event sink (watch batches). */
  post(event: string, data: unknown): void;
  /** Live read-grant check (backstop for watch delivery). */
  isAllowed(): boolean;
  log: { info(message: string): void; warn(message: string): void };
  platform?: PathPlatform;
  probe?: PathProbe;
  watchDebounceMs?: number;
  /** Shows a file in a text editor (tests inject a fake). */
  show?(uri: vscode.Uri, options: vscode.TextDocumentShowOptions): Promise<unknown>;
}

const nodeProbe: PathProbe = {
  realpath: (path) => nodeFs.realpath(path),
  lstat: (path) => nodeFs.lstat(path),
};

function kindOf(type: vscode.FileType): BoardFsStat['type'] {
  if (type & vscode.FileType.Directory) {
    return 'directory';
  }
  if (type & vscode.FileType.File) {
    return 'file';
  }
  return 'other';
}

export class BoardFs implements BoardFsPort, vscode.Disposable {
  private readonly guard: PathGuard;
  private readonly platform: PathPlatform;
  private readonly probe: PathProbe;
  private registry: FsWatchRegistry | undefined;
  private writeChain: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly deps: BoardFsDeps) {
    this.platform = deps.platform ?? process.platform;
    this.probe = deps.probe ?? nodeProbe;
    this.guard = new PathGuard(
      this.probe,
      { boardRoot: () => deps.roots.boardRoot(deps.entry), workspaceRoots: () => deps.roots.workspaceRoots() },
      this.platform,
      (message) => deps.log.warn(message),
    );
  }

  async info(access: FsAccess): Promise<BoardFsInfo> {
    const roots = access.scope === 'board' ? [] : this.deps.roots.workspaceRoots();
    return { scope: access.scope, canWrite: access.canWrite, multiRoot: roots.length > 1, folders: roots.map((root) => root.name) };
  }

  async stat(access: FsAccess, path: string): Promise<BoardFsStat | undefined> {
    const resolved = await this.guard.resolve(path, { scope: access.scope, mode: 'read' });
    try {
      const stat = await vscode.workspace.fs.stat(vscode.Uri.file(resolved.fsPath));
      const result: BoardFsStat = { type: kindOf(stat.type), size: stat.size, mtime: stat.mtime };
      if (await this.isLink(resolved.candidatePath)) {
        result.symlink = true;
      }
      return result;
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw this.map(error, resolved);
    }
  }

  async readDirectory(access: FsAccess, path: string): Promise<BoardFsEntry[]> {
    const resolved = await this.guard.resolve(path, { scope: access.scope, mode: 'read' });
    let raw: [string, vscode.FileType][];
    try {
      raw = await vscode.workspace.fs.readDirectory(vscode.Uri.file(resolved.fsPath));
    } catch (error) {
      throw this.map(error, resolved);
    }
    if (raw.length > MAX_DIR_ENTRIES) {
      throw new BridgeFailure('limit-exceeded', `"${resolved.boardPath}" has more than ${MAX_DIR_ENTRIES} entries`);
    }
    return raw
      .map(([name, type]): BoardFsEntry => {
        const entry: BoardFsEntry = { name, type: kindOf(type) };
        if (type & vscode.FileType.SymbolicLink) {
          entry.symlink = true;
        }
        return entry;
      })
      .sort((a, b) => compareOrdinal(a.name, b.name));
  }

  async findFiles(access: FsAccess, params: FsFindParams): Promise<{ files: string[]; truncated: boolean }> {
    const maxResults = params.maxResults ?? DEFAULT_FIND_RESULTS;
    const bases = await this.findBases(access, params.base);
    const source = new vscode.CancellationTokenSource();
    const timer = setTimeout(() => source.cancel(), FIND_TIMEOUT_MS);
    const files: string[] = [];
    const realDirs = new Map<string, boolean>();
    try {
      for (const base of bases) {
        const baseUri = vscode.Uri.file(base.fsPath);
        let excludeArg: vscode.GlobPattern | null | undefined;
        if (params.exclude !== undefined) {
          excludeArg =
            params.exclude.length === 0
              ? null
              : new vscode.RelativePattern(baseUri, params.exclude.length === 1 ? params.exclude[0] : `{${params.exclude.join(',')}}`);
        }
        const found = await vscode.workspace.findFiles(
          new vscode.RelativePattern(baseUri, params.pattern),
          excludeArg,
          maxResults + 1,
          source.token,
        );
        if (source.token.isCancellationRequested) {
          throw new BridgeFailure('limit-exceeded', 'search took too long');
        }
        for (const uri of found) {
          const segments = relativeUnder(base.fsPath, uri.fsPath, this.platform);
          if (!segments || segments.length === 0) {
            continue;
          }
          if (access.scope !== 'full' && !(await this.dirInScope(access, dirnameFsPath(uri.fsPath, this.platform), realDirs))) {
            continue;
          }
          files.push(joinBoardPath(base.boardPath, segments.join('/')));
        }
      }
    } finally {
      clearTimeout(timer);
      source.dispose();
    }
    files.sort(compareOrdinal);
    return { files: files.slice(0, maxResults), truncated: files.length > maxResults };
  }

  async readText(access: FsAccess, path: string, maxBytes?: number): Promise<string> {
    const resolved = await this.guard.resolve(path, { scope: access.scope, mode: 'read' });
    const cap = Math.min(MAX_FS_TEXT_BYTES, maxBytes ?? MAX_FS_TEXT_BYTES);
    const uri = vscode.Uri.file(resolved.fsPath);
    let bytes: Uint8Array;
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (kindOf(stat.type) !== 'file') {
        throw new BridgeFailure('wrong-type', `"${resolved.boardPath}" is not a file`);
      }
      if (stat.size > cap) {
        throw new BridgeFailure('limit-exceeded', `"${resolved.boardPath}" is larger than ${cap} bytes`);
      }
      bytes = await vscode.workspace.fs.readFile(uri);
    } catch (error) {
      throw this.map(error, resolved);
    }
    if (bytes.length > cap) {
      throw new BridgeFailure('limit-exceeded', `"${resolved.boardPath}" is larger than ${cap} bytes`);
    }
    return decodeText(bytes).text;
  }

  writeText(access: FsAccess, path: string, text: string, createParents: boolean): Promise<{ size: number }> {
    const result = this.writeChain.then(() => this.doWrite(access, path, text, createParents));
    this.writeChain = result.catch(() => undefined);
    return result;
  }

  async watch(access: FsAccess, pattern: string, base?: string): Promise<string> {
    if (this.closed) {
      throw new BridgeFailure('internal', 'the panel is closed');
    }
    const resolved = (await this.findBases(access, base, true))[0];
    this.registry ??= new FsWatchRegistry({
      post: (event, data) => this.deps.post(event, data),
      isAllowed: () => this.deps.isAllowed(),
      platform: this.platform,
      debounceMs: this.deps.watchDebounceMs,
    });
    return this.registry.add({ baseFsPath: resolved.fsPath, baseBoardPath: resolved.boardPath, pattern });
  }

  async openInEditor(access: FsAccess, path: string, options: { beside: boolean; preview: boolean }): Promise<void> {
    const resolved = await this.guard.resolve(path, { scope: access.scope, mode: 'read' });
    const uri = vscode.Uri.file(resolved.fsPath);
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (kindOf(stat.type) !== 'file') {
        throw new BridgeFailure('wrong-type', `"${resolved.boardPath}" is not a file`);
      }
      const show = this.deps.show ?? ((target, showOptions) => vscode.window.showTextDocument(target, showOptions));
      await show(uri, {
        preview: options.preview,
        viewColumn: options.beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
      });
    } catch (error) {
      throw this.map(error, resolved);
    }
  }

  unwatch(watchId: string): void {
    this.registry?.remove(watchId);
  }

  /** The page was reloaded (`hello`): its watchers are gone with it. */
  dropWatches(): void {
    this.registry?.disposeAll();
  }

  dispose(): void {
    this.closed = true;
    this.registry?.dispose();
    this.registry = undefined;
  }

  private map(error: unknown, resolved: ResolvedPath): Error {
    return mapFsError(error, resolved.boardPath, (message) => this.deps.log.warn(message));
  }

  private async isLink(candidatePath: string): Promise<boolean> {
    try {
      return (await this.probe.lstat(candidatePath)).isSymbolicLink();
    } catch {
      return false;
    }
  }

  private async dirInScope(access: FsAccess, dir: string, cache: Map<string, boolean>): Promise<boolean> {
    const cached = cache.get(dir);
    if (cached !== undefined) {
      return cached;
    }
    let inside: boolean;
    try {
      inside = await this.guard.contains(access.scope, await this.guard.realpath(dir));
    } catch {
      inside = false;
    }
    cache.set(dir, inside);
    return inside;
  }

  /** Directories a find or watch runs in: the given base, or the default root(s) of the scope. */
  private async findBases(access: FsAccess, base: string | undefined, single = false): Promise<ResolvedPath[]> {
    const options = { scope: access.scope, mode: 'read' as const };
    if (base !== undefined) {
      return [await this.requireDirectory(await this.guard.resolve(base, options))];
    }
    if (access.scope === 'board') {
      return [await this.requireDirectory(await this.guard.resolve('', options))];
    }
    const roots = this.deps.roots.workspaceRoots();
    if (roots.length === 0) {
      throw new BridgeFailure('not-found', 'no workspace folder is open');
    }
    if (roots.length === 1) {
      return [await this.requireDirectory(await this.guard.resolve('', options))];
    }
    if (single) {
      throw new BridgeFailure('invalid-params', 'base is required when several workspace folders are open');
    }
    const resolved: ResolvedPath[] = [];
    for (const root of roots) {
      if (root.fsPath !== undefined) {
        resolved.push(await this.requireDirectory(await this.guard.resolve(root.name, options)));
      }
    }
    return resolved;
  }

  private async requireDirectory(resolved: ResolvedPath): Promise<ResolvedPath> {
    try {
      const stat = await vscode.workspace.fs.stat(vscode.Uri.file(resolved.fsPath));
      if (kindOf(stat.type) !== 'directory') {
        throw new BridgeFailure('wrong-type', `"${resolved.boardPath}" is not a folder`);
      }
    } catch (error) {
      throw this.map(error, resolved);
    }
    return resolved;
  }

  private async doWrite(access: FsAccess, path: string, text: string, createParents: boolean): Promise<{ size: number }> {
    if (!access.canWrite) {
      throw new BridgeFailure('permission-denied', 'writing needs fileSystemWrite');
    }
    assertWellFormed(text);
    const resolved = await this.guard.resolve(path, { scope: access.scope, mode: 'write' });
    const uri = vscode.Uri.file(resolved.fsPath);
    const parentUri = vscode.Uri.file(dirnameFsPath(resolved.fsPath, this.platform));
    try {
      // The body is encoded after the BOM decision; the size cap is checked on the encoded bytes.
      let bom = false;
      let existing: vscode.FileStat | undefined;
      try {
        existing = await vscode.workspace.fs.stat(uri);
      } catch (error) {
        if (!isNotFound(error)) {
          throw error;
        }
      }
      if (existing) {
        if (kindOf(existing.type) !== 'file') {
          throw new BridgeFailure('wrong-type', `"${resolved.boardPath}" is not a file`);
        }
        if (existing.size <= MAX_FS_TEXT_BYTES && existing.size >= 3) {
          bom = hasBom(await vscode.workspace.fs.readFile(uri));
        }
      }
      const bytes = encodeText(text, { bom });
      if (bytes.length > MAX_FS_TEXT_BYTES) {
        throw new BridgeFailure('limit-exceeded', `text is larger than ${MAX_FS_TEXT_BYTES} bytes`);
      }
      if (!existing) {
        let parentKind: BoardFsStat['type'] | undefined;
        try {
          parentKind = kindOf((await vscode.workspace.fs.stat(parentUri)).type);
        } catch (error) {
          if (!isNotFound(error)) {
            throw error;
          }
        }
        if (parentKind === undefined) {
          if (!createParents) {
            throw new BridgeFailure('not-found', `the parent folder of "${resolved.boardPath}" does not exist`);
          }
          await vscode.workspace.fs.createDirectory(parentUri);
        } else if (parentKind !== 'directory') {
          throw new BridgeFailure('wrong-type', `the parent of "${resolved.boardPath}" is not a folder`);
        }
      }
      await vscode.workspace.fs.writeFile(uri, bytes);
      return { size: bytes.length };
    } catch (error) {
      throw this.map(error, resolved);
    }
  }
}
