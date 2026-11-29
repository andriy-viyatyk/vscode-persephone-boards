import * as assert from 'assert';
import { buildBoardCsp, buildBoardDocument, errorPage, HOST_RESET_STYLE, injectHead, waitingPage } from '../../host/boardHtml';

suite('boardHtml', () => {
  test('CSP has no wildcard, no unsafe-eval, no nonce, and uses the given source', () => {
    const csp = buildBoardCsp('https://x.vscode-cdn.net');
    assert.ok(!/\*/.test(csp));
    assert.ok(!/(?<!wasm-)unsafe-eval/.test(csp));
    assert.ok(!csp.includes('nonce'));
    assert.ok(csp.includes("script-src https://x.vscode-cdn.net 'unsafe-inline'"));
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(csp.includes('worker-src blob:'));
  });

  test('CSP is one fixed string; there is no network argument', () => {
    const expected = [
      "default-src 'none'",
      "script-src S 'unsafe-inline' 'wasm-unsafe-eval'",
      "style-src S 'unsafe-inline'",
      'img-src S data: blob:',
      'font-src S data:',
      'media-src S blob:',
      'connect-src S',
      'worker-src blob:',
    ].join('; ');
    assert.strictEqual(buildBoardCsp('S'), expected);
  });

  test('CSP never widens: no https, http, ws or frame sources; worker-src blob: stays', () => {
    const csp = buildBoardCsp('S');
    assert.ok(!/https?:|wss?:/.test(csp));
    assert.ok(!csp.includes('frame-src') && !csp.includes('child-src'));
    assert.ok(csp.includes('worker-src blob:'));
  });

  test('buildBoardDocument has exactly one attribute-escaped CSP meta with the fixed policy', () => {
    const html = buildBoardDocument({ html: '<html><head></head></html>', cspSource: 'S', baseHref: 'b', bootstrapSrc: 'x.js' });
    assert.strictEqual(html.match(/Content-Security-Policy/g)?.length, 1);
    assert.ok(html.includes('connect-src S;'));
    assert.ok(!html.includes('https:'));
  });

  test('injectHead: after <head>, after <html>, or prepended', () => {
    assert.strictEqual(injectHead('<html><head lang="x"><title>t</title></head></html>', 'F'), '<html><head lang="x">F<title>t</title></head></html>');
    assert.strictEqual(injectHead('<HTML><body></body></HTML>', 'F'), '<HTML><head>F</head><body></body></HTML>');
    assert.strictEqual(injectHead('<p>x</p>', 'F'), 'F<p>x</p>');
  });

  test('buildBoardDocument orders CSP, base, theme style, extra, bootstrap and fixes base slash', () => {
    const doc = buildBoardDocument({
      html: '﻿<html><head></head><body></body></html>',
      cspSource: 'S',
      baseHref: 'https://h/board',
      bootstrapSrc: 'https://h/b.js',
      extra: ['<meta name="e">'],
    });
    assert.ok(!doc.includes('﻿'));
    const order = ['Content-Security-Policy', '<base href="https://h/board/">', '<style id="persephone-theme-init">:root{', HOST_RESET_STYLE, '<meta name="e">', '<script src="https://h/b.js"></script>'].map((s) => doc.indexOf(s));
    assert.ok(order.every((i) => i >= 0));
    assert.deepStrictEqual([...order].sort((a, b) => a - b), order);
  });

  test('the host reset cancels VS Code\'s default body padding inside its own layer only', () => {
    assert.strictEqual(HOST_RESET_STYLE, '<style id="persephone-host-reset">@layer vscode-default{body{padding:0}}</style>');
  });

  test('error page escapes interpolated text', () => {
    const page = errorPage('<b>t</b>', 'a & "b" <script>');
    assert.ok(!page.includes('<b>t</b>'));
    assert.ok(page.includes('&lt;b&gt;t&lt;/b&gt;'));
    assert.ok(page.includes('a &amp; &quot;b&quot; &lt;script&gt;'));
  });

  test('error page renders escaped action links and is unchanged without actions', () => {
    const plain = errorPage('T', 'M');
    assert.ok(!plain.includes('<a '));
    assert.strictEqual(errorPage('T', 'M', []), plain);
    const page = errorPage('T', 'M', [{ label: 'Go <now>', href: 'command:x?%5B%22a%22%5D"' }]);
    assert.ok(page.includes('<a href="command:x?%5B%22a%22%5D&quot;">Go &lt;now&gt;</a>'));
  });
});

suite('waitingPage', () => {
  test('persists the restore state and has a strict CSP', () => {
    const html = waitingPage({ boardKey: '/b/"x"</script>', boardId: 'a/b' }, 'abc123==');
    assert.ok(html.includes(`script-src 'nonce-abc123=='`));
    assert.ok(html.includes("default-src 'none'"));
    assert.ok(!/connect-src|img-src|unsafe-eval/.test(html));
    assert.strictEqual((html.match(/<script/g) ?? []).length, 1);
    const call = /getState\(\),(.*)\)\);<\/script>/.exec(html);
    assert.ok(call);
    assert.ok(html.includes('Object.assign({},vscode.getState(),'), 'the state is merged, never replaced');
    assert.deepStrictEqual(JSON.parse(call[1]), { boardKey: '/b/"x"</script>', boardId: 'a/b' });
  });
});
