// One job: the VS Code side of the host ports `window.persephone` needs: per-board variables over `SecretStorage`,
// the clipboard and the notification window. `extension.ts` builds one and puts it in `BridgeServices.persephone`.
import * as vscode from 'vscode';
import type { ClipboardPort } from '../bridge/appMethods';
import type { BoardVarsPort } from '../bridge/varsMethods';
import { BoardVarsStore } from '../vars/boardVarsStore';
import type { NotifyWindowPort } from './boardNotifier';

export interface PersephoneServices {
  vars: BoardVarsPort;
  clipboard: ClipboardPort;
  window: NotifyWindowPort;
}

export function createVsCodePersephoneServices(secrets: vscode.SecretStorage): PersephoneServices {
  return {
    vars: new BoardVarsStore(secrets),
    clipboard: { writeText: (text) => vscode.env.clipboard.writeText(text) },
    window: {
      info: (message) => void vscode.window.showInformationMessage(message),
      warning: (message) => void vscode.window.showWarningMessage(message),
      error: (message) => void vscode.window.showErrorMessage(message),
    },
  };
}
