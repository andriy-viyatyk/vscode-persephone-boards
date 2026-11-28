import * as assert from 'assert';
import { getBoardCompatibility } from '../../board/boardCompatibility';

const RULE_1 = 'Object-form board permissions require minBridgeVersion 1.30.0 or newer.';

suite('boardCompatibility', () => {
  test('rule 1: object permissions need a usable minBridgeVersion >= 1.30.0', () => {
    const verdict = (minBridgeVersion: unknown) => getBoardCompatibility({ minBridgeVersion, requiresMinBridgeVersion: true });
    for (const refused of [undefined, 'x', '', 5, '1.29.9', '1.2', '1.2.x', 'v1.29']) {
      assert.deepStrictEqual(verdict(refused), { compatible: false, reason: RULE_1 }, String(refused));
    }
    for (const accepted of ['1.30.0', '1.30', 'v1.30', ' 1.31.0 ', '1.67.0']) {
      assert.deepStrictEqual(verdict(accepted), { compatible: true }, accepted);
    }
  });

  test('rule 2: a requirement above the bridge is refused with the bridge version in the reason', () => {
    const verdict = (minBridgeVersion: unknown) => getBoardCompatibility({ minBridgeVersion, requiresMinBridgeVersion: true });
    assert.deepStrictEqual(verdict('1.67.0'), { compatible: true });
    assert.deepStrictEqual(verdict('1.67.1'), { compatible: false, reason: 'Requires bridge 1.67.1 or newer (current 1.67.0).' });
    assert.deepStrictEqual(verdict('2'), { compatible: false, reason: 'Requires bridge 2 or newer (current 1.67.0).' });
    assert.deepStrictEqual(verdict('v9.0.0'), { compatible: false, reason: 'Requires bridge v9.0.0 or newer (current 1.67.0).' });
  });

  test('rule 1 is checked before rule 2', () => {
    assert.strictEqual((getBoardCompatibility({ minBridgeVersion: '1.29.0', requiresMinBridgeVersion: true }) as { reason: string }).reason, RULE_1);
    assert.strictEqual((getBoardCompatibility({ requiresMinBridgeVersion: true }) as { reason: string }).reason, RULE_1);
  });

  test('without object permissions rule 1 does not apply and a malformed requirement is ignored', () => {
    for (const requiresMinBridgeVersion of [false, undefined]) {
      assert.deepStrictEqual(getBoardCompatibility({ requiresMinBridgeVersion }), { compatible: true });
      assert.deepStrictEqual(getBoardCompatibility({ minBridgeVersion: 'banana', requiresMinBridgeVersion }), { compatible: true });
      assert.deepStrictEqual(getBoardCompatibility({ minBridgeVersion: '1.0.0', requiresMinBridgeVersion }), { compatible: true });
      assert.deepStrictEqual(getBoardCompatibility({ minBridgeVersion: '3.0', requiresMinBridgeVersion }), {
        compatible: false,
        reason: 'Requires bridge 3.0 or newer (current 1.67.0).',
      });
    }
  });
});
