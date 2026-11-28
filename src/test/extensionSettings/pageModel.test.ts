import * as assert from 'assert';
import { buildExtensionSettingsState, type ExtensionSettingsFacts } from '../../extensionSettings/pageModel';
import { statusFromEntry } from '../../mcp/mcpStatus';

function facts(extra: Partial<ExtensionSettingsFacts> = {}): ExtensionSettingsFacts {
  return {
    mcpEnabled: true,
    status: { state: 'running', port: 4321, workspaceFolders: ['/proj'] },
    bridge: { path: '/b/bridge.js', installed: true },
    claude: { state: 'registered' },
    remote: undefined,
    folders: [],
    associations: [],
    boardNameOf: () => undefined,
    ...extra,
  };
}

suite('extension settings page model', () => {
  test('status text per state', () => {
    const text = (status: ExtensionSettingsFacts['status']): string => buildExtensionSettingsState(facts({ status })).mcp.statusText;
    assert.strictEqual(text({ state: 'running', port: 4321, workspaceFolders: [] }), 'Running on 127.0.0.1:4321');
    assert.strictEqual(text({ state: 'stopped', workspaceFolders: [] }), 'Stopped');
    assert.strictEqual(text({ state: 'starting', workspaceFolders: [] }), 'Starting');
    assert.strictEqual(text({ state: 'error', workspaceFolders: [], error: 'disk full' }), 'Error: disk full');
  });

  test('claude text per state, no token anywhere in the state', () => {
    const claudeText = (claude: ExtensionSettingsFacts['claude']): string => buildExtensionSettingsState(facts({ claude })).mcp.claudeText;
    assert.ok(claudeText({ state: 'registered' }).includes('Registered'));
    assert.ok(claudeText({ state: 'notRegistered' }).startsWith('Not found'));
    assert.strictEqual(claudeText({ state: 'unknown', reason: 'bad json' }), 'Unknown: bad json');
    const status = statusFromEntry({ port: 1, workspaceFolders: ['/p'] });
    const json = JSON.stringify(buildExtensionSettingsState(facts({ status })));
    assert.ok(!/token/i.test(json));
  });

  test('a remote window disables setup with a note; the toggle state is kept', () => {
    const remote = buildExtensionSettingsState(facts({ remote: 'ssh-remote', mcpEnabled: false }));
    assert.strictEqual(remote.mcp.setupDisabled, true);
    assert.ok(remote.mcp.setupNote);
    assert.strictEqual(remote.mcp.enabled, false);
    assert.strictEqual(remote.mcp.serverOff, true);
    const local = buildExtensionSettingsState(facts());
    assert.strictEqual(local.mcp.setupDisabled, false);
    assert.strictEqual(local.mcp.setupNote, undefined);
  });

  test('bridge installed or not', () => {
    assert.strictEqual(buildExtensionSettingsState(facts()).mcp.bridgeInstalled, true);
    assert.strictEqual(buildExtensionSettingsState(facts({ bridge: { path: '/b', installed: false } })).mcp.bridgeInstalled, false);
  });

  test('associations carry the board name or "unknown board" and a scope label; empty lists stay empty', () => {
    const state = buildExtensionSettingsState(
      facts({
        folders: ['~/boards'],
        associations: [
          { mask: '*.todo', boardId: 'a/todo', target: 'user' },
          { mask: '*.x', boardId: 'a/gone', target: 'workspace' },
        ],
        boardNameOf: (id) => (id === 'a/todo' ? 'Todo' : undefined),
      }),
    );
    assert.deepStrictEqual(state.boardFolders, ['~/boards']);
    assert.deepStrictEqual(
      state.associations.map((row) => [row.mask, row.boardName, row.targetLabel]),
      [
        ['*.todo', 'Todo', 'User'],
        ['*.x', 'unknown board', 'Workspace'],
      ],
    );
    const empty = buildExtensionSettingsState(facts());
    assert.deepStrictEqual(empty.boardFolders, []);
    assert.deepStrictEqual(empty.associations, []);
  });
});
