import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { classifyCommand, isWindowsScript, parseRunRequest } from '../../execute/executeRequest';
import { MAX_ARGS, MAX_COMMAND_LINE_CHARS, MAX_INPUT_BYTES, MAX_TIMEOUT_MS } from '../../execute/executeLimits';

const posix = { platform: 'linux' as const };
const win = { platform: 'win32' as const };
const ok = { id: 'r1', kind: 'program', command: 'git' };

function invalid(params: unknown, options = posix): void {
  assert.throws(
    () => parseRunRequest(params, options),
    (error: unknown) => error instanceof BridgeFailure && error.code === 'invalid-params',
    JSON.stringify(params)?.slice(0, 120),
  );
}

suite('execute request validation', () => {
  test('defaults and a full valid request', () => {
    const request = parseRunRequest(ok, posix);
    assert.deepStrictEqual(request, { id: 'r1', kind: 'program', command: 'git', args: [], shell: false, root: 'workspace', env: {}, timeoutMs: 300_000 });
    const full = parseRunRequest(
      { id: 'a.b-c_9', kind: 'node', script: 'scripts/x.js', args: ['1'], root: 'board', cwd: 'sub', env: { A: 'b' }, input: 'hi', timeoutMs: 1000 },
      posix,
    );
    assert.strictEqual(full.script, 'scripts/x.js');
    assert.strictEqual(full.root, 'board');
    assert.strictEqual(full.cwd, 'sub');
    assert.deepStrictEqual(full.env, { A: 'b' });
    assert.strictEqual(full.input, 'hi');
  });

  test('id, kind, command / script', () => {
    invalid(undefined);
    invalid([]);
    invalid({ ...ok, id: '' });
    invalid({ ...ok, id: 'a b' });
    invalid({ ...ok, id: 'x'.repeat(65) });
    invalid({ ...ok, id: 5 });
    invalid({ ...ok, kind: 'other' });
    invalid({ id: 'r', kind: 'program' });
    invalid({ id: 'r', kind: 'program', command: 'git', script: 'x.js' });
    invalid({ id: 'r', kind: 'node', command: 'git' });
    invalid({ id: 'r', kind: 'program', script: 'x.js' });
    invalid({ id: 'r', kind: 'program', command: '' });
    invalid({ id: 'r', kind: 'node', script: '' });
  });

  test('args', () => {
    invalid({ ...ok, args: 'x' });
    invalid({ ...ok, args: [1] });
    invalid({ ...ok, args: ['a\u0000b'] });
    invalid({ ...ok, args: new Array(MAX_ARGS + 1).fill('a') });
    invalid({ ...ok, args: ['x'.repeat(9000)] });
    assert.deepStrictEqual(parseRunRequest({ ...ok, args: ['a b', 'c&d'] }, posix).args, ['a b', 'c&d']);
  });

  test('shell: one command line, no args, run only', () => {
    invalid({ ...ok, shell: 'yes' });
    invalid({ ...ok, shell: true, args: ['a'] });
    invalid({ id: 'r', kind: 'node', script: 'x.js', shell: true });
    assert.strictEqual(parseRunRequest({ ...ok, command: 'echo a & echo b', shell: true, args: [] }, posix).shell, true);
    // A shell line is not a path: a colon or a backslash is fine there.
    assert.strictEqual(parseRunRequest({ ...ok, command: 'dir C:\\x', shell: true }, win).command, 'dir C:\\x');
  });

  test('timeoutMs, root, cwd, input, env', () => {
    for (const timeoutMs of [0, -1, 1.5, MAX_TIMEOUT_MS + 1, '5', null]) {
      invalid({ ...ok, timeoutMs });
    }
    assert.strictEqual(parseRunRequest({ ...ok, timeoutMs: MAX_TIMEOUT_MS }, posix).timeoutMs, MAX_TIMEOUT_MS);
    invalid({ ...ok, root: 'full' });
    invalid({ ...ok, cwd: 5 });
    invalid({ ...ok, input: 5 });
    invalid({ ...ok, input: 'a'.repeat(MAX_INPUT_BYTES + 1) });
    invalid({ ...ok, input: '\u00e9'.repeat(MAX_INPUT_BYTES / 2 + 1) });
    invalid({ ...ok, input: 'a\uD800b' });
    invalid({ ...ok, input: '\uDC00' });
    assert.strictEqual(parseRunRequest({ ...ok, input: 'a\uD83D\uDE00' }, posix).input, 'a\uD83D\uDE00');
    invalid({ ...ok, env: { ELECTRON_RUN_AS_NODE: '0' } });
    invalid({ ...ok, env: 'x' });
  });

  test('command line length cap', () => {
    invalid({ ...ok, args: ['x'.repeat(8000), 'x'.repeat(8000), 'x'.repeat(8000), 'x'.repeat(8000)] });
    assert.ok(MAX_COMMAND_LINE_CHARS < 32_767);
  });

  test('classifyCommand', () => {
    assert.strictEqual(classifyCommand('git', posix), 'bare');
    assert.strictEqual(classifyCommand('/usr/bin/git', posix), 'absolute');
    assert.strictEqual(classifyCommand('C:/Program Files/x/y.exe', win), 'absolute');
    assert.strictEqual(classifyCommand('//server/share/x.exe', win), 'absolute');
    assert.strictEqual(classifyCommand('scripts/build.sh', posix), 'relative');
    assert.strictEqual(classifyCommand('./build.sh', posix), 'relative');
    assert.throws(() => classifyCommand('a\\b', posix), BridgeFailure);
    assert.throws(() => classifyCommand('C:\\x\\y.exe', win), BridgeFailure);
    assert.throws(() => classifyCommand('a:b', posix), BridgeFailure);
    assert.throws(() => classifyCommand('C:/x', posix), BridgeFailure);
    assert.throws(() => classifyCommand('', posix), BridgeFailure);
    assert.throws(() => classifyCommand('a\nb', posix), BridgeFailure);
    assert.throws(() => classifyCommand(5, posix), BridgeFailure);
  });

  test('isWindowsScript', () => {
    assert.ok(isWindowsScript('npm.cmd'));
    assert.ok(isWindowsScript('BUILD.BAT'));
    assert.ok(isWindowsScript('x.cmd '));
    assert.ok(!isWindowsScript('git.exe'));
    assert.ok(!isWindowsScript('npm'));
    assert.ok(!isWindowsScript('cmd'));
  });
});
