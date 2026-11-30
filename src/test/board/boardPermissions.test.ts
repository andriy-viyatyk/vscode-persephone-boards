import * as assert from 'assert';
import {
  BoardPermissionQuery,
  NO_REQUEST,
  canonicalRequestKey,
  describeRequest,
  isPrivileged,
  normalizePermissions,
  permissionIssues,
  requestAllows,
  requestFromFlags,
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
      assert.ok(!query.allows('openExternal'));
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

  test('unknown fileSystem / network values become false; flags are true only for `true`', () => {
    const { flags } = normalizePermissions({ fileSystem: 'weird', network: 'sure', execute: 'yes', openExternal: 1 });
    assert.strictEqual(flags.fileSystem, false);
    assert.strictEqual(flags.network, false);
    assert.strictEqual(flags.execute, false);
    assert.strictEqual(flags.openExternal, false);
  });

  test('valid modes are kept; the Persephone-only flags are parsed', () => {
    const query = BoardPermissionQuery.fromManifest({ fileSystem: 'board', network: 'internet', themes: true, openExternal: true });
    assert.strictEqual(query.fileSystemMode(), 'board');
    assert.strictEqual(query.networkMode(), 'internet');
    assert.ok(query.allows('fileSystem'));
    assert.ok(query.allows('themes'));
    assert.ok(query.allows('openExternal'));
  });

  test('fileSystem accepts board and full; "workspace" is false; fileSystemWrite is not a flag any more', () => {
    for (const scope of ['board', 'full'] as const) {
      assert.strictEqual(normalizePermissions({ fileSystem: scope }).flags.fileSystem, scope);
    }
    assert.strictEqual(normalizePermissions({ fileSystem: 'workspace' }).flags.fileSystem, false);
    assert.ok(!BoardPermissionQuery.fromManifest({ fileSystem: 'workspace' }).allows('fileSystem'));
    const { flags } = normalizePermissions({ fileSystem: 'board', fileSystemWrite: true, execute: true });
    assert.ok(!('fileSystemWrite' in flags));
    assert.strictEqual(flags.execute, true);
    assert.deepStrictEqual(requestOf({ fileSystemWrite: true }), NO_REQUEST);
  });

  test('isPrivileged table: all four flags, "board" included', () => {
    const table: [unknown, boolean][] = [
      [{}, false],
      [{ fileSystem: 'board' }, true],
      [{ fileSystem: 'workspace' }, false],
      [{ fileSystem: 'full' }, true],
      [{ execute: true }, true],
      [{ openExternal: true }, true],
      [{ appScripting: true }, true],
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

  test('requestAllows per need: any scope reads and writes', () => {
    const request = requestOf({ fileSystem: 'board', execute: true });
    assert.ok(requestAllows(request, 'fs.read'));
    assert.ok(requestAllows(request, 'fs.write'));
    assert.ok(requestAllows(request, 'execute'));
    assert.ok(!requestAllows(requestOf({}), 'fs.read'));
    assert.ok(!requestAllows(requestOf({}), 'fs.write'));
    assert.ok(!requestAllows(request, 'network'));
    assert.ok(!requestAllows(request, 'openExternal'));
    assert.ok(requestAllows(requestOf({ openExternal: true }), 'openExternal'));
    assert.ok(requestAllows(requestOf({ network: 'internet' }), 'network'));
    assert.ok(requestAllows(requestOf({ network: 'full' }), 'network'));
  });

  test('appScripting is acted on: request, allows, key part, prompt line; no "no effect" warning', () => {
    const request = requestOf({ appScripting: true });
    assert.strictEqual(request.appScripting, true);
    assert.ok(requestAllows(request, 'appScripting'));
    assert.ok(!requestAllows(requestOf({ execute: true }), 'appScripting'));
    assert.strictEqual(canonicalRequestKey(request), 'v2|app');
    assert.strictEqual(canonicalRequestKey(requestOf({ execute: true, appScripting: true })), 'v2|exec;app');
    assert.deepStrictEqual(describeRequest(request), ['Control VS Code: run commands, change settings, use terminals and tasks, and drive other boards.']);
    assert.deepStrictEqual(permissionIssues({ appScripting: true }), []);
  });

  test('keys of boards without appScripting are byte-identical to before US-054 (stored grants stay valid)', () => {
    for (const [raw, key] of [
      [{ execute: true }, 'v2|exec'],
      [{ fileSystem: 'board' }, 'v2|fs=board'],
      [{ openExternal: true, network: 'full' }, 'v2|net=full;ext'],
      [{ appScripting: false, fileSystem: 'full' }, 'v2|fs=full'],
    ] as const) {
      assert.strictEqual(canonicalRequestKey(requestOf(raw)), key);
    }
  });

  test('canonicalRequestKey: v2 prefix, stable, distinguishes every flag', () => {
    assert.strictEqual(canonicalRequestKey(requestOf({})), 'none');
    assert.strictEqual(canonicalRequestKey(requestOf({ fileSystem: 'board' })), 'v2|fs=board');
    assert.strictEqual(canonicalRequestKey(requestOf({ fileSystem: 'full', execute: true, network: 'internet', openExternal: true })), 'v2|fs=full;exec;net=internet;ext');
    assert.strictEqual(canonicalRequestKey(requestOf({ openExternal: true })), 'v2|ext');
    assert.strictEqual(
      canonicalRequestKey(requestOf({ execute: true, fileSystem: 'full' })),
      canonicalRequestKey(requestOf({ fileSystem: 'full', execute: true })),
    );
    const keys = [{ network: 'internet' }, { network: 'full' }, { fileSystem: 'board' }, { fileSystem: 'full' }, { execute: true }, { openExternal: true }, { appScripting: true }].map((raw) =>
      canonicalRequestKey(requestOf(raw)),
    );
    assert.strictEqual(new Set(keys).size, keys.length);
  });

  test("describeRequest: Persephone's approved lines, verbatim, in order", () => {
    assert.deepStrictEqual(describeRequest(requestOf({ fileSystem: 'board' })), [
      "Read and write files in this board's folder (including its own code) and files you pick in its dialogs.",
    ]);
    assert.deepStrictEqual(describeRequest(requestOf({ fileSystem: 'full' })), ['Read and write any file you can access.']);
    assert.deepStrictEqual(describeRequest(requestOf({ execute: true })), ['Run programs and scripts on this computer.']);
    assert.deepStrictEqual(describeRequest(requestOf({ network: 'internet' })), ['Connect to public internet services; local and private network addresses are blocked.']);
    assert.deepStrictEqual(describeRequest(requestOf({ network: 'full' })), ['Connect to the internet, this computer, and your local network.']);
    assert.deepStrictEqual(describeRequest(requestOf({ openExternal: true })), ['Open links or files in your browser or another app.']);
    assert.deepStrictEqual(describeRequest(requestOf({ openExternal: true, network: 'full', execute: true, fileSystem: 'full' })), [
      'Read and write any file you can access.',
      'Run programs and scripts on this computer.',
      'Connect to the internet, this computer, and your local network.',
      'Open links or files in your browser or another app.',
    ]);
    assert.deepStrictEqual(describeRequest(requestOf({})), []);
  });

  test('permissionIssues: fileSystem, fileSystemWrite, network and ignored flags', () => {
    const issue = (raw: unknown) => permissionIssues(raw).map((item) => [item.field, item.message]);
    assert.deepStrictEqual(issue({ fileSystem: 'workspace' }), [
      ['permissions.fileSystem', '"workspace" no longer exists; treated as false. Use openFolderDialog + rememberFolder, or "full".'],
    ]);
    assert.deepStrictEqual(issue({ fileSystem: 'weird' }), [['permissions.fileSystem', 'Unknown value; use false, "board" or "full". Treated as false.']]);
    assert.deepStrictEqual(issue({ fileSystem: 'board', fileSystemWrite: false }), [
      ['permissions.fileSystemWrite', '"fileSystemWrite" has no effect; fileSystem "board" includes write.'],
    ]);
    assert.deepStrictEqual(issue({ network: 'sure' }), [['permissions.network', 'Unknown value; use false, "internet" or "full". Treated as false.']]);
    assert.deepStrictEqual(issue({ camera: true, themes: true, service: false }), [
      ['permissions.camera', '"camera" has no effect in VS Code.'],
      ['permissions.themes', '"themes" has no effect in VS Code.'],
    ]);
    assert.deepStrictEqual(issue({ fileSystem: false, network: false, execute: true, openExternal: true, appScripting: true, fileSystem2: 'x' }), []);
    assert.deepStrictEqual(permissionIssues(undefined), []);
    assert.deepStrictEqual(permissionIssues([]), []);
  });
});
