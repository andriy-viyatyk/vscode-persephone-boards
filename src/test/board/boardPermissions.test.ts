import * as assert from 'assert';
import {
  BoardPermissionQuery,
  canonicalRequestKey,
  describeRequest,
  isPrivileged,
  normalizePermissions,
  permissionIssues,
  requestAllows,
  requestFromFlags,
  unprivilegedPart,
  type PrivilegedRequest,
} from '../../board/boardPermissions';

const requestOf = (raw: unknown): PrivilegedRequest => requestFromFlags(normalizePermissions(raw).flags);

suite('boardPermissions', () => {
  test('absent, array and non-object deny everything and are undeclared', () => {
    for (const input of [undefined, [], ['service'], 'x', null, 5]) {
      const normalized = normalizePermissions(input);
      assert.strictEqual(normalized.declared, false);
      const query = new BoardPermissionQuery(normalized);
      assert.ok(!query.allows('execute'));
      assert.ok(!query.allows('service'));
      assert.ok(!query.allows('clipboardRead'));
      assert.strictEqual(query.fileSystemMode(), false);
      assert.strictEqual(query.networkMode(), false);
    }
  });

  test('an object with all-false flags is declared and denies everything', () => {
    const normalized = normalizePermissions({ execute: false, fileSystem: false, network: false });
    assert.strictEqual(normalized.declared, true);
    const query = new BoardPermissionQuery(normalized);
    assert.ok(query.isDeclared());
    assert.strictEqual(query.allows('execute'), false);
    assert.strictEqual(query.fileSystemMode(), false);
  });

  test('unknown fileSystem / network values become false', () => {
    const { flags } = normalizePermissions({ fileSystem: 'weird', network: 'sure', execute: 'yes' });
    assert.strictEqual(flags.fileSystem, false);
    assert.strictEqual(flags.network, false);
    assert.strictEqual(flags.execute, false);
  });

  test('valid modes are kept', () => {
    const query = BoardPermissionQuery.fromManifest({ fileSystem: 'board', network: 'internet', themes: true });
    assert.strictEqual(query.fileSystemMode(), 'board');
    assert.strictEqual(query.networkMode(), 'internet');
    assert.ok(query.allows('fileSystem'));
    assert.ok(query.allows('themes'));
  });

  test('fileSystem accepts board, workspace and full; fileSystemWrite and execute parse', () => {
    for (const scope of ['board', 'workspace', 'full'] as const) {
      assert.strictEqual(normalizePermissions({ fileSystem: scope }).flags.fileSystem, scope);
    }
    const { flags } = normalizePermissions({ fileSystem: 'workspace', fileSystemWrite: true, execute: true });
    assert.strictEqual(flags.fileSystemWrite, true);
    assert.strictEqual(flags.execute, true);
    assert.strictEqual(normalizePermissions({ fileSystemWrite: 'yes' }).flags.fileSystemWrite, false);
    assert.ok(BoardPermissionQuery.fromManifest({ fileSystem: 'workspace' }).allows('fileSystem'));
  });

  test('fileSystemWrite is forced false without a fileSystem scope', () => {
    assert.deepStrictEqual(requestOf({ fileSystemWrite: true }), { fileSystem: false, fileSystemWrite: false, execute: false, network: false });
    assert.strictEqual(requestOf({ fileSystem: 'board', fileSystemWrite: true }).fileSystemWrite, true);
  });

  test('isPrivileged table', () => {
    const table: [unknown, boolean][] = [
      [{}, false],
      [{ fileSystem: 'board' }, false],
      [{ fileSystem: 'workspace' }, true],
      [{ fileSystem: 'full' }, true],
      [{ fileSystem: 'board', fileSystemWrite: true }, true],
      [{ execute: true }, true],
      [{ network: 'internet' }, true],
      [{ network: 'full' }, true],
      [{ network: 'weird' }, false],
      [{ fileSystemWrite: true }, false],
      [{ themes: true, clipboardRead: true, service: true }, false],
    ];
    for (const [raw, expected] of table) {
      assert.strictEqual(isPrivileged(requestOf(raw)), expected, JSON.stringify(raw));
    }
  });

  test('unprivilegedPart keeps only the read-only board scope', () => {
    assert.deepStrictEqual(unprivilegedPart(requestOf({ fileSystem: 'board', fileSystemWrite: true, execute: true })), {
      fileSystem: 'board',
      fileSystemWrite: false,
      execute: false,
      network: false,
    });
    assert.deepStrictEqual(unprivilegedPart(requestOf({ fileSystem: 'workspace', execute: true, network: 'full' })), {
      fileSystem: false,
      fileSystemWrite: false,
      execute: false,
      network: false,
    });
  });

  test('requestAllows per need', () => {
    const request = requestOf({ fileSystem: 'workspace', execute: true });
    assert.ok(requestAllows(request, 'fs.read'));
    assert.ok(!requestAllows(request, 'fs.write'));
    assert.ok(requestAllows(request, 'execute'));
    assert.ok(!requestAllows(requestOf({}), 'fs.read'));
    assert.ok(!requestAllows(request, 'network'));
    assert.ok(requestAllows(requestOf({ network: 'internet' }), 'network'));
    assert.ok(requestAllows(requestOf({ network: 'full' }), 'network'));
  });

  test('network participates in the request key; requests without it keep their exact old key', () => {
    assert.strictEqual(canonicalRequestKey(requestOf({ network: 'internet' })), 'net=internet');
    assert.strictEqual(canonicalRequestKey(requestOf({ network: 'full' })), 'net=full');
    assert.strictEqual(canonicalRequestKey(requestOf({ fileSystem: 'workspace', fileSystemWrite: true, execute: true, network: 'internet' })), 'fs=workspace;write;exec;net=internet');
    assert.strictEqual(canonicalRequestKey(requestOf({ fileSystem: 'workspace', fileSystemWrite: true, execute: true })), 'fs=workspace;write;exec');
    assert.notStrictEqual(canonicalRequestKey(requestOf({ network: 'internet' })), canonicalRequestKey(requestOf({ network: 'full' })));
  });

  test('canonicalRequestKey is stable and distinguishes requests', () => {
    assert.strictEqual(canonicalRequestKey(requestOf({})), 'none');
    assert.strictEqual(canonicalRequestKey(requestOf({ fileSystem: 'workspace', fileSystemWrite: true, execute: true })), 'fs=workspace;write;exec');
    assert.strictEqual(
      canonicalRequestKey(requestOf({ execute: true, fileSystem: 'full' })),
      canonicalRequestKey(requestOf({ fileSystem: 'full', execute: true })),
    );
    assert.notStrictEqual(canonicalRequestKey(requestOf({ fileSystem: 'workspace' })), canonicalRequestKey(requestOf({ fileSystem: 'full' })));
  });

  test('describeRequest uses plain words and never flag names', () => {
    const lines = describeRequest(requestOf({ fileSystem: 'workspace', fileSystemWrite: true, execute: true }));
    assert.deepStrictEqual(lines, [
      'Read files in the open workspace folders',
      'Change those files as well, which can change what runs in this workspace',
      'Run programs and scripts on this computer, including shell commands',
    ]);
    assert.deepStrictEqual(describeRequest(requestOf({ fileSystem: 'board' })), ["Read files inside the board's own folder"]);
    assert.deepStrictEqual(describeRequest(requestOf({ fileSystem: 'full' })), ['Read files anywhere on this computer']);
    assert.deepStrictEqual(describeRequest(requestOf({})), []);
    assert.deepStrictEqual(describeRequest(requestOf({ network: 'internet' })), ['Load data from the internet (not from this computer or your local network)']);
    assert.deepStrictEqual(describeRequest(requestOf({ network: 'full' })), ['Connect to any network address, including this computer and your local network']);
  });

  test('permissionIssues: unknown fileSystem, write without scope', () => {
    assert.deepStrictEqual(permissionIssues({ fileSystem: 'weird' }).map((i) => i.field), ['permissions.fileSystem']);
    assert.deepStrictEqual(permissionIssues({ fileSystemWrite: true }).map((i) => i.field), ['permissions.fileSystemWrite']);
    assert.deepStrictEqual(permissionIssues({ fileSystem: 'board', fileSystemWrite: true }), []);
    assert.deepStrictEqual(permissionIssues({ fileSystem: false }), []);
    assert.deepStrictEqual(permissionIssues(undefined), []);
  });
});
