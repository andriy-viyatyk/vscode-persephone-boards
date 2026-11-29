import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardLogger } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { createVsCodeEnvironment } from '../../board/boardSources';
import { boardOpenBlocker } from '../../board/boardOpenability';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';

const MANIFEST = 'board-manifest.json';
const goodManifest = (name: string): string =>
  JSON.stringify({ schemaVersion: 1, name, author: 'T', minBridgeVersion: '1.30.0', permissions: {} });

function writeBoard(container: string, folder: string, manifest: string | undefined, withIndex = true): string {
  const dir = path.join(container, folder);
  fs.mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) {
    fs.writeFileSync(path.join(dir, MANIFEST), manifest);
  }
  if (withIndex) {
    fs.writeFileSync(path.join(dir, 'index.html'), '<html></html>');
  }
  return dir;
}

const settle = (ms = 1500): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function waitForChange(registry: BoardRegistry, action: () => void, timeoutMs = 4000): Promise<number> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const subscription = registry.onDidChange(() => {
      clearTimeout(timer);
      subscription.dispose();
      resolve(Date.now() - started);
    });
    const timer = setTimeout(() => {
      subscription.dispose();
      reject(new Error(`onDidChange not fired within ${timeoutMs} ms`));
    }, timeoutMs);
    action();
  });
}

function assertNoChange(registry: BoardRegistry, action: () => void, quietMs = 1200): Promise<void> {
  return new Promise((resolve, reject) => {
    const subscription = registry.onDidChange(() => {
      subscription.dispose();
      reject(new Error('onDidChange fired unexpectedly'));
    });
    action();
    setTimeout(() => {
      subscription.dispose();
      resolve();
    }, quietMs);
  });
}

