// One job: expose the call adapter as the `persephone_call` language model tool.
import * as vscode from 'vscode';
import type { CallAdapter } from '../agent/callAdapter';
import { classifyCallDetailed } from '../agent/callClassifier';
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
    const imageParts = outcome.images.map((image) => vscode.LanguageModelDataPart.image(image.bytes, image.mimeType));
    const textParts = outcome.blocks.map((block) => new vscode.LanguageModelTextPart(block));
    return new vscode.LanguageModelToolResult([...imageParts, ...textParts]);
  }

  async prepareInvocation(options: vscode.LanguageModelToolInvocationPrepareOptions<object>): Promise<vscode.PreparedToolInvocation> {
    const input = parseCallInput(options.input);
    if ('error' in input) {
      return { invocationMessage: 'Persephone call (invalid input)' };
    }
    const classification = await classifyCallDetailed(input, this.root);
    const description = describeCall(input, classification.kind, this.isTrusted(), { detail: classification.detail, caution: classification.caution });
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
