import * as assert from 'assert';
import type { EffectiveGrant, GrantState } from '../../permissions/effectiveGrant';
import { computeEffectiveGrant } from '../../permissions/effectiveGrant';
import { requestFromFlags } from '../../board/boardPermissions';
import { requestHash, type StoredGrant } from '../../permissions/grantStore';
import type { SettingItem } from '../../settings/boardSettingsService';
import { buildPageState } from '../../settingsPage/pageModel';
import type { PageState, PermissionsSection } from '../../settingsPage/pageProtocol';
import { makeBoardEntry } from '../helpers/testPermissions';

const asks = { execute: true, fileSystem: 'full' };

function grantOf(permissions: unknown, options: { stored?: boolean; trusted?: boolean; denied?: boolean; source?: 'workspace' | 'folders' } = {}): {
  grant: EffectiveGrant;
  entry: ReturnType<typeof makeBoardEntry>;
} {
  const entry = makeBoardEntry('a', permissions, { source: options.source });
  const hash = requestHash(requestFromFlags(entry.manifest!.manifest.permissions.flags));
  const stored: StoredGrant | undefined = options.stored ? { requested: '', hash, grantedAt: '2026-11-20T10:00:00.000Z', boardId: 'a', folder: '', words: '', folderGrants: [], fileGrants: [] } : undefined;
  return { entry, grant: computeEffectiveGrant(entry, stored, options.trusted ?? true, options.denied ? hash : undefined) };
}

function permissionsOf(state: PageState): PermissionsSection {
  assert.strictEqual(state.kind, 'board');
  assert.ok(state.kind === 'board' && state.sections);
  return state.sections!.permissions;
}

function build(permissions: unknown, options: Parameters<typeof grantOf>[1] & { record?: boolean } = {}): PermissionsSection {
  const { entry, grant } = grantOf(permissions, options);
  return permissionsOf(
    buildPageState({ entry, settings: [], grant, record: options.record ? { grantedAt: '2025-01-02T00:00:00.000Z' } : undefined, workspaceTrusted: options.trusted ?? true }),
  );
}

