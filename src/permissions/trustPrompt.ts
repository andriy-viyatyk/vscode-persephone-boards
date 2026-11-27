// One job: show the modal trust prompt and the non-modal "review" toast. Thin over the vscode API.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { PrivilegedRequest } from '../board/boardPermissions';
import { buildTrustPromptText } from './trustPromptText';

/** Resolves true on Allow; Deny, Esc and dismissal are false. */
export type PromptFn = (entry: BoardEntry, request: PrivilegedRequest) => Promise<boolean>;
/** Shows a non-modal message with one action; resolves true when the action was chosen. */
export type ToastFn = (message: string, action: string) => Promise<boolean>;

export const showTrustPrompt: PromptFn = async (entry, request) => {
  const { message, detail } = buildTrustPromptText(entry, request, entry.folder.fsPath);
  const allow: vscode.MessageItem = { title: 'Allow' };
  const deny: vscode.MessageItem = { title: 'Deny', isCloseAffordance: true };
  const picked = await vscode.window.showWarningMessage(message, { modal: true, detail }, allow, deny);
  return picked === allow;
};

export const showPermissionToast: ToastFn = async (message, action) => {
  return (await vscode.window.showInformationMessage(message, action)) === action;
};