suite('BoardRegistry integration', () => {
  let root: string;
  let workspaceDir: string;
  let externalDir: string;
  let globalDir: string;
  let registry: BoardRegistry;
  let environment: ReturnType<typeof createVsCodeEnvironment>;
  const logLines: string[] = [];
  const log: BoardLogger = {
    info: (message) => logLines.push(`info: ${message}`),
    warn: (message) => logLines.push(`warn: ${message}`),
  };
  const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('persephoneBoards');

  suiteSetup(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-')));
    workspaceDir = path.join(root, 'ws');
    externalDir = path.join(root, 'external');
    globalDir = path.join(root, 'global');
    fs.mkdirSync(externalDir, { recursive: true });
    const boards = path.join(workspaceDir, '.boards');
    writeBoard(boards, 'good', goodManifest('Good'));
    writeBoard(boards, 'bad', '{ not json');
    writeBoard(boards, 'nomanifest', undefined);
    writeBoard(boards, 'noindex', goodManifest('NoIndex'), false);
    writeBoard(path.join(globalDir, 'boards'), 'globalboard', goodManifest('Global'));
    await config().update('boardFolders', [], vscode.ConfigurationTarget.Global);
    environment = createVsCodeEnvironment(vscode.Uri.file(globalDir), () => [vscode.Uri.file(workspaceDir)]);
    registry = new BoardRegistry(environment, log);
    await registry.refresh();
    await settle(2500);
  });

  suiteTeardown(async () => {
    registry.dispose();
    environment.dispose();
    await config().update('boardFolders', undefined, vscode.ConfigurationTarget.Global);
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('discovers workspace and global boards, invalid entries, skips folders without manifest', () => {
    const byName = new Map(registry.list().map((entry) => [entry.name, entry]));
    assert.strictEqual(byName.get('Good')?.status, 'ok');
    assert.strictEqual(byName.get('Good')?.source, 'workspace');
    assert.strictEqual(byName.get('Good')?.hasEntryHtml, true);
    assert.strictEqual(byName.get('bad')?.status, 'invalid');
    assert.ok(byName.get('bad')?.error);
    assert.ok(!byName.has('nomanifest'));
    assert.strictEqual(byName.get('NoIndex')?.hasEntryHtml, false);
    assert.ok(byName.get('NoIndex')?.issues.some((issue) => issue.field === 'index.html'));
    assert.strictEqual(byName.get('Global')?.source, 'global');
    assert.deepStrictEqual(
      registry.list().map((entry) => entry.source),
      ['workspace', 'workspace', 'workspace', 'global'],
    );
  });

  test('problems are logged', () => {
    assert.ok(logLines.some((line) => line.startsWith('warn:') && line.includes('invalid')));
    assert.ok(logLines.some((line) => line.includes('index.html is missing')));
  });

  test('a manifest edit inside the workspace fires onDidChange', async () => {
    const manifest = path.join(workspaceDir, '.boards', 'good', MANIFEST);
    await waitForChange(registry, () => fs.writeFileSync(manifest, goodManifest('Good Renamed')));
    assert.ok(registry.list().some((entry) => entry.name === 'Good Renamed'));
  });

  test('a no-op save does not fire onDidChange', async () => {
    const manifest = path.join(workspaceDir, '.boards', 'good', MANIFEST);
    await assertNoChange(registry, () => fs.writeFileSync(manifest, goodManifest('Good Renamed')));
  });

  test('index.html written after the manifest is picked up (no stale "no index.html")', async () => {
    const index = path.join(workspaceDir, '.boards', 'noindex', 'index.html');
    await waitForChange(registry, () => fs.writeFileSync(index, '<html></html>'));
    const entry = registry.list().find((candidate) => candidate.name === 'NoIndex');
    assert.strictEqual(entry?.hasEntryHtml, true);
    assert.ok(!entry?.issues.some((issue) => issue.field === 'index.html'));
  });

  test('icon.svg written after the manifest is picked up', async () => {
    const icon = path.join(workspaceDir, '.boards', 'noindex', 'icon.svg');
    await waitForChange(registry, () => fs.writeFileSync(icon, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"/>'));
    const entry = registry.list().find((candidate) => candidate.name === 'NoIndex');
    assert.ok(entry?.iconUri?.fsPath.endsWith('icon.svg'));
  });

  test('boardFolders outside the workspace: config change, create, edit, delete', async () => {
    writeBoard(externalDir, 'ext1', goodManifest('Ext1'));
    await waitForChange(registry, () => void config().update('boardFolders', [externalDir], vscode.ConfigurationTarget.Global));
    assert.ok(registry.list().some((entry) => entry.name === 'Ext1' && entry.source === 'folders'));
    await settle();

    const created = await waitForChange(registry, () => void writeBoard(externalDir, 'ext2', goodManifest('Ext2')));
    assert.ok(registry.list().some((entry) => entry.name === 'Ext2'));
    console.log(`WATCHER create external: ${created} ms`);

    const manifest = path.join(externalDir, 'ext2', MANIFEST);
    const edited = await waitForChange(registry, () => fs.writeFileSync(manifest, goodManifest('Ext2 Edited')));
    assert.ok(registry.list().some((entry) => entry.name === 'Ext2 Edited'));
    console.log(`WATCHER edit external: ${edited} ms`);

    const deletedFile = await waitForChange(registry, () => fs.rmSync(manifest));
    assert.ok(!registry.list().some((entry) => entry.name === 'Ext2 Edited'));
    console.log(`WATCHER delete manifest external: ${deletedFile} ms`);

    const deletedFolder = await waitForChange(registry, () => fs.rmSync(path.join(externalDir, 'ext1'), { recursive: true }));
    assert.ok(!registry.list().some((entry) => entry.name === 'Ext1'));
    console.log(`WATCHER delete folder external: ${deletedFolder} ms`);
  });

  test('a configured folder that is itself a board is a single board; duplicates are listed once', async () => {
    const single = path.join(root, 'single');
    writeBoard(root, 'single', goodManifest('Single'));
    const dup = path.join(workspaceDir, '.boards', 'good');
    await waitForChange(registry, () => void config().update('boardFolders', [single, dup, externalDir], vscode.ConfigurationTarget.Global));
    const names = registry.list().map((entry) => entry.name);
    assert.strictEqual(names.filter((name) => name === 'Single').length, 1);
    assert.strictEqual(registry.list().filter((entry) => entry.folder.fsPath.toLowerCase() === dup.toLowerCase()).length, 1);
    assert.strictEqual(registry.list().find((entry) => entry.folder.fsPath.toLowerCase() === dup.toLowerCase())?.source, 'workspace');
  });

  test('refresh() calls are serialized and coalesce', async () => {
    await Promise.all([registry.refresh(), registry.refresh(), registry.refresh()]);
    assert.ok(registry.list().length > 0);
  });
});

suite('BoardRegistry compatibility', () => {
  const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
  let globalDir: string;
  let registry: BoardRegistry;
  const logLines: string[] = [];

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-compat-'));
    const folders = ['basic', 'incompatible', 'no-min-bridge'].map((name) => path.join(FIXTURES, name));
    registry = new BoardRegistry(fixtureEnvironment(folders, globalDir), { info: () => undefined, warn: (message) => void logLines.push(message) });
    await registry.refresh();
  });

  suiteTeardown(() => {
    registry.dispose();
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  const byName = (name: string) => registry.list().find((entry) => entry.name === name);

  test('an incompatible board is listed with an error issue, the reason and no way to open', () => {
    const entry = byName('Fixture Incompatible');
    assert.ok(entry);
    assert.strictEqual(entry.status, 'ok');
    const reason = 'Requires bridge 9.0.0 or newer (current 1.67.0).';
    assert.strictEqual(entry.incompatible, reason);
    assert.deepStrictEqual(entry.issues.filter((issue) => issue.level === 'error'), [{ level: 'error', field: 'minBridgeVersion', message: reason }]);
    assert.strictEqual(boardOpenBlocker(entry), reason);
    assert.ok(logLines.some((line) => line.includes('Fixture Incompatible') && line.includes(reason)));
  });

  test('object permissions without minBridgeVersion are refused with the rule-1 reason', () => {
    const entry = byName('Fixture No Min Bridge');
    assert.ok(entry);
    const reason = 'Object-form board permissions require minBridgeVersion 1.30.0 or newer.';
    assert.strictEqual(entry.incompatible, reason);
    assert.deepStrictEqual(entry.issues.filter((issue) => issue.level === 'error'), [{ level: 'error', field: 'permissions', message: reason }]);
    assert.strictEqual(boardOpenBlocker(entry), reason);
  });

  test('a compatible board has no incompatible reason and can open', () => {
    const entry = byName('Fixture Basic');
    assert.ok(entry);
    assert.strictEqual(entry.incompatible, undefined);
    assert.ok(!entry.issues.some((issue) => issue.level === 'error'));
    assert.strictEqual(boardOpenBlocker(entry), undefined);
  });
});
