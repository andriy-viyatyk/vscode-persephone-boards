import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardLogger } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { PageRegistry } from '../../debug/pageRegistry';
import { BoardHost } from '../../host/boardHost';
import { BOARD_VIEW_TYPE } from '../../host/boardPanel';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');

const log: BoardLogger = { info: () => undefined, warn: () => undefined };

function boardTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(BOARD_VIEW_TYPE));
}

suite('BoardHost integration', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let globalDir: string;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-host-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'basic'), path.join(FIXTURES, 'noindex'), path.join(FIXTURES, 'invalid')], globalDir), log);
    await registry.refresh();
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    // A second host is fine only when the extension's own serializer is not registered for this viewType.
    pages = new PageRegistry();
    host = new BoardHost(registry, extension.extensionUri, log, undefined, false, undefined, pages);
  });

  suiteTeardown(async () => {
    host.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  const entryNamed = (name: string) => {
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, `fixture ${name} not found`);
    return entry;
  };

  test('opening a board twice yields one tab titled with the board name', async () => {
    const entry = entryNamed('Fixture Basic');
    const first = await host.open(entry);
    assert.ok(first);
    const second = await host.open(entry.key);
    assert.strictEqual(second, first);
    assert.strictEqual(boardTabs().length, 1);
    assert.strictEqual(boardTabs()[0].label, 'Fixture Basic');
    assert.strictEqual(host.list().length, 1);
  });

  test('reload re-reads index.html', async () => {
    const entry = entryNamed('Fixture Basic');
    assert.strictEqual(await host.reload(entry.key), true);
    assert.strictEqual(await host.reload('no-such-key'), false);
  });

  test('closing the panel frees the entry and reopening works', async () => {
    const entry = entryNamed('Fixture Basic');
    host.get(entry.key)?.dispose();
    assert.strictEqual(host.list().length, 0);
    const reopened = await host.open(entry);
    assert.ok(reopened);
    assert.strictEqual(boardTabs().length, 1);
    reopened.dispose();
  });

  test('a tab registers a tab page that goes away with the panel', async () => {
    const entry = entryNamed('Fixture Basic');
    const board = await host.open(entry);
    assert.ok(board);
    const [page] = pages.forBoard(entry.key);
    assert.ok(page);
    assert.strictEqual(page.kind, 'tab');
    assert.strictEqual(page.file, undefined);
    board.dispose();
    assert.strictEqual(pages.forBoard(entry.key).length, 0);
  });

  test('invalid and index-less entries open no tab', async () => {
    const before = boardTabs().length;
    assert.strictEqual(await host.open(entryNamed('Fixture NoIndex')), undefined);
    assert.strictEqual(await host.open(entryNamed('invalid')), undefined);
    assert.strictEqual(await host.open('missing-key'), undefined);
    assert.strictEqual(boardTabs().length, before);
  });
});
