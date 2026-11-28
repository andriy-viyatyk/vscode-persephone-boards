import * as assert from 'assert';
import { planKill, systemRootOf, taskkillPath, validSignal } from '../../execute/killPlan';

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

suite('kill plan: custom signal (persephone.execute kill)', () => {
  test('POSIX: one signal to the group, default SIGTERM', () => {
    assert.deepStrictEqual(planKill(500, 'linux', undefined, 'custom', 'SIGINT'), { kind: 'signal', target: -500, signal: 'SIGINT' });
    assert.deepStrictEqual(planKill(500, 'darwin', undefined, 'custom'), { kind: 'signal', target: -500, signal: 'SIGTERM' });
  });

  test('Windows ignores the signal', () => {
    const plan = planKill(123, 'win32', 'C:\\WINDOWS', 'custom', 'SIGINT');
    assert.deepStrictEqual(plan, { kind: 'taskkill', file: 'C:\\WINDOWS\\System32\\taskkill.exe', args: ['/pid', '123', '/T', '/F'] });
  });

  test('pid <= 1 is still refused', () => {
    assert.strictEqual(planKill(1, 'linux', undefined, 'custom', 'SIGINT'), undefined);
  });

  test('validSignal accepts only names the OS knows', () => {
    assert.strictEqual(validSignal('SIGINT'), 'SIGINT');
    assert.strictEqual(validSignal('SIGTERM'), 'SIGTERM');
    for (const bad of ['sigint', 'SIGNOPE', '', undefined, 5, null, '__proto__', 'toString']) {
      assert.strictEqual(validSignal(bad), undefined, String(bad));
    }
  });
});
