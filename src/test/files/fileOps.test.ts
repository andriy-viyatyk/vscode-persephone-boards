import * as assert from 'assert';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { fileEncoding, getFileAccess, readFile, trashFile, writeFile, BINARY_NEEDS_BYTES_MESSAGE } from '../../files/fileOps';
import { bridgeCodeFor, fileAccessError } from '../../files/fileErrors';
import { makeFixture, rejection, type Fixture } from './fsHarness';

const DENIED = 'permission-denied: "fileSystem" is not enabled in board-manifest.json';

suite('files fileOps', () => {
  let fx: Fixture;
  setup(() => {
    fx = makeFixture('board');
  });
  teardown(() => fx.cleanup());
  const write = (params: Record<string, unknown>) => writeFile(fx.access, params as never, process.platform);

  test('read encodings: utf8 keeps U+FEFF and decodes invalid bytes as U+FFFD, base64, binary', async () => {
    nodeFs.writeFileSync(nodePath.join(fx.board, 'bom.txt'), Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69, 0xff]));
    assert.deepStrictEqual(await readFile(fx.access, 'bom.txt', undefined), { text: '﻿hi�' });
    assert.deepStrictEqual(await readFile(fx.access, 'bom.txt', null), { text: '﻿hi�' });
    assert.deepStrictEqual(await readFile(fx.access, 'bom.txt', 'base64'), { base64: Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69, 0xff]).toString('base64') });
    assert.deepStrictEqual(await readFile(fx.access, 'bom.txt', 'binary'), { base64: '77u/aGn/' });
  });

  test('read errors keep Node codes and messages; an unknown encoding is plain, after authorisation', async () => {
    const missing = await rejection(readFile(fx.access, 'nope.txt', 'utf8'));
    assert.strictEqual(missing.boardCode, 'ENOENT');
    assert.match(missing.message, /^ENOENT: no such file or directory, /);
    nodeFs.mkdirSync(nodePath.join(fx.board, 'dir'));
    const folder = await rejection(readFile(fx.access, 'dir', 'utf8'));
    assert.strictEqual(folder.boardCode, 'EISDIR');
    nodeFs.writeFileSync(nodePath.join(fx.board, 'a.txt'), 'a');
    const bad = await rejection(readFile(fx.access, 'a.txt', 'latin1'));
    assert.strictEqual(bad.message, 'Unknown file encoding "latin1" — expected "utf8", "base64" or "binary".');
    assert.strictEqual(bad.boardCode, undefined);
    nodeFs.writeFileSync(nodePath.join(fx.outside, 'x'), 'x');
    assert.strictEqual((await rejection(readFile(fx.access, nodePath.join(fx.outside, 'x'), 'bad'))).message, DENIED);
    assert.strictEqual((await rejection(readFile(fx.access, '', 'utf8'))).message, 'A file path is required');
    assert.strictEqual((await rejection(readFile(fx.access, '', 'utf8'))).boardCode, 'io-error');
  });

  test('a read outside the scope is the coded denial', async () => {
    nodeFs.writeFileSync(nodePath.join(fx.outside, 'o.txt'), 'o');
    const denied = await rejection(readFile(fx.access, nodePath.join(fx.outside, 'o.txt'), 'utf8'));
    assert.deepStrictEqual([denied.message, denied.boardCode], [DENIED, 'permission-denied']);
  });

  test('write: utf8, base64, binary round trip; parents are created', async () => {
    await write({ path: 'deep/er/a.txt', data: 'héllo' });
    assert.strictEqual(nodeFs.readFileSync(nodePath.join(fx.board, 'deep', 'er', 'a.txt'), 'utf8'), 'héllo');
    await write({ path: 'b.bin', data: Buffer.from('aGk=', 'base64').toString('base64'), encoding: 'base64' });
    assert.strictEqual(nodeFs.readFileSync(nodePath.join(fx.board, 'b.bin'), 'utf8'), 'hi');
    await write({ path: 'c.bin', data: Buffer.from([0, 255, 7]).toString('base64'), encoding: 'binary' });
    assert.deepStrictEqual([...nodeFs.readFileSync(nodePath.join(fx.board, 'c.bin'))], [0, 255, 7]);
    await write({ path: 'empty.txt' });
    assert.strictEqual(nodeFs.readFileSync(nodePath.join(fx.board, 'empty.txt'), 'utf8'), '');
  });

  test('write errors: order, non-regular target, binary without bytes, invalid data type', async () => {
    // an unauthorised path reports the permission error before the binary check
    const first = await rejection(write({ path: nodePath.join(fx.outside, 'x.bin'), encoding: 'binary', binaryInvalid: true }));
    assert.strictEqual(first.message, DENIED);
    nodeFs.mkdirSync(nodePath.join(fx.board, 'folder'));
    const folder = await rejection(write({ path: 'folder', data: 'x' }));
    assert.deepStrictEqual([folder.message, folder.boardCode], ['The write target must be a regular file.', 'permission-denied']);
    const binary = await rejection(write({ path: 'x.bin', encoding: 'binary', binaryInvalid: true }));
    assert.deepStrictEqual([binary.message, binary.boardCode], [BINARY_NEEDS_BYTES_MESSAGE, undefined]);
    assert.strictEqual((await rejection(write({ path: 'x.txt', data: 5 }))).boardCode, 'ERR_INVALID_ARG_TYPE');
    assert.strictEqual((await rejection(write({ path: 'x.txt', dataInvalid: true }))).boardCode, 'ERR_INVALID_ARG_TYPE');
    assert.strictEqual((await rejection(write({ path: 'x.txt', encoding: 'nope', data: '' }))).boardCode, undefined);
  });

  test('a file grant does not create its parent folder', async () => {
    const target = nodePath.join(fx.outside, 'g.txt');
    nodeFs.writeFileSync(target, 'g');
    fx.setGrant('board', [], [target]);
    await write({ path: target, data: 'ok' });
    assert.strictEqual(nodeFs.readFileSync(target, 'utf8'), 'ok');
    // a remembered file whose parent folder is gone fails the identity check, as in Persephone (ENOENT)
    fx.setGrant('board', [], [nodePath.join(fx.outside, 'missing-dir', 'g.txt')]);
    const refused = await rejection(write({ path: nodePath.join(fx.outside, 'missing-dir', 'g.txt'), data: 'x' }));
    assert.strictEqual(refused.boardCode, 'ENOENT');
    assert.ok(!nodeFs.existsSync(nodePath.join(fx.outside, 'missing-dir')));
  });

  test('trashFile branches over a fake port', async () => {
    const trashed: string[] = [];
    const port = { trash: async (path: string) => void trashed.push(path) };
    const file = nodePath.join(fx.board, 't.txt');
    nodeFs.writeFileSync(file, 't');
    await trashFile(fx.access, 't.txt', port);
    assert.deepStrictEqual(trashed, [file]);
    const missing = await rejection(trashFile(fx.access, 'gone.txt', port));
    assert.deepStrictEqual([missing.message, missing.boardCode], ['The file does not exist.', 'not-found']);
    nodeFs.mkdirSync(nodePath.join(fx.board, 'd'));
    const folder = await rejection(trashFile(fx.access, 'd', port));
    assert.deepStrictEqual([folder.message, folder.boardCode], ['Only a regular file can be moved to the Recycle Bin.', 'permission-denied']);
    assert.strictEqual((await rejection(trashFile(fx.access, nodePath.join(fx.outside, 'x'), port))).message, DENIED);
    assert.strictEqual((await rejection(trashFile(fx.access, '.git/x', port))).boardCode, 'permission-denied');
  });

  test('getFileAccess: path validation and the read/write pair', async () => {
    const bad = await rejection(getFileAccess(fx.access, '  '));
    assert.deepStrictEqual([bad.message, bad.boardCode], ['A file path is required.', 'invalid-argument']);
    assert.deepStrictEqual(await getFileAccess(fx.access, 'new.txt'), { read: false, write: true });
    assert.deepStrictEqual(await getFileAccess(fx.access, nodePath.join(fx.outside, 'a')), { read: false, write: false });
  });

  test('error mapping helpers', () => {
    assert.strictEqual(fileEncoding(undefined), 'utf8');
    assert.strictEqual(bridgeCodeFor('invalid-argument'), 'invalid-params');
    assert.strictEqual(bridgeCodeFor('too-many-watches'), 'limit-exceeded');
    assert.strictEqual(bridgeCodeFor('depth-limit'), 'limit-exceeded');
    assert.strictEqual(bridgeCodeFor('EACCES'), 'io-error');
    const coded = fileAccessError(Object.assign(new Error('x'), { code: 'EPERM' }));
    assert.strictEqual(coded.boardCode, 'EPERM');
    assert.strictEqual(fileAccessError(new Error('permission-denied: nope')).boardCode, 'permission-denied');
    assert.strictEqual(fileAccessError(new Error('boom')).boardCode, 'io-error');
  });
});
