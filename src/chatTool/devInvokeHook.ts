// One job: in Development mode only, expose `globalThis.__persephoneInvokeTool(input)` so the isolated dev
// instance can drive `persephone_call` through the real tool path (lm.invokeTool, including its
// confirmation) from the extension-host inspector, without a Copilot login. Never active in a packaged install.
import * as vscode from 'vscode';
import { TOOL_NAME } from './persephoneCallTool';

const HOOK = '__persephoneInvokeTool';

export function registerDevInvokeHook(mode: vscode.ExtensionMode): vscode.Disposable {
  if (mode !== vscode.ExtensionMode.Development) {
    return new vscode.Disposable(() => undefined);
  }
  const hook = async (input: unknown): Promise<string[]> => {
    const result = await vscode.lm.invokeTool(TOOL_NAME, { toolInvocationToken: undefined, input: (input ?? {}) as object });
    return result.content.map((part) => (part instanceof vscode.LanguageModelTextPart ? part.value : '[non-text part]'));
  };
  (globalThis as Record<string, unknown>)[HOOK] = hook;
  return new vscode.Disposable(() => {
    delete (globalThis as Record<string, unknown>)[HOOK];
  });
}
