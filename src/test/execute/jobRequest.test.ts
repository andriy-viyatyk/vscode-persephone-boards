import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { COMMAND_REQUIRED_MESSAGE, parseJobRequest } from '../../execute/jobRequest';

const ok = (extra: Record<string, unknown> = {}) => parseJobRequest({ jobId: 'b_1_1', command: 'echo hi', ...extra });
const message = (params: unknown): string => {
  try {
    parseJobRequest(params);
  } catch (error) {
    assert.ok(error instanceof BridgeFailure);
    return error.message;
  }
  return assert.fail('expected a failure');
};

suite('parseJobRequest', () => {
  test('defaults: shell true, no cwd, no env, not node', () => {
    assert.deepStrictEqual(ok(), { jobId: 'b_1_1', command: 'echo hi', args: [], node: false, cwd: undefined, env: {}, shell: true, name: undefined });
  });

  test('shell accepts a boolean or a string; options are carried', () => {
    assert.strictEqual(ok({ opts: { shell: false } }).shell, false);
    assert.strictEqual(ok({ opts: { shell: 'C:\\x\\bash.exe' } }).shell, 'C:\\x\\bash.exe');
    const request = ok({ opts: { cwd: 'sub', name: 'dev', env: { A: '1' } } });
    assert.deepStrictEqual([request.cwd, request.name, request.env], ['sub', 'dev', { A: '1' }]);
  });

  test('node jobs carry args', () => {
    const request = ok({ node: true, command: 'scripts/a.js', args: ['x', 'y'] });
    assert.deepStrictEqual([request.node, request.args], [true, ['x', 'y']]);
  });

  test('a non-string or empty command is the documented error, not a silent drop', () => {
    for (const command of [undefined, 5, '', {}]) {
      assert.strictEqual(message({ jobId: 'a', command }), COMMAND_REQUIRED_MESSAGE);
    }
  });

  test('job ids are restricted', () => {
    for (const jobId of [undefined, '', 'a b', 'a/b', 'x'.repeat(65), 7]) {
      assert.match(message({ jobId, command: 'x' }), /jobId/);
    }
  });

  test('rejected shapes', () => {
    assert.match(message(null), /payload must be an object/);
    assert.match(message({ jobId: 'a', command: 'x', args: 'no' }), /args/);
    assert.match(message({ jobId: 'a', command: 'x', args: [1] }), /args/);
    assert.match(message({ jobId: 'a', command: 'x', opts: 5 }), /options must be an object/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { cwd: 1 } }), /cwd/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { name: 1 } }), /name/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { shell: 1 } }), /shell/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { env: [] } }), /env must be an object/);
  });

  test('env names without "=" or NUL, string values without NUL; reserved names are NOT refused (the source has none)', () => {
    assert.match(message({ jobId: 'a', command: 'x', opts: { env: { 'A=B': '1' } } }), /invalid variable name/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { env: { 'A\u0000': '1' } } }), /invalid variable name/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { env: { A: 1 } } }), /must be a string/);
    assert.match(message({ jobId: 'a', command: 'x', opts: { env: { A: 'a\u0000b' } } }), /without NUL/);
    assert.deepStrictEqual(ok({ opts: { env: { NODE_OPTIONS: '--x', VSCODE_X: '1' } } }).env, { NODE_OPTIONS: '--x', VSCODE_X: '1' });
  });
});
