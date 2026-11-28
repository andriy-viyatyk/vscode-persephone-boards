import * as assert from 'assert';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { FolderCursorStore } from '../../files/folderCursors';
import { FolderLister, maskMatches, parseFolderOptions } from '../../files/folderListing';
import { makeFixture, rejection, type Fixture } from './fsHarness';

suite('files folder listing', () => {
  let fx: Fixture;
  let clock: { now: number };
  let lister: FolderLister;
  let ids: number;
  setup(() => {
    fx = makeFixture('board');
    clock = { now: 1_000 };
    ids = 0;
    lister = new FolderLister(fx.access, new FolderCursorStore(() => clock.now, () => `cursor-${(ids += 1)}`));
    for (const name of ['a.txt', 'b.txt', 'c.md', 'd.md']) {
      nodeFs.writeFileSync(nodePath.join(fx.board, name), name);
    }
    nodeFs.mkdirSync(nodePath.join(fx.board, 'sub', 'deeper'), { recursive: true });
    nodeFs.writeFileSync(nodePath.join(fx.board, 'sub', 'e.md'), 'e');
    nodeFs.writeFileSync(nodePath.join(fx.board, 'sub', 'deeper', 'f.txt'), 'f');
  });
  teardown(() => fx.cleanup());
  const names = (page: { entries: Array<{ name: string }> }): string[] => page.entries.map((entry) => entry.name).sort();

  test('option validation messages and codes', async () => {
    const cases: Array<[unknown, string, string]> = [
      [5, 'invalid-argument', 'Folder listing options must be an object.'],
      [[], 'invalid-argument', 'Folder listing options must be an object.'],
      [{ recursive: 'y' }, 'invalid-argument', 'recursive must be a boolean.'],
      [{ limit: 0 }, 'invalid-argument', 'limit must be a positive integer.'],
      [{ limit: 1.5 }, 'invalid-argument', 'limit must be a positive integer.'],
      [{ limit: 1001 }, 'too-many-entries', 'A folder page can contain at most 1000 entries.'],
      [{ cursor: 5 }, 'invalid-argument', 'cursor must be a string.'],
      [{ masks: 'x' }, 'invalid-argument', 'masks must contain at most 32 basename masks of at most 256 characters using only * and ? as wildcard operators.'],
      [{ masks: ['a/b'] }, 'invalid-argument', 'masks must contain at most 32 basename masks of at most 256 characters using only * and ? as wildcard operators.'],
    ];
    for (const [options, code, message] of cases) {
      assert.throws(() => parseFolderOptions(options), (error: { boardCode: string; message: string }) => error.boardCode === code && error.message === message, JSON.stringify(options));
    }
    assert.deepStrictEqual(parseFolderOptions(undefined), { recursive: false, limit: 1000, masks: undefined, cursor: undefined });
    const notString = await rejection(lister.list(5, {}));
    assert.deepStrictEqual([notString.boardCode, notString.message], ['invalid-argument', 'A folder path is required.']);
  });

  test('entry shape, directories always included, masks filter files only', async () => {
    const page = await lister.list('.', { masks: ['*.md'] });
    assert.deepStrictEqual(names(page), ['c.md', 'd.md', 'sub']);
    const sub = page.entries.find((entry) => entry.name === 'sub');
    assert.deepStrictEqual(sub && { isDirectory: sub.isDirectory, size: sub.size, path: sub.path }, { isDirectory: true, size: 0, path: nodePath.join(fx.board, 'sub') });
    const file = page.entries.find((entry) => entry.name === 'c.md');
    assert.deepStrictEqual(file && [file.size, typeof file.mtime, file.path], [4, 'number', nodePath.join(fx.board, 'c.md')]);
    assert.strictEqual(page.truncated, false);
    assert.strictEqual(page.nextCursor, undefined);
  });

  test('mask matching: * and ?, basename, case folding on win32 only', () => {
    assert.ok(maskMatches('a.TXT', ['*.txt'], 'win32'));
    assert.ok(!maskMatches('a.TXT', ['*.txt'], 'linux'));
    assert.ok(maskMatches('a1.md', ['a?.md'], 'linux'));
    assert.ok(!maskMatches('a.md', ['a?.md'], 'linux'));
    assert.ok(maskMatches('a+b', ['a+b'], 'linux'), 'regex characters are literal');
    assert.ok(maskMatches('anything', undefined, 'linux') && maskMatches('anything', [], 'linux'));
  });

  test('recursion lists the whole tree; a depth beyond 32 is refused', async () => {
    const page = await lister.list('.', { recursive: true });
    assert.deepStrictEqual(names(page), ['a.txt', 'b.txt', 'c.md', 'd.md', 'deeper', 'e.md', 'f.txt', 'sub']);
    let deep = fx.board;
    for (let level = 0; level < 34; level += 1) {
      deep = nodePath.join(deep, 'd');
    }
    nodeFs.mkdirSync(deep, { recursive: true });
    const refused = await rejection(lister.list('.', { recursive: true }));
    assert.deepStrictEqual([refused.boardCode, refused.message], ['depth-limit', 'Folder recursion exceeds the depth limit of 32.']);
  });

  test('paging: single-use cursors, limit, expiry, invalid', async () => {
    const first = await lister.list('.', { limit: 3 });
    assert.strictEqual(first.entries.length, 3);
    assert.strictEqual(first.nextCursor, 'cursor-1');
    const second = await lister.list('.', { limit: 3, cursor: first.nextCursor });
    assert.strictEqual(second.entries.length, 2);
    assert.strictEqual(second.nextCursor, undefined);
    assert.strictEqual(new Set([...first.entries, ...second.entries].map((entry) => entry.name)).size, 5);
    const reused = await rejection(lister.list('.', { cursor: 'cursor-1' }));
    assert.deepStrictEqual([reused.boardCode, reused.message], ['invalid-argument', 'The folder cursor is invalid.']);
    assert.strictEqual((await rejection(lister.list('.', { cursor: 'nope' }))).message, 'The folder cursor is invalid.');
    const again = await lister.list('.', { limit: 1 });
    clock.now += 5 * 60 * 1000 + 1;
    const expired = await rejection(lister.list('.', { cursor: again.nextCursor }));
    assert.deepStrictEqual([expired.boardCode, expired.message], ['cursor-expired', 'The folder cursor has expired.']);
  });

  test('the root is re-authorised on every page', async () => {
    const first = await lister.list('.', { limit: 2 });
    fx.setGrant(false);
    const denied = await rejection(lister.list('.', { cursor: first.nextCursor }));
    assert.deepStrictEqual([denied.boardCode, denied.message], ['permission-denied', 'permission-denied: "fileSystem" is not enabled in board-manifest.json']);
  });

  test('root errors: missing, a file, outside the scope, a blank path', async () => {
    const missing = await rejection(lister.list('nope', {}));
    assert.deepStrictEqual([missing.boardCode, missing.message], ['not-found', 'The folder does not exist.']);
    const file = await rejection(lister.list('a.txt', {}));
    assert.deepStrictEqual([file.boardCode, file.message], ['not-directory', 'The requested path is not a folder.']);
    assert.strictEqual((await rejection(lister.list(fx.outside, {}))).boardCode, 'permission-denied');
    const blank = await rejection(lister.list('', {}));
    assert.deepStrictEqual([blank.boardCode, blank.message], ['permission-denied', 'A file path is required']);
  });

  test('symlinks and junctions are skipped', async () => {
    try {
      nodeFs.symlinkSync(fx.outside, nodePath.join(fx.board, 'link'), 'junction');
    } catch {
      return; // no permission to create links here
    }
    assert.ok(!names(await lister.list('.', {})).includes('link'));
  });
});
