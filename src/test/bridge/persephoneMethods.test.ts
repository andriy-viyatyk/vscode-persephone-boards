// The host halves of `window.persephone`: vars, settings, notify and clipboard methods, called with a hand-made context.
import * as assert from 'assert';
import type { BoardEntry } from '../../board/boardEntry';
import { NOTIFY_TYPES, createAppMethods, type NotifyType } from '../../bridge/appMethods';
import type { BridgeMethod, BridgeServices } from '../../bridge/bridgeMethods';
import { createPersephoneSettingsMethods } from '../../bridge/persephoneSettingsMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from '../../bridge/protocol';
import { createVarsMethods, type BoardVarsPort } from '../../bridge/varsMethods';
import { computeEffectiveGrant, type EffectiveGrant } from '../../permissions/effectiveGrant';
import { fakeGrant } from '../helpers/fakeGrant';
import { makeBoardEntry } from '../helpers/testPermissions';

function call(methods: readonly BridgeMethod[], name: string, params: unknown, options: { entry?: BoardEntry; grant?: EffectiveGrant } = {}): Promise<unknown> {
  const method = methods.find((candidate) => candidate.name === name);
  assert.ok(method, `method ${name}`);
  const entry = options.entry ?? makeBoardEntry('author/board');
  return new Promise((resolve) => resolve(method.handler({ entry, params, services: {} as BridgeServices, grant: options.grant ?? fakeGrant(false) })));
}

suite('persephone vars methods', () => {
  function recordingPort() {
    const calls: unknown[][] = [];
    const port: BoardVarsPort = {
      get: async (...args) => (calls.push(['get', ...args]), 'v'),
      set: async (...args) => void calls.push(['set', ...args]),
      list: async (...args) => (calls.push(['list', ...args]), ['n1', 'n2']),
      delete: async (...args) => void calls.push(['delete', ...args]),
    };
    return { calls, methods: createVarsMethods(port) };
  }

  test('the namespace is the board identity, never a param; env only when given', async () => {
    const { calls, methods } = recordingPort();
    assert.deepStrictEqual(await call(methods, PERSEPHONE_METHODS.varGet, { name: 'a', namespace: 'evil/other' }), { value: 'v' });
    await call(methods, PERSEPHONE_METHODS.varGet, { name: 'a', env: 'prod' });
    await call(methods, PERSEPHONE_METHODS.varSet, { name: 'a', value: 'x' });
    assert.deepStrictEqual(await call(methods, PERSEPHONE_METHODS.varList, {}), { names: ['n1', 'n2'] });
    assert.deepStrictEqual(await call(methods, PERSEPHONE_METHODS.varKeys, { env: 'prod' }), { names: ['n1', 'n2'] });
    await call(methods, PERSEPHONE_METHODS.varDelete, { name: 'a', env: 'prod' });
    assert.deepStrictEqual(calls, [
      ['get', 'author/board', 'a', undefined],
      ['get', 'author/board', 'a', 'prod'],
      ['set', 'author/board', 'a', 'x', undefined],
      ['list', 'author/board', undefined],
      ['list', 'author/board', 'prod'],
      ['delete', 'author/board', 'a', 'prod'],
    ]);
  });

  test('String(x ?? "") coercion of name and value; a null env is no env', async () => {
    const { calls, methods } = recordingPort();
    await call(methods, PERSEPHONE_METHODS.varSet, { name: 5, value: null, env: null });
    await call(methods, PERSEPHONE_METHODS.varSet, {});
    await call(methods, PERSEPHONE_METHODS.varGet, undefined);
    assert.deepStrictEqual(calls, [
      ['set', 'author/board', '5', '', undefined],
      ['set', 'author/board', '', '', undefined],
      ['get', 'author/board', '', undefined],
    ]);
  });

  test('a restricted (no longer trusted) board gets the coded untrusted failure, nothing reaches the port', async () => {
    const { calls, methods } = recordingPort();
    const restricted = computeEffectiveGrant(makeBoardEntry('author/board', { execute: true }, { source: 'workspace' }), undefined, false, undefined);
    assert.strictEqual(restricted.state, 'restricted');
    await assert.rejects(
      call(methods, PERSEPHONE_METHODS.varGet, { name: 'a' }, { grant: restricted }),
      (error: unknown) => error instanceof BridgeFailure && error.boardCode === 'untrusted' && error.message === 'This board is no longer trusted.',
    );
    assert.deepStrictEqual(calls, []);
  });

  test('there is no var.show method', () => {
    assert.ok(!recordingPort().methods.some((method) => method.name.endsWith('show')));
  });
});

