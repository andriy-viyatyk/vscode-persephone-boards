// One job: the "Reset Board Permissions..." command and the pure builder of its quick pick items.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { describeRequest, type FileSystemScope } from '../board/boardPermissions';
import type { DeniedBoard, PermissionService, ResetTarget } from './permissionService';
import { grantKeyFor, type ListedGrant } from './grantStore';

export const RESET_PERMISSIONS_COMMAND = 'persephoneBoards.resetPermissions';

export interface ResetPickItem {
  label: string;
  description?: string;
  detail?: string;
  target: ResetTarget;
}

/** Plain words for a stored grant (same wording as the tooltip), parsed from its canonical form. */
function describeGrant(grant: ListedGrant): string {
  const parts = grant.requested.split(';');
  const scope = parts.find((part) => part.startsWith('fs='))?.slice(3) as FileSystemScope | undefined;
  const net = parts.find((part) => part.startsWith('net='))?.slice(4);
  const network = net === 'internet' || net === 'full' ? net : false;
  const words = describeRequest({ fileSystem: scope ?? false, fileSystemWrite: parts.includes('write'), execute: parts.includes('exec'), network });
  return words.length > 0 ? words.join('; ') : grant.requested;
}

/** "All boards", then one item per stored grant and per session-denied board (a denied board can be reset too). */
export function buildResetItems(
  grants: readonly ListedGrant[],
  denied: readonly DeniedBoard[],
  entries: readonly BoardEntry[],
): ResetPickItem[] {
  const items: ResetPickItem[] = [{ label: 'All boards', description: 'Forget every grant and session deny', target: 'all' }];
  const seen = new Set<string>();
  const nameFor = (grantKey: string, fallback: string): string =>
    entries.find((entry) => grantKeyFor(entry) === grantKey)?.name ?? fallback;
  for (const grant of grants) {
    seen.add(grant.grantKey);
    items.push({
      label: nameFor(grant.grantKey, grant.boardId),
      description: describeGrant(grant),
      detail: grant.folder,
      target: { grantKey: grant.grantKey },
    });
  }
  for (const board of denied) {
    if (seen.has(board.grantKey)) {
      continue;
    }
    items.push({
      label: board.entry.name,
      description: 'denied this session',
      detail: board.entry.folder.fsPath,
      target: { grantKey: board.grantKey },
    });
  }
  return items;
}

function boardKeyOf(argument: unknown): string | undefined {
  return typeof argument === 'string'
      ? argument
      : argument && typeof argument === 'object' && typeof (argument as { key?: unknown }).key === 'string'
        ? (argument as { key: string }).key
        : undefined;
}

/** `persephoneBoards.resetPermissions`: argument is a board entry/key (a later tree menu); none shows a quick pick. */
export function registerResetPermissionsCommand(
  permissions: PermissionService,
  listEntries: () => readonly BoardEntry[],
): vscode.Disposable {
  return vscode.commands.registerCommand(RESET_PERMISSIONS_COMMAND, async (argument?: unknown) => {
    const boardKey = boardKeyOf(argument);
    if (boardKey) {
      const entry = listEntries().find((candidate) => candidate.key === boardKey);
      if (entry) {
        await permissions.reset(entry);
        void vscode.window.showInformationMessage(`Permissions reset for "${entry.name}".`);
      }
      return;
    }
    const items = buildResetItems(permissions.listGrants(), permissions.listDenied(), listEntries());
    if (items.length === 1) {
      void vscode.window.showInformationMessage('No board permissions are stored or denied.');
      return;
    }
    const picked = await vscode.window.showQuickPick(items, { title: 'Reset Board Permissions', placeHolder: 'Choose what to reset' });
    if (!picked) {
      return;
    }
    await permissions.reset(picked.target);
    void vscode.window.showInformationMessage(
      picked.target === 'all' ? 'Permissions reset for all boards.' : `Permissions reset for "${picked.label}".`,
    );
  });
}
