// One job: expose the call adapter as the `persephone_call` language model tool.
import * as vscode from 'vscode';
import type { CallAdapter } from '../agent/callAdapter';
import { classifyCall } from '../agent/callClassifier';
import { parseCallInput } from '../agent/callInput';
import { describeCall } from './confirmationText';

export const TOOL_NAME = 'persephone_call';

export class PersephoneCallTool implements vscode.LanguageModelTool<object> {
  constructor(
    private readonly adapter: CallAdapter,
    private readonly root: unknown,
    private readonly isTrusted: () => boolean,
  ) {}

  async invoke(options: vscode.LanguageModelToolInvocationOptions<object>, token: vscode.CancellationToken): Promise<vscode.LanguageModelToolResult> {
    if (token.isCancellationRequested) {
      throw new vscode.CancellationError();
    }
    const outcome = await this.adapter.invoke(options.input);
    if (token.isCancellationRequested) {
      throw new vscode.CancellationError();
    }
    return new vscode.LanguageModelToolResult(outcome.blocks.map((block) => new vscode.LanguageModelTextPart(block)));
  }

  async prepareInvocation(options: vscode.LanguageModelToolInvocationPrepareOptions<object>): Promise<vscode.PreparedToolInvocation> {
    const input = parseCallInput(options.input);
    if ('error' in input) {
      return { invocationMessage: 'Persephone call (invalid input)' };
    }
    const description = describeCall(input, await classifyCall(input, this.root), this.isTrusted());
    if (!description.confirmation) {
      return { invocationMessage: description.invocationMessage };
    }
    return {
      invocationMessage: description.invocationMessage,
      confirmationMessages: { title: description.confirmation.title, message: new vscode.MarkdownString().appendText(description.confirmation.message) },
    };
  }
}

export function registerPersephoneCallTool(adapter: CallAdapter, root: unknown, isTrusted: () => boolean): vscode.Disposable {
  return vscode.lm.registerTool(TOOL_NAME, new PersephoneCallTool(adapter, root, isTrusted));
}
