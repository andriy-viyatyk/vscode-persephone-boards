import * as assert from 'assert';
import * as vscode from 'vscode';

const EXTENSION_ID = 'andriy-viyatyk.persephone-boards';
const REFRESH_COMMAND = 'persephoneBoards.refresh';

suite('Extension smoke test', () => {
  test('extension is found and activates', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found`);
    await extension.activate();
    assert.strictEqual(extension.isActive, true);
  });

  test('refresh command is registered', async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes(REFRESH_COMMAND));
  });

  test('refresh command executes', async () => {
    await vscode.commands.executeCommand(REFRESH_COMMAND);
  });

  test('log extension host Node version', () => {
    console.log(`EXTENSION_HOST_NODE=${process.versions.node}`);
  });
});
