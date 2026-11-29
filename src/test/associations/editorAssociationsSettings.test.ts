import * as assert from 'assert';
import {
  AssociationSettingsError,
  addAssociation,
  addWorkbenchAssociation,
  effectiveWorkbenchAssociation,
  effectiveWorkbenchAssociations,
  findForeignWorkbenchAssociation,
  retargetWorkbenchAssociation,
  mergedBoardAssociations,
  ownedAssociations,
  removeAssociation,
  removeWorkbenchAssociation,
} from '../../associations/editorAssociationsSettings';
import { FakeStore } from './fakeAssociationStore';

const OURS = 'persephoneBoards.editor';

suite('editorAssociationsSettings: automatic (workbench only)', () => {
  test('add writes a copy of the user workbench object and never the board setting or the workspace scope', async () => {
    const store = new FakeStore();
    store.values.workbench.user = { '*.keep': 'x.editor', '*.TODO': 'old' };
    store.values.workbench.workspace = { '*.ws': 'w.editor' };
    await addWorkbenchAssociation(store, { mask: '*.todo', viewType: OURS });
    assert.deepStrictEqual(store.values.workbench.user, { '*.keep': 'x.editor', '*.todo': OURS });
    assert.deepStrictEqual(store.values.workbench.workspace, { '*.ws': 'w.editor' });
    assert.strictEqual(store.values.persephoneBoards.user, undefined);
    assert.deepStrictEqual(store.writes.map((write) => [write.section, write.target]), [['workbench', 'user']]);
  });

  test('a non-object user value throws and writes nothing', async () => {
    const store = new FakeStore();
    store.values.workbench.user = 'nope';
    await assert.rejects(addWorkbenchAssociation(store, { mask: '*.todo', viewType: OURS }), AssociationSettingsError);
    await assert.rejects(removeWorkbenchAssociation(store, { mask: '*.todo' }), AssociationSettingsError);
    assert.strictEqual(store.writes.length, 0);
  });

  test('remove only removes our own value; a foreign value stays; an emptied object becomes undefined', async () => {
    const store = new FakeStore();
    store.values.workbench.user = { '*.todo': OURS, '*.md': 'other.editor' };
    assert.strictEqual(await removeWorkbenchAssociation(store, { mask: '*.md' }), false);
    assert.strictEqual(store.writes.length, 0);
    assert.strictEqual(await removeWorkbenchAssociation(store, { mask: '*.TODO' }), true);
    assert.deepStrictEqual(store.values.workbench.user, { '*.md': 'other.editor' });
    store.values.workbench.user = { '*.todo': OURS };
    await removeWorkbenchAssociation(store, { mask: '*.todo' });
    assert.strictEqual(store.values.workbench.user, undefined);
    assert.ok(store.writes.every((write) => write.section === 'workbench' && write.target === 'user'));
  });

  test('the effective value is workspace over user per key, lower-cased, with the deciding scope', () => {
    const store = new FakeStore();
    store.values.workbench.user = { '*.A': OURS, '*.b': OURS };
    store.values.workbench.workspace = { '*.a': 'ws.editor' };
    assert.deepStrictEqual(effectiveWorkbenchAssociations(store), { '*.a': 'ws.editor', '*.b': OURS });
    assert.deepStrictEqual(effectiveWorkbenchAssociation(store, '*.a'), { editorId: 'ws.editor', scope: 'workspace' });
    assert.deepStrictEqual(effectiveWorkbenchAssociation(store, '*.B'), { editorId: OURS, scope: 'user' });
    assert.strictEqual(effectiveWorkbenchAssociation(store, '*.c'), undefined);
  });
});

