import * as assert from 'assert';
import { MAX_PAGE_STRING, parseHostMessage, parsePageCommand } from '../../settingsPage/pageProtocol';

suite('settings page protocol', () => {
  test('every command is accepted with valid fields', () => {
    for (const type of ['ready', 'resetAllSettings', 'revokePermissions', 'askAgain', 'revealFolder', 'openManifest', 'manageTrust']) {
      assert.deepStrictEqual(parsePageCommand({ type }), { type });
    }
    assert.deepStrictEqual(parsePageCommand({ type: 'resetSetting', id: 'a.b' }), { type: 'resetSetting', id: 'a.b' });
    assert.deepStrictEqual(parsePageCommand({ type: 'pickFolder', id: 'dir', path: '/x' }), { type: 'pickFolder', id: 'dir' });
    assert.strictEqual(parsePageCommand({ type: 'pickFolder' }), undefined);
    assert.strictEqual(parsePageCommand({ type: 'pickFolder', id: '../x' }), undefined);
    for (const value of [true, 'text', '', 3.5, 0]) {
      assert.deepStrictEqual(parsePageCommand({ type: 'setSetting', id: 'a', value }), { type: 'setSetting', id: 'a', value });
    }
  });

  test('extra fields are dropped, not forwarded', () => {
    assert.deepStrictEqual(parsePageCommand({ type: 'revealFolder', path: 'C:\\x', command: 'rm' }), { type: 'revealFolder' });
  });

  test('rejects unknown types, bad ids, bad values', () => {
    const bad: unknown[] = [
      undefined,
      null,
      'ready',
      [],
      {},
      { type: 'nope' },
      { type: 42 },
      { type: 'setSetting', value: 1 },
      { type: 'setSetting', id: 7, value: 1 },
      { type: 'setSetting', id: '', value: 1 },
      { type: 'setSetting', id: 'a'.repeat(65), value: 1 },
      { type: 'setSetting', id: '__proto__', value: 1 },
      { type: 'resetSetting', id: 'constructor ' },
      { type: 'resetSetting' },
      { type: 'setSetting', id: 'a', value: Number.NaN },
      { type: 'setSetting', id: 'a', value: Number.POSITIVE_INFINITY },
      { type: 'setSetting', id: 'a', value: {} },
      { type: 'setSetting', id: 'a', value: [1] },
      { type: 'setSetting', id: 'a', value: null },
      { type: 'setSetting', id: 'a', value: 'x'.repeat(MAX_PAGE_STRING + 1) },
    ];
    for (const raw of bad) {
      assert.strictEqual(parsePageCommand(raw), undefined, JSON.stringify(raw));
    }
  });

  test('a string at the cap is accepted', () => {
    assert.ok(parsePageCommand({ type: 'setSetting', id: 'a', value: 'x'.repeat(MAX_PAGE_STRING) }));
  });

  const details = { name: 'N', id: 'i', sourceText: 'User', folder: '/f', fileMasks: ['*.md'], status: 'ok', issues: [] };
  const permissions = {
    requested: [],
    state: 'none',
    stateText: 't',
    stale: false,
    canRevoke: false,
    canAskAgain: false,
    canManageTrust: false,
  };
  const row = { id: 'a', label: 'A', type: 'boolean', value: true, isDefault: true };

  test('parseHostMessage accepts well-formed state and errors', () => {
    assert.ok(parseHostMessage({ type: 'state', state: { kind: 'missing' } }));
    assert.ok(parseHostMessage({ type: 'state', state: { kind: 'board', details } }));
    assert.ok(parseHostMessage({ type: 'state', state: { kind: 'board', details, sections: { settings: [row], permissions } } }));
    const enumRow = { id: 'e', label: 'E', type: 'enum', value: 'a', isDefault: true, options: [{ value: 'a' }, { value: 'b', label: 'B' }] };
    const multiRow = { id: 'm', label: 'M', type: 'string', format: 'multiselect', value: 'a,b', isDefault: false, options: [{ value: 'a' }, { value: 'b' }] };
    assert.ok(parseHostMessage({ type: 'state', state: { kind: 'board', details, sections: { settings: [enumRow, multiRow], permissions } } }));
    assert.ok(parseHostMessage({ type: 'settingError', id: 'a', message: 'm' }));
    assert.ok(parseHostMessage({ type: 'pageError', message: 'm' }));
  });

  test('parseHostMessage rejects malformed state', () => {
    const bad: unknown[] = [
      null,
      { type: 'state' },
      { type: 'state', state: { kind: 'board' } },
      { type: 'state', state: { kind: 'board', details: { ...details, fileMasks: 'x' } } },
      { type: 'state', state: { kind: 'board', details: { ...details, status: 'weird' } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [{ ...row, type: 'object' }], permissions } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [{ ...row, value: {} }], permissions } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [row], permissions: { ...permissions, state: 'x' } } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [{ ...row, options: ['a'] }], permissions } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [{ ...row, options: [{ value: 1 }] }], permissions } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [{ ...row, format: 5 }], permissions } } },
      { type: 'state', state: { kind: 'board', details, sections: { settings: [row], permissions: { ...permissions, state: 'unprivileged' } } } },
      { type: 'settingError', id: 1, message: 'm' },
      { type: 'other' },
    ];
    for (const raw of bad) {
      assert.strictEqual(parseHostMessage(raw), undefined, JSON.stringify(raw));
    }
  });
});
