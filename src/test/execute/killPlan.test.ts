import * as assert from 'assert';
import { planKill, systemRootOf, taskkillPath } from '../../execute/killPlan';

suite('kill plan', () => {
  test('win32: taskkill by absolute path with /T /F, never a bare name', () => {
    const plan = planKill(123, 'win32', 'C:\\WINDOWS', 'term');
    assert.deepStrictEqual(plan, { kind: 'taskkill', file: 'C:\\WINDOWS\\System32\\taskkill.exe', args: ['/pid', '123', '/T', '/F'] });
    const fallback = planKill(123, 'win32', undefined, 'kill');
    assert.ok(fallback?.kind === 'taskkill' && fallback.file === 'C:\\Windows\\System32\\taskkill.exe');
    assert.ok(taskkillPath('D:\\Win').startsWith('D:\\Win\\System32'));
  });

  test('POSIX: the process group, SIGTERM then SIGKILL', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      assert.deepStrictEqual(planKill(500, platform, undefined, 'term'), { kind: 'signal', target: -500, signal: 'SIGTERM' });
      assert.deepStrictEqual(planKill(500, platform, undefined, 'kill'), { kind: 'signal', target: -500, signal: 'SIGKILL' });
    }
  });

  test('pids that are not real processes are refused (never kill(-0) or kill(-1))', () => {
    for (const pid of [0, 1, -1, 1.5, Number.NaN]) {
      assert.strictEqual(planKill(pid, 'linux', undefined, 'kill'), undefined);
      assert.strictEqual(planKill(pid, 'win32', undefined, 'kill'), undefined);
    }
  });

  test('systemRootOf', () => {
    assert.strictEqual(systemRootOf({ SystemRoot: 'C:\\W', windir: 'C:\\X' }), 'C:\\W');
    assert.strictEqual(systemRootOf({ windir: 'C:\\X' }), 'C:\\X');
    assert.strictEqual(systemRootOf({}), undefined);
  });
});
