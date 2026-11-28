/* eslint-disable @typescript-eslint/no-explicit-any -- package.json is untyped JSON here */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { CALL_INPUT_SCHEMA } from '../../mcp/callToolDefinition';

const pkg: any = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8'));

suite('call tool schema', () => {
  test('the MCP input schema equals the chat tool input schema in package.json', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(CALL_INPUT_SCHEMA)), pkg.contributes.languageModelTools[0].inputSchema);
  });

  test('the mcp.enabled setting is off by default and application scoped', () => {
    const setting = pkg.contributes.configuration.properties['persephoneBoards.mcp.enabled'];
    assert.strictEqual(setting.type, 'boolean');
    assert.strictEqual(setting.default, false);
    assert.strictEqual(setting.scope, 'application');
  });

  test('the setup command is contributed in the Persephone Boards category', () => {
    const command = pkg.contributes.commands.find((candidate: any) => candidate.command === 'persephoneBoards.setupMcp');
    assert.ok(command);
    assert.strictEqual(command.category, 'Persephone Boards');
    assert.strictEqual(command.title, 'Set up MCP for Agents');
  });
});
