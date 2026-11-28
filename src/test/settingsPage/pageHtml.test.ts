import * as assert from 'assert';
import { buildSettingsPageHtml } from '../../settingsPage/pageHtml';
import { buildCsp, newNonce } from '../../pageShell/pageShell';

suite('settings page html', () => {
  const html = buildSettingsPageHtml({ cspSource: 'vscode-resource:', nonce: 'N0nce', scriptSrc: 'vscode-resource:/dist/webview/settingsPage.js' });

  test('CSP is strict and exact', () => {
    assert.strictEqual(buildCsp('vscode-resource:', 'N0nce'), "default-src 'none'; style-src vscode-resource: 'nonce-N0nce'; script-src 'nonce-N0nce'");
    assert.ok(html.includes(`content="default-src 'none'; style-src vscode-resource: 'nonce-N0nce'; script-src 'nonce-N0nce'"`));
    assert.ok(!html.includes('unsafe-inline'));
    assert.ok(!/https?:/i.test(html));
  });

  test('nonce on script and style; script src given', () => {
    assert.ok(html.includes('<style nonce="N0nce">'));
    assert.ok(html.includes('<script nonce="N0nce" src="vscode-resource:/dist/webview/settingsPage.js"></script>'));
    assert.strictEqual((html.match(/<script/g) ?? []).length, 1);
  });

  test('nonce differs per call and is url-safe', () => {
    const a = newNonce();
    const b = newNonce();
    assert.notStrictEqual(a, b);
    assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  });

  test('no inline style attributes, no hardcoded colors, no data interpolation', () => {
    assert.ok(!/\sstyle=/.test(html));
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(html.replace(/&#\d+;/g, '')));
    assert.ok(!/rgba?\(/.test(html));
    assert.ok(!/hsla?\(/.test(html));
    assert.ok(!/\$\{/.test(html));
    assert.ok(html.includes('<html lang="en">'));
    assert.strictEqual((html.match(/<h2 /g) ?? []).length, 3);
  });

  test('attribute values are escaped', () => {
    const hostile = buildSettingsPageHtml({ cspSource: 'x"><script>', nonce: 'n', scriptSrc: '"><img src=x>' });
    assert.ok(!hostile.includes('"><img'));
    assert.ok(!hostile.includes('x"><script>'));
  });
});
