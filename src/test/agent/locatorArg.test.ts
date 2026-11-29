import * as assert from 'assert';
import { requireLocator } from '../../agent/locatorArg';

const EXAMPLE = 'boards.pages["p1"].click("e3")';

suite('locatorArg', () => {
  test('a string passes through unchanged, ref or CSS', () => {
    assert.strictEqual(requireLocator('e12', 'target', EXAMPLE), 'e12');
    assert.strictEqual(requireLocator('#save .btn', 'target', EXAMPLE), '#save .btn');
    assert.strictEqual(requireLocator('input[name="text=x"]', 'target', EXAMPLE), 'input[name="text=x"]');
  });

  test('{ ref } becomes the ref string', () => {
    assert.strictEqual(requireLocator({ ref: 'e7' }, 'target', EXAMPLE), 'e7');
  });

  test('other objects, bad refs and extra keys are refused with the hint', () => {
    for (const bad of [{ role: 'button' }, { ref: 'x7' }, { ref: 'e7', nth: 1 }, {}, { ref: 7 }]) {
      assert.throws(() => requireLocator(bad, 'target', EXAMPLE), /not supported here.*Example: boards\.pages/s, JSON.stringify(bad));
    }
  });

  test('Persephone locator engines are refused', () => {
    for (const bad of ['text=Save', 'role=button', 'label=Name', 'placeholder=x', 'testid=a', 'title=t', 'alt=a', 'ref=e1', 'TEXT=Save']) {
      assert.throws(() => requireLocator(bad, 'target', EXAMPLE), /not supported here/, bad);
    }
  });

  test('empty, null, numbers and arrays are refused', () => {
    for (const bad of ['', '  ', null, undefined, 5, ['e1'], true]) {
      assert.throws(() => requireLocator(bad, 'target', EXAMPLE), /"target" must be a non-empty string/, String(bad));
    }
  });
});
