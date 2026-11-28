import * as assert from 'assert';
import * as path from 'path';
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

  test('build is the token that is in the html, and it differs per build; the error page has an empty one', async () => {
    const entry = boardEntryAt(makeBoardFolder('loader-build'), 'board-lb', 'Board LB');
    const webview = new FakeWebview() as unknown as vscode.Webview;
    const context = { extensionUri, log: { warn: () => undefined } };
    const first = await loadBoardHtml(webview, entry, context, { kind: 'tab' });
    const second = await loadBoardHtml(webview, entry, context, { kind: 'tab' });
    assert.match(first.build, /^[0-9a-f]{16}$/);
    assert.ok(first.html.includes(`<meta name="board-load" content="${first.build}">`));
    assert.notStrictEqual(first.build, second.build);
    const missing = boardEntryAt(path.join(process.cwd(), 'no-such-board-folder'), 'board-none', 'Board None');
    const failed = await loadBoardHtml(webview, missing, context, { kind: 'tab' });
    assert.deepStrictEqual([failed.ok, failed.build], [false, '']);
  });

  test('an incompatible board gets the error page with the reason, before any prompt or read', async () => {
    const reason = 'Requires bridge 9.0.0 or newer (current 1.67.0).';
    const entry = { ...boardEntryAt(makeBoardFolder('loader-incompatible'), 'board-li', 'Board LI'), incompatible: reason };
    const webview = new FakeWebview() as unknown as vscode.Webview;
    let prompted = false;
    const context = {
      extensionUri,
      log: { warn: () => undefined },
      hooks: {
        beforeLoad: async () => {
          prompted = true;
        },
      },
    };
    const result = await loadBoardHtml(webview, entry, context, { kind: 'tab' });
    assert.deepStrictEqual([result.ok, result.build, prompted], [false, '', false]);
    assert.ok(result.html.includes('Cannot open board'));
    assert.ok(result.html.includes(reason));
    assert.ok(!result.html.includes('board-load'));
  });
});
