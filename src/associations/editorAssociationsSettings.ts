import * as vscode from 'vscode';
import type { EditorAssociations } from '../board/boardResolution';
import { normalizeFileMasks } from '../board/fileMask';
import { EDITOR_VIEW_TYPE } from '../host/boardEditorProvider';

export type AssociationTarget = 'user' | 'workspace';
/** Both settings use the key `editorAssociations`; the section is `workbench` or `persephoneBoards`. */
export type AssociationSection = 'workbench' | 'persephoneBoards';

/** `inspect().globalValue` / `.workspaceValue`, unmerged. */
export interface ScopedValues {
  user?: unknown;
  workspace?: unknown;
}

/** Injected so tests need no VS Code configuration. */
export interface AssociationSettingsStore {
  inspect(section: AssociationSection): ScopedValues;
  update(section: AssociationSection, target: AssociationTarget, value: Record<string, string> | undefined): Promise<void>;
  hasWorkspace(): boolean;
}

export interface OwnedAssociation {
  mask: string;
  boardId: string;
  target: AssociationTarget;
}

export class AssociationSettingsError extends Error {}

const TARGETS: readonly AssociationTarget[] = ['user', 'workspace'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scopedValue(store: AssociationSettingsStore, section: AssociationSection, target: AssociationTarget): unknown {
  const values = store.inspect(section);
  return target === 'user' ? values.user : values.workspace;
}

/** The chosen target's own object, a copy; `{}` when unset; throws when it is not an object. */
function editableObject(store: AssociationSettingsStore, section: AssociationSection, target: AssociationTarget): Record<string, string> {
  const value = scopedValue(store, section, target);
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    const name = section === 'workbench' ? 'workbench.editorAssociations' : 'persephoneBoards.editorAssociations';
    throw new AssociationSettingsError(`${name} (${target} settings) is not an object; edit settings.json by hand.`);
  }
  const copy: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      copy[key] = entry;
    }
  }
  return copy;
}

function withoutKey(object: Record<string, string>, mask: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(object)) {
    if (key.toLowerCase() !== mask.toLowerCase()) {
      result[key] = value;
    }
  }
  return result;
}

const orUndefined = (object: Record<string, string>): Record<string, string> | undefined =>
  Object.keys(object).length === 0 ? undefined : object;

function readEntries(value: unknown): [string, string][] {
  if (!isRecord(value)) {
    return [];
  }
  return Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === 'string');
}

/** User values, then workspace values over them (workspace wins per key); keys normalized. */
export function mergedBoardAssociations(store: AssociationSettingsStore): EditorAssociations {
  const merged: Record<string, string> = {};
  const values = store.inspect('persephoneBoards');
  for (const source of [values.user, values.workspace]) {
    for (const [rawKey, boardId] of readEntries(source)) {
      for (const mask of normalizeFileMasks([rawKey])) {
        merged[mask] = boardId;
      }
    }
  }
  return merged;
}

export function ownedAssociations(store: AssociationSettingsStore): OwnedAssociation[] {
  const owned: OwnedAssociation[] = [];
  for (const target of TARGETS) {
    for (const [mask, boardId] of readEntries(scopedValue(store, 'persephoneBoards', target))) {
      owned.push({ mask, boardId, target });
    }
  }
  return owned;
}

/** Another editor's id registered for `mask` in `workbench.editorAssociations` of that target. */
export function findForeignWorkbenchAssociation(
  store: AssociationSettingsStore,
  mask: string,
  target: AssociationTarget,
): string | undefined {
  for (const [key, editorId] of readEntries(scopedValue(store, 'workbench', target))) {
    if (key.toLowerCase() === mask.toLowerCase() && editorId !== EDITOR_VIEW_TYPE) {
      return editorId;
    }
  }
  return undefined;
}

/** The effective `workbench.editorAssociations`: user values, then workspace values over them; keys lower-cased. */
export function effectiveWorkbenchAssociations(store: AssociationSettingsStore): Record<string, string> {
  const merged: Record<string, string> = {};
  const values = store.inspect('workbench');
  for (const source of [values.user, values.workspace]) {
    for (const [key, editorId] of readEntries(source)) {
      merged[key.toLowerCase()] = editorId;
    }
  }
  return merged;
}

