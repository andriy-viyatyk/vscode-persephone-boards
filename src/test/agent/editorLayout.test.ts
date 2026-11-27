import * as assert from 'assert';
import { LAYOUT_PRESETS, layoutLeafCount, resolveLayout, validateLayout } from '../../agent/editorLayout';

suite('editorLayout', () => {
  test('presets are exact', () => {
    assert.deepStrictEqual(resolveLayout('single'), { orientation: 0, groups: [{}] });
    assert.deepStrictEqual(resolveLayout('two-columns'), { orientation: 0, groups: [{}, {}] });
    assert.deepStrictEqual(resolveLayout('three-columns'), { orientation: 0, groups: [{}, {}, {}] });
    assert.deepStrictEqual(resolveLayout('two-rows'), { orientation: 1, groups: [{}, {}] });
    assert.deepStrictEqual(resolveLayout('grid'), { orientation: 0, groups: [{ groups: [{}, {}] }, { groups: [{}, {}] }] });
    assert.strictEqual(layoutLeafCount(LAYOUT_PRESETS.grid.groups), 4);
  });

  test('a preset is a copy, an unknown preset is refused', () => {
    resolveLayout('single').groups.push({});
    assert.strictEqual(LAYOUT_PRESETS.single.groups.length, 1);
    assert.throws(() => resolveLayout('nope'), /Unknown layout preset.*two-columns/);
  });

  test('validateLayout accepts a custom layout with sizes', () => {
    const layout = { orientation: 1, groups: [{ size: 0.7 }, { size: 0.3, groups: [{}, {}] }] };
    assert.deepStrictEqual(validateLayout(layout), layout);
  });

  test('orientation, empty groups, size range, depth and leaf cap are checked', () => {
    assert.throws(() => validateLayout({ orientation: 2, groups: [{}] }), /orientation/);
    assert.throws(() => validateLayout({ orientation: 0, groups: [] }), /non-empty/);
    assert.throws(() => validateLayout({ orientation: 0 }), /non-empty/);
    assert.throws(() => validateLayout({ orientation: 0, groups: [{ size: 0 }] }), /size/);
    assert.throws(() => validateLayout({ orientation: 0, groups: [{ size: 1.5 }] }), /size/);
    assert.throws(() => validateLayout({ orientation: 0, groups: [{ groups: [{ groups: [{ groups: [{}] }] }] }] }), /deeper than 3/);
    assert.throws(() => validateLayout({ orientation: 0, groups: Array.from({ length: 10 }, () => ({})) }), /at most 9/);
    assert.throws(() => validateLayout('x'), /Invalid layout/);
    assert.throws(() => validateLayout({ orientation: 0, groups: [1] }), /must be an object/);
  });
});
