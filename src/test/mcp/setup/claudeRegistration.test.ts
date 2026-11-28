import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { claudeConfigPath, readClaudeCodeRegistration } from '../../../mcp/setup/claudeRegistration';

function write(content: string): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-claude-')), '.claude.json');
  fs.writeFileSync(file, content);
  return file;
}

suite('claudeRegistration', () => {
  test('registered when the key is among the user-scope servers', async () => {
    const file = write(JSON.stringify({ mcpServers: { other: { command: 'x' }, 'persephone-vscode': { command: 'node' } } }));
    assert.deepStrictEqual(await readClaudeCodeRegistration({ configPath: file }), { state: 'registered' });
  });

  test('other servers only, no mcpServers, and a missing file are not registered', async () => {
    assert.deepStrictEqual(await readClaudeCodeRegistration({ configPath: write(JSON.stringify({ mcpServers: { mneme: {} } })) }), { state: 'notRegistered' });
    assert.deepStrictEqual(await readClaudeCodeRegistration({ configPath: write(JSON.stringify({ projects: {} })) }), { state: 'notRegistered' });
    assert.deepStrictEqual(await readClaudeCodeRegistration({ configPath: path.join(os.tmpdir(), 'pvs-no-such-dir', '.claude.json') }), { state: 'notRegistered' });
  });

  test('invalid JSON, an oversize file and a wrong shape are unknown, with a short reason', async () => {
    const invalid = await readClaudeCodeRegistration({ configPath: write('{ not json') });
    assert.strictEqual(invalid.state, 'unknown');
    assert.ok(invalid.reason);
    const big = await readClaudeCodeRegistration({ configPath: write(JSON.stringify({ mcpServers: {} })), maxBytes: 3 });
    assert.strictEqual(big.state, 'unknown');
    assert.strictEqual((await readClaudeCodeRegistration({ configPath: write(JSON.stringify({ mcpServers: 5 })) })).state, 'unknown');
    assert.strictEqual((await readClaudeCodeRegistration({ configPath: write('[]') })).state, 'unknown');
  });

  test('the result holds no other key names or values of the file', async () => {
    const file = write(JSON.stringify({ oauthAccount: { emailAddress: 'someone@example.test' }, mcpServers: { 'secret-server-name': { env: { KEY: 'sekrit' } } } }));
    const result = await readClaudeCodeRegistration({ configPath: file });
    const json = JSON.stringify(result);
    assert.ok(!json.includes('secret-server-name'));
    assert.ok(!json.includes('sekrit'));
    assert.ok(!json.includes('example.test'));
    assert.deepStrictEqual(Object.keys(result), ['state']);
  });

  test('CLAUDE_CONFIG_DIR is honoured', () => {
    assert.strictEqual(claudeConfigPath({ CLAUDE_CONFIG_DIR: path.join('/x', 'cfg') }), path.join('/x', 'cfg', '.claude.json'));
    assert.strictEqual(claudeConfigPath({}), path.join(os.homedir(), '.claude.json'));
  });
});
