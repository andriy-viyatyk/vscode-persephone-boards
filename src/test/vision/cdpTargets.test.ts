import * as assert from 'assert';
import { browserWebSocketUrl, findWorkbenchPage, listTargets, parseDevToolsActivePort, type FetchFn } from '../../vision/cdpTargets';

suite('cdpTargets', () => {
  test('parseDevToolsActivePort: valid, CRLF, trailing blank lines', () => {
    assert.deepStrictEqual(parseDevToolsActivePort('54927\n/devtools/browser/abc-123'), { port: 54927, browserPath: '/devtools/browser/abc-123' });
    assert.deepStrictEqual(parseDevToolsActivePort('54927\r\n/devtools/browser/abc-123\r\n'), { port: 54927, browserPath: '/devtools/browser/abc-123' });
    assert.deepStrictEqual(parseDevToolsActivePort('1\n/devtools/browser/x\n\n'), { port: 1, browserPath: '/devtools/browser/x' });
  });

  test('parseDevToolsActivePort: one line, bad port and wrong path are undefined', () => {
    for (const text of ['54927', '54927\n', 'abc\n/devtools/browser/x', '0\n/devtools/browser/x', '70000\n/devtools/browser/x', '5\n/other/path', '5\n/devtools/browser/', '']) {
      assert.strictEqual(parseDevToolsActivePort(text), undefined, JSON.stringify(text));
    }
  });

  test('browserWebSocketUrl uses 127.0.0.1', () => {
    assert.strictEqual(browserWebSocketUrl(9, '/devtools/browser/u'), 'ws://127.0.0.1:9/devtools/browser/u');
  });

  test('findWorkbenchPage needs a page target on workbench.html', () => {
    const targets = [
      { id: '1', type: 'iframe', url: 'vscode-webview://x/index.html', title: '' },
      { id: '2', type: 'page', url: 'vscode-file://vscode-app/x/workbench.html', title: 'w' },
    ];
    assert.strictEqual(findWorkbenchPage(targets)?.id, '2');
    assert.strictEqual(findWorkbenchPage(targets.slice(0, 1)), undefined);
  });

  test('listTargets maps /json/list; non-200, bad JSON and a timeout reject', async () => {
    let requested = '';
    const good: FetchFn = async (url) => {
      requested = url;
      return { ok: true, status: 200, json: async () => [{ id: 'a', type: 'page', url: 'u', title: 't', webSocketDebuggerUrl: 'ws://x' }, { id: 'b', type: 'node', url: '', title: '' }] };
    };
    const targets = await listTargets(9222, good);
    assert.strictEqual(requested, 'http://127.0.0.1:9222/json/list');
    assert.strictEqual(targets.length, 2);
    assert.strictEqual(targets[0].webSocketDebuggerUrl, 'ws://x');
    assert.strictEqual(targets[1].webSocketDebuggerUrl, undefined);
    await assert.rejects(listTargets(1, async () => ({ ok: false, status: 500, json: async () => [] })), /HTTP 500/);
    await assert.rejects(listTargets(1, async () => ({ ok: true, status: 200, json: async () => ({ not: 'a list' }) })), /not return a list/);
    await assert.rejects(
      listTargets(1, async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } })),
      /bad json/,
    );
    const hanging: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    await assert.rejects(listTargets(1, hanging, 20), /aborted/);
  });
});
