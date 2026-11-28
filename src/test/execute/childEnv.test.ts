import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { buildChildEnv, buildJobEnv, validateEnvOverrides } from '../../execute/childEnv';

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

suite('job environment (persephone.execute)', () => {
  const base = { PATH: '/bin', VSCODE_PID: '1', ELECTRON_RUN_AS_NODE: '1', PERSEPHONE_BOARD_DATA: 'inherited', Keep: 'k', Gone: undefined };

  test('inherited VSCODE_* / ELECTRON_* are stripped, the rest is kept', () => {
    const env = buildJobEnv(base, {}, { kind: 'program', platform: 'linux' });
    assert.deepStrictEqual(env, { PATH: '/bin', Keep: 'k' });
  });

  test('explicit board values are kept verbatim, NODE_OPTIONS and VSCODE_* included', () => {
    const env = buildJobEnv(base, { NODE_OPTIONS: '--max-old-space-size=64', VSCODE_X: '1', Keep: 'own' }, { kind: 'program', platform: 'linux' });
    assert.strictEqual(env.NODE_OPTIONS, '--max-old-space-size=64');
    assert.strictEqual(env.VSCODE_X, '1');
    assert.strictEqual(env.Keep, 'own');
  });

  test('node jobs get ELECTRON_RUN_AS_NODE and NODE_NO_WARNINGS after the caller env', () => {
    const env = buildJobEnv(base, { ELECTRON_RUN_AS_NODE: '0', NODE_NO_WARNINGS: '0' }, { kind: 'node', platform: 'linux' });
    assert.strictEqual(env.ELECTRON_RUN_AS_NODE, '1');
    assert.strictEqual(env.NODE_NO_WARNINGS, '1');
    const program = buildJobEnv(base, {}, { kind: 'program', platform: 'linux' });
    assert.strictEqual(program.ELECTRON_RUN_AS_NODE, undefined);
    assert.strictEqual(program.NODE_NO_WARNINGS, undefined);
  });

  test('PERSEPHONE_BOARD_DATA wins over an inherited and a caller value; without a path it is removed', () => {
    const env = buildJobEnv(base, { PERSEPHONE_BOARD_DATA: 'caller' }, { kind: 'program', platform: 'linux', boardDataPath: '/data/x' });
    assert.strictEqual(env.PERSEPHONE_BOARD_DATA, '/data/x');
    const none = buildJobEnv(base, { PERSEPHONE_BOARD_DATA: 'caller' }, { kind: 'program', platform: 'linux' });
    assert.strictEqual(none.PERSEPHONE_BOARD_DATA, undefined);
  });

  test('Windows folds the case of names: a caller Path replaces the inherited PATH, persephone_board_data is overridden', () => {
    const env = buildJobEnv({ PATH: 'C:/a', vscode_x: '1' }, { Path: 'C:/b', persephone_board_data: 'caller' }, { kind: 'program', platform: 'win32', boardDataPath: 'D:/d' });
    assert.deepStrictEqual(env, { Path: 'C:/b', PERSEPHONE_BOARD_DATA: 'D:/d' });
  });
});
