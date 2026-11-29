// Validation parity of the ported board-chrome contract (US-059): every normalisation rule and warning text of Persephone's
// `board-chrome-protocol.ts`, table-driven; plus a drift test that compares the copies with Persephone's files when the PERSEPHONE_SRC
// environment variable points at Persephone's `src` folder (skipped otherwise: this repo never hardcodes a sibling path).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BOARD_STATUS_BAR_ITEM_LIMIT,
  BOARD_TOOLBAR_CONTROL_LIMIT,
  mergePatch,
  mergeStatusBarPatch,
  normalizeBoardIcon,
  normalizeBoardStatusBarPatches,
  normalizeBoardStatusBarSet,
  normalizeToolbarControl,
  normalizeToolbarControlPatches,
  normalizeToolbarControlSet,
} from '../../../webview/persephone/chrome/boardChromeProtocol';
import type { BoardStatusBarItem, BoardToolbarControlDescriptor } from '../../../webview/persephone/chrome/uiCatalog';

function collect(): { warnings: string[]; warn: (message: string) => void } {
  const warnings: string[] = [];
  return { warnings, warn: (message) => void warnings.push(message) };
}

interface ControlCase {
  name: string;
  input: unknown;
  /** The normalised descriptor, or `undefined` when the control is dropped. */
  output: unknown;
  warnings: string[];
}

