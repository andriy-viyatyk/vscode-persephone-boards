import * as assert from 'assert';
import { createHash } from 'node:crypto';
import { requestFromFlags } from '../../board/boardPermissions';
import { computeEffectiveGrant, permissionDeniedMessage } from '../../permissions/effectiveGrant';
import { requestHash, type StoredGrant } from '../../permissions/grantStore';
import { makeBoardEntry } from '../helpers/testPermissions';

const grantFor = (permissions: unknown): StoredGrant => {
  const entry = makeBoardEntry('x', permissions);
  const flags = entry.manifest!.manifest.permissions.flags;
  return { requested: '', hash: requestHash(requestFromFlags(flags)), grantedAt: '', boardId: 'x', folder: '', words: '', folderGrants: [], fileGrants: [] };
};

suite('effectiveGrant', () => {
  test('none; "board" is privileged now: ungranted until the user answers, then read and write', () => {
    const none = computeEffectiveGrant(makeBoardEntry('a', {}), undefined, true, undefined);
    assert.strictEqual(none.state, 'none');
    assert.ok(!none.allows('fs.read'));
    const entry = makeBoardEntry('a', { fileSystem: 'board' });
    const board = computeEffectiveGrant(entry, undefined, true, undefined);
    assert.strictEqual(board.state, 'ungranted');
    assert.ok(!board.allows('fs.read'));
    assert.ok(!board.allows('fs.write'));
    assert.deepStrictEqual(board.features(), []);
    const granted = computeEffectiveGrant(entry, grantFor({ fileSystem: 'board' }), true, undefined);
    assert.strictEqual(granted.state, 'granted');
    assert.ok(granted.allows('fs.read'));
    assert.ok(granted.allows('fs.write'));
    assert.deepStrictEqual(granted.features(), ['fs']);
  });

  test('openExternal is part of the request: asking it alone is ungranted; granting it allows it', () => {
    const entry = makeBoardEntry('a', { openExternal: true });
    assert.strictEqual(computeEffectiveGrant(entry, undefined, true, undefined).state, 'ungranted');
    const granted = computeEffectiveGrant(entry, grantFor({ openExternal: true }), true, undefined);
    assert.strictEqual(granted.state, 'granted');
    assert.ok(granted.allows('openExternal'));
    assert.strictEqual(computeEffectiveGrant(entry, grantFor({}), true, undefined).state, 'ungranted');
  });

  test('appScripting is part of the request: asked alone is ungranted; a grant of it allows it; a grant without it does not', () => {
    const entry = makeBoardEntry('a', { appScripting: true });
    const asked = computeEffectiveGrant(entry, undefined, true, undefined);
    assert.strictEqual(asked.state, 'ungranted');
    assert.ok(asked.request.appScripting);
    assert.ok(!asked.effective.appScripting);
    const granted = computeEffectiveGrant(entry, grantFor({ appScripting: true }), true, undefined);
    assert.strictEqual(granted.state, 'granted');
    assert.ok(granted.allows('appScripting'));
    assert.strictEqual(computeEffectiveGrant(entry, grantFor({}), true, undefined).state, 'ungranted');
    assert.strictEqual(computeEffectiveGrant(entry, grantFor({ execute: true }), true, undefined).state, 'ungranted');
    // a grant stored for the same board before the flag existed (no appScripting) still matches a board that does not ask it
    const plain = makeBoardEntry('b', { execute: true });
    assert.strictEqual(computeEffectiveGrant(plain, grantFor({ execute: true, appScripting: false }), true, undefined).state, 'granted');
    assert.strictEqual(computeEffectiveGrant(plain, undefined, true, 'x').state, 'ungranted');
  });

  test('an old (pre-v2) stored grant never matches', () => {
    const entry = makeBoardEntry('a', { fileSystem: 'full' });
    const old: StoredGrant = { ...grantFor({ fileSystem: 'full' }), hash: createHash('sha256').update('fs=full').digest('hex') };
    assert.strictEqual(computeEffectiveGrant(entry, old, true, undefined).state, 'ungranted');
  });

  test('remembered folder and file grants are exposed only when granted', () => {
    const permissions = { fileSystem: 'board' };
    const entry = makeBoardEntry('a', permissions);
    const stored: StoredGrant = { ...grantFor(permissions), folderGrants: ['/a'], fileGrants: ['/b/c.txt'] };
    const granted = computeEffectiveGrant(entry, stored, true, undefined);
    assert.deepStrictEqual([granted.folderGrants, granted.fileGrants], [['/a'], ['/b/c.txt']]);
    const stale = computeEffectiveGrant(makeBoardEntry('a', { fileSystem: 'full' }), stored, true, undefined);
    assert.deepStrictEqual([stale.folderGrants, stale.fileGrants], [[], []]);
    const restricted = computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), stored, false, undefined);
    assert.deepStrictEqual([restricted.folderGrants, restricted.fileGrants], [[], []]);
  });

  test("permissionDeniedMessage is Persephone's exact text", () => {
    assert.strictEqual(permissionDeniedMessage('fileSystem'), 'permission-denied: "fileSystem" is not enabled in board-manifest.json');
  });

  test('invalid entry or no manifest asks nothing', () => {
    const entry = { ...makeBoardEntry('a', { execute: true }), manifest: undefined };
    assert.strictEqual(computeEffectiveGrant(entry, undefined, true, undefined).state, 'none');
    const invalid = { ...makeBoardEntry('a', { execute: true }), status: 'invalid' as const };
    assert.strictEqual(computeEffectiveGrant(invalid, undefined, true, undefined).state, 'none');
  });

  test('ungranted, granted and denied', () => {
    const permissions = { execute: true, fileSystem: 'full' };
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
    const permissions = { execute: true, fileSystem: 'full' };
    const stored = grantFor(permissions);
    const workspace = computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), stored, false, undefined);
    assert.strictEqual(workspace.state, 'restricted');
    assert.ok(!workspace.allows('execute'));
    assert.ok(!workspace.allows('fs.read'), 'every file-system scope is dropped');
    for (const source of ['folders', 'global'] as const) {
      const other = computeEffectiveGrant(makeBoardEntry('a', permissions, { source }), stored, false, undefined);
      assert.strictEqual(other.state, 'granted', source);
    }
    const trusted = computeEffectiveGrant(makeBoardEntry('a', permissions, { source: 'workspace' }), stored, true, undefined);
    assert.strictEqual(trusted.state, 'granted');
  });

  test('Restricted Mode: a workspace board asking only for "board" is restricted too (decision 9.2)', () => {
    const entry = makeBoardEntry('a', { fileSystem: 'board' }, { source: 'workspace' });
    const grant = computeEffectiveGrant(entry, undefined, false, undefined);
    assert.strictEqual(grant.state, 'restricted');
    assert.ok(!grant.allows('fs.read'));
    assert.ok(!grant.allows('fs.write'));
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

suite('effectiveGrant: boards from the workspace board list', () => {
  test('a workspace board outside .boards/ (persephoneBoards.workspaceBoards) is restricted in an untrusted workspace and ungranted once trusted', () => {
    const permissions = { network: 'full' };
    const entry = makeBoardEntry('listed', permissions, { source: 'workspace', folder: '/work/proj/tools/listed' });
    assert.strictEqual(computeEffectiveGrant(entry, undefined, false, undefined).state, 'restricted');
    assert.strictEqual(computeEffectiveGrant(entry, grantFor(permissions), false, undefined).state, 'restricted');
    assert.strictEqual(computeEffectiveGrant(entry, undefined, true, undefined).state, 'ungranted');
    assert.strictEqual(computeEffectiveGrant(entry, grantFor(permissions), true, undefined).state, 'granted');
  });
});