suite('editorAssociationsSettings', () => {
  test('add writes both settings in the chosen target only and copies nothing across', async () => {
    const store = new FakeStore();
    store.values.workbench.workspace = { '*.keep': 'x.editor' };
    store.values.persephoneBoards.user = { '*.old': 'a/old' };
    await addAssociation(store, { mask: '*.todo', boardId: 'a/todo', target: 'workspace', viewType: OURS });
    assert.deepStrictEqual(store.values.persephoneBoards.workspace, { '*.todo': 'a/todo' });
    assert.deepStrictEqual(store.values.workbench.workspace, { '*.keep': 'x.editor', '*.todo': OURS });
    assert.deepStrictEqual(store.values.persephoneBoards.user, { '*.old': 'a/old' });
    assert.strictEqual(store.values.workbench.user, undefined);
    assert.ok(store.writes.every((write) => write.target === 'workspace'));
    assert.deepStrictEqual(store.writes.map((write) => write.section), ['persephoneBoards', 'workbench']);
  });

  test('add replaces a differently-cased key with the lowercase one', async () => {
    const store = new FakeStore();
    store.values.workbench.user = { '*.TODO': 'other' };
    store.values.persephoneBoards.user = { '*.Todo': 'a/old' };
    await addAssociation(store, { mask: '*.todo', boardId: 'a/new', target: 'user', viewType: OURS });
    assert.deepStrictEqual(store.values.workbench.user, { '*.todo': OURS });
    assert.deepStrictEqual(store.values.persephoneBoards.user, { '*.todo': 'a/new' });
  });

  test('foreign association is detected per target, case-insensitively; our own is not foreign', () => {
    const store = new FakeStore();
    store.values.workbench.user = { '*.MD': 'other.editor', '*.todo': OURS };
    assert.strictEqual(findForeignWorkbenchAssociation(store, '*.md', 'user'), 'other.editor');
    assert.strictEqual(findForeignWorkbenchAssociation(store, '*.md', 'workspace'), undefined);
    assert.strictEqual(findForeignWorkbenchAssociation(store, '*.todo', 'user'), undefined);
  });

  test('remove deletes ours; the workbench entry only when it is our view type', async () => {
    const store = new FakeStore();
    store.values.persephoneBoards.user = { '*.todo': 'a/todo', '*.md': 'a/md' };
    store.values.workbench.user = { '*.todo': OURS, '*.md': 'other.editor' };
    await removeAssociation(store, { mask: '*.todo', target: 'user' });
    assert.deepStrictEqual(store.values.persephoneBoards.user, { '*.md': 'a/md' });
    assert.deepStrictEqual(store.values.workbench.user, { '*.md': 'other.editor' });
    await removeAssociation(store, { mask: '*.md', target: 'user' });
    assert.strictEqual(store.values.persephoneBoards.user, undefined);
    assert.deepStrictEqual(store.values.workbench.user, { '*.md': 'other.editor' }, 'a foreign value stays');
  });

  test('both of our view types count as ours: foreign detection, removal, retarget', async () => {
    const BIN = 'persephoneBoards.binaryEditor';
    const store = new FakeStore();
    store.values.workbench.user = { '*.a': BIN, '*.b': OURS, '*.c': 'other.editor' };
    assert.strictEqual(findForeignWorkbenchAssociation(store, '*.a', 'user'), undefined);
    assert.strictEqual(findForeignWorkbenchAssociation(store, '*.b', 'user'), undefined);
    assert.strictEqual(findForeignWorkbenchAssociation(store, '*.c', 'user'), 'other.editor');
    assert.strictEqual(await retargetWorkbenchAssociation(store, { mask: '*.b', viewType: BIN, target: 'user' }), true);
    assert.strictEqual(await retargetWorkbenchAssociation(store, { mask: '*.b', viewType: BIN, target: 'user' }), false);
    assert.strictEqual(await retargetWorkbenchAssociation(store, { mask: '*.c', viewType: BIN, target: 'user' }), false);
    assert.strictEqual(await retargetWorkbenchAssociation(store, { mask: '*.zz', viewType: BIN, target: 'workspace' }), false);
    assert.deepStrictEqual(store.values.workbench.user, { '*.a': BIN, '*.b': BIN, '*.c': 'other.editor' });
    assert.strictEqual(await removeWorkbenchAssociation(store, { mask: '*.a' }), true);
    assert.deepStrictEqual(store.values.workbench.user, { '*.b': BIN, '*.c': 'other.editor' });
  });

  test('an emptied object is written as undefined', async () => {
    const store = new FakeStore();
    store.values.persephoneBoards.user = { '*.todo': 'a/todo' };
    store.values.workbench.user = { '*.todo': OURS };
    await removeAssociation(store, { mask: '*.todo', target: 'user' });
    assert.ok(store.writes.every((write) => write.value === undefined));
    assert.strictEqual(store.writes.length, 2);
  });

  test('a non-object scoped value makes add and remove throw', async () => {
    const store = new FakeStore();
    store.values.workbench.user = ['x'];
    await assert.rejects(addAssociation(store, { mask: '*.a', boardId: 'a/b', target: 'user', viewType: OURS }), AssociationSettingsError);
    await assert.rejects(removeAssociation(store, { mask: '*.a', target: 'user' }), AssociationSettingsError);
    assert.strictEqual(store.writes.length, 0);
  });

  test('a failed second write rolls the first back', async () => {
    const store = new FakeStore();
    store.values.persephoneBoards.user = { '*.old': 'a/old' };
    store.failOn = 'workbench';
    await assert.rejects(addAssociation(store, { mask: '*.todo', boardId: 'a/todo', target: 'user', viewType: OURS }), /failed/);
    assert.deepStrictEqual(store.values.persephoneBoards.user, { '*.old': 'a/old' });

    const fresh = new FakeStore();
    fresh.failOn = 'workbench';
    await assert.rejects(addAssociation(fresh, { mask: '*.todo', boardId: 'a/todo', target: 'user', viewType: OURS }), /failed/);
    assert.strictEqual(fresh.values.persephoneBoards.user, undefined);
  });

  test('mergedBoardAssociations: workspace over user, non-strings and unnormalizable keys skipped', () => {
    const store = new FakeStore();
    store.values.persephoneBoards.user = { '*.A': 'u/a', '*.b': 'u/b', '*.c': 5, '   ': 'u/blank' };
    store.values.persephoneBoards.workspace = { '*.a': 'w/a' };
    assert.deepStrictEqual(mergedBoardAssociations(store), { '*.a': 'w/a', '*.b': 'u/b' });
  });

  test('ownedAssociations lists both targets', () => {
    const store = new FakeStore();
    store.values.persephoneBoards.user = { '*.a': 'u/a' };
    store.values.persephoneBoards.workspace = { '*.b': 'w/b' };
    assert.deepStrictEqual(ownedAssociations(store), [
      { mask: '*.a', boardId: 'u/a', target: 'user' },
      { mask: '*.b', boardId: 'w/b', target: 'workspace' },
    ]);
  });
});
