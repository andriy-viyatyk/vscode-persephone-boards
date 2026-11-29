import * as assert from 'assert';
import * as path from 'path';
import { boardOrigin, type BoardOriginInput } from '../../boardInstall/boardOrigin';

const HOME = path.resolve('/home/me');
const WS = path.resolve('/work/proj');
const at = (...parts: string[]): string => path.join(WS, ...parts);

function origin(folder: string, extra: Partial<BoardOriginInput> = {}) {
  return boardOrigin({
    folder,
    workspaceFolders: [{ fsPath: WS, entries: [] }],
    boardFolders: [],
    homeDir: HOME,
    ...extra,
  });
}

suite('boardOrigin', () => {
  test('a direct child of .boards is dotBoards; nothing is listed', () => {
    assert.deepStrictEqual(origin(at('.boards', 'a')), { workspace: 'dotBoards', all: 'none' });
  });

  test('a board inside the workspace but in no list is none / none', () => {
    assert.deepStrictEqual(origin(at('tools', 'a')), { workspace: 'none', all: 'none' });
  });

  test('a board outside every workspace folder is outside', () => {
    assert.deepStrictEqual(origin(path.resolve('/elsewhere/a')), { workspace: 'outside', all: 'none' });
    assert.deepStrictEqual(origin(path.resolve('/work/proj2/a')).workspace, 'outside');
  });

  test('a workspace list entry equal to the board folder is listed; a parent entry is a container', () => {
    const workspaceFolders = [{ fsPath: WS, entries: ['tools/a', './boards/'] }];
    assert.strictEqual(origin(at('tools', 'a'), { workspaceFolders }).workspace, 'listed');
    assert.strictEqual(origin(at('boards', 'b'), { workspaceFolders }).workspace, 'container');
    assert.strictEqual(origin(at('tools', 'z'), { workspaceFolders }).workspace, 'none');
  });

  test('invalid workspace entries are ignored', () => {
    const workspaceFolders = [{ fsPath: WS, entries: ['..', path.resolve('/x'), '~/x'] }];
    assert.strictEqual(origin(at('tools', 'a'), { workspaceFolders }).workspace, 'none');
  });

  test('boardFolders: own folder is listed (also via ~), a parent is a container', () => {
    const folder = path.join(HOME, 'boards', 'a');
    assert.strictEqual(origin(folder, { boardFolders: ['~/boards/a'] }).all, 'listed');
    assert.strictEqual(origin(folder, { boardFolders: [path.join(HOME, 'boards')] }).all, 'container');
    assert.strictEqual(origin(folder, { boardFolders: [path.join(HOME, 'other')] }).all, 'none');
  });

  test('a .boards board that is also in boardFolders reports both', () => {
    const folder = at('.boards', 'a');
    assert.deepStrictEqual(origin(folder, { boardFolders: [folder] }), { workspace: 'dotBoards', all: 'listed' });
  });

  test('global storage boards are already available everywhere', () => {
    const globalBoards = path.resolve('/store/boards');
    assert.strictEqual(origin(path.join(globalBoards, 'a'), { globalBoardsFolder: globalBoards }).all, 'container');
  });

  test('multi-root: each folder uses its own entries', () => {
    const other = path.resolve('/work/other');
    const workspaceFolders = [
      { fsPath: WS, entries: [] },
      { fsPath: other, entries: ['tools/a'] },
    ];
    assert.strictEqual(origin(path.join(other, 'tools', 'a'), { workspaceFolders }).workspace, 'listed');
    assert.strictEqual(origin(at('tools', 'a'), { workspaceFolders }).workspace, 'none');
  });
});
