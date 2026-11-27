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

  test('prepareInvocation: no confirmation for reads, confirmation for mutating calls, none when untrusted', async () => {
    const adapter: CallAdapter = { invoke: async () => ({ blocks: [], isError: false }) };
    const prepare = (trusted: boolean, input: object) =>
      new PersephoneCallTool(adapter, {}, () => trusted).prepareInvocation({ input } as vscode.LanguageModelToolInvocationPrepareOptions<object>);
    assert.strictEqual((await prepare(true, { path: 'guides' })).confirmationMessages, undefined);
    const method = (await prepare(true, { path: 'a.b', args: [] })).confirmationMessages;
    assert.ok(method);
    assert.ok(method.message instanceof vscode.MarkdownString);
    const hostile = (await prepare(true, { path: 'a.b', args: ['[x](http://evil.test)'] })).confirmationMessages;
    assert.ok(hostile && hostile.message instanceof vscode.MarkdownString);
    assert.ok(!hostile.message.value.includes('](http://evil.test)'), hostile.message.value);
    assert.ok((await prepare(true, { path: 'a.b', value: 1 })).confirmationMessages);
    const refused = await prepare(false, { path: 'a.b', args: [] });
    assert.strictEqual(refused.confirmationMessages, undefined);
    assert.ok(String(refused.invocationMessage).includes('not trusted'));
  });
});
