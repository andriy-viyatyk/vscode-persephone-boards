// One job: the `vscode` side of the `boards` node: board records from the registry and services, the board folder
// listing, open (tab, slot, editor), page reload, default-editor bindings and `create`. Never grants permissions:
// only `BoardHost.open` (the trust prompt) and the user do.
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { AutoDefaultLedger } from '../../associations/autoDefaultLedger';
import { defaultMasksByBoard } from '../../associations/defaultEditorMarker';
import {
  addAssociation,
  effectiveWorkbenchAssociation,
  effectiveWorkbenchAssociations,
  findForeignWorkbenchAssociation,
  mergedBoardAssociations,
  ownedAssociations,
  removeAssociation,
  removeWorkbenchAssociation,
  type AssociationSettingsStore,
  type AssociationTarget,
} from '../../associations/editorAssociationsSettings';
import { viewTypeForBoard } from '../../board/boardEditorViewType';
import type { BoardEntry } from '../../board/boardEntry';
import { describeRequest, type PrivilegedRequest } from '../../board/boardPermissions';
import type { BoardRegistry } from '../../board/boardRegistry';
import { resolveBoardForFile, type EditorAssociations } from '../../board/boardResolution';
import type { PageRegistry } from '../../debug/pageRegistry';
import type { BoardEditorChoices } from '../../host/boardEditorChoices';
import type { BoardHost } from '../../host/boardHost';
import type { PermissionService } from '../../permissions/permissionService';
import type { SlotManager } from '../../slots/slotViewProvider';
import { findSlotOfBoard, planPlacement, type SlotArea, type SlotDefinition } from '../../slots/slotTable';
import { SHARED_FILES, TEMPLATES } from '../boardTemplates';
import type { BoardRecord, BoardsPort, OpenAs, OpenOutcome, PermissionFlagsRecord } from '../nodes/boardsNode';
import { pollUntil } from '../pollUntil';
import { REAL_TIMERS, type Timers } from '../waitFor';
import { createBoardFromTemplate, type BoardLocations } from './boardCreator';
import { LOADED_WAIT_MS, type PageReloader } from './pageReloader';
import { resolveForOpen } from './targetResolver';

/** Entries scanned in a recursive listing before it stops counting. */
const FILES_SCAN_CAP = 2000;
const FILES_MAX_DEPTH = 4;
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['node_modules', '.git']);

export interface VsCodeBoardsPortServices {
  registry: BoardRegistry;
  host: Pick<BoardHost, 'get' | 'open'>;
  pages: PageRegistry;
  permissions: Pick<PermissionService, 'effective'>;
  slots: Pick<SlotManager, 'assignments' | 'assign' | 'reveal'>;
  associations: { store: AssociationSettingsStore; current(): EditorAssociations };
  /** Masks handled by the automatic default-editor pass; `associate` / `dissociate` mark theirs `manual`. */
  ledger: Pick<AutoDefaultLedger, 'get' | 'set' | 'list'>;
  /** Resolves when the automatic default-editor pass is idle (so a created board's mapping exists before `create` returns). */
  afterRegistered?: () => Promise<void>;
  choices: Pick<BoardEditorChoices, 'set'>;
  extensionUri: vscode.Uri;
  locations: BoardLocations;
  reloader: PageReloader;
  timers?: Timers;
}

function flagsOf(request: PrivilegedRequest): PermissionFlagsRecord {
  return {
    fileSystem: request.fileSystem,
    execute: request.execute,
    network: request.network,
    openExternal: request.openExternal,
    appScripting: request.appScripting,
  };
}

