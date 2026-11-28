// The modal behind `rememberFolder` / `rememberFile`, with Persephone's texts (`shared/i18n/en/board.ts:184-192`).
import * as vscode from 'vscode';
import type { RememberKind } from './boardFileAccess';

export interface RememberPromptPort {
  /** True when the user allowed it. */
  ask(request: { kind: RememberKind; boardName: string; path: string; boardFolder: string }): Promise<boolean>;
}

export function rememberPromptText(request: { kind: RememberKind; boardName: string; path: string; boardFolder: string }): {
  message: string;
  detail: string;
  allow: string;
} {
  if (request.kind === 'folder') {
    return {
      message: `${request.boardName} wants to remember this folder for read and listing access:`,
      detail: `${request.path}\n\nBoard folder: ${request.boardFolder}`,
      allow: 'Remember folder',
    };
  }
  return {
    message: `${request.boardName} wants persistent access to one file.`,
    detail: `The board can read and change this file:\n${request.path}\n\nBoard folder: ${request.boardFolder}`,
    allow: 'Allow file access',
  };
}

export const vsCodeRememberPrompt: RememberPromptPort = {
  async ask(request) {
    const text = rememberPromptText(request);
    const answer = await vscode.window.showWarningMessage(text.message, { modal: true, detail: text.detail }, text.allow);
    return answer === text.allow;
  },
};
