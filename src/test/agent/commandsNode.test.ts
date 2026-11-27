/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { CommandsPort, ContributedCommand, KeyBinding } from '../../agent/nodes/commandsNode';
import { createCommandsNode } from '../../agent/nodes/commandsNode';
import type { ReviveFactory } from '../../agent/reviveArgs';

const factory: ReviveFactory = {
  uri: (value) => ({ revived: 'uri', value }),
  file: (path) => ({ revived: 'file', path }),
  position: (line, character) => ({ revived: 'position', line, character }),
  range: (a, b, c, d) => ({ revived: 'range', a, b, c, d }),
};

function fakePort(run?: (id: string, args: unknown[]) => Promise<unknown>) {
  const calls: { id: string; args: unknown[] }[] = [];
  const contributed = new Map<string, ContributedCommand>([
    ['git.commit', { title: 'Commit', category: 'Git', extension: 'vscode.git' }],
    ['git.push', { title: 'Push', category: 'Git', extension: 'vscode.git' }],
    ['persephoneBoards.refresh', { title: 'Refresh Boards', extension: 'andriy-viyatyk.persephone-boards' }],
  ]);
  const keybindings = new Map<string, readonly KeyBinding[]>([['workbench.action.splitEditor', [{ key: 'ctrl+\\' }]]]);
  const ids = ['workbench.action.splitEditor', 'workbench.action.splitEditorRight', 'git.commit', 'git.push', 'persephoneBoards.refresh', '_internal.thing'];
  const port: CommandsPort = {
    reviveFactory: factory,
    getCommands: async (filterInternal) => (filterInternal ? ids.filter((id) => !id.startsWith('_')) : ids),
    execute: async (id, args) => {
      calls.push({ id, args });
      return run ? run(id, args) : undefined;
    },
    contributed: () => contributed,
    defaultKeybindings: async () => keybindings,
  };
  return { port, calls };
}

suite('commandsNode', () => {
  test('search finds core commands by id words with their keybinding, extension commands by title', async () => {
    const node = createCommandsNode({ port: fakePort().port });
    const split: any = await node.search('split editor');
    assert.strictEqual(split.total, 2);
    assert.deepStrictEqual(split.items[0], { id: 'workbench.action.splitEditor', keys: 'ctrl+\\' });
    assert.strictEqual(((await node.search('splitEditor')) as any).total, 2);
    const byTitle: any = await node.search('refresh boards');
    assert.deepStrictEqual(byTitle.items[0], { id: 'persephoneBoards.refresh', title: 'Refresh Boards', extension: 'andriy-viyatyk.persephone-boards' });
    const byCategory: any = await node.search('git');
    assert.strictEqual(byCategory.total, 2);
  });

  test('ext: filter, no internal ids, limit and note', async () => {
    const node = createCommandsNode({ port: fakePort().port });
    assert.strictEqual(((await node.search('ext:vscode.git')) as any).total, 2);
    assert.strictEqual(((await node.search('internal')) as any).total, 0);
    const limited: any = await node.search('action', 1);
    assert.strictEqual(limited.shown, 1);
    assert.strictEqual(limited.total, 2);
    assert.ok(limited.note.includes('narrow'));
    await assert.rejects(async () => node.search(''), /query/);
    await assert.rejects(async () => node.search('x', 0), /positive integer/);
  });

  test('ranking: exact id, then prefix', async () => {
    const node = createCommandsNode({ port: fakePort().port });
    const found: any = await node.search('workbench.action.splitEditorRight');
    assert.strictEqual(found.items[0].id, 'workbench.action.splitEditorRight');
    const prefix: any = await node.search('git');
    assert.strictEqual(prefix.items[0].id, 'git.commit');
  });

  test('index returns the record with and without a title; unknown id rejects as No item', async () => {
    const node = createCommandsNode({ port: fakePort().port });
    const index = node.aiVision.index!;
    const core: any = await index('workbench.action.splitEditor');
    assert.deepStrictEqual(core.keybindings, [{ key: 'ctrl+\\' }]);
    assert.strictEqual(core.title, null);
    assert.ok(core.note.includes('No title'));
    const contributed: any = await index('git.commit');
    assert.strictEqual(contributed.title, 'Commit');
    assert.strictEqual(contributed.extension, 'vscode.git');
    assert.strictEqual(((await index('_internal.thing')) as any).internal, true);
    await assert.rejects(async () => index('nope'), /No item "nope"/);
  });

  test('count', async () => {
    const node = createCommandsNode({ port: fakePort().port });
    assert.deepStrictEqual(await node.count, { total: 6, public: 5, withTitle: 3 });
  });

  test('execute result shapes', async () => {
    const results = new Map<string, unknown>([
      ['git.commit', undefined],
      ['git.push', null],
      ['persephoneBoards.refresh', { uri: { scheme: 'file', fsPath: '/a', toString: () => 'file:///a' } }],
    ]);
    const node = createCommandsNode({ port: fakePort(async (id) => results.get(id)).port });
    assert.deepStrictEqual(await node.execute('git.commit'), { executed: 'git.commit', resultType: 'undefined' });
    assert.deepStrictEqual(await node.execute('git.push'), { executed: 'git.push', resultType: 'null', result: null });
    assert.deepStrictEqual(await node.execute('persephoneBoards.refresh'), {
      executed: 'persephoneBoards.refresh',
      resultType: 'object',
      result: { uri: { $uri: 'file:///a', fsPath: '/a' } },
    });
  });

  test('execute revives args before the call', async () => {
    const { port, calls } = fakePort();
    const node = createCommandsNode({ port });
    await node.execute('git.commit', { $file: 'C:\\x' }, { selection: { $range: [0, 0, 1, 0] } }, 5);
    assert.deepStrictEqual(calls[0].args, [{ revived: 'file', path: 'C:\\x' }, { selection: { revived: 'range', a: 0, b: 0, c: 1, d: 0 } }, 5]);
  });

  test('unknown id throws with suggestions and runs nothing', async () => {
    const { port, calls } = fakePort();
    const node = createCommandsNode({ port });
    await assert.rejects(async () => node.execute('git.comit'), /Unknown command "git.comit"/);
    await assert.rejects(async () => node.execute('workbench.action.split'), /Did you mean "workbench.action.splitEditor"/);
    assert.strictEqual(calls.length, 0);
  });

  test('a command error propagates', async () => {
    const node = createCommandsNode({ port: fakePort(async () => Promise.reject(new Error('command failed'))).port });
    await assert.rejects(async () => node.execute('git.commit'), /command failed/);
  });

  test('a never-resolving command returns pending after the timeout', async () => {
    const node = createCommandsNode({ port: fakePort(() => new Promise(() => undefined)).port, timeoutMs: 20 });
    const out: any = await node.execute('git.commit');
    assert.strictEqual(out.pending, true);
    assert.strictEqual(out.executed, 'git.commit');
    assert.ok(out.note.includes('not cancelled'));
  });

  test('members: search is read-only, execute has a caution', () => {
    const members = createCommandsNode({ port: fakePort().port }).aiVision.members as unknown as { name: string; readOnly?: boolean; caution?: string }[];
    assert.strictEqual(members.find((member) => member.name === 'search')?.readOnly, true);
    assert.ok(members.find((member) => member.name === 'execute')?.caution);
    assert.strictEqual(members.find((member) => member.name === 'execute')?.readOnly, undefined);
  });
});
