import * as assert from 'assert';
import { MAX_VALUE_LENGTH, parseHostMessage, parsePageCommand, type ExtensionSettingsState } from '../../extensionSettings/pageProtocol';

const state: ExtensionSettingsState = {
  mcp: {
    enabled: true,
    statusState: 'running',
    statusText: 'Running on 127.0.0.1:1234',
    workspaceFolders: ['/proj'],
    bridgePath: '/home/me/.persephone-vscode/bin/persephone-vscode-mcp.js',
    bridgeInstalled: true,
    claudeState: 'registered',
    claudeText: 'Registered in Claude Code (user scope)',
    setupDisabled: false,
    serverOff: false,
  },
  boardFolders: ['~/boards'],
  associations: [{ mask: '*.todo', boardId: 'a/todo', boardName: 'Todo', target: 'user', targetLabel: 'User' }],
};

suite('extension settings page protocol', () => {
  test('valid commands pass', () => {
    for (const type of ['ready', 'setupClaudeCode', 'copyClaudeCommand', 'copyCodexConfig', 'copyJson', 'recheckClaude', 'addBoardFolder', 'openVsCodeSettings']) {
      assert.deepStrictEqual(parsePageCommand({ type }), { type });
    }
    assert.deepStrictEqual(parsePageCommand({ type: 'setMcpEnabled', enabled: false }), { type: 'setMcpEnabled', enabled: false });
    assert.deepStrictEqual(parsePageCommand({ type: 'removeBoardFolder', value: '/x' }), { type: 'removeBoardFolder', value: '/x' });
    assert.deepStrictEqual(parsePageCommand({ type: 'removeAssociation', mask: '*.todo', target: 'workspace' }), {
      type: 'removeAssociation',
      mask: '*.todo',
      target: 'workspace',
    });
  });

  test('wrong shapes, unknown types, bad targets and oversize strings are rejected', () => {
    assert.strictEqual(parsePageCommand(undefined), undefined);
    assert.strictEqual(parsePageCommand([]), undefined);
    assert.strictEqual(parsePageCommand({ type: 5 }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'format' }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'setMcpEnabled', enabled: 'yes' }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'removeBoardFolder' }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'removeBoardFolder', value: '' }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'removeBoardFolder', value: 'x'.repeat(MAX_VALUE_LENGTH + 1) }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'removeAssociation', mask: '*.todo', target: 'machine' }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'removeAssociation', mask: 3, target: 'user' }), undefined);
  });

  test('parseHostMessage accepts a state and rejects a malformed one', () => {
    assert.deepStrictEqual(parseHostMessage({ type: 'state', state }), { type: 'state', state });
    assert.deepStrictEqual(parseHostMessage({ type: 'pageError', message: 'x' }), { type: 'pageError', message: 'x' });
    assert.strictEqual(parseHostMessage({ type: 'state', state: { ...state, boardFolders: [1] } }), undefined);
    assert.strictEqual(parseHostMessage({ type: 'state', state: { ...state, mcp: { ...state.mcp, statusState: 'bogus' } } }), undefined);
    assert.strictEqual(parseHostMessage({ type: 'state', state: { ...state, associations: [{ mask: 'a' }] } }), undefined);
    assert.strictEqual(parseHostMessage({ type: 'state' }), undefined);
    assert.strictEqual(parseHostMessage({ type: 'other' }), undefined);
    assert.strictEqual(parseHostMessage(null), undefined);
  });
});
