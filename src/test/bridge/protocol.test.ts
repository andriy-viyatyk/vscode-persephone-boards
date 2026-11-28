import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BRIDGE_CHANNEL, BridgeFailure, PERSEPHONE_METHODS, isEvent, isRequest, isResponse } from '../../bridge/protocol';

const base = { channel: 'board', v: 1 };

suite('protocol', () => {
  test('isRequest accepts only a full envelope', () => {
    assert.ok(isRequest({ ...base, id: 1, method: 'hello' }));
    assert.ok(!isRequest({ ...base, id: 1.5, method: 'hello' }));
    assert.ok(!isRequest({ ...base, id: '1', method: 'hello' }));
    assert.ok(!isRequest({ ...base, id: 1 }));
    assert.ok(!isRequest({ channel: 'other', v: 1, id: 1, method: 'x' }));
    assert.ok(!isRequest({ ...base, v: 2, id: 1, method: 'x' }));
    assert.ok(!isRequest(null));
    assert.ok(!isRequest('board'));
    assert.ok(!isRequest(undefined));
  });

  test('the envelope channel is board (the debug channel is a separate one)', () => {
    assert.strictEqual(BRIDGE_CHANNEL, 'board');
  });

  test('the pure fs modules do not import vscode', () => {
    const root = path.resolve(__dirname, '../../../src/fs');
    const adapters = ['workspaceRoots.ts'];
    for (const name of fs.readdirSync(root)) {
      const text = fs.readFileSync(path.join(root, name), 'utf8');
      assert.strictEqual(/from 'vscode'/.test(text), adapters.includes(name), `fs/${name}`);
    }
  });

  test('the execute modules do not import vscode', () => {
    const root = path.resolve(__dirname, '../../../src/execute');
    for (const name of fs.readdirSync(root)) {
      assert.ok(!/from 'vscode'/.test(fs.readFileSync(path.join(root, name), 'utf8')), `execute/${name}`);
    }
  });

  test('isResponse and isEvent', () => {
    assert.ok(isResponse({ ...base, id: 3, result: {} }));
    assert.ok(!isResponse({ ...base, id: 3, method: 'x' }));
    assert.ok(isEvent({ ...base, event: 'theme' }));
    assert.ok(!isEvent({ ...base, event: 'theme', id: 1 }));
    assert.ok(!isEvent({ ...base }));
  });

  test('BridgeFailure carries an optional Persephone boardCode; a plain failure has none', () => {
    const coded = new BridgeFailure('io-error', 'msg', 'board-vars-unavailable');
    assert.strictEqual(coded.code, 'io-error');
    assert.strictEqual(coded.boardCode, 'board-vars-unavailable');
    assert.strictEqual(new BridgeFailure('internal', 'msg').boardCode, undefined);
  });

  test('the persephone wire methods are prefixed so they never clash with the page-start and state methods', () => {
    const names = Object.values(PERSEPHONE_METHODS);
    assert.ok(names.length > 0 && names.every((name) => name.startsWith('persephone.')));
    assert.strictEqual(new Set(names).size, names.length);
  });

  test('shared pure modules and the webview bundle do not import vscode', () => {
    const root = path.resolve(__dirname, '../../../src');
    const pure = [
      'bridge/protocol.ts',
      'bridge/jsonLimits.ts',
      'bridge/persephoneBoot.ts',
      'bridge/persephoneVersion.ts',
      'i18n/formatMessage.ts',
      'i18n/localeCode.ts',
      'i18n/boardLanguagePack.ts',
      'theme/pThemeContract.ts',
      'theme/pThemeStyle.ts',
      'board/boardLanguages.ts',
    ];
    const webviewFiles = (dir: string): string[] =>
      fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((item) =>
        item.isDirectory() ? webviewFiles(path.join(dir, item.name)) : item.name.endsWith('.ts') ? [path.join(dir, item.name)] : [],
      );
    for (const file of [...pure, ...webviewFiles('webview')]) {
      assert.ok(!/from 'vscode'/.test(fs.readFileSync(path.join(root, file), 'utf8')), `${file} imports vscode`);
    }
  });
});
