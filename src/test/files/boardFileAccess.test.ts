import * as assert from 'assert';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { GIT_WRITE_MESSAGE } from '../../files/boardFileAccess';
import { fakeGrant } from '../helpers/fakeGrant';
import { makeFixture, rejection, type Fixture } from './fsHarness';

const DENIED = 'permission-denied: "fileSystem" is not enabled in board-manifest.json';

suite('files BoardFileAccess', () => {
  let fx: Fixture;
  let inBoard: string;
  let outsideFile: string;
  setup(() => {
    fx = makeFixture('board');
    inBoard = nodePath.join(fx.board, 'a.txt');
    outsideFile = nodePath.join(fx.outside, 'o.txt');
    nodeFs.writeFileSync(inBoard, 'a');
    nodeFs.writeFileSync(outsideFile, 'o');
  });
  teardown(() => fx.cleanup());

  test('board scope: relative and in-board paths are allowed, outside is denied (read, write, list)', async () => {
    assert.strictEqual(await fx.access.authorize('a.txt', 'read'), inBoard);
    assert.strictEqual(await fx.access.authorize(inBoard, 'write'), inBoard);
    assert.strictEqual(await fx.access.authorize(fx.board, 'list'), fx.board);
    for (const intent of ['read', 'write', 'list', 'folder'] as const) {
      assert.strictEqual((await rejection(fx.access.authorize(outsideFile, intent))).message, DENIED, intent);
    }
    assert.strictEqual((await rejection(fx.access.authorize('../outside/o.txt', 'read'))).message, DENIED);
  });

  test('a missing read target fails with ENOENT; a missing write target resolves under its ancestor', async () => {
    assert.strictEqual((await rejection(fx.access.authorize('missing.txt', 'read'))).code, 'ENOENT');
    assert.strictEqual(await fx.access.authorize('new/dir/x.txt', 'write'), nodePath.join(fx.board, 'new', 'dir', 'x.txt'));
  });

  test('fileSystem false denies everything; full allows everything outside', async () => {
    fx.setGrant(false);
    assert.strictEqual((await rejection(fx.access.authorize('a.txt', 'read'))).message, DENIED);
    fx.setGrant('full');
    assert.strictEqual(await fx.access.authorize(outsideFile, 'write'), outsideFile);
    assert.strictEqual(await fx.access.authorize(fx.outside, 'list'), fx.outside);
  });

  test('a link out of the board folder is judged by its destination', async () => {
    const link = nodePath.join(fx.board, 'link');
    try {
      nodeFs.symlinkSync(fx.outside, link, 'junction');
    } catch {
      return; // no permission to create links here
    }
    assert.strictEqual((await rejection(fx.access.authorize('link/o.txt', 'read'))).message, DENIED);
    fx.setGrant('full');
    assert.strictEqual(await fx.access.authorize('link/o.txt', 'read'), outsideFile);
  });

  test('picks: a picked file is exact (read + write), a picked folder covers what is below', async () => {
    await fx.access.recordPicks(outsideFile, false);
    assert.strictEqual(await fx.access.authorize(outsideFile, 'write'), outsideFile);
    const other = nodePath.join(fx.outside, 'other.txt');
    nodeFs.writeFileSync(other, 'x');
    assert.strictEqual((await rejection(fx.access.authorize(other, 'read'))).message, DENIED);
    await fx.access.recordPicks([fx.outside], true);
    assert.strictEqual(await fx.access.authorize(other, 'write'), other);
    assert.strictEqual(await fx.access.authorize(fx.outside, 'list'), fx.outside);
  });

  test('remembered folder: read and list, no write; remembered file: read and write, no list', async () => {
    fx.setGrant('board', [fx.outside], []);
    assert.strictEqual(await fx.access.authorize(outsideFile, 'read'), outsideFile);
    assert.strictEqual(await fx.access.authorize(fx.outside, 'list'), fx.outside);
    assert.strictEqual((await rejection(fx.access.authorize(outsideFile, 'write'))).message, DENIED);
    fx.setGrant('board', [], [outsideFile]);
    assert.strictEqual(await fx.access.authorize(outsideFile, 'read'), outsideFile);
    assert.strictEqual(await fx.access.authorize(outsideFile, 'write'), outsideFile);
    assert.strictEqual((await rejection(fx.access.authorize(fx.outside, 'list'))).message, DENIED);
  });

  test('a remembered file that became a folder or moved is denied (identity check)', async () => {
    const target = nodePath.join(fx.outside, 'g.txt');
    nodeFs.writeFileSync(target, 'g');
    fx.setGrant('board', [], [target]);
    assert.strictEqual(await fx.access.authorize(target, 'read'), target);
    nodeFs.rmSync(target);
    nodeFs.mkdirSync(target);
    assert.strictEqual((await rejection(fx.access.authorize(target, 'read'))).message, DENIED);
  });

  test('the hosted document is readable under false and under a restricted grant, but not writable and not by getFileAccess', async () => {
    fx.setGrant(false);
    fx.hosted.path = outsideFile;
    assert.strictEqual(await fx.access.authorizeHostedRead(outsideFile), outsideFile);
    assert.strictEqual((await rejection(fx.access.authorizeHostedRead(nodePath.join(fx.outside, 'x.txt')))).code, 'ENOENT');
    assert.strictEqual((await rejection(fx.access.authorize(outsideFile, 'write'))).message, DENIED);
    assert.deepStrictEqual([await fx.access.canAccess(outsideFile, 'read'), await fx.access.canAccess(outsideFile, 'write')], [false, false]);
    const restricted = { ...fakeGrant(false), state: 'restricted' as const };
    fx.grant.value = restricted;
    assert.strictEqual(await fx.access.authorizeHostedRead(outsideFile), outsideFile);
  });

  test('writes inside .git are refused, also under full and through a differently cased name', async () => {
    const git = nodePath.join(fx.board, '.git');
    nodeFs.mkdirSync(git);
    assert.strictEqual((await rejection(fx.access.authorize('.git/config', 'write'))).message, GIT_WRITE_MESSAGE);
    assert.strictEqual((await rejection(fx.access.authorize('.GIT/config', 'write'))).message, GIT_WRITE_MESSAGE);
    fx.setGrant('full');
    assert.strictEqual((await rejection(fx.access.authorize(nodePath.join(git, 'config'), 'write'))).message, GIT_WRITE_MESSAGE);
    assert.strictEqual(await fx.access.authorize(nodePath.join(git, 'config'), 'read').catch((error: NodeJS.ErrnoException) => error.code), 'ENOENT');
  });

  test('getFileAccess semantics: denial and ENOENT are false', async () => {
    assert.deepStrictEqual([await fx.access.canAccess(inBoard, 'read'), await fx.access.canAccess(inBoard, 'write')], [true, true]);
    assert.strictEqual(await fx.access.canAccess(outsideFile, 'read'), false);
    assert.strictEqual(await fx.access.canAccess('missing.txt', 'read'), false);
    assert.strictEqual(await fx.access.canAccess(nodePath.join(fx.board, '.git', 'x'), 'write'), false);
  });

  test('dialog gate: false is the denial, anything else passes; picks are recorded canonically', async () => {
    fx.setGrant(false);
    assert.throws(() => fx.access.requireDialogPermission(), (error: Error) => error.message === DENIED);
    assert.strictEqual((await rejection(fx.access.recordPicks(outsideFile, false))).boardCode, 'permission-denied');
    assert.ok(!fx.picks.hasFile(outsideFile));
    fx.setGrant('board');
    await fx.access.recordPicks(undefined, false); // cancel
    assert.ok(!fx.picks.hasFile(outsideFile));
    await fx.access.recordPicks(nodePath.join(fx.outside, 'new-save.txt'), false);
    assert.ok(fx.picks.hasFile(nodePath.join(fx.outside, 'new-save.txt')));
  });

  suite('planRemember', () => {
    test('a folder must be an exact pick of this session', async () => {
      assert.strictEqual((await rejection(fx.access.planRemember('folder', fx.outside))).message, 'Only a folder picked by this board can be remembered.');
      await fx.access.recordPicks([fx.outside], true);
      assert.deepStrictEqual(await fx.access.planRemember('folder', fx.outside), { kind: 'ask', path: fx.outside });
      const sub = nodePath.join(fx.outside, 'sub');
      nodeFs.mkdirSync(sub);
      assert.strictEqual((await rejection(fx.access.planRemember('folder', sub))).boardCode, 'permission-denied');
    });

    test('a file must be a picked file or the hosted document; covered when already remembered or under full', async () => {
      assert.strictEqual((await rejection(fx.access.planRemember('file', outsideFile))).message, 'Only a file picked or delivered as a source to this board can be remembered.');
      await fx.access.recordPicks(outsideFile, false);
      assert.deepStrictEqual(await fx.access.planRemember('file', outsideFile), { kind: 'ask', path: outsideFile });
      fx.hosted.path = inBoard;
      assert.deepStrictEqual(await fx.access.planRemember('file', inBoard), { kind: 'ask', path: inBoard });
      fx.setGrant('board', [fx.outside], [outsideFile]);
      assert.deepStrictEqual(await fx.access.planRemember('file', outsideFile), { kind: 'covered' });
      fx.setGrant('full');
      assert.deepStrictEqual(await fx.access.planRemember('folder', fx.outside), { kind: 'covered' });
    });

    test('a vanished picked folder and a non-regular picked file are refused', async () => {
      await fx.access.recordPicks([fx.outside], true);
      nodeFs.rmSync(fx.outside, { recursive: true });
      const gone = await rejection(fx.access.planRemember('folder', fx.outside));
      assert.ok(gone.code === 'ENOENT' || gone.boardCode === 'not-directory', JSON.stringify(gone));
    });
  });
});