suite('persephone settings method', () => {
  const settings = [
    { id: 'theme', type: 'enum', default: 'dark', options: ['dark', 'light'] },
    { id: 'count', type: 'number', default: 3 },
    { id: 'tags', type: 'string', default: 'a', format: 'multiselect', options: ['a', 'b', 'c'] },
  ];
  const entry = makeBoardEntry('test/board', {}, { settings });

  function methods(stored: Record<string, unknown> = {}) {
    return createPersephoneSettingsMethods({ readStored: async (_entry, id) => stored[id] });
  }
  const failsPlain = (message: string) => (error: unknown) =>
    error instanceof BridgeFailure && error.message === message && error.boardCode === undefined;

  test('the declared default when nothing is stored; a valid stored value when it fits', async () => {
    assert.deepStrictEqual(await call(methods(), PERSEPHONE_METHODS.settingsGet, { id: 'theme' }, { entry }), { value: 'dark' });
    assert.deepStrictEqual(await call(methods({ count: 9 }), PERSEPHONE_METHODS.settingsGet, { id: 'count' }, { entry }), { value: 9 });
  });

  test('the id is trimmed first; a multiselect setting reads as its comma-joined string', async () => {
    assert.deepStrictEqual(await call(methods({ tags: 'a, c' }), PERSEPHONE_METHODS.settingsGet, { id: ' tags ' }, { entry }), { value: 'a, c' });
    assert.deepStrictEqual(await call(methods(), PERSEPHONE_METHODS.settingsGet, { id: 'tags' }, { entry }), { value: 'a' });
  });

  test('the four messages, in order, all plain', async () => {
    const get = (id: unknown, target = entry, stored: Record<string, unknown> = {}) => call(methods(stored), PERSEPHONE_METHODS.settingsGet, { id }, { entry: target });
    await assert.rejects(get(5), failsPlain('Board setting id must be a non-empty string.'));
    await assert.rejects(get('   '), failsPlain('Board setting id must be a non-empty string.'));
    await assert.rejects(call(methods(), PERSEPHONE_METHODS.settingsGet, undefined, { entry }), failsPlain('Board setting id must be a non-empty string.'));
    // the id check comes before the identity check, the identity check before "unknown"
    const anonymous: BoardEntry = { ...entry, manifest: { ...entry.manifest!, manifest: { ...entry.manifest!.manifest, author: undefined, name: undefined } } };
    await assert.rejects(get('', anonymous), failsPlain('Board setting id must be a non-empty string.'));
    await assert.rejects(get('theme', anonymous), failsPlain('Board settings require a stable board identity; missing author and name.'));
    const noAuthor: BoardEntry = { ...entry, manifest: { ...entry.manifest!, manifest: { ...entry.manifest!.manifest, author: ' ' } } };
    await assert.rejects(get('theme', noAuthor), failsPlain('Board settings require a stable board identity; missing author.'));
    const noName: BoardEntry = { ...entry, manifest: { ...entry.manifest!, manifest: { ...entry.manifest!.manifest, name: undefined } } };
    await assert.rejects(get('theme', noName), failsPlain('Board settings require a stable board identity; missing name.'));
    await assert.rejects(get('nope'), failsPlain('Unknown or malformed board setting "nope".'));
    await assert.rejects(get('he said "x"'), failsPlain('Unknown or malformed board setting "he said \\"x\\"".'));
    await assert.rejects(get('theme', entry, { theme: 'purple' }), failsPlain('Value for board setting "theme" does not match type enum.'));
    await assert.rejects(get('count', entry, { count: 'many' }), failsPlain('Value for board setting "count" does not match type number.'));
    await assert.rejects(get('tags', entry, { tags: 'a,zzz' }), failsPlain('Value for board setting "tags" does not match type string.'));
  });
});

suite('persephone app methods', () => {
  function build() {
    const notices: [string, NotifyType][] = [];
    const clipboard: string[] = [];
    const methods = createAppMethods({
      notifier: { notify: (message, type) => void notices.push([message, type]) },
      clipboard: { writeText: async (text) => void clipboard.push(text) },
    });
    return { notices, clipboard, methods };
  }

  test('notify shows valid calls, defaulting the type to info', async () => {
    const { notices, methods } = build();
    for (const type of NOTIFY_TYPES) {
      await call(methods, PERSEPHONE_METHODS.notify, { message: `m-${type}`, type, persistent: false });
    }
    await call(methods, PERSEPHONE_METHODS.notify, { message: 'plain' });
    assert.deepStrictEqual(notices, [['m-info', 'info'], ['m-success', 'success'], ['m-warning', 'warning'], ['m-error', 'error'], ['plain', 'info']]);
  });

  test('the host drop rules: no message, a bad type, a non-boolean persistent; always answers {} and never throws', async () => {
    const { notices, methods } = build();
    for (const params of [undefined, null, {}, { message: '' }, { message: 5 }, { message: 'x', type: 'fatal' }, { message: 'x', type: 5 }, { message: 'x', persistent: 'yes' }, 'text', [1]]) {
      assert.deepStrictEqual(await call(methods, PERSEPHONE_METHODS.notify, params), {}, JSON.stringify(params));
    }
    assert.deepStrictEqual(notices, []);
  });

  test('clipboard.writeText writes a string; a non-string is the exact plain failure', async () => {
    const { clipboard, methods } = build();
    assert.deepStrictEqual(await call(methods, PERSEPHONE_METHODS.clipboardWriteText, { text: 'copied' }), {});
    assert.deepStrictEqual(await call(methods, PERSEPHONE_METHODS.clipboardWriteText, { text: '' }), {});
    assert.deepStrictEqual(clipboard, ['copied', '']);
    for (const params of [{ text: 1 }, {}, undefined, { text: null }]) {
      await assert.rejects(
        call(methods, PERSEPHONE_METHODS.clipboardWriteText, params),
        (error: unknown) => error instanceof BridgeFailure && error.message === 'clipboard.writeText needs a string.' && error.boardCode === undefined,
      );
    }
    assert.strictEqual(clipboard.length, 2);
  });
});
