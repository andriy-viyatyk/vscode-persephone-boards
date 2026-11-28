import * as assert from 'assert';
import * as vscode from 'vscode';
import { themeKindName } from '../../bridge/themeKindName';

suite('themeKindName', () => {
  test('maps all four kinds', () => {
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.Light), 'light');
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.Dark), 'dark');
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.HighContrast), 'high-contrast');
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.HighContrastLight), 'high-contrast-light');
  });
});