/** The editor `workbench.editorAssociations` names for `mask` (workspace over user), and the scope that decides it. */
export function effectiveWorkbenchAssociation(
  store: AssociationSettingsStore,
  mask: string,
): { editorId: string; scope: AssociationTarget } | undefined {
  const values = store.inspect('workbench');
  let found: { editorId: string; scope: AssociationTarget } | undefined;
  for (const [scope, source] of [['user', values.user], ['workspace', values.workspace]] as const) {
    for (const [key, editorId] of readEntries(source)) {
      if (key.toLowerCase() === mask.toLowerCase()) {
        found = { editorId, scope };
      }
    }
  }
  return found;
}

/** Automatic path: `mask -> our view type` in the USER `workbench.editorAssociations` only; `persephoneBoards.editorAssociations` is never touched. */
export async function addWorkbenchAssociation(store: AssociationSettingsStore, request: { mask: string }): Promise<void> {
  const mask = request.mask.toLowerCase();
  const workbench = editableObject(store, 'workbench', 'user');
  await store.update('workbench', 'user', { ...withoutKey(workbench, mask), [mask]: EDITOR_VIEW_TYPE });
}

/** Removes the user `workbench.editorAssociations` entry for `mask` only when it still names our view type; false when nothing changed. */
export async function removeWorkbenchAssociation(store: AssociationSettingsStore, request: { mask: string }): Promise<boolean> {
  const workbench = editableObject(store, 'workbench', 'user');
  const ours = Object.entries(workbench).some(([key, value]) => key.toLowerCase() === request.mask.toLowerCase() && value === EDITOR_VIEW_TYPE);
  if (!ours) {
    return false;
  }
  await store.update('workbench', 'user', orUndefined(withoutKey(workbench, request.mask)));
  return true;
}

/** Board mapping first, then the editor mapping; a failed second write restores the first. */
export async function addAssociation(
  store: AssociationSettingsStore,
  request: { mask: string; boardId: string; target: AssociationTarget },
): Promise<void> {
  const { target } = request;
  const mask = request.mask.toLowerCase();
  const boards = editableObject(store, 'persephoneBoards', target);
  const workbench = editableObject(store, 'workbench', target);
  const hadBoards = scopedValue(store, 'persephoneBoards', target) !== undefined;
  await store.update('persephoneBoards', target, { ...withoutKey(boards, mask), [mask]: request.boardId });
  try {
    await store.update('workbench', target, { ...withoutKey(workbench, mask), [mask]: EDITOR_VIEW_TYPE });
  } catch (error) {
    await store.update('persephoneBoards', target, hadBoards ? boards : undefined).catch(() => undefined);
    throw error;
  }
}

/** Removes our mapping; the workbench entry only when it names our view type. */
export async function removeAssociation(store: AssociationSettingsStore, request: { mask: string; target: AssociationTarget }): Promise<void> {
  const { mask, target } = request;
  const boards = editableObject(store, 'persephoneBoards', target);
  const workbench = editableObject(store, 'workbench', target);
  await store.update('persephoneBoards', target, orUndefined(withoutKey(boards, mask)));
  const ours = Object.entries(workbench).some(([key, value]) => key.toLowerCase() === mask.toLowerCase() && value === EDITOR_VIEW_TYPE);
  if (ours) {
    await store.update('workbench', target, orUndefined(withoutKey(workbench, mask)));
  }
}

/** The only place that calls `getConfiguration` / `update` for these keys. */
export function createVsCodeAssociationStore(): AssociationSettingsStore {
  const targetOf = (target: AssociationTarget): vscode.ConfigurationTarget =>
    target === 'user' ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
  return {
    inspect: (section) => {
      const inspected = vscode.workspace.getConfiguration(section).inspect<unknown>('editorAssociations');
      return { user: inspected?.globalValue, workspace: inspected?.workspaceValue };
    },
    update: (section, target, value) =>
      Promise.resolve(vscode.workspace.getConfiguration(section).update('editorAssociations', value, targetOf(target))),
    hasWorkspace: () => (vscode.workspace.workspaceFolders?.length ?? 0) > 0 || vscode.workspace.workspaceFile !== undefined,
  };
}
