import * as assert from 'assert';
import * as vscode from 'vscode';
import { loadBoardHtml } from '../../host/boardLoader';
import { FakeWebview, boardEntryAt, makeBoardFolder } from '../helpers/fakeWebview';

const extensionUri = vscode.Uri.file(process.cwd());

suite('loadBoardHtml', () => {
  test('two builds of the same board differ, so every html assignment restarts the page', async () => {
    const entry = boardEntryAt(makeBoardFolder('loader'), 'board-l', 'Board L');
    const webview = new FakeWebview() as unknown as vscode.Webview;
    const context = { extensionUri, log: { warn: () => undefined } };
    const first = await loadBoardHtml(webview, entry, context, { kind: 'tab' });
    const second = await loadBoardHtml(webview, entry, context, { kind: 'tab' });
    assert.ok(first.ok && second.ok);
    assert.notStrictEqual(first.html, second.html);
    assert.match(first.html, /<meta name="board-load" content="[0-9a-f]{16}">/);
  });
});
