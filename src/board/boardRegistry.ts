import * as vscode from 'vscode';
import { isCaseInsensitive, isInside } from '../fs/boardPaths';
import type { BoardEntry, BoardIssue, BoardLogger } from './boardEntry';
import {
  BOARD_MANIFEST_FILE,
  boardDisplayName,
  boardManifestCompatibility,
  boardStableIdentity,
  parseBoardManifest,
} from './boardManifest';
import { folderKey, resolveContainers, type BoardContainer, type BoardSourceEnvironment } from './boardSources';
import { BoardWatcher } from './boardWatcher';

const ICON_CANDIDATES = ['icon.svg', 'icon.png', 'icon.ico'];
const SOURCE_RANK = { workspace: 0, folders: 1, global: 2 } as const;
const decoder = new TextDecoder('utf-8');

interface ScannedEntry {
  entry: BoardEntry;
  /** Per-entry change signature (includes the manifest text, so no-op saves do not count). */
  signature: string;
}

/** Discovers board folders, caches them, and fires `onDidChange` when the list really changed. */
export class BoardRegistry implements vscode.Disposable {
  private entries: readonly BoardEntry[] = [];
  private byKey = new Map<string, BoardEntry>();
  private signatures = new Map<string, string>();
  private listSignature = '';
  private running: Promise<void> | undefined;
  private rerun = false;
  private disposed = false;
  private readonly warnedMissing = new Set<string>();
  private readonly warnedEscaping = new Set<string>();
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly watcher = new BoardWatcher(() => void this.refresh());
  private readonly sourceSubscription: vscode.Disposable;

  readonly onDidChange: vscode.Event<void> = this.emitter.event;

  constructor(
    private readonly env: BoardSourceEnvironment,
    private readonly log: BoardLogger,
  ) {
    this.sourceSubscription = env.onDidChangeSources(() => void this.refresh());
  }

  /** Sorted: source order, then name. */
  list(): readonly BoardEntry[] {
    return this.entries;
  }

  get(key: string): BoardEntry | undefined {
    return this.byKey.get(key);
  }

