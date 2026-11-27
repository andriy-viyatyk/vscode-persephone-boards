/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// Real ports in the extension host. Mutating members are called on the node directly, never through
// `lm.invokeTool` (a mutating call there opens a modal confirmation).
import * as assert from 'assert';
import * as vscode from 'vscode';
import { createCommandsNode } from '../../agent/nodes/commandsNode';
import { createVsCodeCommandsPort } from '../../agent/vscode/commandsPort';

suite('commandsNode (extension host)', () => {
  const node = () => createCommandsNode({ port: createVsCodeCommandsPort() });

  test('search finds the extension\'s own commands with titles from its package.json', async () => {
    const found: any = await node().search('persephoneBoards');
    assert.ok(found.total > 0);
    const titled = found.items.filter((item: any) => typeof item.title === 'string');
    assert.ok(titled.length > 0, JSON.stringify(found.items.slice(0, 3)));
    assert.strictEqual(titled[0].extension, 'andriy-viyatyk.persephone-boards');
  });

  test('split editor is found by words and has default keybindings but no title', async () => {
    const found: any = await node().search('split editor');
    assert.ok(found.items.some((item: any) => item.id === 'workbench.action.splitEditor'), JSON.stringify(found.items.slice(0, 5)));
    const record: any = await node().aiVision.index!('workbench.action.splitEditor');
    assert.ok(record.keybindings.length > 0, 'the default keybindings file is readable');
    assert.strictEqual(record.title, null);
  });

  test('execute round-trips a JSON-safe result with a Uri and revives args', async () => {
    let received: unknown[] = [];
    const registration = vscode.commands.registerCommand('persephoneBoardsTest.agentCommands.echo', (...args: unknown[]) => {
      received = args;
      return { where: vscode.Uri.file(process.cwd()), position: new vscode.Position(1, 2), nothing: undefined };
    });
    try {
      const out: any = await node().execute('persephoneBoardsTest.agentCommands.echo', { $file: process.cwd() }, { $position: [3, 4] });
      assert.strictEqual(out.resultType, 'object');
      assert.ok(typeof out.result.where.$uri === 'string' && out.result.where.fsPath.length > 0);
      assert.deepStrictEqual(out.result.position, { line: 1, character: 2 });
      assert.ok(!('nothing' in out.result));
      assert.ok(received[0] instanceof vscode.Uri);
      assert.ok(received[1] instanceof vscode.Position);
      JSON.stringify(out);
    } finally {
      registration.dispose();
    }
  });

  test('execute of an unknown id lists suggestions', async () => {
    await assert.rejects(async () => node().execute('workbench.action.splitEditr'), /Unknown command.*Did you mean/);
  });
});
