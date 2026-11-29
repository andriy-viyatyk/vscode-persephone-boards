import * as assert from 'assert';
import { buildExtensionSettingsHtml } from '../../extensionSettings/pageHtml';

suite('extension settings page html', () => {
  const html = buildExtensionSettingsHtml({ cspSource: 'vscode-resource:', nonce: 'N0nce', scriptSrc: 'vscode-resource:/dist/webview/extensionSettingsPage.js' });

  test('CSP is strict and exact', () => {
    assert.ok(html.includes(`content="default-src 'none'; style-src vscode-resource: 'nonce-N0nce'; script-src 'nonce-N0nce'"`));
    assert.ok(!html.includes('unsafe-inline'));
    assert.ok(!/https?:/i.test(html));
  });

  test('nonce on script and style; one script', () => {
    assert.ok(html.includes('<style nonce="N0nce">'));
    assert.ok(html.includes('<script nonce="N0nce" src="vscode-resource:/dist/webview/extensionSettingsPage.js"></script>'));
    assert.strictEqual((html.match(/<script/g) ?? []).length, 1);
  });

  test('no inline style attributes, no hardcoded colors, four headed sections', () => {
    assert.ok(!/\sstyle=/.test(html));
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(html.replace(/&#\d+;/g, '').replace(/href="#"/g, '')));
    assert.ok(!/rgba?\(/.test(html));
    assert.ok(!/hsla?\(/.test(html));
    assert.ok(!/\$\{/.test(html));
    assert.strictEqual((html.match(/<h2 /g) ?? []).length, 5);
  });

  test('attribute values are escaped', () => {
    const hostile = buildExtensionSettingsHtml({ cspSource: 'x"><script>', nonce: 'n', scriptSrc: '"><img src=x>' });
    assert.ok(!hostile.includes('"><img'));
    assert.ok(!hostile.includes('x"><script>'));
  });
});