function recordOf(entry: BoardEntry, services: VsCodeBoardsPortServices): BoardRecord {
  const manifest = entry.manifest?.manifest;
  const grant = services.permissions.effective(entry);
  const slot = findSlotOfBoard(services.slots.assignments(), entry.key);
  const record: BoardRecord = {
    key: entry.key,
    id: entry.id,
    name: entry.name,
    ref: path.basename(entry.folder.fsPath),
    source: entry.source === 'global' ? 'user' : entry.source,
    status: entry.status,
    hasEntryHtml: entry.hasEntryHtml,
    folder: entry.folder.fsPath,
    fileMasks: manifest?.fileMasks ?? [],
    folderMasks: manifest?.folderMasks ?? [],
    editorPriority: manifest?.editorPriority ?? 0,
    settings: manifest?.settings.map((setting) => setting.id) ?? [],
    editorKind: manifest?.editorKind ?? 'simple',
    editorSources: manifest?.editorSources ?? 'local',
    issues: entry.issues.map((issue) => ({ level: issue.level, ...(issue.field !== undefined ? { field: issue.field } : {}), message: issue.message })),
    permissions: {
      state: grant.state,
      requested: describeRequest(grant.request),
      granted: describeRequest(grant.effective),
      requestedFlags: flagsOf(grant.request),
      grantedFlags: flagsOf(grant.effective),
    },
    defaultEditorFor: defaultEditorOf(entry, services),
    pageIds: services.pages.forBoard(entry.key).map((page) => page.id),
  };
  if (entry.error !== undefined) {
    record.error = entry.error;
  }
  if (entry.incompatible !== undefined) {
    record.incompatible = entry.incompatible;
  }
  if (manifest?.minBridgeVersion !== undefined) {
    record.minBridgeVersion = manifest.minBridgeVersion;
  }
  for (const key of ['description', 'version', 'author', 'editorName'] as const) {
    const value = manifest?.[key];
    if (typeof value === 'string' && value !== '') {
      record[key] = value;
    }
  }
  if (slot) {
    record.slot = slot.id;
  }
  return record;
}

function defaultEditorOf(entry: BoardEntry, services: VsCodeBoardsPortServices): { mask: string; target: AssociationTarget }[] {
  const { store } = services.associations;
  const masks = defaultMasksByBoard({
    entries: services.registry.list(),
    boardMap: mergedBoardAssociations(store),
    workbench: effectiveWorkbenchAssociations(store),
  }).get(entry.id);
  return (masks ?? []).map((mask) => ({ mask, target: effectiveWorkbenchAssociation(store, mask)?.scope ?? 'user' }));
}

function entryOf(services: VsCodeBoardsPortServices, key: string): BoardEntry {
  const entry = services.registry.get(key);
  if (!entry) {
    throw new Error('This board is no longer registered. Run boards.list().');
  }
  return entry;
}

type FileType = 'file' | 'dir' | 'symlink';

function fileTypeOf(type: vscode.FileType): FileType {
  if ((type & vscode.FileType.SymbolicLink) !== 0) {
    return 'symlink';
  }
  return (type & vscode.FileType.Directory) !== 0 ? 'dir' : 'file';
}

async function listFolder(
  folder: vscode.Uri,
  subpath: string,
  recursive: boolean,
  limit: number,
): Promise<{ items: { path: string; type: FileType }[]; total: number }> {
  const segments = subpath === '' ? [] : subpath.split('/');
  // A symbolic link anywhere on the way could lead out of the board folder.
  let walk = folder;
  for (const [index, segment] of segments.entries()) {
    walk = vscode.Uri.joinPath(walk, segment);
    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(walk);
    } catch {
      throw new Error(`"${subpath}" does not exist in the board folder.`);
    }
    if ((stat.type & vscode.FileType.SymbolicLink) !== 0) {
      throw new Error(`"${segment}" is a symbolic link; listing through it is not allowed.`);
    }
    if ((stat.type & vscode.FileType.Directory) === 0 && index === segments.length - 1) {
      throw new Error(`"${subpath}" is a file, not a folder.`);
    }
  }
  const all: { path: string; type: FileType }[] = [];
  let total = 0;
  const visit = async (uri: vscode.Uri, prefix: string, depth: number): Promise<void> => {
    const children = await vscode.workspace.fs.readDirectory(uri);
    children.sort((a, b) => a[0].localeCompare(b[0]));
    for (const [name, type] of children) {
      if (total >= FILES_SCAN_CAP) {
        return;
      }
      const kind = fileTypeOf(type);
      const relative = prefix === '' ? name : `${prefix}/${name}`;
      total++;
      if (all.length < limit) {
        all.push({ path: relative, type: kind });
      }
      if (recursive && kind === 'dir' && depth < FILES_MAX_DEPTH && !SKIPPED_FOLDERS.has(name)) {
        await visit(vscode.Uri.joinPath(uri, name), relative, depth + 1);
      }
    }
  };
  await visit(walk, subpath, 1);
  return { items: all, total };
}

