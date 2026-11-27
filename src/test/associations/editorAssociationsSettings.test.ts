import * as assert from 'assert';
import {
  AssociationSettingsError,
  addAssociation,
  findForeignWorkbenchAssociation,
  mergedBoardAssociations,
  ownedAssociations,
  removeAssociation,
} from '../../associations/editorAssociationsSettings';
import { FakeStore } from './fakeAssociationStore';

const OURS = 'persephoneBoards.editor';

suite('editorAssociationsSettings', () => {
  test('add writes both settings in the chosen target only and copies nothing across', async () => {
    const store = new FakeStore();
    store.values.workbench.workspace = { '*.keep': 'x.editor' };
    store.values.persephoneBoards.user = { '*.old': 'a/old' };
    await addAssociation(store, { mask: '*.todo', boardId: 'a/todo', target: 'workspace' });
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
    await addAssociation(store, { mask: '*.todo', boardId: 'a/new', target: 'user' });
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
    await assert.rejects(addAssociation(store, { mask: '*.a', boardId: 'a/b', target: 'user' }), AssociationSettingsError);
    await assert.rejects(removeAssociation(store, { mask: '*.a', target: 'user' }), AssociationSettingsError);
    assert.strictEqual(store.writes.length, 0);
  });

  test('a failed second write rolls the first back', async () => {
    const store = new FakeStore();
    store.values.persephoneBoards.user = { '*.old': 'a/old' };
    store.failOn = 'workbench';
    await assert.rejects(addAssociation(store, { mask: '*.todo', boardId: 'a/todo', target: 'user' }), /failed/);
    assert.deepStrictEqual(store.values.persephoneBoards.user, { '*.old': 'a/old' });

    const fresh = new FakeStore();
    fresh.failOn = 'workbench';
    await assert.rejects(addAssociation(fresh, { mask: '*.todo', boardId: 'a/todo', target: 'user' }), /failed/);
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
