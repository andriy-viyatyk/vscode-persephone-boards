/* eslint-disable @typescript-eslint/no-explicit-any -- package.json is untyped JSON here */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { createAgentTree } from '../../../agent/agentTree';
import { createCallAdapter } from '../../../agent/callAdapter';
import { SeenKindsSession } from '../../../agent/seenKindsSession';

const root = path.resolve(__dirname, '../../../..');
const read = (relative: string): string => fs.readFileSync(path.join(root, relative), 'utf8');

suite('MCP setup docs drift', () => {
  test('package.json declares the setup command and the README mentions its title', () => {
    const pkg: any = JSON.parse(read('package.json'));
    const command = pkg.contributes.commands.find((candidate: any) => candidate.command === 'persephoneBoards.setupMcp');
    assert.ok(command);
    assert.strictEqual(command.category, 'Persephone Boards');
    assert.ok(read('README.md').includes(`${command.category}: ${command.title}`));
    assert.ok(pkg.description.includes('MCP'));
  });

  test('the guides overview names both the chat tool and the MCP server', async () => {
    const adapter = createCallAdapter({ root: createAgentTree(), isTrusted: () => true, session: new SeenKindsSession() });
    const page = (await adapter.invoke({ path: 'guides["overview"]' })).blocks.join('\n');
    assert.ok(page.includes('persephone_call'));
    assert.ok(page.includes('persephone-vscode'));
  });

  test('the skill names both the chat tool and the MCP server', () => {
    const skill = read('skills/persephone-boards/SKILL.md');
    assert.ok(skill.includes('persephone_call'));
    assert.ok(skill.includes('persephone-vscode'));
  });

  test('.vscodeignore does not exclude the bundled bridge', () => {
    const lines = read('.vscodeignore').split(/\r?\n/).map((line) => line.trim());
    assert.ok(!lines.some((line) => line === 'dist/**' || line === 'dist/mcp/**' || line === 'dist/mcp/persephone-vscode-mcp.js'));
  });
});