export function createVsCodeBoardsPort(services: VsCodeBoardsPortServices): BoardsPort {
  const timers = services.timers ?? REAL_TIMERS;
  const { registry, pages, host, slots } = services;

  const waitLoaded = (find: () => { loaded: boolean } | undefined): Promise<boolean> =>
    pollUntil(() => find()?.loaded === true, LOADED_WAIT_MS, timers);

  async function openTab(entry: BoardEntry): Promise<OpenOutcome> {
    const alreadyOpen = host.get(entry.key) !== undefined;
    const panel = await host.open(entry);
    if (!panel) {
      throw new Error(`Could not open board "${entry.name}"; VS Code showed the reason.`);
    }
    const find = () => pages.forBoard(entry.key).find((page) => page.kind === 'tab');
    const loaded = await waitLoaded(find);
    return { as: 'tab', ...(alreadyOpen ? { alreadyOpen: true } : {}), pageId: find()?.id, loaded };
  }

  async function openSlot(entry: BoardEntry, area: SlotArea): Promise<OpenOutcome> {
    const placement = planPlacement(area, slots.assignments(), entry.key);
    if (placement.kind === 'full') {
      const assignments = slots.assignments();
      const filled = placement.slots.map((slot) => `${slot.label}: ${registry.get(assignments[slot.id] ?? '')?.name ?? assignments[slot.id] ?? '?'}`);
      const other = area === 'sidebar' ? 'panel' : 'sidebar';
      throw new Error(`All ${area} slots are taken (${filled.join(', ')}). The agent never replaces a view: use { as: "${other}" } or ask the user to free a slot.`);
    }
    const definition: SlotDefinition = placement.slot;
    if (placement.kind === 'free') {
      await slots.assign(definition, entry);
    }
    await slots.reveal(definition);
    const find = () => pages.forBoard(entry.key).find((page) => page.kind === 'view' && page.slot === definition.id);
    const loaded = await waitLoaded(find);
    return { as: area, ...(placement.kind === 'already' ? { alreadyOpen: true } : {}), pageId: find()?.id, loaded };
  }

  async function openEditor(entry: BoardEntry, file: string): Promise<OpenOutcome> {
    const target = await resolveForOpen(file);
    try {
      await vscode.workspace.fs.stat(target.uri);
    } catch {
      throw new Error(`File not found: ${file}.`);
    }
    const fileName = path.posix.basename(target.uri.path);
    const folder = target.uri.scheme === 'file' ? path.dirname(target.uri.fsPath) : undefined;
    const resolution = resolveBoardForFile({
      fileName,
      folder,
      isLocalFile: target.uri.scheme === 'file',
      entries: registry.list(),
      associations: services.associations.current(),
    });
    const masks = entry.manifest?.manifest.fileMasks.join(', ') ?? '';
    if (resolution.kind === 'board' && resolution.entry.key !== entry.key) {
      throw new Error(
        `The file ${fileName} opens with board "${resolution.entry.name}" (${resolution.via === 'association' ? 'an association' : 'its file masks'}). Use boards["${path.basename(resolution.entry.folder.fsPath)}"], or associate a mask of this board first.`,
      );
    }
    if (resolution.kind === 'none') {
      throw new Error(`The file ${fileName} matches no mask of board "${entry.name}" (${masks}). Pass a file that matches one, or associate its mask.`);
    }
    if (resolution.kind === 'choose') {
      if (!resolution.candidates.some((candidate) => candidate.key === entry.key)) {
        throw new Error(`The file ${fileName} matches boards ${resolution.candidates.map((candidate) => `"${candidate.name}"`).join(', ')}, not "${entry.name}" (${masks}).`);
      }
      await services.choices.set(target.uri.toString(), entry.id);
    }
    const find = () => pages.forBoard(entry.key).find((page) => page.kind === 'editor' && page.file?.toString() === target.uri.toString());
    const alreadyOpen = find() !== undefined;
    await vscode.commands.executeCommand('vscode.openWith', target.uri, viewTypeForBoard(entry));
    const loaded = await waitLoaded(find);
    return { as: 'editor', ...(alreadyOpen ? { alreadyOpen: true } : {}), pageId: find()?.id, loaded };
  }

  return {
    list: () => registry.list().map((entry) => recordOf(entry, services)),
    refresh: () => registry.refresh(),

    files: (key, subpath, recursive, limit) => listFolder(entryOf(services, key).folder, subpath, recursive, limit),

    async open(key, request: { as: OpenAs; file?: string }) {
      const entry = entryOf(services, key);
      switch (request.as) {
        case 'tab':
          return openTab(entry);
        case 'sidebar':
        case 'panel':
          return openSlot(entry, request.as);
        default:
          return openEditor(entry, request.file ?? '');
      }
    },

    async reload(key) {
      await registry.refresh();
      const outcomes = [];
      for (const page of pages.forBoard(key)) {
        const outcome = await services.reloader.reloadPage(page.id);
        outcomes.push({
          pageId: outcome.pageId ?? page.id,
          loaded: outcome.loaded,
          ...(outcome.reopened ? { reopened: true } : {}),
          ...(outcome.manifestChanged && !outcome.reopened ? { manifestChanged: true } : {}),
        });
      }
      return outcomes;
    },

    async associate(key, mask, requestedTarget, replace) {
      const entry = entryOf(services, key);
      const { store } = services.associations;
      const target: AssociationTarget = requestedTarget ?? (store.hasWorkspace() ? 'workspace' : 'user');
      if (target === 'workspace' && !store.hasWorkspace()) {
        throw new Error('No workspace is open, so a workspace binding is impossible. Use { target: "user" }.');
      }
      const lowered = mask.toLowerCase();
      const owned = ownedAssociations(store);
      const foreignBoard = owned.find((item) => item.mask.toLowerCase() === lowered && item.target === target && item.boardId !== entry.id);
      const foreignEditor = findForeignWorkbenchAssociation(store, lowered, target);
      const replaced = foreignEditor ?? foreignBoard?.boardId;
      if (replaced !== undefined && !replace) {
        throw new Error(`The mask ${mask} is already bound to "${replaced}" in the ${target} settings. Pass { replace: true } to replace it.`);
      }
      await addAssociation(store, { mask: lowered, boardId: entry.id, target, viewType: viewTypeForBoard(entry) });
      await services.ledger.set(lowered, { by: 'manual' });
      const other = owned.find((item) => item.mask.toLowerCase() === lowered && item.target !== target && item.boardId === entry.id);
      return { mask: lowered, target, ...(replaced !== undefined ? { replaced } : {}), ...(other ? { otherTarget: other.target } : {}) };
    },

    async dissociate(key, mask) {
      const entry = entryOf(services, key);
      const { store } = services.associations;
      const matching = ownedAssociations(store).filter((item) => item.boardId === entry.id && (mask === undefined || item.mask.toLowerCase() === mask.toLowerCase()));
      const removed: { mask: string; target: string }[] = [];
      for (const item of matching) {
        await removeAssociation(store, { mask: item.mask, target: item.target });
        await services.ledger.set(item.mask.toLowerCase(), { by: 'manual' });
        removed.push({ mask: item.mask, target: item.target });
      }
      // Automatic defaults have no board-setting entry: only the user workbench entry goes.
      for (const [autoMask, recorded] of services.ledger.list()) {
        const covered = removed.some((item) => item.mask.toLowerCase() === autoMask);
        const wanted = mask === undefined ? recorded.boardId === entry.id : autoMask === mask.toLowerCase();
        if (recorded.by === 'auto' && !covered && wanted && (await removeWorkbenchAssociation(store, { mask: autoMask }))) {
          await services.ledger.set(autoMask, { by: 'manual' });
          removed.push({ mask: autoMask, target: 'user' });
        }
      }
      return { removed };
    },

    templates: () => Object.values(TEMPLATES).map((template) => ({ ...template, files: [...template.files, ...SHARED_FILES] })),

    async create(name, options) {
      const outcome = await createBoardFromTemplate(
        { extensionUri: services.extensionUri, registry, locations: services.locations, timers, afterRegistered: services.afterRegistered },
        name,
        options,
      );
      const created = registry.list().find((entry) => entry.id === outcome.id);
      const masks = created ? defaultEditorOf(created, services).map((item) => item.mask) : [];
      return masks.length > 0 ? { ...outcome, defaultEditorFor: masks } : outcome;
    },
  };
}
