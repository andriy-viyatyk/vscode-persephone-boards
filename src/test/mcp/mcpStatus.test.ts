import * as assert from 'assert';
import { McpStatusStore, STOPPED_STATUS, statusFromEntry } from '../../mcp/mcpStatus';
import type { WindowEntry } from '../../mcp/windowEntry';

suite('mcpStatus', () => {
  test('change events fire only on a real change', () => {
    const store = new McpStatusStore();
    let fired = 0;
    const subscription = store.onDidChange(() => fired++);
    store.set({ ...STOPPED_STATUS });
    assert.strictEqual(fired, 0);
    store.set({ state: 'starting', workspaceFolders: [] });
    store.set({ state: 'starting', workspaceFolders: [] });
    assert.strictEqual(fired, 1);
    store.set({ state: 'running', port: 1, workspaceFolders: ['/a'] });
    store.set({ state: 'running', port: 1, workspaceFolders: ['/a', '/b'] });
    assert.strictEqual(fired, 3);
    subscription.dispose();
    store.set(STOPPED_STATUS);
    assert.strictEqual(fired, 3);
    assert.strictEqual(store.get().state, 'stopped');
  });

  test('statusFromEntry holds the port and folders and no token', () => {
    const entry: WindowEntry = { port: 4000, token: 'secret-token', pid: 9, workspaceFolders: ['/p'], vscodeVersion: '1' };
    const status = statusFromEntry(entry);
    assert.deepStrictEqual(status, { state: 'running', port: 4000, workspaceFolders: ['/p'] });
    assert.ok(!('token' in status));
    assert.ok(!JSON.stringify(status).includes('secret-token'));
  });
});
