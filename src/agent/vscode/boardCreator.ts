// One job: write a board skeleton from a template into a new folder and wait until the registry lists it.
// Files are copied from the extension's `templates/<name>/` with `{{name}}` / `{{fileMask}}` substituted.
import * as vscode from 'vscode';
import type { BoardRegistry } from '../../board/boardRegistry';
import { folderKey } from '../../board/boardSources';
import { DEFAULT_FILE_MASK, SHARED_DIRECTORY, SHARED_FILES, TEMPLATES, renderTemplateText, type TemplateName } from '../boardTemplates';
import type { CreateOutcome } from '../nodes/boardsNode';
import { REAL_TIMERS, waitWithTimeout, type Timers } from '../waitFor';

export const REGISTRY_WAIT_MS = 5000;
export const BOARD_AUTHOR = 'local';

export interface BoardLocations {
  /** The first workspace folder; the `.boards` folder is added here. */
  workspace(): vscode.Uri | undefined;
  /** The global storage `boards` container. */
  user(): vscode.Uri;
}

export interface BoardCreatorDeps {
  extensionUri: vscode.Uri;
  registry: BoardRegistry;
  locations: BoardLocations;
  timers?: Timers;
  /** Awaited once the board is registered (the automatic default-editor pass). */
  afterRegistered?: () => Promise<void>;
}

const decoder = new TextDecoder('utf-8');
const encoder = new TextEncoder();

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

export async function createBoardFromTemplate(
  deps: BoardCreatorDeps,
  name: string,
  options: { template: TemplateName; location: 'workspace' | 'user'; fileMask?: string },
): Promise<CreateOutcome> {
  const { registry } = deps;
  let folder: vscode.Uri;
  if (options.location === 'workspace') {
    const root = deps.locations.workspace();
    if (!root) {
      throw new Error('No workspace folder is open. Use { location: "user" } or open a folder.');
    }
    folder = vscode.Uri.joinPath(root, '.boards', name);
  } else {
    folder = vscode.Uri.joinPath(deps.locations.user(), name);
  }
  if (await exists(folder)) {
    throw new Error(`The folder ${folder.fsPath} already exists; pick another name or edit it in place.`);
  }
  const identity = `${BOARD_AUTHOR}/${name}`;
  const duplicate = registry.list().find((entry) => entry.id === identity);
  if (duplicate) {
    throw new Error(`A board named "${name}" already exists at ${duplicate.folder.fsPath}.`);
  }

  const template = TEMPLATES[options.template];
  const tokens = { name, fileMask: options.template === 'editor' ? (options.fileMask ?? DEFAULT_FILE_MASK) : undefined };
  const contents: { file: string; text: string }[] = [];
  for (const file of template.files) {
    const source = vscode.Uri.joinPath(deps.extensionUri, 'templates', options.template, file);
    const raw = decoder.decode(await vscode.workspace.fs.readFile(source));
    contents.push({ file, text: renderTemplateText(raw.replace(/\r\n/g, '\n'), tokens) });
  }

  for (const file of SHARED_FILES) {
    // Shared files are written as they are: no token substitution, no line-ending change.
    const source = vscode.Uri.joinPath(deps.extensionUri, 'templates', SHARED_DIRECTORY, file);
    contents.push({ file, text: decoder.decode(await vscode.workspace.fs.readFile(source)) });
  }

  await vscode.workspace.fs.createDirectory(folder);
  try {
    for (const { file, text } of contents) {
      await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, file), encoder.encode(text));
    }
  } catch (error) {
    // The folder did not exist a moment ago, so removing it removes only what this call wrote.
    await Promise.resolve(vscode.workspace.fs.delete(folder, { recursive: true, useTrash: false })).catch(() => undefined);
    throw error;
  }

  const key = folderKey(folder);
  const find = () => registry.list().find((entry) => entry.key === key);
  await registry.refresh();
  let entry = find();
  if (!entry) {
    let subscription: vscode.Disposable | undefined;
    const changed = new Promise<void>((resolve) => {
      subscription = registry.onDidChange(() => {
        if (find()) {
          resolve();
        }
      });
    });
    await waitWithTimeout(changed, REGISTRY_WAIT_MS, deps.timers ?? REAL_TIMERS);
    subscription?.dispose();
    entry = find();
  }
  if (entry) {
    await deps.afterRegistered?.();
  }
  return {
    id: entry?.id ?? identity,
    name,
    ref: name,
    folder: folder.fsPath,
    source: options.location === 'workspace' ? 'workspace' : 'user',
    registered: entry !== undefined,
    status: entry?.status ?? 'ok',
    issues: (entry?.issues ?? []).map((issue) => ({ ...(issue.field !== undefined ? { field: issue.field } : {}), message: issue.message })),
    files: [...template.files, ...SHARED_FILES],
  };
}
