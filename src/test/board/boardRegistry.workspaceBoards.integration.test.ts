import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import type { BoardSourceEnvironment } from '../../board/boardSources';

const manifest = (name: string): string => JSON.stringify({ schemaVersion: 1, name, author: 'T', minBridgeVersion: '1.30.0', permissions: {} });

function writeBoard(parent: string, folder: string, name: string): string {
  const dir = path.join(parent, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'board-manifest.json'), manifest(name));
  fs.writeFileSync(path.join(dir, 'index.html'), '<html></html>');
  return dir;
}

suite('BoardRegistry: persephoneBoards.workspaceBoards entries', () => {
  let root: string;
  let workspaceDir: string;
  let outsideDir: string;
  let registry: BoardRegistry;
  let entries: string[] = [];
  let folders: string[] = [];
  const changed = new vscode.EventEmitter<void>();
  const warnings: string[] = [];
  let linkWorks = true;

  const environment = (): BoardSourceEnvironment => ({
    workspaceFolders: () => [vscode.Uri.file(workspaceDir)],
    configuredFolders: () => folders,
    workspaceBoardEntries: () => entries,
    realpath: (fsPath) => fs.promises.realpath(fsPath),
    globalStorage: vscode.Uri.file(path.join(root, 'global')),
    homeDir: os.homedir(),
    onDidChangeSources: changed.event,
  });
  const names = (): string[] => registry.list().map((entry) => entry.name).sort();
  const sourcesOf = (name: string): string[] => registry.list().filter((entry) => entry.name === name).map((entry) => entry.source);

  suiteSetup(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-wsl-')));
    workspaceDir = path.join(root, 'ws');
    outsideDir = path.join(root, 'outside');
    writeBoard(path.join(workspaceDir, '.boards'), 'dotb', 'DotBoard');
    writeBoard(path.join(workspaceDir, 'tools'), 'single', 'Single');
    writeBoard(path.join(workspaceDir, 'team'), 't1', 'Team1');
    writeBoard(path.join(workspaceDir, 'team'), 't2', 'Team2');
    writeBoard(outsideDir, 'secret', 'Secret');
    try {
      fs.symlinkSync(outsideDir, path.join(workspaceDir, 'link'), 'junction');
    } catch {
      linkWorks = false;
    }
    registry = new BoardRegistry(environment(), { info: () => undefined, warn: (message) => void warnings.push(message) });
  });

  suiteTeardown(() => {
    registry.dispose();
    changed.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function configure(next: { entries?: string[]; folders?: string[] }): Promise<void> {
    entries = next.entries ?? [];
    folders = next.folders ?? [];
    changed.fire();
    await registry.refresh();
  }

  test('an entry that is a board folder lists it as a workspace board', async () => {
    await configure({ entries: ['tools/single'] });
    assert.deepStrictEqual(names(), ['DotBoard', 'Single']);
    assert.deepStrictEqual(sourcesOf('Single'), ['workspace']);
  });

  test('an entry that holds boards lists each of them; "./" and trailing slashes are fine', async () => {
    await configure({ entries: ['./team/'] });
    assert.deepStrictEqual(names(), ['DotBoard', 'Team1', 'Team2']);
    assert.deepStrictEqual([...sourcesOf('Team1'), ...sourcesOf('Team2')], ['workspace', 'workspace']);
  });

  test('changing the setting rescans: entries come and go', async () => {
    await configure({ entries: ['tools/single'] });
    assert.ok(names().includes('Single'));
    await configure({});
    assert.deepStrictEqual(names(), ['DotBoard']);
  });

  test('the same folder in .boards, the workspace list and boardFolders is listed once, as a workspace board', async () => {
    const dot = path.join(workspaceDir, '.boards', 'dotb');
    await configure({ entries: ['.boards/dotb', 'tools/single'], folders: [dot, path.join(workspaceDir, 'tools', 'single')] });
    assert.strictEqual(registry.list().filter((entry) => entry.name === 'DotBoard').length, 1);
    assert.deepStrictEqual(sourcesOf('DotBoard'), ['workspace']);
    assert.deepStrictEqual(sourcesOf('Single'), ['workspace']);
  });

  test('absolute entries, ".." escapes and home forms are ignored with a warning', async () => {
    warnings.length = 0;
    await configure({ entries: [outsideDir, '../outside', 'team/../../outside', '~/x', 'tools/single'] });
    assert.deepStrictEqual(names(), ['DotBoard', 'Single']);
    assert.strictEqual(new Set(warnings.filter((line) => line.includes('persephoneBoards.workspaceBoards: ignoring'))).size, 4);
  });

  test('an entry that resolves outside the workspace folder through a link is skipped with one warning', async function () {
    if (!linkWorks) {
      this.skip();
    }
    warnings.length = 0;
    await configure({ entries: ['link'] });
    assert.ok(!names().includes('Secret'));
    assert.deepStrictEqual(names(), ['DotBoard']);
    await configure({ entries: ['link'] });
    assert.strictEqual(warnings.filter((line) => line.includes('resolves outside the workspace folder')).length, 1);
  });

  test('a missing entry lists nothing and breaks nothing', async () => {
    await configure({ entries: ['does/not/exist', 'tools/single'] });
    assert.deepStrictEqual(names(), ['DotBoard', 'Single']);
  });

  test('a board that is also reachable only through boardFolders stays a folders board', async () => {
    await configure({ folders: [path.join(workspaceDir, 'tools', 'single')] });
    assert.deepStrictEqual(sourcesOf('Single'), ['folders']);
  });
});
