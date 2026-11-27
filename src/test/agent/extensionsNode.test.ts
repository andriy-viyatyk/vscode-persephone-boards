/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { ExtensionRecord, ExtensionsPort } from '../../agent/nodes/extensionsNode';
import { createExtensionsNode } from '../../agent/nodes/extensionsNode';

function record(id: string, overrides: Partial<ExtensionRecord> = {}): ExtensionRecord {
  return {
    id,
    displayName: id.split('.')[1],
    version: '1.0.0',
    isActive: false,
    builtin: true,
    description: `The ${id} extension`,
    categories: [],
    name: id.split('.')[1],
    publisher: id.split('.')[0],
    path: `/ext/${id}`,
    dependencies: [],
    pack: [],
    activationEvents: [],
    contributes: {},
    ...overrides,
  };
}

function fakePort() {
  const records = [
    record('vscode.git', { isActive: true, description: 'Git integration', categories: ['SCM Providers'], contributes: { commands: [{}, {}], configuration: { properties: { a: {}, b: {} } }, languages: [{ id: 'git-commit' }] } }),
    record('vscode.markdown', { description: 'Markdown support' }),
    record('acme.tool', { builtin: false, isActive: true, displayName: 'Acme Tool', activationEvents: Array.from({ length: 30 }, (_, i) => `onX:${i}`) }),
  ];
  const activated: string[] = [];
  const port: ExtensionsPort = {
    all: () => records,
    get: (id) => records.find((item) => item.id.toLowerCase() === id.toLowerCase()),
    activate: async (id) => {
      activated.push(id);
      records.find((item) => item.id === id)!.isActive = true;
      return { exportsType: 'object', exportKeys: Array.from({ length: 25 }, (_, i) => `k${i}`) };
    },
  };
  return { port, activated };
}

suite('extensionsNode', () => {
  test('search with words and is: filters', () => {
    const node = createExtensionsNode({ port: fakePort().port });
    assert.strictEqual((node.search('git') as any).items[0].id, 'vscode.git');
    assert.deepStrictEqual((node.search('is:user') as any).items.map((item: any) => item.id), ['acme.tool']);
    assert.deepStrictEqual((node.search('is:inactive') as any).items.map((item: any) => item.id), ['vscode.markdown']);
    assert.strictEqual((node.search('is:builtin is:active') as any).total, 1);
    assert.strictEqual((node.search('scm') as any).total, 1);
  });

  test('search cap, note and argument errors', () => {
    const node = createExtensionsNode({ port: fakePort().port });
    const capped: any = node.search('is:builtin', 1);
    assert.strictEqual(capped.shown, 1);
    assert.strictEqual(capped.total, 2);
    assert.ok(capped.note);
    assert.throws(() => node.search(''), /query/);
    assert.throws(() => node.search('x', -1), /positive integer/);
  });

  test('detail: case-insensitive id, contribution counts, capped lists; unknown is "No item"', () => {
    const node = createExtensionsNode({ port: fakePort().port });
    const git: any = node.aiVision.index!('VSCode.GIT');
    assert.strictEqual(git.id, 'vscode.git');
    assert.deepStrictEqual(git.contributes, { commands: 2, configuration: 2, languages: ['git-commit'] });
    assert.ok(git.see.includes('ext:vscode.git'));
    const acme: any = node.aiVision.index!('acme.tool');
    assert.strictEqual(acme.activationEvents.total, 30);
    assert.strictEqual(acme.activationEvents.first.length, 20);
    assert.strictEqual(node.aiVision.index!('nope.none'), undefined);
  });

  test('activate: runs once, reduces exports to keys, already active is a no-op, unknown id suggests', async () => {
    const { port, activated } = fakePort();
    const node = createExtensionsNode({ port });
    const out: any = await node.activate('vscode.markdown');
    assert.strictEqual(out.isActive, true);
    assert.strictEqual(out.exportsType, 'object');
    assert.strictEqual(out.exportKeys.length, 20);
    assert.deepStrictEqual(await node.activate('vscode.git'), { id: 'vscode.git', isActive: true, alreadyActive: true });
    assert.deepStrictEqual(activated, ['vscode.markdown']);
    await assert.rejects(async () => node.activate('vscode.markdwn'), /not installed/);
    await assert.rejects(async () => node.activate('markdown'), /Did you mean "vscode.markdown"/);
  });

  test('count and members', () => {
    const node = createExtensionsNode({ port: fakePort().port });
    assert.deepStrictEqual(node.count, { total: 3, builtin: 2, user: 1, active: 2 });
    const members = node.aiVision.members as unknown as { name: string; readOnly?: boolean; caution?: string }[];
    assert.strictEqual(members.find((member) => member.name === 'search')?.readOnly, true);
    assert.ok(members.find((member) => member.name === 'activate')?.caution);
    assert.ok(!members.some((member) => /install/i.test(member.name)));
  });
});