suite('settings page model', () => {
  test('permission table for each state', () => {
    const expectations: { state: GrantState; section: PermissionsSection }[] = [];
    const none = build({});
    const boardScope = build({ fileSystem: 'board' });
    const granted = build(asks, { stored: true, record: true });
    const ungranted = build(asks);
    const denied = build(asks, { denied: true });
    const restricted = build(asks, { source: 'workspace', trusted: false });
    expectations.push({ state: 'none', section: none });
    for (const { state, section } of expectations) {
      assert.strictEqual(section.state, state);
      assert.ok(!section.canRevoke && !section.canAskAgain);
    }
    assert.strictEqual(none.stateText, 'This board asks for no permissions.');
    // "board" is privileged now (read and write): it asks, like the others.
    assert.strictEqual(boardScope.state, 'ungranted');
    assert.deepStrictEqual(boardScope.requested, ["Read and write files in this board's folder (including its own code) and files you pick in its dialogs."]);
    assert.ok(granted.canRevoke && !granted.canAskAgain);
    assert.strictEqual(granted.stateText, 'Granted on 2025-01-02.');
    assert.ok(!ungranted.canRevoke && ungranted.canAskAgain && !ungranted.stale);
    assert.ok(!denied.canRevoke && denied.canAskAgain);
    assert.strictEqual(denied.stateText, 'Denied for this session.');
    assert.ok(!restricted.canRevoke && !restricted.canAskAgain && restricted.canManageTrust);
    assert.strictEqual(restricted.state, 'restricted');
  });

  test('a stale grant record: ungranted, stale, revoke enabled', () => {
    const stale = build(asks, { record: true });
    assert.strictEqual(stale.state, 'ungranted');
    assert.ok(stale.stale && stale.canRevoke && stale.canAskAgain);
    assert.ok(stale.stateText.includes('request changed'));
  });

  test('requested lines are plain words, not flag names', () => {
    const lines = build(asks).requested.join(' ');
    assert.ok(!/fileSystem|execute|fs=/.test(lines), lines);
    assert.ok(lines.includes('Run programs'));
  });

  test('the network permission lines come from describeRequest', () => {
    assert.deepStrictEqual(build({ network: 'internet' }).requested, ['Connect to public internet services; local and private network addresses are blocked.']);
    assert.deepStrictEqual(build({ network: 'full' }).requested, ['Connect to the internet, this computer, and your local network.']);
    assert.deepStrictEqual(build({ openExternal: true }).requested, ['Open links or files in your browser or another app.']);
    assert.deepStrictEqual(build({ appScripting: true }).requested, ['Control VS Code: run commands, change settings, use terminals and tasks, and drive other boards.']);
    assert.strictEqual(build({ network: 'internet' }).state, 'ungranted');
  });

  const declarations = [
    { id: 'flag', type: 'boolean', default: false, label: '<b>Flag</b>', description: '<img src=x onerror=alert(1)>' },
    { id: 'mode', type: 'enum', default: 'a', options: ['a', 'b'] },
    { id: 'tags', type: 'string', format: 'multiselect', default: 'a', options: ['a', { value: 'b', label: 'Bee' }] },
    { id: 'folder', type: 'string', format: 'folderPath', default: '' },
  ];

  test('settings rows: enum, multiselect and format rows; text stays plain', () => {
    const entry = makeBoardEntry('a', {}, { settings: declarations });
    const items: SettingItem[] = entry.manifest!.manifest.settings.map((declaration): SettingItem => ({ declaration, value: declaration.default, isDefault: true }));
    const state = buildPageState({ entry, settings: items, grant: grantOf({}).grant, workspaceTrusted: true });
    assert.ok(state.kind === 'board' && state.sections);
    const rows = state.sections!.settings;
    assert.strictEqual(rows.length, 4);
    assert.strictEqual(rows[0].label, '<b>Flag</b>');
    assert.strictEqual(rows[0].description, '<img src=x onerror=alert(1)>');
    assert.strictEqual(rows[0].defaultText, 'false');
    assert.strictEqual(rows[1].type, 'enum');
    assert.deepStrictEqual(rows[1].options, [{ value: 'a' }, { value: 'b' }]);
    assert.strictEqual(rows[2].format, 'multiselect');
    assert.deepStrictEqual(rows[2].options, [{ value: 'a' }, { value: 'b', label: 'Bee' }]);
    assert.strictEqual(rows[2].value, 'a');
    assert.strictEqual(rows[3].format, 'folderPath');
    assert.strictEqual(rows[3].defaultText, '');
  });

  test('an invalid board gives details and error and no sections', () => {
    const entry = { ...makeBoardEntry('a', asks), status: 'invalid' as const, manifest: undefined, error: 'Bad JSON', issues: [{ level: 'warning' as const, field: 'name', message: 'odd' }] };
    const state = buildPageState({ entry, settings: [], grant: grantOf({}).grant, workspaceTrusted: true });
    assert.ok(state.kind === 'board');
    assert.strictEqual(state.sections, undefined);
    assert.strictEqual(state.details.error, 'Bad JSON');
    assert.deepStrictEqual(state.details.issues, ['name: odd']);
    assert.strictEqual(state.details.status, 'invalid');
  });

  test('an incompatible board gives details with the reason as error, status invalid, error-prefixed issue and no sections', () => {
    const reason = 'Object-form board permissions require minBridgeVersion 1.30.0 or newer.';
    const entry = { ...makeBoardEntry('a', asks), incompatible: reason, issues: [{ level: 'error' as const, field: 'permissions', message: reason }] };
    const state = buildPageState({ entry, settings: [], grant: grantOf({}).grant, workspaceTrusted: true });
    assert.ok(state.kind === 'board');
    assert.strictEqual(state.sections, undefined);
    assert.strictEqual(state.details.error, reason);
    assert.strictEqual(state.details.status, 'invalid');
    assert.deepStrictEqual(state.details.issues, [`Error: permissions: ${reason}`]);
  });

  test('details: source, folder, masks; restricted workspace note', () => {
    const entry = makeBoardEntry('a', {}, { source: 'workspace', folder: '/w/.boards/a' });
    const state = buildPageState({ entry, settings: [], grant: grantOf({}).grant, workspaceTrusted: false });
    assert.ok(state.kind === 'board');
    assert.strictEqual(state.details.sourceText, 'Workspace (this workspace is not trusted)');
    assert.strictEqual(state.details.folder, '/w/.boards/a');
    assert.deepStrictEqual(state.details.fileMasks, []);
  });
});
