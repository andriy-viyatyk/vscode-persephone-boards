// One job: in Development mode only, expose `globalThis.__persephoneInvokeTool(input)` so the isolated dev
// instance can drive `persephone_call` through the real tool path (lm.invokeTool, including its
// confirmation) from the extension-host inspector, without a Copilot login. Never active in a packaged install.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { TOOL_NAME } from './persephoneCallTool';
import { dataPartLine, imageExtension } from './toolPartLines';

const HOOK = '__persephoneInvokeTool';
let savedImages = 0;

function saveImage(bytes: Uint8Array, mimeType: string): string {
  const directory = path.join(os.tmpdir(), 'persephone-dev-images');
  fs.mkdirSync(directory, { recursive: true });
  savedImages += 1;
  const file = path.join(directory, `${Date.now()}-${savedImages}.${imageExtension(mimeType)}`);
  fs.writeFileSync(file, bytes);
  return file;
}

export function registerDevInvokeHook(mode: vscode.ExtensionMode): vscode.Disposable {
  if (mode !== vscode.ExtensionMode.Development) {
    return new vscode.Disposable(() => undefined);
  }
  const hook = async (input: unknown): Promise<string[]> => {
    const result = await vscode.lm.invokeTool(TOOL_NAME, { toolInvocationToken: undefined, input: (input ?? {}) as object });
    return result.content.map((part) => {
      if (part instanceof vscode.LanguageModelTextPart) {
        return part.value;
      }
      return part instanceof vscode.LanguageModelDataPart ? dataPartLine(part, saveImage) : '[non-text part]';
    });
  };
  (globalThis as Record<string, unknown>)[HOOK] = hook;
  return new vscode.Disposable(() => {
    delete (globalThis as Record<string, unknown>)[HOOK];
  });
}
