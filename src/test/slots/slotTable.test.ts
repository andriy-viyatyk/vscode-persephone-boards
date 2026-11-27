import * as assert from 'assert';
import { SLOTS, findSlotOfBoard, planPlacement, removeCommandOf, slotsOf } from '../../slots/slotTable';

suite('slotTable', () => {
  test('three sidebar and two panel slots with unique ids, view ids and context keys', () => {
    assert.strictEqual(slotsOf('sidebar').length, 3);
    assert.strictEqual(slotsOf('panel').length, 2);
    for (const field of ['id', 'viewId', 'contextKey'] as const) {
      assert.strictEqual(new Set(SLOTS.map((slot) => slot[field])).size, SLOTS.length);
    }
    assert.strictEqual(new Set(SLOTS.map(removeCommandOf)).size, SLOTS.length);
  });

  test('planPlacement: first free slot, already shown, full', () => {
    assert.deepStrictEqual(planPlacement('sidebar', {}, 'a'), { kind: 'free', slot: SLOTS[0] });
    assert.deepStrictEqual(planPlacement('sidebar', { sidebar1: 'x', sidebar3: 'y' }, 'a'), { kind: 'free', slot: SLOTS[1] });
    assert.deepStrictEqual(planPlacement('sidebar', { sidebar1: 'x', sidebar2: 'a' }, 'a'), { kind: 'already', slot: SLOTS[1] });
    const full = planPlacement('sidebar', { sidebar1: 'x', sidebar2: 'y', sidebar3: 'z' }, 'a');
    assert.deepStrictEqual(full, { kind: 'full', slots: slotsOf('sidebar') });
  });

  test('areas do not interfere: a board in a sidebar slot may also take a panel slot', () => {
    assert.strictEqual(planPlacement('panel', { sidebar1: 'a' }, 'a').kind, 'free');
    assert.strictEqual(planPlacement('panel', { sidebar1: 'x', sidebar2: 'y', sidebar3: 'z' }, 'a').kind, 'free');
    assert.strictEqual(planPlacement('panel', { panel1: 'a' }, 'a').kind, 'already');
  });

  test('findSlotOfBoard', () => {
    assert.strictEqual(findSlotOfBoard({ panel2: 'a' }, 'a')?.id, 'panel2');
    assert.strictEqual(findSlotOfBoard({ panel2: 'a' }, 'a', 'sidebar'), undefined);
    assert.strictEqual(findSlotOfBoard({}, 'a'), undefined);
  });
});
