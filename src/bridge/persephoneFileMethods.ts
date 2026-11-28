// Host half of the file members of `window.persephone` (US-041; contract 2.3): thin wire handlers that validate the
// params and call `src/files/*`. No `requires`: every handler reads the live grant through `BoardFileAccess` and throws
// Persephone's own errors. Over ports, no `vscode` import.
import type { BoardFileAccess, RememberKind } from '../files/boardFileAccess';
import type { FileDialogsPort } from '../files/fileDialogs';
import { asBoardError, coded, fileAccessError } from '../files/fileErrors';
import { getFileAccess, readFile, trashFile, writeFile, type TrashPort } from '../files/fileOps';
import type { FolderLister } from '../files/folderListing';
import type { PathWatchHub } from '../files/pathWatchHub';
import type { RememberPromptPort } from '../files/rememberPrompt';
import type { PathPlatform } from '../fs/boardPaths';
import type { BridgeMethod } from './bridgeMethods';
import { PERSEPHONE_METHODS } from './protocol';

export interface PersephoneFilePorts {
  access: BoardFileAccess;
  lister: FolderLister;
  /** Allocated on first use. */
  watches(): PathWatchHub;
  dialogs: FileDialogsPort;
  prompt: RememberPromptPort;
  trash: TrashPort;
  /** Stores a remembered grant; false when the place has no record or reached the cap. */
  rememberPath(kind: RememberKind, canonicalPath: string): Promise<boolean>;
  boardName: string;
  boardFolder: string;
  platform: PathPlatform;
  log?: { warn(message: string): void };
}

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});

export function createPersephoneFileMethods(ports: PersephoneFilePorts): BridgeMethod[] {
  const dialog = (name: string, kind: 'file' | 'save' | 'folder'): BridgeMethod => ({
    name,
    handler: async ({ params, grant }) => {
      if (grant.effective.fileSystem === false) {
        ports.log?.warn(`${name} refused: ${grant.explainDenial('fs.read')}`);
      }
      ports.access.requireDialogPermission(); // before any dialog
      const dialogParams = asRecord(params).params;
      if (kind === 'save') {
        const path = await ports.dialogs.saveFile(dialogParams);
        await ports.access.recordPicks(path, false);
        return { path };
      }
      const paths = kind === 'file' ? await ports.dialogs.openFile(dialogParams) : await ports.dialogs.openFolder(dialogParams);
      await ports.access.recordPicks(paths, kind === 'folder');
      return { paths };
    },
  });
  const remember = (name: string, kind: RememberKind): BridgeMethod => ({
    name,
    handler: async ({ params }) => {
      const path = asRecord(params).path;
      if (typeof path !== 'string') {
        throw coded('invalid-argument', kind === 'folder' ? 'A folder path is required.' : 'A file path is required.');
      }
      let plan;
      try {
        plan = await ports.access.planRemember(kind, path);
      } catch (error: unknown) {
        throw asBoardError(error);
      }
      if (plan.kind === 'covered') {
        return { remembered: true };
      }
      if (plan.kind === 'declined') {
        return { remembered: false };
      }
      const allowed = await ports.prompt.ask({ kind, boardName: ports.boardName, path: plan.path, boardFolder: ports.boardFolder });
      if (!allowed) {
        return { remembered: false };
      }
      if (!(await ports.rememberPath(kind, plan.path))) {
        throw coded('permission-denied', 'Could not store the grant (the board has no stored permission record or reached the limit).');
      }
      return { remembered: true };
    },
  });
  return [
    { name: PERSEPHONE_METHODS.readFile, handler: ({ params }) => readFile(ports.access, asRecord(params).path, asRecord(params).encoding) },
    {
      name: PERSEPHONE_METHODS.writeFile,
      handler: async ({ params }) => {
        await writeFile(ports.access, { ...asRecord(params), path: asRecord(params).path }, ports.platform);
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.trashFile,
      handler: async ({ params }) => {
        await trashFile(ports.access, asRecord(params).path, ports.trash);
        return {};
      },
    },
    { name: PERSEPHONE_METHODS.listFolder, handler: ({ params }) => ports.lister.list(asRecord(params).path, asRecord(params).options) },
    {
      name: PERSEPHONE_METHODS.watch,
      handler: async ({ params }) => {
        await ports.watches().watch(asRecord(params).watchId, asRecord(params).path, asRecord(params).options);
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.unwatch,
      handler: ({ params }) => {
        ports.watches().unwatch(asRecord(params).watchId);
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.getFileAccess,
      handler: async ({ params }) => {
        try {
          return await getFileAccess(ports.access, asRecord(params).path);
        } catch (error: unknown) {
          throw fileAccessError(error);
        }
      },
    },
    dialog(PERSEPHONE_METHODS.openFileDialog, 'file'),
    dialog(PERSEPHONE_METHODS.saveFileDialog, 'save'),
    dialog(PERSEPHONE_METHODS.openFolderDialog, 'folder'),
    remember(PERSEPHONE_METHODS.rememberFolder, 'folder'),
    remember(PERSEPHONE_METHODS.rememberFile, 'file'),
  ];
}
