import * as assert from 'assert';
import * as vscode from 'vscode';
import type { CallAdapter } from '../../agent/callAdapter';
import { PersephoneCallTool, TOOL_NAME } from '../../chatTool/persephoneCallTool';

const EXTENSION_ID = 'andriy-viyatyk.persephone-boards';

function textOf(result: vscode.LanguageModelToolResult): string[] {
  return result.content.map((part) => (part instanceof vscode.LanguageModelTextPart ? part.value : ''));
}

suite('persephone_call tool', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension(EXTENSION_ID)?.activate();
  });

  test('registered after activation', () => {
    assert.ok(vscode.lm.tools.some((tool) => tool.name === TOOL_NAME));
  });

  test('invokeTool with no path returns the overview', async () => {
    const result = await vscode.lm.invokeTool(TOOL_NAME, { toolInvocationToken: undefined, input: {} });
    const parts = textOf(result);
    assert.ok(parts.length >= 1);
    assert.doesNotThrow(() => JSON.parse(parts[0]));
    assert.ok(parts.join('\n').includes('guides'));
  });

  test('invokeTool with an unknown member returns an error part', async () => {
    const result = await vscode.lm.invokeTool(TOOL_NAME, { toolInvocationToken: undefined, input: { path: 'nope' } });
    const text = textOf(result).join('\n');
    assert.ok(text.includes('"error"') && text.includes('nope'), text);
  });

  test('prepareInvocation never asks for confirmation; an untrusted workspace gets the Restricted Mode text', async () => {
    const adapter: CallAdapter = { invoke: async () => ({ blocks: [], images: [], isError: false }) };
    const prepare = (trusted: boolean, input: object) =>
      new PersephoneCallTool(adapter, {}, () => trusted).prepareInvocation({ input } as vscode.LanguageModelToolInvocationPrepareOptions<object>);
    assert.strictEqual((await prepare(true, { path: 'guides' })).confirmationMessages, undefined);
    assert.strictEqual((await prepare(true, { path: 'a.b', args: [] })).confirmationMessages, undefined);
    assert.strictEqual((await prepare(true, { path: 'a.b', value: 1 })).confirmationMessages, undefined);
    const refused = await prepare(false, { path: 'a.b', args: [] });
    assert.strictEqual(refused.confirmationMessages, undefined);
    assert.ok(String(refused.invocationMessage).includes('not trusted'));
  });

  test('invoke puts image parts first, then text parts; text-only stays text', async () => {
    const token = new vscode.CancellationTokenSource().token;
    const options = { input: {} } as vscode.LanguageModelToolInvocationOptions<object>;
    const bytes = new Uint8Array([9, 8, 7]);
    const withImage: CallAdapter = { invoke: async () => ({ blocks: ['meta'], images: [{ bytes, mimeType: 'image/png' }], isError: false }) };
    const result = await new PersephoneCallTool(withImage, {}, () => true).invoke(options, token);
    assert.ok(result.content[0] instanceof vscode.LanguageModelDataPart);
    assert.strictEqual(result.content[0].mimeType, 'image/png');
    assert.deepStrictEqual(Array.from(result.content[0].data), [9, 8, 7]);
    assert.ok(result.content[1] instanceof vscode.LanguageModelTextPart);
    const textOnly: CallAdapter = { invoke: async () => ({ blocks: ['a', 'b'], images: [], isError: false }) };
    const plain = await new PersephoneCallTool(textOnly, {}, () => true).invoke(options, token);
    assert.strictEqual(plain.content.length, 2);
    assert.ok(plain.content.every((part) => part instanceof vscode.LanguageModelTextPart));
  });
});
