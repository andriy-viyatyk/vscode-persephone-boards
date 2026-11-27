/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { EditorGroupLayout } from '../../agent/editorLayout';
import type { GroupRecord, SplitDirection, TabKind, TabRecord, TabsPort } from '../../agent/nodes/tabsNode';
import { createTabsNode, TAB_KINDS } from '../../agent/nodes/tabsNode';

function tab(group: number, index: number, label: string, extra: Partial<TabRecord> = {}): TabRecord {
  const path = extra.path ?? label;
  return {
    group,
    index,
    label,
    kind: 'text',
    path,
    active: false,
    dirty: false,
    pinned: false,
    preview: false,
    resources: [{ uri: `file:///ws/${path}`, path, fsPath: `C:\\ws\\${path}` }],
    ...extra,
  };
}

function fakePort(tabs: TabRecord[], options: { closeResult?: boolean; hang?: boolean } = {}) {
  const calls: { name: string; arg?: unknown }[] = [];
  const groupIds = [...new Set(tabs.map((t) => t.group))].sort();
  const groups = (): GroupRecord[] =>
    groupIds.map((group, i) => {
      const inGroup = tabs.filter((t) => t.group === group);
      const active = inGroup.find((t) => t.active);
      return { group, active: i === 0, tabCount: inGroup.length, ...(active ? { activeTab: active.label } : {}) };
    });
  const wait = <T>(value: T): Promise<T> => (options.hang ? new Promise<T>(() => undefined) : Promise.resolve(value));
  let layout: EditorGroupLayout = { orientation: 0, groups: [{}, {}] };
  const port: TabsPort = {
    groups,
    tabs: () => tabs,
    getLayout: async () => layout,
    focus: async (group) => {
      calls.push({ name: 'focus', arg: group });
      await wait(undefined);
    },
    split: async (direction: SplitDirection) => {
      calls.push({ name: 'split', arg: direction });
      await wait(undefined);
    },
    setLayout: async (next) => {
      calls.push({ name: 'setLayout', arg: next });
      layout = next;
      await wait(undefined);
    },
    closeTabs: async (wanted) => {
      calls.push({ name: 'closeTabs', arg: wanted });
      return wait(options.closeResult ?? true);
    },
    closeGroup: async (group) => {
      calls.push({ name: 'closeGroup', arg: group });
      return wait(options.closeResult ?? true);
    },
  };
  return { port, calls };
}

const SAMPLE = [
  tab(1, 0, 'a.ts', { active: true }),
  tab(1, 1, 'b.ts', { dirty: true }),
  tab(1, 2, 'c.md', { pinned: true, preview: true }),
  tab(2, 0, 'a.ts'),
  tab(2, 1, 'Diff a.ts', { kind: 'diff', original: 'o', modified: 'm' }),
  tab(2, 2, 'x.todo', { kind: 'custom', viewType: 'persephoneBoards.editor', board: true }),
];

