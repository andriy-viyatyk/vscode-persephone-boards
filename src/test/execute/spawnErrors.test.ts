import * as assert from 'assert';
import { mapSpawnError } from '../../execute/spawnErrors';

const err = (code?: string) => Object.assign(new Error(`spawn C:\\secret\\place\\tool.exe ${code}`), code ? { code } : {});

suite('spawn error mapping', () => {
  const linux = { platform: 'linux' as const, shell: false, bare: true };
  const win = { platform: 'win32' as const, shell: false, bare: true };

  test('each errno row', () => {
    const rows: [string | undefined, string][] = [
      ['ENOENT', 'not-found'],
      ['EACCES', 'io-error'],
      ['EPERM', 'io-error'],
      ['EINVAL', 'invalid-params'],
      ['E2BIG', 'invalid-params'],
      ['ENAMETOOLONG', 'invalid-params'],
      ['EMFILE', 'limit-exceeded'],
      ['EAGAIN', 'limit-exceeded'],
      ['EWHATEVER', 'io-error'],
      [undefined, 'io-error'],
    ];
    for (const [code, expected] of rows) {
      assert.strictEqual(mapSpawnError(err(code), linux).code, expected, String(code));
    }
  });

  test('messages never contain the absolute path of the program', () => {
    for (const code of ['ENOENT', 'EACCES', 'EINVAL', 'E2BIG', 'EMFILE', 'X']) {
      const message = mapSpawnError(err(code), win).message;
      assert.ok(!message.includes('secret') && !message.includes('C:\\'), message);
    }
  });

  test('the Windows hint appears for a bare name only', () => {
    assert.match(mapSpawnError(err('ENOENT'), win).message, /shell: true/);
    assert.doesNotMatch(mapSpawnError(err('ENOENT'), linux).message, /shell: true/);
    assert.doesNotMatch(mapSpawnError(err('ENOENT'), { ...win, bare: false }).message, /shell: true/);
    assert.match(mapSpawnError(err('ENOENT'), { ...win, shell: true }).message, /shell/);
  });
});
