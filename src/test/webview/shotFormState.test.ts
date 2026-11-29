import * as assert from 'assert';
import { copyFormState, createFormStateTracker, type CloneTarget } from '../../webview/shotFormState';
import { el } from './fakeDom';

class FakeClone implements CloneTarget {
  attrs: Record<string, string> = {};
  textContent: string | null = '';
  options?: FakeClone[];
  indeterminate?: boolean;
  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }
  removeAttribute(name: string): void {
    delete this.attrs[name];
  }
}

suite('shotFormState', () => {
  test('textarea content is copied as text', () => {
    const clone = new FakeClone();
    copyFormState(el('textarea', {}, [], { value: 'typed text' }), clone);
    assert.strictEqual(clone.textContent, 'typed text');
  });

  test('select: the chosen option gets selected, the rest lose it', () => {
    const original = el('select', {}, [], { options: [el('option', {}, [], { selected: false }), el('option', {}, [], { selected: true })] });
    const clone = new FakeClone();
    clone.options = [new FakeClone(), new FakeClone()];
    clone.options[0].attrs.selected = '';
    assert.strictEqual(copyFormState(original, clone), undefined);
    assert.deepStrictEqual(
      clone.options.map((option) => 'selected' in option.attrs),
      [false, true],
    );
  });

  test('select with a different option count gives a note, not a throw', () => {
    const original = el('select', {}, [], { options: [el('option', {}, [], { selected: true })] });
    const clone = new FakeClone();
    clone.options = [];
    assert.ok(copyFormState(original, clone)?.includes('not matched'));
  });

  test('checkbox and radio: checked and indeterminate', () => {
    const on = new FakeClone();
    copyFormState(el('input', { type: 'checkbox' }, [], { checked: true }), on);
    assert.ok('checked' in on.attrs);
    const off = new FakeClone();
    off.attrs.checked = '';
    copyFormState(el('input', { type: 'radio' }, [], { checked: false }), off);
    assert.ok(!('checked' in off.attrs));
    const mixed = new FakeClone();
    const original = el('input', { type: 'checkbox' }, [], { checked: false });
    (original as unknown as { indeterminate: boolean }).indeterminate = true;
    copyFormState(original, mixed);
    assert.strictEqual(mixed.indeterminate, true);
  });

  test('text input value is set, a file input is left alone', () => {
    const text = new FakeClone();
    copyFormState(el('input', { type: 'text' }, [], { value: 'abc' }), text);
    assert.strictEqual(text.attrs.value, 'abc');
    const file = new FakeClone();
    copyFormState(el('input', { type: 'file' }, [], { value: 'C:\\fakepath\\x' }), file);
    assert.deepStrictEqual(file.attrs, {});
  });

  test('the tracker pairs pre-order enter with post-order leave through a stack', () => {
    const root = el('html');
    const area = el('textarea', {}, [], { value: 'inner' });
    const box = el('input', { type: 'checkbox' }, [], { checked: true });
    const wrapper = el('div', {}, [area, box]);
    const tracker = createFormStateTracker(root);
    const [cloneArea, cloneBox, cloneWrapper, cloneRoot] = [new FakeClone(), new FakeClone(), new FakeClone(), new FakeClone()];
    // enter wrapper, enter area, leave area, enter box, leave box, leave wrapper, leave root
    tracker.enter(wrapper);
    tracker.enter(area);
    assert.strictEqual(tracker.leave(cloneArea), area);
    tracker.enter(box);
    assert.strictEqual(tracker.leave(cloneBox), box);
    assert.strictEqual(tracker.leave(cloneWrapper), wrapper);
    assert.strictEqual(tracker.leave(cloneRoot), root);
    assert.strictEqual(cloneArea.textContent, 'inner');
    assert.ok('checked' in cloneBox.attrs);
    assert.deepStrictEqual(tracker.notes(), []);
  });
});