suite('tabsNode', () => {
  test('groups and summarize', () => {
    const node = createTabsNode({ port: fakePort(SAMPLE).port });
    assert.deepStrictEqual(node.groups, [
      { group: 1, active: true, tabCount: 3, activeTab: 'a.ts' },
      { group: 2, active: false, tabCount: 3 },
    ]);
    assert.deepStrictEqual(node.aiVision.summarize!(), { groups: 2, tabs: 6, dirty: 1, activeGroup: 1 });
  });

  test('list without a query returns the tabs without the internal resources', () => {
    const out: any = createTabsNode({ port: fakePort(SAMPLE).port }).list();
    assert.strictEqual(out.total, 6);
    assert.ok(out.items.every((item: any) => !('resources' in item)));
    assert.strictEqual(out.items[5].board, true);
    assert.strictEqual(out.items[5].kind, 'custom');
  });

  test('list filters: is:, kind:, group: and words', () => {
    const node = createTabsNode({ port: fakePort(SAMPLE).port });
    const labels = (query: string) => (node.list(query) as any).items.map((item: any) => `${item.group}:${item.label}`);
    assert.deepStrictEqual(labels('is:active'), ['1:a.ts']);
    assert.deepStrictEqual(labels('is:dirty'), ['1:b.ts']);
    assert.deepStrictEqual(labels('is:pinned'), ['1:c.md']);
    assert.deepStrictEqual(labels('is:preview'), ['1:c.md']);
    assert.deepStrictEqual(labels('kind:diff'), ['2:Diff a.ts']);
    assert.deepStrictEqual(labels('kind:custom'), ['2:x.todo']);
    assert.deepStrictEqual(labels('group:2 a.ts'), ['2:a.ts', '2:Diff a.ts']);
    assert.deepStrictEqual(labels('c.md'), ['1:c.md']);
  });

  test('list cap, note and argument errors', () => {
    const many = Array.from({ length: 120 }, (_, i) => tab(1, i, `f${i}.ts`));
    const node = createTabsNode({ port: fakePort(many).port });
    const defaulted: any = node.list();
    assert.strictEqual(defaulted.shown, 50);
    assert.strictEqual(defaulted.total, 120);
    assert.ok(defaulted.note.includes('narrow'));
    assert.strictEqual((node.list('', 1000) as any).shown, 100);
    assert.throws(() => node.list(5), /query/);
    assert.throws(() => node.list('', 0), /positive integer/);
  });

  test('every tab kind the port may report is a documented kind', () => {
    const kinds: TabKind[] = ['text', 'diff', 'custom', 'webview', 'notebook', 'notebookDiff', 'terminal', 'other'];
    assert.deepStrictEqual([...TAB_KINDS], kinds);
    const node = createTabsNode({ port: fakePort(kinds.map((kind, i) => tab(1, i, kind, { kind }))).port });
    assert.strictEqual((node.list('kind:notebookdiff') as any).total, 1);
    assert.ok(String(node.aiVision.help).includes('notebookDiff'));
  });

  test('getLayout passes the layout through with a group count', async () => {
    const node = createTabsNode({ port: fakePort(SAMPLE).port });
    assert.deepStrictEqual(await node.getLayout(), { orientation: 0, groups: [{}, {}], groupCount: 2 });
  });

  test('focus: range 1..8, nonexistent group, calls the port', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const node = createTabsNode({ port });
    assert.deepStrictEqual(await node.focus(2), { focused: 2 });
    assert.deepStrictEqual(calls, [{ name: 'focus', arg: 2 }]);
    await assert.rejects(async () => node.focus(3), /No editor group 3/);
    await assert.rejects(async () => node.focus(9), /focusNextGroup/);
    await assert.rejects(async () => node.focus(0), /integer/);
    await assert.rejects(async () => node.focus(), /required/);
  });

  test('split: directions and the no-active-editor error', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const node = createTabsNode({ port });
    await node.split();
    await node.split('down');
    assert.deepStrictEqual(calls.map((call) => call.arg), ['right', 'down']);
    await assert.rejects(async () => node.split('sideways'), /direction/);
    const none = createTabsNode({ port: fakePort([tab(1, 0, 'x.ts')]).port });
    await assert.rejects(async () => none.split(), /no active editor/);
  });

  test('setLayout: preset, object, invalid, reads the layout back', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const node = createTabsNode({ port });
    const out: any = await node.setLayout('grid');
    assert.strictEqual(out.layout.groupCount, 4);
    assert.deepStrictEqual((calls[0].arg as EditorGroupLayout).orientation, 0);
    await node.setLayout({ orientation: 1, groups: [{}, {}, {}] });
    assert.strictEqual(((calls[1].arg as EditorGroupLayout).groups).length, 3);
    await assert.rejects(async () => node.setLayout('nope'), /Unknown layout preset/);
    await assert.rejects(async () => node.setLayout({ orientation: 3, groups: [{}] }), /orientation/);
    await assert.rejects(async () => node.setLayout(), /required/);
    assert.strictEqual(calls.length, 2);
  });

  test('close by path closes every tab showing it (two groups), clean tabs only', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const out: any = await createTabsNode({ port }).close('a.ts');
    assert.deepStrictEqual(calls[0].arg, [{ group: 1, index: 0 }, { group: 2, index: 0 }]);
    assert.strictEqual(out.closed, 2);
    assert.deepStrictEqual(out.tabs, ['a.ts', 'a.ts']);
    const byFsPath: any = await createTabsNode({ port: fakePort(SAMPLE).port, platform: 'win32' }).close('C:\\ws\\c.md');
    assert.deepStrictEqual(byFsPath.tabs, ['c.md']);
  });

  test('close by (group, index) and by group', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const node = createTabsNode({ port });
    await node.close({ group: 2, index: 1 });
    assert.deepStrictEqual(calls[0].arg, [{ group: 2, index: 1 }]);
    await node.close({ group: 2 });
    assert.strictEqual((calls[1].arg as unknown[]).length, 3);
    await assert.rejects(async () => node.close({ group: 2, index: 9 }), /no tab at index 9/);
    await assert.rejects(async () => node.close({ group: 7 }), /No editor group 7/);
  });

  test('close skips and reports dirty tabs; force passes them; false from the port is cancelled', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const node = createTabsNode({ port });
    const skipped: any = await node.close({ group: 1 });
    assert.deepStrictEqual(skipped.skippedDirty, ['b.ts']);
    assert.strictEqual(skipped.closed, 2);
    assert.strictEqual((calls[0].arg as unknown[]).length, 2);
    const onlyDirty: any = await node.close('b.ts');
    assert.strictEqual(onlyDirty.closed, 0);
    assert.deepStrictEqual(onlyDirty.skippedDirty, ['b.ts']);
    assert.strictEqual(calls.length, 1);
    await node.close('b.ts', { force: true });
    assert.deepStrictEqual(calls[1].arg, [{ group: 1, index: 1 }]);
    const cancelled: any = await createTabsNode({ port: fakePort(SAMPLE, { closeResult: false }).port }).close('b.ts', { force: true });
    assert.strictEqual(cancelled.cancelled, true);
    assert.strictEqual(cancelled.closed, 0);
  });

  test('close: no match, bad selector and bad force', async () => {
    const node = createTabsNode({ port: fakePort(SAMPLE).port });
    await assert.rejects(async () => node.close('nope.ts'), /No tab matches.*tabs\.list/);
    await assert.rejects(async () => node.close(5), /selector/);
    await assert.rejects(async () => node.close('a.ts', { force: 'yes' }), /true or false/);
  });

  test('a close that waits for a dialog answers pending', async () => {
    const node = createTabsNode({ port: fakePort(SAMPLE, { hang: true }).port, timeoutMs: 20 });
    const out: any = await node.close('b.ts', { force: true });
    assert.strictEqual(out.pending, true);
    assert.ok(out.note.includes('not cancelled'));
    assert.strictEqual(((await node.focus(1)) as any).pending, true);
    assert.strictEqual(((await node.split()) as any).pending, true);
    assert.strictEqual(((await node.setLayout('single')) as any).pending, true);
  });

  test('closeGroup: dirty refused unless force, last group note, cancelled, unknown group', async () => {
    const { port, calls } = fakePort(SAMPLE);
    const node = createTabsNode({ port });
    const refused: any = await node.closeGroup(1);
    assert.strictEqual(refused.closed, false);
    assert.deepStrictEqual(refused.skippedDirty, ['b.ts']);
    assert.strictEqual(calls.length, 0);
    const done: any = await node.closeGroup(2);
    assert.deepStrictEqual(done, { closed: true, group: 2, tabsClosed: 3 });
    assert.strictEqual(((await node.closeGroup(1, { force: true })) as any).closed, true);
    const last = createTabsNode({ port: fakePort([tab(1, 0, 'a.ts')]).port });
    assert.ok(((await last.closeGroup(1)) as any).note.includes('last group'));
    const cancelled: any = await createTabsNode({ port: fakePort(SAMPLE, { closeResult: false }).port }).closeGroup(2);
    assert.strictEqual(cancelled.cancelled, true);
    await assert.rejects(async () => node.closeGroup(5), /No editor group 5/);
  });

  test('close and closeGroup reject unknown option keys', async () => {
    const node = createTabsNode({ port: fakePort(SAMPLE).port });
    await assert.rejects(async () => node.close('a.ts', { forse: true }), /Did you mean force\?.*Valid options: force/);
    await assert.rejects(async () => node.closeGroup(2, { all: true }), /Unknown option "all"/);
  });
});
