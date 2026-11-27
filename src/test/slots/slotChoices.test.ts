import * as assert from 'assert';
import { SLOT_CHOICES_KEY, SlotChoices, resolveChoice } from '../../slots/slotChoices';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

suite('SlotChoices', () => {
  test('round trip; set and clear one slot leave the others', async () => {
    const memento = new FakeMemento();
    const choices = new SlotChoices(memento);
    await choices.set('sidebar1', { boardKey: 'k1', boardId: 'i1' });
    await choices.set('panel2', { boardKey: 'k2', boardId: 'i2' });
    assert.deepStrictEqual(choices.get('sidebar1'), { boardKey: 'k1', boardId: 'i1' });
    await choices.clear('sidebar1');
    assert.strictEqual(choices.get('sidebar1'), undefined);
    assert.deepStrictEqual(choices.all(), { panel2: { boardKey: 'k2', boardId: 'i2' } });
  });

  test('unknown slot ids and wrong shapes are ignored', () => {
    const memento = new FakeMemento();
    memento.data.set(SLOT_CHOICES_KEY, {
      sidebar1: { boardKey: 'k', boardId: 'i' },
      sidebar9: { boardKey: 'k', boardId: 'i' },
      sidebar2: { boardKey: 1, boardId: 'i' },
      panel1: 'nope',
    });
    assert.deepStrictEqual(new SlotChoices(memento).all(), { sidebar1: { boardKey: 'k', boardId: 'i' } });
    memento.data.set(SLOT_CHOICES_KEY, []);
    assert.deepStrictEqual(new SlotChoices(memento).all(), {});
  });

  test('concurrent writes are serialized', async () => {
    const choices = new SlotChoices(new FakeMemento());
    await Promise.all([
      choices.set('sidebar1', { boardKey: 'a', boardId: 'a' }),
      choices.set('sidebar2', { boardKey: 'b', boardId: 'b' }),
      choices.set('sidebar3', { boardKey: 'c', boardId: 'c' }),
      choices.clear('sidebar2'),
    ]);
    assert.deepStrictEqual(Object.keys(choices.all()).sort(), ['sidebar1', 'sidebar3']);
  });

  test('resolveChoice: by key, else the unique board with that id', () => {
    const a = makeBoardEntry('same', {}, { folder: '/boards/a' });
    const b = makeBoardEntry('same', {}, { folder: '/boards/b' });
    const c = makeBoardEntry('other', {}, { folder: '/boards/c' });
    const lookup = (entries: (typeof a)[]) => ({ get: (key: string) => entries.find((e) => e.key === key), list: () => entries });
    assert.strictEqual(resolveChoice(lookup([a, b, c]), { boardKey: '/boards/b', boardId: 'same' }), b);
    assert.strictEqual(resolveChoice(lookup([a, b, c]), { boardKey: '/gone', boardId: 'same' }), undefined);
    assert.strictEqual(resolveChoice(lookup([a, c]), { boardKey: '/gone', boardId: 'same' }), a);
  });
});
