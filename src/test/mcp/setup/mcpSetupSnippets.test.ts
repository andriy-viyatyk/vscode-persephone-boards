/* eslint-disable @typescript-eslint/no-explicit-any -- parsed JSON is untyped in these tests */
import * as assert from 'assert';
import { claudeCodeCommand, codexToml, mcpJson, UnsafePathError } from '../../../mcp/setup/mcpSetupSnippets';

const node = { runtime: { kind: 'node' as const, version: '24.0.0' }, bridgePath: 'C:\\Users\\me\\.persephone-vscode\\bin\\persephone-vscode-mcp.js' };
const electron = { runtime: { kind: 'electron' as const, execPath: 'C:\\Program Files\\VS Code\\Code.exe' }, bridgePath: node.bridgePath };

suite('mcpSetupSnippets', () => {
  test('Claude Code command for node', () => {
    assert.strictEqual(
      claudeCodeCommand(node),
      'claude mcp add --scope user --transport stdio persephone-vscode -- node "C:\\Users\\me\\.persephone-vscode\\bin\\persephone-vscode-mcp.js"',
    );
  });

  test('Claude Code command for the VS Code runtime: --env before --transport and the name, -- before the command, paths with spaces quoted', () => {
    const command = claudeCodeCommand(electron);
    assert.ok(command.includes('--scope user'));
    assert.ok(command.includes('--env ELECTRON_RUN_AS_NODE=1 --transport stdio persephone-vscode -- "C:\\Program Files\\VS Code\\Code.exe" "C:\\Users'));
    assert.ok(command.indexOf('--env') < command.indexOf('persephone-vscode --'));
    assert.ok(!/--env \S+ persephone-vscode/.test(command), 'the name is never directly after --env');
  });

  test('an unsafe character in a path throws', () => {
    assert.throws(() => claudeCodeCommand({ ...node, bridgePath: '/home/a$b/bridge.js' }), UnsafePathError);
    assert.throws(() => claudeCodeCommand({ ...node, bridgePath: '/home/a"b/bridge.js' }), UnsafePathError);
  });

  test('the TOML has the table, escaped backslashes, tool_timeout_sec = 600, and the env table only for the VS Code runtime', () => {
    const toml = codexToml(node);
    assert.ok(toml.includes('[mcp_servers.persephone-vscode]'));
    assert.ok(toml.includes('command = "node"'));
    assert.ok(toml.includes('args = ["C:\\\\Users\\\\me\\\\.persephone-vscode\\\\bin\\\\persephone-vscode-mcp.js"]'));
    assert.ok(toml.includes('tool_timeout_sec = 600'));
    assert.ok(!toml.includes('.env]'));
    const electronToml = codexToml(electron);
    assert.ok(electronToml.includes('command = "C:\\\\Program Files\\\\VS Code\\\\Code.exe"'));
    assert.ok(electronToml.includes('[mcp_servers.persephone-vscode.env]\nELECTRON_RUN_AS_NODE = "1"'));
  });

  test('the JSON parses and agrees with the command and args of the TOML', () => {
    const parsed: any = JSON.parse(mcpJson(node));
    const entry = parsed.mcpServers['persephone-vscode'];
    assert.strictEqual(entry.command, 'node');
    assert.deepStrictEqual(entry.args, [node.bridgePath]);
    assert.strictEqual(entry.env, undefined);
    const withEnv: any = JSON.parse(mcpJson(electron));
    assert.deepStrictEqual(withEnv.mcpServers['persephone-vscode'].env, { ELECTRON_RUN_AS_NODE: '1' });
    assert.strictEqual(withEnv.mcpServers['persephone-vscode'].command, electron.runtime.execPath);
    // The TOML escapes exactly the args the JSON carries.
    assert.ok(codexToml(node).includes(JSON.stringify(entry.args[0]).replace(/^"|"$/g, '"')));
  });
});
