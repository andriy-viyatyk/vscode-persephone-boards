import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createAssociationsGetter } from '../../associations/boardAssociationReader';
import {
  addAssociation,
  createVsCodeAssociationStore,
  removeAssociation,
} from '../../associations/editorAssociationsSettings';
import type { BoardLogger } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardEditorChoices } from '../../host/boardEditorChoices';
import { BoardEditorProvider, EDITOR_VIEW_TYPE } from '../../host/boardEditorProvider';
import { FakeMemento } from '../helpers/fakeMemento';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';

const BOARDS = path.resolve(__dirname, '../../../test-fixtures/boards');
const FILES = path.resolve(__dirname, '../../../test-fixtures/files');
const noLog: BoardLogger = { info: () => undefined, warn: () => undefined };

suite('editor associations integration (Global target)', () => {
  const globalOf = (section: string) => vscode.workspace.getConfiguration(section).inspect<unknown>('editorAssociations')?.globalValue;
  let previousWorkbench: unknown;
  let previousBoards: unknown;
  let globalDir: string;
  let registry: BoardRegistry;

  suiteSetup(async () => {
    previousWorkbench = globalOf('workbench');
    previousBoards = globalOf('persephoneBoards');
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-assoc-'));
    registry = new BoardRegistry(fixtureEnvironment(['editor-text', 'editor-tie-a'].map((name) => path.join(BOARDS, name)), globalDir), noLog);
    await registry.refresh();
  });

  suiteTeardown(async () => {
    registry.dispose();
    fs.rmSync(globalDir, { recursive: true, force: true });
    await vscode.workspace.getConfiguration('workbench').update('editorAssociations', previousWorkbench, vscode.ConfigurationTarget.Global);
    await vscode.workspace.getConfiguration('persephoneBoards').update('editorAssociations', previousBoards, vscode.ConfigurationTarget.Global);
  });

  test('inspect works on the core workbench.editorAssociations setting', () => {
    const inspected = vscode.workspace.getConfiguration('workbench').inspect('editorAssociations');
    assert.ok(inspected, 'inspect returned undefined for workbench.editorAssociations');
    console.log(`[US-010] inspect(workbench.editorAssociations) key: ${inspected.key}`);
  });

  test('add, read back, resolve through the provider, remove', async () => {
    const store = createVsCodeAssociationStore();
    const tieBoard = registry.list().find((entry) => entry.name === 'Fixture Tie A');
    assert.ok(tieBoard);
    await addAssociation(store, { mask: '*.fixture', boardId: tieBoard.id, target: 'user' });
    try {
      const boards = vscode.workspace.getConfiguration('persephoneBoards').inspect<Record<string, string>>('editorAssociations');
      assert.strictEqual(boards?.globalValue?.['*.fixture'], tieBoard.id);
      const workbench = vscode.workspace.getConfiguration('workbench').get<Record<string, string>>('editorAssociations');
      assert.strictEqual(workbench?.['*.fixture'], EDITOR_VIEW_TYPE);
      assert.strictEqual(createAssociationsGetter(store)()['*.fixture'], tieBoard.id);

      const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
      assert.ok(extension);
      const provider = new BoardEditorProvider({
        registry,
        extensionUri: extension.extensionUri,
        log: noLog,
        choices: new BoardEditorChoices(new FakeMemento()),
        associations: createAssociationsGetter(store),
      });
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(FILES, 'sample.fixture')));
      const panel = vscode.window.createWebviewPanel('persephoneBoards.testEditor', 'test', vscode.ViewColumn.Active, { enableScripts: true });
      await provider.resolveCustomTextEditor(document, panel, new vscode.CancellationTokenSource().token);
      assert.ok(panel.webview.html.includes('editor-tie-a'), 'the associated board (lower priority) was opened');
      panel.dispose();
    } finally {
      await removeAssociation(store, { mask: '*.fixture', target: 'user' });
    }
    assert.strictEqual((globalOf('persephoneBoards') as Record<string, string> | undefined)?.['*.fixture'], undefined);
    assert.strictEqual((globalOf('workbench') as Record<string, string> | undefined)?.['*.fixture'], undefined);
  });
});
