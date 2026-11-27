import * as assert from 'assert';
import type { EffectiveGrant, GrantState } from '../../permissions/effectiveGrant';
import { computeEffectiveGrant } from '../../permissions/effectiveGrant';
import { requestFromFlags } from '../../board/boardPermissions';
import { requestHash, type StoredGrant } from '../../permissions/grantStore';
import type { SettingItem } from '../../settings/boardSettingsService';
import { buildPageState } from '../../settingsPage/pageModel';
import type { PageState, PermissionsSection } from '../../settingsPage/pageProtocol';
import { makeBoardEntry } from '../helpers/testPermissions';

const asks = { execute: true, fileSystem: 'workspace' };

function grantOf(permissions: unknown, options: { stored?: boolean; trusted?: boolean; denied?: boolean; source?: 'workspace' | 'folders' } = {}): {
  grant: EffectiveGrant;
  entry: ReturnType<typeof makeBoardEntry>;
} {
  const entry = makeBoardEntry('a', permissions, { source: options.source });
  const hash = requestHash(requestFromFlags(entry.manifest!.manifest.permissions.flags));
  const stored: StoredGrant | undefined = options.stored ? { requested: '', hash, grantedAt: '2026-11-20T10:00:00.000Z', boardId: 'a', folder: '' } : undefined;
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
    const unprivileged = build({ fileSystem: 'board' });
    const granted = build(asks, { stored: true, record: true });
    const ungranted = build(asks);
    const denied = build(asks, { denied: true });
    const restricted = build(asks, { source: 'workspace', trusted: false });
    expectations.push({ state: 'none', section: none }, { state: 'unprivileged', section: unprivileged });
    for (const { state, section } of expectations) {
      assert.strictEqual(section.state, state);
      assert.ok(!section.canRevoke && !section.canAskAgain);
    }
    assert.strictEqual(none.stateText, 'This board asks for no permissions.');
    assert.deepStrictEqual(unprivileged.requested, ["Read files inside the board's own folder"]);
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
    assert.deepStrictEqual(build({ network: 'internet' }).requested, ['Load data from the internet (not from this computer or your local network)']);
    assert.deepStrictEqual(build({ network: 'full' }).requested, ['Connect to any network address, including this computer and your local network']);
    assert.strictEqual(build({ network: 'internet' }).state, 'ungranted');
  });

  const declarations = [
    { id: 'flag', type: 'boolean', default: false, label: '<b>Flag</b>', description: '<img src=x onerror=alert(1)>' },
    { id: 'mode', type: 'string', default: 'a', options: ['a', 'b'] },
    { id: 'token', type: 'string', default: '', secret: true },
  ];

  test('settings rows: secret has no value and carries secretIsSet; text stays plain', () => {
    const entry = makeBoardEntry('a', {}, { settings: declarations });
    const items: SettingItem[] = entry.manifest!.manifest.settings.map((declaration): SettingItem =>
      declaration.secret
        ? { declaration, value: 'LEAKED-SECRET', isDefault: false, secretIsSet: true }
        : { declaration, value: declaration.default, isDefault: true },
    );
    const state = buildPageState({ entry, settings: items, grant: grantOf({}).grant, workspaceTrusted: true });
    assert.ok(state.kind === 'board' && state.sections);
    const rows = state.sections!.settings;
    assert.strictEqual(rows.length, 3);
    assert.strictEqual(rows[0].label, '<b>Flag</b>');
    assert.strictEqual(rows[0].description, '<img src=x onerror=alert(1)>');
    assert.strictEqual(rows[0].defaultText, 'false');
    assert.deepStrictEqual(rows[1].options, ['a', 'b']);
    assert.strictEqual(rows[2].value, '');
    assert.strictEqual(rows[2].secretIsSet, true);
    assert.strictEqual(rows[2].defaultText, undefined);
    assert.ok(!JSON.stringify(state).includes('LEAKED-SECRET'));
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

  test('details: source, folder, masks; restricted workspace note', () => {
    const entry = makeBoardEntry('a', {}, { source: 'workspace', folder: '/w/.boards/a' });
    const state = buildPageState({ entry, settings: [], grant: grantOf({}).grant, workspaceTrusted: false });
    assert.ok(state.kind === 'board');
    assert.strictEqual(state.details.sourceText, 'Workspace (this workspace is not trusted)');
    assert.strictEqual(state.details.folder, '/w/.boards/a');
    assert.deepStrictEqual(state.details.fileMasks, []);
  });
});