const CONTROL_CASES: ControlCase[] = [
  { name: 'a bare button', input: { id: 'go', type: 'button' }, output: { id: 'go', type: 'button', label: undefined, title: undefined, disabled: undefined }, warnings: [] },
  { name: 'a non-object', input: 'x', output: undefined, warnings: ['Ignored an invalid board toolbar control descriptor.'] },
  { name: 'an unsafe id', input: { id: '-bad', type: 'button' }, output: undefined, warnings: ['Ignored an invalid board toolbar control descriptor.'] },
  { name: 'an unknown type', input: { id: 'a', type: 'slider' }, output: undefined, warnings: ['Ignored an invalid board toolbar control descriptor.'] },
  { name: 'a non-string label', input: { id: 'a', type: 'button', label: 3 }, output: undefined, warnings: ['Ignored invalid fields on board toolbar control "a".'] },
  { name: 'a bad icon', input: { id: 'a', type: 'button', icon: { name: 'x', svg: '<svg/>' } }, output: undefined, warnings: ['Ignored invalid icon on board toolbar control "a".'] },
  { name: 'a button with an unknown placement', input: { id: 'a', type: 'button', placement: 'left' }, output: undefined, warnings: ['Ignored board toolbar button "a" with an unknown placement; use "toolbar" or "start".'] },
  { name: 'a start button', input: { id: 'a', type: 'button', placement: 'start' }, output: { id: 'a', type: 'button', label: undefined, title: undefined, disabled: undefined, placement: 'start' }, warnings: [] },
  { name: 'a toggle without a boolean value', input: { id: 't', type: 'toggle', value: 'yes' }, output: undefined, warnings: ['Ignored board toolbar toggle "t" without a boolean value.'] },
  { name: 'a menu without items', input: { id: 'm', type: 'menu' }, output: undefined, warnings: ['Ignored board toolbar menu "m" without an items array.'] },
  { name: 'a menu with an unknown placement', input: { id: 'm', type: 'menu', items: [], placement: 'x' }, output: undefined, warnings: ['Ignored board toolbar menu "m" with an unknown placement; use "toolbar", "board-menu", or "start".'] },
  {
    name: 'a menu whose bad and duplicate items are dropped',
    input: { id: 'm', type: 'menu', items: [{ id: 'a', label: 'A' }, { id: 'a', label: 'again' }, { id: 'b' }, { id: 'c', label: 'C', disabled: true }] },
    output: { id: 'm', type: 'menu', label: undefined, title: undefined, disabled: undefined, items: [{ id: 'a', label: 'A' }, { id: 'c', label: 'C', disabled: true }] },
    warnings: ['Ignored an invalid or duplicate board toolbar menu item.', 'Ignored an invalid or duplicate board toolbar menu item.'],
  },
  { name: 'a select without options', input: { id: 's', type: 'select', value: 'a' }, output: undefined, warnings: ['Ignored board toolbar select "s" without options and a string value.'] },
  {
    name: 'a select drops options without a label',
    input: { id: 's', type: 'select', value: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b' }] },
    output: { id: 's', type: 'select', label: undefined, title: undefined, disabled: undefined, options: [{ value: 'a', label: 'A' }], value: 'a' },
    warnings: ['Ignored board toolbar select options without a label on "s".'],
  },
  { name: 'a segmented control without a string value', input: { id: 'g', type: 'segmented', options: [] }, output: undefined, warnings: ['Ignored board toolbar segmented control "g" without options and a string value.'] },
  {
    name: 'a segmented control drops options without a label or icon',
    input: { id: 'g', type: 'segmented', value: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b' }, { value: 'c', icon: { name: 'copy' } }] },
    output: { id: 'g', type: 'segmented', label: undefined, title: undefined, disabled: undefined, options: [{ value: 'a', label: 'A' }, { value: 'c', icon: { name: 'copy' } }], value: 'a' },
    warnings: ['Ignored segmented options without a label or icon on "g".'],
  },
  { name: 'a breadcrumb without a rootLabel', input: { id: 'b', type: 'breadcrumb', value: '' }, output: undefined, warnings: ['Ignored invalid board toolbar breadcrumb "b".'] },
  { name: 'a breadcrumb with empty separators', input: { id: 'b', type: 'breadcrumb', rootLabel: 'r', value: '', separators: '' }, output: undefined, warnings: ['Ignored invalid board toolbar breadcrumb "b".'] },
  { name: 'an input without a value', input: { id: 'i', type: 'input' }, output: undefined, warnings: ['Ignored board toolbar input "i" without a string value.'] },
  { name: 'an input with a numeric placeholder', input: { id: 'i', type: 'input', value: '', placeholder: 1 }, output: undefined, warnings: ['Ignored invalid placeholder on board toolbar input "i".'] },
];

suite('board chrome protocol (ported from Persephone)', () => {
  test('the limits are 8 and 8', () => {
    assert.strictEqual(BOARD_TOOLBAR_CONTROL_LIMIT, 8);
    assert.strictEqual(BOARD_STATUS_BAR_ITEM_LIMIT, 8);
  });

  for (const testCase of CONTROL_CASES) {
    test(`control: ${testCase.name}`, () => {
      const { warnings, warn } = collect();
      assert.deepStrictEqual(normalizeToolbarControl(testCase.input, warn), testCase.output);
      assert.deepStrictEqual(warnings, testCase.warnings);
    });
  }

  suite('icons', () => {
    const cases: [string, unknown, unknown][] = [
      ['a name', { name: 'copy' }, { name: 'copy' }],
      ['an svg with preserveColors', { svg: '<svg/>', preserveColors: true }, { svg: '<svg/>', preserveColors: true }],
      ['a file', { file: 'a.svg' }, { file: 'a.svg' }],
      ['two sources', { name: 'a', file: 'b' }, undefined],
      ['an empty name', { name: '' }, undefined],
      ['a non-boolean preserveColors', { name: 'a', preserveColors: 'y' }, undefined],
      ['an unknown key', { glyph: 'a' }, undefined],
      ['an array', [], undefined],
    ];
    for (const [name, input, output] of cases) {
      test(name, () => assert.deepStrictEqual(normalizeBoardIcon(input), output));
    }
  });

  suite('control sets', () => {
    test('a non-array warns and is empty', () => {
      const { warnings, warn } = collect();
      assert.deepStrictEqual(normalizeToolbarControlSet('x', warn), []);
      assert.deepStrictEqual(warnings, ['Ignored a non-array board toolbar control catalog.']);
    });

    test('duplicates are ignored with a warning', () => {
      const { warnings, warn } = collect();
      const controls = normalizeToolbarControlSet([{ id: 'a', type: 'button' }, { id: 'a', type: 'button' }], warn);
      assert.strictEqual(controls.length, 1);
      assert.deepStrictEqual(warnings, ['Ignored duplicate board toolbar control "a".']);
    });

    test('only 8 controls are kept; the rest warn', () => {
      const { warnings, warn } = collect();
      const ids = Array.from({ length: 10 }, (_, index) => `c${index}`);
      const controls = normalizeToolbarControlSet(ids.map((id) => ({ id, type: 'button' })), warn);
      assert.deepStrictEqual(controls.map((control) => control.id), ids.slice(0, 8));
      assert.deepStrictEqual(warnings, [
        'Ignored board toolbar control "c8" because only 8 controls can be rendered.',
        'Ignored board toolbar control "c9" because only 8 controls can be rendered.',
      ]);
    });
  });

  suite('toolbar patches', () => {
    test('a non-array warns', () => {
      const { warnings, warn } = collect();
      assert.deepStrictEqual(normalizeToolbarControlPatches(1, warn), []);
      assert.deepStrictEqual(warnings, ['Ignored a non-array board toolbar update.']);
    });

    test('an entry without a safe id, an invalid type, a placement and bad fields', () => {
      const { warnings, warn } = collect();
      const patches = normalizeToolbarControlPatches(
        [{ id: '!', label: 'x' }, { id: 'a', type: 'nope' }, { id: 'b', placement: 'start', label: 'L' }, { id: 'c', label: 4, separators: '' }, { id: 'd', icon: { name: '' } }],
        warn,
      );
      assert.deepStrictEqual(patches, [{ id: 'b', label: 'L' }, { id: 'c' }, { id: 'd' }]);
      assert.deepStrictEqual(warnings, [
        'Ignored an invalid board toolbar update entry.',
        'Ignored invalid type in board toolbar update for "a".',
        'Ignored placement in board toolbar update for "b".',
        'Ignored invalid label in board toolbar update for "c".',
        'Ignored invalid separators in board toolbar update for "c".',
        'Ignored invalid icon in board toolbar update for "d".',
      ]);
    });

    test('values: only a boolean or a string; items and options are normalised', () => {
      const { warn } = collect();
      const patches = normalizeToolbarControlPatches([{ id: 'a', value: 5 }, { id: 'b', value: true, items: [{ id: 'x', label: 'X' }], options: [{ value: 'v', label: 'V' }] }], warn);
      assert.deepStrictEqual(patches, [{ id: 'a' }, { id: 'b', value: true, items: [{ id: 'x', label: 'X' }], options: [{ value: 'v', label: 'V' }] }]);
    });
  });

  suite('merge', () => {
    const toggle: BoardToolbarControlDescriptor = { id: 't', type: 'toggle', value: false };
    const input: BoardToolbarControlDescriptor = { id: 'i', type: 'input', value: 'a' };

    test('a type change is refused', () => {
      const { warnings, warn } = collect();
      assert.strictEqual(mergePatch(toggle, { id: 't', type: 'button' }, warn), undefined);
      assert.deepStrictEqual(warnings, ['Ignored type change for board toolbar control "t".']);
    });

    test('fields the type does not have are dropped with one warning', () => {
      const { warnings, warn } = collect();
      const merged = mergePatch(toggle, { id: 't', items: [], placeholder: 'x', value: true }, warn);
      assert.deepStrictEqual(merged, { id: 't', type: 'toggle', label: undefined, title: undefined, disabled: undefined, value: true });
      assert.deepStrictEqual(warnings, ['Ignored type-incompatible fields in board toolbar update for "t".']);
    });

    test('the merged descriptor is validated again', () => {
      const { warnings, warn } = collect();
      assert.strictEqual(mergePatch(input, { id: 'i', placeholder: 3 as unknown as string }, warn), undefined);
      assert.deepStrictEqual(warnings, ['Ignored invalid placeholder on board toolbar input "i".']);
    });

    test('an input value patch replaces the value', () => {
      const { warn } = collect();
      assert.strictEqual((mergePatch(input, { id: 'i', value: 'b' }, warn) as { value: string }).value, 'b');
    });
  });

  suite('status bar', () => {
    test('a non-array set warns', () => {
      const { warnings, warn } = collect();
      assert.deepStrictEqual(normalizeBoardStatusBarSet(null, warn), []);
      assert.deepStrictEqual(warnings, ['Ignored invalid board status-bar item set.']);
    });

    test('over the cap warns once and keeps 8; duplicates are ignored', () => {
      const { warnings, warn } = collect();
      const items = Array.from({ length: 10 }, (_, index) => ({ id: `i${index}`, type: 'text', text: 'x' }));
      assert.strictEqual(normalizeBoardStatusBarSet(items, warn).length, 8);
      assert.deepStrictEqual(warnings, ['Board status-bar item set exceeds the 8-item limit.']);
      const duplicate = collect();
      assert.strictEqual(normalizeBoardStatusBarSet([{ id: 'a', type: 'text', text: '' }, { id: 'a', type: 'text', text: '' }], duplicate.warn).length, 1);
      assert.deepStrictEqual(duplicate.warnings, ['Ignored duplicate board status-bar item "a".']);
    });

    const itemCases: [string, unknown, unknown, string[]][] = [
      ['an invalid descriptor', { id: 'a', type: 'text' }, undefined, ['Ignored an invalid board status-bar item descriptor.']],
      ['unknown fields', { id: 'a', type: 'text', text: 'x', colour: 1 }, undefined, ['Ignored unknown fields on board status-bar item "a".']],
      ['a bad tone', { id: 'a', type: 'text', text: 'x', tone: 'loud' }, undefined, ['Ignored invalid fields on board status-bar item "a".']],
      ['align other than end', { id: 'a', type: 'text', text: 'x', align: 'start' }, undefined, ['Ignored invalid fields on board status-bar item "a".']],
      ['a button-only field on a text item', { id: 'a', type: 'text', text: 'x', disabled: true }, undefined, ['Ignored unknown fields on board status-bar item "a".']],
      ['a chip', { id: 'a', type: 'text', text: 'x', variant: 'chip', tone: 'muted', align: 'end', hidden: false }, { id: 'a', text: 'x', tone: 'muted', align: 'end', hidden: false, type: 'text', variant: 'chip' }, []],
      ['a button with an icon', { id: 'b', type: 'button', text: 'Go', disabled: true, icon: { name: 'run' } }, { id: 'b', text: 'Go', type: 'button', disabled: true, icon: { name: 'run' } }, []],
      ['a button with a bad icon', { id: 'b', type: 'button', text: 'Go', icon: { name: '' } }, undefined, ['Ignored invalid icon on board status-bar item "b".']],
    ];
    for (const [name, input, output, expected] of itemCases) {
      test(`item: ${name}`, () => {
        const { warnings, warn } = collect();
        assert.deepStrictEqual(normalizeBoardStatusBarSet([input], warn), output === undefined ? [] : [output]);
        assert.deepStrictEqual(warnings, expected);
      });
    }

    test('patches: shape, unknown fields, malformed values, and the inferred type', () => {
      const { warnings, warn } = collect();
      const patches = normalizeBoardStatusBarPatches(
        [{ id: 'a', text: 'ok' }, { id: '!', text: 'x' }, { id: 'b', colour: 1 }, { id: 'c', tone: 'loud' }, { id: 'd', icon: { name: '' } }, { id: 'e', disabled: true }],
        warn,
      );
      assert.deepStrictEqual(patches, [{ id: 'a', text: 'ok' }, { id: 'e', disabled: true }]);
      assert.deepStrictEqual(warnings, [
        'Ignored invalid board status-bar patch.',
        'Ignored unknown fields in board status-bar patch for "b".',
        'Ignored malformed board status-bar patch for "c".',
        'Ignored invalid icon on board status-bar item "d".',
      ]);
    });

    test('merge: a type change is refused, a patch is re-validated', () => {
      const { warnings, warn } = collect();
      const item: BoardStatusBarItem = { id: 'a', type: 'text', text: 'x' };
      assert.strictEqual(mergeStatusBarPatch(item, { id: 'a', type: 'button' }, warn), undefined);
      assert.deepStrictEqual(mergeStatusBarPatch(item, { id: 'a', text: 'y', tone: 'error' }, warn), { id: 'a', text: 'y', tone: 'error', type: 'text' });
      assert.deepStrictEqual(warnings, ['Ignored type change for board status-bar item "a".']);
    });
  });

  suite('drift against Persephone (PERSEPHONE_SRC)', () => {
    const source = process.env.PERSEPHONE_SRC;
    const here = path.resolve(__dirname, '../../../../src/webview/persephone/chrome');

    /** Drops the provenance header and the (differing) import block, keeps the rest byte for byte. */
    const body = (text: string): string => text.replace(/\r\n/g, '\n').replace(/^(?:\/\/.*\n)+/, '').replace(/^import type \{[\s\S]*?\} from "[^"]+";\n/m, '').trim();

    const pairs: [string, string][] = [
      ['uiCatalog.ts', 'ipc/board-bridge/ui-catalog.ts'],
      ['boardChromeProtocol.ts', 'renderer/editors/board/chrome/board-chrome-protocol.ts'],
    ];
    for (const [copy, original] of pairs) {
      test(`${copy} equals Persephone's ${path.basename(original)}`, function () {
        if (!source) {
          this.skip();
        }
        const persephone = fs.readFileSync(path.join(source, original), 'utf8');
        assert.strictEqual(body(fs.readFileSync(path.join(here, copy), 'utf8')), body(persephone));
      });
    }
  });
});
