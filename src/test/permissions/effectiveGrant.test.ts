import * as assert from 'assert';
import { requestFromFlags } from '../../board/boardPermissions';
import { computeEffectiveGrant } from '../../permissions/effectiveGrant';
import { requestHash, type StoredGrant } from '../../permissions/grantStore';
import { makeBoardEntry } from '../helpers/testPermissions';

const grantFor = (permissions: unknown): StoredGrant => {
  const entry = makeBoardEntry('x', permissions);
  const flags = entry.manifest!.manifest.permissions.flags;
  return { requested: '', hash: requestHash(requestFromFlags(flags)), grantedAt: '', boardId: 'x', folder: '' };
};

suite('effectiveGrant', () => {
  test('none and unprivileged', () => {
    const none = computeEffectiveGrant(makeBoardEntry('a', {}), undefined, true, undefined);
    assert.strictEqual(none.state, 'none');
    assert.ok(!none.allows('fs.read'));
    const board = computeEffectiveGrant(makeBoardEntry('a', { fileSystem: 'board' }), undefined, true, undefined);
    assert.strictEqual(board.state, 'unprivileged');
    assert.ok(board.allows('fs.read'));
    assert.ok(!board.allows('fs.write'));
    assert.deepStrictEqual(board.features(), ['fs']);
  });

  test('invalid entry or no manifest asks nothing', () => {
    const entry = { ...makeBoardEntry('a', { execute: true }), manifest: undefined };
    assert.strictEqual(computeEffectiveGrant(entry, undefined, true, undefined).state, 'none');
    const invalid = { ...makeBoardEntry('a', { execute: true }), status: 'invalid' as const };
    assert.strictEqual(computeEffectiveGrant(invalid, undefined, true, undefined).state, 'none');
  });

  test('ungranted, granted and denied', () => {
    const permissions = { execute: true, fileSystem: 'workspace' };
    const entry = makeBoardEntry('a', permissions);
    const ungranted = computeEffectiveGrant(entry, undefined, true, undefined);
    assert.strictEqual(ungranted.state, 'ungranted');
    assert.ok(!ungranted.allows('execute'));
    assert.deepStrictEqual(ungranted.features(), []);
    const granted = computeEffectiveGrant(entry, grantFor(permissions), true, undefined);
    assert.strictEqual(granted.state, 'granted');
    assert.ok(granted.allows('execute'));
    assert.ok(granted.allows('fs.read'));
    assert.deepStrictEqual(granted.features(), ['fs', 'execute']);
    const hash = grantFor(permissions).hash;
    assert.strictEqual(computeEffectiveGrant(entry, undefined, true, hash).state, 'denied');
    // A deny of an older request does not apply to a changed one.
    assert.strictEqual(computeEffectiveGrant(entry, undefined, true, 'other').state, 'ungranted');
  });

  test('network: ungranted without a grant; granted gives the mode and the feature; adding it later asks again', () => {
    const entry = makeBoardEntry('a', { network: 'internet' });
    const ungranted = computeEffectiveGrant(entry, undefined, true, undefined);
    assert.strictEqual(ungranted.state, 'ungranted');
    assert.ok(!ungranted.allows('network'));
    assert.strictEqual(ungranted.effective.network, false);
    assert.deepStrictEqual(ungranted.features(), []);
    const granted = computeEffectiveGrant(entry, grantFor({ network: 'internet' }), true, undefined);
    assert.strictEqual(granted.state, 'granted');
    assert.ok(granted.allows('network'));
    assert.strictEqual(granted.effective.network, 'internet');
    assert.deepStrictEqual(granted.features(), ['network']);
    const both = computeEffectiveGrant(makeBoardEntry('a', { execute: true, network: 'full' }), grantFor({ execute: true, network: 'full' }), true, undefined);
    assert.deepStrictEqual(both.features(), ['execute', 'network']);
    // a granted board that adds network, or widens it, becomes ungranted
    const added = makeBoardEntry('a', { execute: true, network: 'internet' });
    assert.strictEqual(computeEffectiveGrant(added, grantFor({ execute: true }), true, undefined).state, 'ungranted');
    assert.strictEqual(computeEffectiveGrant(makeBoardEntry('a', { network: 'full' }), grantFor({ network: 'internet' }), true, undefined).state, 'ungranted');
    assert.match(ungranted.explainDenial('network'), /not granted/);
    assert.match(computeEffectiveGrant(makeBoardEntry('a', {}), undefined, true, undefined).explainDenial('network'), /manifest does not request/);
  });

  test('Restricted Mode gives no network access and no network feature', () => {
    const permissions = { network: 'full' };
    const restricted = computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), grantFor(permissions), false, undefined);
    assert.strictEqual(restricted.state, 'restricted');
    assert.ok(!restricted.allows('network'));
    assert.strictEqual(restricted.effective.network, false);
    assert.ok(!restricted.features().includes('network'));
  });

  test('a grant for a different request is not valid', () => {
    const entry = makeBoardEntry('a', { execute: true, fileSystem: 'full' });
    assert.strictEqual(computeEffectiveGrant(entry, grantFor({ execute: true }), true, undefined).state, 'ungranted');
  });

  test('Restricted Mode: workspace source only', () => {
    const permissions = { execute: true, fileSystem: 'workspace' };
    const stored = grantFor(permissions);
    const workspace = computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), stored, false, undefined);
    assert.strictEqual(workspace.state, 'restricted');
    assert.ok(!workspace.allows('execute'));
    assert.ok(!workspace.allows('fs.read'), 'a workspace scope is dropped, not downgraded');
    for (const source of ['folders', 'global'] as const) {
      const other = computeEffectiveGrant(makeBoardEntry('a', permissions, { source }), stored, false, undefined);
      assert.strictEqual(other.state, 'granted', source);
    }
    const trusted = computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), stored, true, undefined);
    assert.strictEqual(trusted.state, 'granted');
  });

  test('Restricted Mode keeps the read-only board scope', () => {
    const entry = makeBoardEntry('a', { fileSystem: 'board' }, { source: 'workspace' });
    const grant = computeEffectiveGrant(entry, undefined, false, undefined);
    assert.ok(grant.allows('fs.read'));
    const withWrite = makeBoardEntry('a', { fileSystem: 'board', fileSystemWrite: true }, { source: 'workspace' });
    const restricted = computeEffectiveGrant(withWrite, undefined, false, undefined);
    assert.strictEqual(restricted.state, 'restricted');
    assert.ok(restricted.allows('fs.read'));
    assert.ok(!restricted.allows('fs.write'));
  });

  test('explainDenial names each cause', () => {
    const permissions = { execute: true };
    assert.match(computeEffectiveGrant(makeBoardEntry('a', {}), undefined, true, undefined).explainDenial('execute'), /manifest does not request/);
    assert.match(computeEffectiveGrant(makeBoardEntry('a', permissions), undefined, true, undefined).explainDenial('execute'), /was not granted/);
    assert.match(
      computeEffectiveGrant(makeBoardEntry('a', permissions), undefined, true, grantFor(permissions).hash).explainDenial('execute'),
      /denied for this session/,
    );
    assert.match(
      computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), undefined, false, undefined).explainDenial('execute'),
      /Restricted Mode/,
    );
  });
});
