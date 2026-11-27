import * as assert from 'assert';
import {
  anchorBoardPath,
  isInside,
  isProtectedWritePath,
  joinBoardPath,
  parseBoardPath,
  relativeUnder,
  toBoardPath,
  type FsRoot,
  type FsScope,
} from '../../fs/boardPaths';
import { BridgeFailure } from '../../bridge/protocol';

const linux = { platform: 'linux' as const };
const win = { platform: 'win32' as const };

function failure(run: () => unknown): BridgeFailure {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof BridgeFailure, `not a BridgeFailure: ${String(error)}`);
    return error;
  }
  throw new Error('expected a BridgeFailure');
}

const root = (name: string, fsPath: string | undefined): FsRoot => ({
  name,
  uri: { scheme: fsPath === undefined ? 'vscode-vfs' : 'file', authority: '', path: fsPath ?? `/${name}` },
  fsPath,
});

suite('boardPaths', () => {
  test('relative paths normalise: dots, empty segments, trailing and double slashes', () => {
    assert.deepStrictEqual(parseBoardPath('doc/tasks', linux), { absolute: false, prefix: '', segments: ['doc', 'tasks'] });
    assert.deepStrictEqual(parseBoardPath('./a//b/./c/', linux).segments, ['a', 'b', 'c']);
    for (const rootPath of ['', '.', './', '/.']) {
      assert.deepStrictEqual(parseBoardPath(rootPath, linux).segments, []);
    }
    assert.deepStrictEqual(parseBoardPath('a/b/../c', linux).segments, ['a', 'c']);
  });

  test('".." above the root is permission-denied', () => {
    for (const bad of ['..', '../x', 'a/../../x', '/..']) {
      assert.strictEqual(failure(() => parseBoardPath(bad, linux)).code, 'permission-denied', bad);
    }
  });

  test('invalid input: type, length, backslash, NUL and control characters, colon segments', () => {
    assert.strictEqual(failure(() => parseBoardPath(undefined, linux)).code, 'invalid-params');
    assert.strictEqual(failure(() => parseBoardPath(5, linux)).code, 'invalid-params');
    assert.strictEqual(failure(() => parseBoardPath('a'.repeat(1025), linux)).code, 'invalid-params');
    for (const bad of ['a\\b', 'a\u0000b', 'a\nb', 'a\u007fb', 'file.txt:stream', 'a/b:c/d']) {
      assert.strictEqual(failure(() => parseBoardPath(bad, linux)).code, 'invalid-params', JSON.stringify(bad));
    }
    assert.strictEqual(parseBoardPath('a'.repeat(1024), linux).segments.length, 1);
  });

  test('absolute paths: POSIX, drive letter and UNC (Windows rules on any OS)', () => {
    assert.deepStrictEqual(parseBoardPath('/x/y', linux), { absolute: true, prefix: '', segments: ['x', 'y'] });
    assert.deepStrictEqual(parseBoardPath('C:/x/y', win), { absolute: true, prefix: 'C:', segments: ['x', 'y'] });
    assert.deepStrictEqual(parseBoardPath('c:/', win), { absolute: true, prefix: 'c:', segments: [] });
    assert.deepStrictEqual(parseBoardPath('//server/share/x', win), { absolute: true, prefix: '//server/share', segments: ['x'] });
    assert.strictEqual(failure(() => parseBoardPath('//server', win)).code, 'invalid-params');
    // A drive letter is only a prefix on Windows; elsewhere the colon is invalid.
    assert.strictEqual(failure(() => parseBoardPath('C:/x', linux)).code, 'invalid-params');
    assert.strictEqual(failure(() => parseBoardPath('C:x', win)).code, 'invalid-params');
  });

  test('Windows rules: reserved device names, trailing dot or space, illegal characters', () => {
    for (const bad of ['CON', 'a/nul.txt', 'COM1', 'lpt9.log', 'x.', 'x ', 'a?b', 'a*b']) {
      assert.strictEqual(failure(() => parseBoardPath(bad, win)).code, 'invalid-params', bad);
      if (!/[?*]/.test(bad)) {
        // the same names are fine on POSIX except the trailing-dot ones, which are legal there
        assert.doesNotThrow(() => parseBoardPath(bad, linux), bad);
      }
    }
    assert.doesNotThrow(() => parseBoardPath('console/communication.txt', win));
  });

  test('scope board: relative to the board folder only; absolute refused', () => {
    const context = { platform: 'linux' as const, scope: 'board' as FsScope, boardRoot: root('board', '/boards/b'), workspaceRoots: [root('ws', '/ws')] };
    const anchored = anchorBoardPath('data/x.json', context);
    assert.strictEqual(anchored.anchorFsPath, '/boards/b');
    assert.deepStrictEqual(anchored.segments, ['data', 'x.json']);
    assert.strictEqual(failure(() => anchorBoardPath('/ws/x', context)).code, 'permission-denied');
    assert.strictEqual(failure(() => anchorBoardPath('/ws/x', { ...context, scope: 'workspace' })).code, 'permission-denied');
  });

  test('single root: relative to the folder; no folder: not-found; scope full accepts absolute', () => {
    const base = { platform: 'linux' as const, boardRoot: root('board', '/b') };
    const single = { ...base, scope: 'workspace' as FsScope, workspaceRoots: [root('app', '/ws/app')] };
    const anchored = anchorBoardPath('doc/tasks', single);
    assert.strictEqual(anchored.boardPrefix, '');
    assert.strictEqual(toBoardPath(anchored, anchored.segments), 'doc/tasks');
    assert.strictEqual(failure(() => anchorBoardPath('x', { ...single, workspaceRoots: [] })).code, 'not-found');
    const full = anchorBoardPath('/etc/hosts', { ...single, scope: 'full' });
    assert.strictEqual(full.absolute, true);
    assert.strictEqual(toBoardPath(full, full.segments), '/etc/hosts');
    assert.strictEqual(toBoardPath(full, []), '/');
  });

  test('multi-root: the first segment is the folder name; unknown and duplicate names are invalid-params', () => {
    const roots = [root('app', '/ws/app'), root('lib', '/ws/lib')];
    const context = { platform: 'linux' as const, scope: 'workspace' as FsScope, boardRoot: root('board', '/b'), workspaceRoots: roots };
    const anchored = anchorBoardPath('lib/src/a.ts', context);
    assert.strictEqual(anchored.anchorFsPath, '/ws/lib');
    assert.deepStrictEqual(anchored.segments, ['src', 'a.ts']);
    assert.strictEqual(toBoardPath(anchored, anchored.segments), 'lib/src/a.ts');
    assert.strictEqual(anchorBoardPath('app', context).segments.length, 0);
    const unknown = failure(() => anchorBoardPath('other/x', context));
    assert.strictEqual(unknown.code, 'invalid-params');
    assert.ok(unknown.message.includes('app, lib'));
    assert.strictEqual(failure(() => anchorBoardPath('', context)).code, 'invalid-params');
    const duplicate = { ...context, workspaceRoots: [root('app', '/a/app'), root('app', '/b/app')] };
    assert.match(failure(() => anchorBoardPath('app/x', duplicate)).message, /ambiguous/);
  });

  test('toBoardPath round trip and Windows absolute spelling', () => {
    const context = { platform: 'win32' as const, scope: 'full' as FsScope, boardRoot: root('board', 'C:\\b'), workspaceRoots: [] };
    const anchored = anchorBoardPath('C:/Users/me/x.txt', context);
    assert.strictEqual(anchored.anchorFsPath, 'C:/');
    assert.strictEqual(toBoardPath(anchored, anchored.segments), 'C:/Users/me/x.txt');
    assert.strictEqual(toBoardPath(anchorBoardPath('C:/', context), []), 'C:/');
    const unc = anchorBoardPath('//srv/share/a', context);
    assert.strictEqual(toBoardPath(unc, unc.segments), '//srv/share/a');
  });

  test('joinBoardPath and relativeUnder', () => {
    assert.strictEqual(joinBoardPath('', 'a/b'), 'a/b');
    assert.strictEqual(joinBoardPath('doc', 'a/b'), 'doc/a/b');
    assert.strictEqual(joinBoardPath('/', 'x'), '/x');
    assert.strictEqual(joinBoardPath('C:/', 'x'), 'C:/x');
    assert.strictEqual(joinBoardPath('doc', '.'), 'doc');
    assert.deepStrictEqual(relativeUnder('/ws', '/ws/a/b', 'linux'), ['a', 'b']);
    assert.strictEqual(relativeUnder('/ws', '/ws2/a', 'linux'), undefined);
    assert.deepStrictEqual(relativeUnder('c:\\WS', 'C:\\ws\\a.md', 'win32'), ['a.md']);
    assert.strictEqual(relativeUnder('/WS', '/ws/a', 'linux'), undefined);
  });

  test('isInside: separator boundary and case rules', () => {
    assert.ok(isInside('/ws', '/ws', { caseInsensitive: false }));
    assert.ok(isInside('/ws/a/b', '/ws/', { caseInsensitive: false }));
    assert.ok(!isInside('/ws2', '/ws', { caseInsensitive: false }));
    assert.ok(!isInside('/WS/a', '/ws', { caseInsensitive: false }));
    assert.ok(isInside('/WS/a', '/ws', { caseInsensitive: true }));
    assert.ok(isInside('C:\\Users\\x', 'c:\\users', { caseInsensitive: true }));
    assert.ok(isInside('/anything', '/', { caseInsensitive: false }));
    assert.ok(!isInside('/a', '/b', { caseInsensitive: false }));
  });

  test('protected write segments, any depth and case', () => {
    for (const bad of [['.git', 'hooks', 'x'], ['a', '.GIT'], ['.vscode', 'tasks.json'], ['x', '.claude'], ['.boards', 'b'], ['a', 'board-manifest.json'], ['A', 'Board-Manifest.JSON']]) {
      assert.ok(isProtectedWritePath(bad), bad.join('/'));
    }
    for (const fine of [['doc', 'a.md'], ['.github', 'x.yml'], ['git', 'x'], ['board-manifest.json.bak']]) {
      assert.strictEqual(isProtectedWritePath(fine), undefined, fine.join('/'));
    }
  });
});
