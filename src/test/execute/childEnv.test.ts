import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { buildChildEnv, validateEnvOverrides } from '../../execute/childEnv';

const linux = { platform: 'linux' as const };
const win = { platform: 'win32' as const };

suite('child environment', () => {
  const base = { PATH: '/bin', HOME: '/h', VSCODE_PID: '1', VSCODE_IPC_HOOK: 'x', ELECTRON_RUN_AS_NODE: '1', electron_x: 'y', Keep: 'k', Gone: undefined };

  test('VSCODE_* and ELECTRON_* are dropped, the rest is kept', () => {
    const env = buildChildEnv(base, {}, { kind: 'program', ...linux });
    assert.deepStrictEqual(env, { PATH: '/bin', HOME: '/h', electron_x: 'y', Keep: 'k' });
    // case-insensitive on Windows only
    assert.ok(!('electron_x' in buildChildEnv(base, {}, { kind: 'program', ...win })));
  });

  test('a program never gets ELECTRON_RUN_AS_NODE; a node run always gets 1, whatever the base had', () => {
    assert.ok(!('ELECTRON_RUN_AS_NODE' in buildChildEnv(base, {}, { kind: 'program', ...linux })));
    assert.strictEqual(buildChildEnv({}, {}, { kind: 'node', ...linux }).ELECTRON_RUN_AS_NODE, '1');
    assert.strictEqual(buildChildEnv({ ELECTRON_RUN_AS_NODE: '0' }, {}, { kind: 'node', ...linux }).ELECTRON_RUN_AS_NODE, '1');
    // even an override that slipped past validation cannot win
    assert.strictEqual(buildChildEnv({}, { ELECTRON_RUN_AS_NODE: '0' }, { kind: 'node', ...linux }).ELECTRON_RUN_AS_NODE, '1');
  });

  test('overrides are applied; Windows names are case-insensitive', () => {
    assert.strictEqual(buildChildEnv({ PATH: '/a' }, { PATH: '/b' }, { kind: 'program', ...linux }).PATH, '/b');
    const merged = buildChildEnv({ Path: 'C:\\a', SystemRoot: 'C:\\Windows' }, { path: 'C:\\b' }, { kind: 'program', ...win });
    assert.deepStrictEqual(merged, { SystemRoot: 'C:\\Windows', path: 'C:\\b' });
    const posix = buildChildEnv({ Path: '1' }, { path: '2' }, { kind: 'program', ...linux });
    assert.deepStrictEqual(posix, { Path: '1', path: '2' });
  });

  test('override validation', () => {
    assert.deepStrictEqual(validateEnvOverrides(undefined, linux), {});
    assert.deepStrictEqual(validateEnvOverrides({ A_1: 'x', b: '' }, linux), { A_1: 'x', b: '' });
    const bad: unknown[] = [
      'x',
      [],
      null,
      { '1a': 'x' },
      { 'a-b': 'x' },
      { '': 'x' },
      { A: 1 },
      { A: 'a\u0000b' },
      { A: 'x'.repeat(8193) },
      { ELECTRON_RUN_AS_NODE: '0' },
      { VSCODE_X: '1' },
      { NODE_OPTIONS: '--x' },
      Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`V${i}`, 'x'])),
    ];
    for (const value of bad) {
      assert.throws(
        () => validateEnvOverrides(value, linux),
        (e: unknown) => e instanceof BridgeFailure && e.code === 'invalid-params',
        JSON.stringify(value)?.slice(0, 60),
      );
    }
    // Windows: the blocked names are case-insensitive
    assert.throws(() => validateEnvOverrides({ node_options: '--x' }, win), BridgeFailure);
    assert.throws(() => validateEnvOverrides({ vscode_x: '1' }, win), BridgeFailure);
    assert.deepStrictEqual(validateEnvOverrides({ vscode_x: '1' }, linux), { vscode_x: '1' });
  });
});
