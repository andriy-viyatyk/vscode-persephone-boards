import * as assert from 'assert';
import { describeRun, formatExit, LineLogger, redactCommandLine } from '../../execute/commandLog';

suite('command log', () => {
  test('redactCommandLine hides secret values', () => {
    assert.strictEqual(redactCommandLine(['--token', 'abc', '--name', 'x']), '--token *** --name x');
    assert.strictEqual(redactCommandLine(['--token=abc']), '--token=***');
    assert.strictEqual(redactCommandLine(['password=x', 'user=bob']), 'password=*** user=bob');
    assert.strictEqual(redactCommandLine(['--api-key', 'k', '--apikey=z']), '--api-key *** --apikey=***');
    assert.strictEqual(redactCommandLine(['Bearer abc']), 'Bearer ***');
    assert.strictEqual(redactCommandLine(['Authorization: Bearer abc']), 'Authorization: Bearer ***');
    assert.strictEqual(redactCommandLine(['https://u:p@host/x']), 'https://u:***@host/x');
    assert.strictEqual(redactCommandLine(['https://host/x', '--verbose', 'file']), 'https://host/x --verbose file');
  });

  test('a secret flag followed by another flag does not swallow it', () => {
    assert.strictEqual(redactCommandLine(['--token', '--verbose']), '--token --verbose');
  });

  test('arguments are cut at 200 characters, the line at 1000', () => {
    const cutArg = redactCommandLine(['x'.repeat(300)]);
    assert.strictEqual(cutArg, `${'x'.repeat(200)}...`);
    const line = redactCommandLine(Array.from({ length: 20 }, () => 'y'.repeat(150)));
    assert.strictEqual(line.length, 1003);
    assert.ok(line.endsWith('...'));
  });

  test('the described start line has the board name, a redacted line, env names and input size, never values', () => {
    const text = describeRun({
      boardName: 'My Board',
      id: 'r3',
      kind: 'node',
      program: 'scripts/build.js',
      args: ['--token', 'abc'],
      cwd: 'app',
      envNames: ['SECRET_ENV'],
      inputBytes: 12,
    });
    assert.strictEqual(text, '[My Board] execute #r3 start (node script): scripts/build.js --token *** cwd=app env=SECRET_ENV input=12 B');
    assert.ok(!text.includes('abc'));
    const shell = describeRun({ boardName: 'B', id: 'r1', kind: 'shell', program: 'echo hi', args: [], cwd: '', envNames: [], inputBytes: 0 });
    assert.strictEqual(shell, '[B] execute #r1 start (shell): echo hi cwd=.');
  });

  test('formatExit lists the flags', () => {
    const base = {
      boardName: 'B',
      id: 'r1',
      exitCode: 0,
      signal: null,
      durationMs: 1243.4,
      stdoutBytes: 812,
      stderrBytes: 0,
      timedOut: false,
      cancelled: false,
      stdoutTruncated: false,
      stderrTruncated: false,
    };
    assert.strictEqual(formatExit(base), '[B] execute exit #r1: code=0 signal=- 1243 ms stdout=812 B stderr=0 B');
    assert.strictEqual(
      formatExit({ ...base, exitCode: null, signal: 'SIGTERM', timedOut: true, cancelled: true, stdoutTruncated: true }),
      '[B] execute exit #r1: code=- signal=SIGTERM 1243 ms stdout=812 B stderr=0 B [timed out] [cancelled] [stdout truncated]',
    );
  });

  test('LineLogger splits lines per stream, flushes the tail and stops at the cap with one notice', () => {
    const lines: string[] = [];
    const notices: string[] = [];
    const logger = new LineLogger(
      (stream, line) => lines.push(`${stream}:${line}`),
      (message) => notices.push(message),
      20,
    );
    logger.feed('stdout', 'a\r\nb');
    logger.feed('stderr', 'x\n');
    logger.feed('stdout', 'c\nlast');
    logger.flush();
    assert.deepStrictEqual(lines, ['stdout:a', 'stderr:x', 'stdout:bc', 'stdout:last']);
    logger.feed('stdout', '0123456789\n0123456789\nmore\n');
    logger.feed('stdout', 'again\n');
    assert.deepStrictEqual(notices, ['output log truncated']);
    assert.ok(!lines.includes('stdout:more'));
  });
});
