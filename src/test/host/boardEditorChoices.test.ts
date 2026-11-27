import * as assert from 'assert';
import { BoardEditorChoices, EDITOR_CHOICES_KEY } from '../../host/boardEditorChoices';
import { FakeMemento } from '../helpers/fakeMemento';

suite('BoardEditorChoices', () => {
  test('remembers and overwrites a choice', async () => {
    const choices = new BoardEditorChoices(new FakeMemento());
    assert.strictEqual(choices.get('file:///a'), undefined);
    await choices.set('file:///a', 'x');
    await choices.set('file:///a', 'y');
    assert.strictEqual(choices.get('file:///a'), 'y');
  });

  test('keeps only the 200 most recent', async () => {
    const memento = new FakeMemento();
    const choices = new BoardEditorChoices(memento);
    for (let i = 0; i < 205; i++) {
      await choices.set(`file:///${i}`, 'x');
    }
    assert.strictEqual(Object.keys(memento.get<object>(EDITOR_CHOICES_KEY) as object).length, 200);
    assert.strictEqual(choices.get('file:///0'), undefined);
    assert.strictEqual(choices.get('file:///204'), 'x');
  });

  test('ignores a malformed stored value', () => {
    const memento = new FakeMemento();
    memento.data.set(EDITOR_CHOICES_KEY, 'garbage');
    assert.strictEqual(new BoardEditorChoices(memento).get('file:///a'), undefined);
  });
});
