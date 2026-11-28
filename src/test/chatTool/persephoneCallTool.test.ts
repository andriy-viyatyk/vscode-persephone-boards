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
    const adapter: CallAdapter = { invoke: async () => ({ blocks: [], images: [], isError: false }) };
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

  test('prepareInvocation awaits an async classifyArgs and uses the member detail and caution', async () => {
    const adapter: CallAdapter = { invoke: async () => ({ blocks: [], images: [], isError: false }) };
    let answer: 'read' | 'method' = 'method';
    const dyn = {
      aiVision: {
        kind: 'Dyn',
        summary: 'Dyn',
        members: [
          {
            name: 'go',
            kind: 'method',
            summary: 'Go',
            caution: 'Goes to the other window.',
            classifyArgs: async () => {
              await new Promise((resolve) => setTimeout(resolve, 5));
              return answer;
            },
            describeArgs: (args: unknown[]) => ({ title: 'Dyn title', text: `inner: ${String(args[0])}` }),
          },
        ],
      },
    };
    const root = { aiVision: { kind: 'Root', summary: 'Root', members: [{ name: 'dyn', kind: 'property', summary: 'D', node: true }] }, dyn };
    const prepare = (trusted: boolean, input: object) =>
      new PersephoneCallTool(adapter, root, () => trusted).prepareInvocation({ input } as vscode.LanguageModelToolInvocationPrepareOptions<object>);
    const confirmed = (await prepare(true, { path: 'dyn.go', args: ['[x](http://evil.test)'] })).confirmationMessages;
    assert.ok(confirmed && confirmed.message instanceof vscode.MarkdownString);
    assert.strictEqual(confirmed.title, 'Dyn title');
    assert.ok(confirmed.message.value.includes('inner:'));
    assert.ok(confirmed.message.value.replace(/&nbsp;/g, ' ').includes('Goes to the other window.'));
    assert.ok(!confirmed.message.value.includes('](http://evil.test)'), confirmed.message.value);
    answer = 'read';
    assert.strictEqual((await prepare(true, { path: 'dyn.go', args: ['a'] })).confirmationMessages, undefined);
    answer = 'method';
    const refused = await prepare(false, { path: 'dyn.go', args: ['a'] });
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