  /** Full rescan. Serialized: one scan in flight; a request during a scan reruns it once. */
  refresh(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    const run = (async () => {
      do {
        this.rerun = false;
        await this.scan();
      } while (this.rerun && !this.disposed);
    })()
      .catch((error: unknown) => {
        this.log.warn(`Board scan failed: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        this.running = undefined;
      });
    this.running = run;
    return run;
  }

  dispose(): void {
    this.disposed = true;
    this.sourceSubscription.dispose();
    this.watcher.dispose();
    this.emitter.dispose();
  }

  private async scan(): Promise<void> {
    const containers = resolveContainers(this.env, this.log);
    this.watcher.watch(containers);

    const winners = new Map<string, ScannedEntry>();
    const identities = new Map<string, ScannedEntry>();
    for (const container of containers) {
      if (!(await this.staysInside(container))) {
        continue;
      }
      for (const folder of await this.candidateFolders(container)) {
        const key = folderKey(folder);
        if (winners.has(key)) {
          continue;
        }
        const scanned = await this.readBoard(folder, key, container);
        if (!scanned) {
          continue;
        }
        const identity = scanned.entry.status === 'ok' ? boardStableIdentity(scanned.entry.manifest?.manifest) : undefined;
        if (identity) {
          const existing = identities.get(identity);
          if (existing) {
            const message = `Duplicate board identity "${identity}" in ${folder.fsPath}; using ${existing.entry.folder.fsPath}.`;
            existing.entry.issues.push({ level: 'warning', message });
            existing.signature += `|dup:${folder.fsPath}`;
            continue;
          }
          identities.set(identity, scanned);
        }
        winners.set(key, scanned);
      }
    }

    const scannedList = [...winners.values()].sort(
      (a, b) =>
        SOURCE_RANK[a.entry.source] - SOURCE_RANK[b.entry.source] ||
        a.entry.name.localeCompare(b.entry.name, undefined, { sensitivity: 'base' }) ||
        a.entry.key.localeCompare(b.entry.key),
    );
    const listSignature = scannedList.map((item) => item.signature).join('\n');
    if (listSignature === this.listSignature) {
      return;
    }
    this.logChanges(scannedList);
    this.listSignature = listSignature;
    this.entries = scannedList.map((item) => item.entry);
    this.byKey = new Map(this.entries.map((entry) => [entry.key, entry]));
    this.signatures = new Map(scannedList.map((item) => [item.entry.key, item.signature]));
    if (!this.disposed) {
      this.emitter.fire();
    }
  }

  private logChanges(scanned: readonly ScannedEntry[]): void {
    for (const item of scanned) {
      if (this.signatures.get(item.entry.key) === item.signature) {
        continue;
      }
      const { entry } = item;
      if (entry.status === 'invalid') {
        this.log.warn(`Board "${entry.name}" (${entry.folder.fsPath}) is invalid: ${entry.error}`);
      }
      for (const issue of entry.issues) {
        this.log.warn(`Board "${entry.name}"${issue.field ? ` [${issue.field}]` : ''}: ${issue.message}`);
      }
    }
    this.log.info(`Boards found: ${scanned.length}`);
  }

  /**
   * A `workspaceBoards` container must resolve inside its workspace folder (links included). A missing entry passes (it
   * simply lists nothing); an escaping one is skipped with one warning. Non-`file` schemes and environments without
   * `realpath` rely on the lexical check done when the container was resolved.
   */
  private async staysInside(container: BoardContainer): Promise<boolean> {
    const root = container.mustStayInside;
    if (!root || !this.env.realpath || container.uri.scheme !== 'file' || root.scheme !== 'file') {
      return true;
    }
    let realEntry: string;
    try {
      realEntry = await this.env.realpath(container.uri.fsPath);
    } catch {
      return true;
    }
    let realRoot: string;
    try {
      realRoot = await this.env.realpath(root.fsPath);
    } catch {
      return false;
    }
    if (isInside(realEntry, realRoot, { caseInsensitive: isCaseInsensitive(process.platform) })) {
      return true;
    }
    const key = container.uri.toString();
    if (!this.warnedEscaping.has(key)) {
      this.warnedEscaping.add(key);
      this.log.warn(`persephoneBoards.workspaceBoards: ignoring ${container.uri.fsPath} (it resolves outside the workspace folder ${root.fsPath}).`);
    }
    return false;
  }

  /** Folders that may be boards: the container itself (when allowed) or its direct children. */
  private async candidateFolders(container: BoardContainer): Promise<vscode.Uri[]> {
    if (container.selfMayBeBoard && (await this.exists(vscode.Uri.joinPath(container.uri, BOARD_MANIFEST_FILE)))) {
      return [container.uri];
    }
    let children: [string, vscode.FileType][];
    try {
      children = await vscode.workspace.fs.readDirectory(container.uri);
    } catch (error) {
      const key = container.uri.toString();
      if (container.kind === 'folders' && !this.warnedMissing.has(key)) {
        this.warnedMissing.add(key);
        this.log.warn(`Board folder not readable: ${container.uri.fsPath} (${error instanceof Error ? error.message : String(error)})`);
      }
      return [];
    }
    return children
      .filter(([, type]) => (type & vscode.FileType.Directory) !== 0)
      .map(([name]) => vscode.Uri.joinPath(container.uri, name));
  }

  private async exists(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  private async readBoard(folder: vscode.Uri, key: string, container: BoardContainer): Promise<ScannedEntry | undefined> {
    const folderName = folder.path.split('/').filter(Boolean).pop() ?? folder.fsPath;
    const manifestUri = vscode.Uri.joinPath(folder, BOARD_MANIFEST_FILE);
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(manifestUri);
    } catch (error) {
      if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
        return undefined;
      }
      if (!(await this.exists(manifestUri))) {
        return undefined;
      }
      return this.invalidEntry(folder, key, container, folderName, `Cannot read ${BOARD_MANIFEST_FILE}: ${error instanceof Error ? error.message : String(error)}`, '');
    }
    const text = decoder.decode(bytes).replace(/^\uFEFF/, '');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      return this.invalidEntry(folder, key, container, folderName, `${BOARD_MANIFEST_FILE} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, text);
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return this.invalidEntry(folder, key, container, folderName, `${BOARD_MANIFEST_FILE} must contain a JSON object.`, text);
    }

    const parsed = parseBoardManifest(json);
    const hasEntryHtml = await this.exists(vscode.Uri.joinPath(folder, 'index.html'));
    const issues: BoardIssue[] = [...parsed.issues];
    if (!hasEntryHtml) {
      issues.push({ level: 'warning', field: 'index.html', message: 'index.html is missing in the board folder.' });
    }
    const compatibility = boardManifestCompatibility(parsed.manifest);
    let incompatible: string | undefined;
    if (!compatibility.compatible) {
      incompatible = compatibility.reason;
      issues.push({
        level: 'error',
        field: parsed.manifest.permissions.declared && !parsed.manifest.minBridgeVersion ? 'permissions' : 'minBridgeVersion',
        message: compatibility.reason,
      });
    }
    const iconUri = await this.findIcon(folder);
    const entry: BoardEntry = {
      key,
      id: boardStableIdentity(parsed.manifest) ?? key,
      folder,
      source: container.kind,
      status: 'ok',
      name: boardDisplayName(parsed.manifest, folderName),
      manifest: parsed,
      issues,
      ...(incompatible ? { incompatible } : {}),
      hasEntryHtml,
      iconUri,
    };
    return { entry, signature: JSON.stringify([key, container.kind, 'ok', text, hasEntryHtml, iconUri?.toString()]) };
  }

  private invalidEntry(
    folder: vscode.Uri,
    key: string,
    container: BoardContainer,
    folderName: string,
    error: string,
    text: string,
  ): ScannedEntry {
    const entry: BoardEntry = {
      key,
      id: key,
      folder,
      source: container.kind,
      status: 'invalid',
      name: folderName,
      error,
      issues: [],
      hasEntryHtml: false,
    };
    return { entry, signature: JSON.stringify([key, container.kind, 'invalid', error, text]) };
  }

  private async findIcon(folder: vscode.Uri): Promise<vscode.Uri | undefined> {
    for (const name of ICON_CANDIDATES) {
      const uri = vscode.Uri.joinPath(folder, name);
      if (await this.exists(uri)) {
        return uri;
      }
    }
    return undefined;
  }
}
