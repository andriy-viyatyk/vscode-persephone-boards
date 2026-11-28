import * as assert from 'assert';
import { selectWindow, type LiveWindow } from '../../../mcp/bridge/windowSelection';

const win = (pid: number, folders: string[], mtimeMs = pid): LiveWindow => ({ port: 1000 + pid, token: `t${pid}`, pid, workspaceFolders: folders, mtimeMs });

const posix = { platform: 'linux' as NodeJS.Platform };
const windows32 = { platform: 'win32' as NodeJS.Platform };

suite('windowSelection', () => {
  test('cwd inside a folder, and equal to a folder', async () => {
    const windows = [win(1, ['/work/a']), win(2, ['/work/b'])];
    const inside = await selectWindow({ windows, cwd: '/work/b/src/deep', ...posix });
    assert.ok(inside.ok && inside.window.pid === 2 && inside.reason === 'selected by cwd');
    const equal = await selectWindow({ windows, cwd: '/work/a', ...posix });
    assert.ok(equal.ok && equal.window.pid === 1);
  });

  test('a folder with a shared name prefix does not match', async () => {
    const windows = [win(1, ['C:\\proj']), win(2, ['C:\\other'])];
    const result = await selectWindow({ windows, cwd: 'C:\\proj2', ...windows32 });
    assert.ok(!result.ok, 'two windows and no match is an error');
  });

  test('case-insensitive on win32 only', async () => {
    const windows = [win(1, ['C:\\Proj']), win(2, ['C:\\Other'])];
    const onWindows = await selectWindow({ windows, cwd: 'c:\\proj\\src', ...windows32 });
    assert.ok(onWindows.ok && onWindows.window.pid === 1);
    const onLinux = await selectWindow({ windows: [win(1, ['/Proj']), win(2, ['/Other'])], cwd: '/proj/src', ...posix });
    assert.ok(!onLinux.ok);
  });

  test('the deepest folder wins; a tie goes to the newest file and warns', async () => {
    const deep = await selectWindow({ windows: [win(1, ['/work']), win(2, ['/work/app'])], cwd: '/work/app/x', ...posix });
    assert.ok(deep.ok && deep.window.pid === 2);
    const tie = await selectWindow({ windows: [win(1, ['/work'], 100), win(2, ['/work'], 200)], cwd: '/work/x', ...posix });
    assert.ok(tie.ok && tie.window.pid === 2 && tie.warning?.includes('1'));
  });

  test('explicit wins over cwd; explicit with no match is an error and does not fall through', async () => {
    const windows = [win(1, ['/a']), win(2, ['/b'])];
    const explicit = await selectWindow({ windows, explicit: '/a', cwd: '/b', ...posix });
    assert.ok(explicit.ok && explicit.window.pid === 1 && explicit.reason === 'selected by --workspace');
    const missing = await selectWindow({ windows: [win(1, ['/a'])], explicit: '/nowhere', cwd: '/a', ...posix });
    assert.ok(!missing.ok && missing.error.includes('/nowhere') && missing.error.includes('pid 1'));
  });

  test('roots are tried in order after cwd found nothing; a tier with no match falls through', async () => {
    const windows = [win(1, ['/a']), win(2, ['/b'])];
    const asked: number[] = [];
    const result = await selectWindow({
      windows,
      cwd: '/elsewhere',
      getRootUris: async () => {
        asked.push(1);
        return ['file:///nothing', 'file:///b/sub'];
      },
      ...posix,
    });
    assert.ok(result.ok && result.window.pid === 2 && result.reason === 'selected by MCP roots');
    const skipped = await selectWindow({
      windows,
      cwd: '/a',
      getRootUris: async () => {
        asked.push(2);
        return [];
      },
      ...posix,
    });
    assert.ok(skipped.ok && skipped.window.pid === 1);
    assert.deepStrictEqual(asked, [1], 'roots are not asked when cwd matched');
  });

  test('single window fallback, the listing error for two, the enable hint for none, no folders only as the single window', async () => {
    const single = await selectWindow({ windows: [win(1, [])], cwd: '/x', ...posix });
    assert.ok(single.ok && single.window.pid === 1);
    const two = await selectWindow({ windows: [win(1, ['/a']), win(2, [])], cwd: '/x', ...posix });
    assert.ok(!two.ok && two.error.includes('pid 1') && two.error.includes('/a') && two.error.includes('pid 2') && two.error.includes('--workspace'));
    const none = await selectWindow({ windows: [], cwd: '/x', ...posix });
    assert.ok(!none.ok && none.error.includes('Set up MCP for Agents'));
  });
});
