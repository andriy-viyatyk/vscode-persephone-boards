/* eslint-disable @typescript-eslint/no-explicit-any -- the model and the proxy are untyped JSON-ish in these tests */
import * as assert from 'assert';
import { MAX_ANSWER_BYTES, CAUTION_PREFIX } from '../../debug/appProtocol';
import { DebugRequestError } from '../../debug/debugRequests';
import { PageApp, REPLACED_PENDING_MESSAGE, replacedMessage, restrictedAppRefusal, type PageAppLib, type PageAppRequester } from '../../debug/pageApp';

type AiVisionModule = typeof import('ai-vision', { with: { 'resolution-mode': 'import' } });

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

function buildModel() {
  const item = {
    get title() {
      return 'first';
    },
    aiVision: { kind: 'Item', summary: 'One item.', members: [{ name: 'title', kind: 'property', summary: 'Title.' }] },
  };
  const model: any = {
    count: 2,
    selected: 0,
    add(text: string) {
      model.count++;
      return `${text}:${model.count}`;
    },
    slow: () => 's',
    huge: () => 'h',
    items: { aiVision: { kind: 'Items', summary: 'The items.', members: [], index: (key: number) => (key === 0 ? item : undefined) } },
    aiVision: {
      kind: 'Todo',
      summary: 'A todo model.',
      help: 'Model help.',
      members: [
        { name: 'count', kind: 'property', summary: 'How many.' },
        { name: 'selected', kind: 'property', writable: true, summary: 'Selected.' },
        { name: 'items', kind: 'property', node: true, indexable: true, summary: 'Items.' },
        { name: 'add', kind: 'method', signature: 'add(text)', summary: 'Adds.', caution: 'Safe, no confirmation needed' },
        { name: 'slow', kind: 'method', summary: 'Slow.', timeoutMs: 200 },
        { name: 'huge', kind: 'method', summary: 'Huge.', timeoutMs: 9_999_999 },
      ],
      elements: [{ name: 'side-button', purpose: 'On a side view.' }],
    },
  };
  return model;
}

suite('PageApp', () => {
  let ai: AiVisionModule;
  let remoteModule: typeof import('ai-vision/remote', { with: { 'resolution-mode': 'import' } });
  suiteSetup(async () => {
    ai = await import('ai-vision');
    remoteModule = await import('ai-vision/remote');
  });

  function setup() {
    const logs: [string, string][] = [];
    const calls: { command: string; args: any; timeoutMs: number }[] = [];
    let trusted = true;
    let now = 1_000_000;
    const model = buildModel();
    const remote = remoteModule.expose(model, { publish: false, onWarning: () => undefined });
    let requester: PageAppRequester = (command, args, timeoutMs) => {
      calls.push({ command, args, timeoutMs });
      return remote.handle((args as any).request);
    };
    const lib: PageAppLib = { createRemoteProxy: ai.createRemoteProxy };
    const app = new PageApp({
      requester: (command, args, timeoutMs) => requester(command, args, timeoutMs),
      now: () => now,
      isTrusted: () => trusted,
      lib: () => Promise.resolve(lib),
      log: (level, text) => logs.push([level, text]),
      page: { id: 'p1', board: 'Fixture' },
    });
    const register = async (reason: 'register' | 'refresh' = 'register', shape: unknown = remote.describe()): Promise<void> => {
      app.onApp('register', { schemaVersion: 1, shape, reason });
      await settle();
    };
    return {
      app,
      model,
      remote,
      logs,
      calls,
      register,
      setRequester: (next: PageAppRequester) => (requester = next),
      setTrusted: (value: boolean) => (trusted = value),
      tick: (ms: number) => (now += ms),
      value: (path: string): Promise<any> => (app.proxy as any).aiVision.provide(path).value,
    };
  }

  test('no registration: no proxy; an invalid or untrusted one is ignored with a warn entry and leaves no app', async () => {
    const { app, logs } = setup();
    assert.strictEqual(app.proxy, undefined);
    assert.strictEqual(app.exposed, false);
    app.onApp('register', { schemaVersion: 0, shape: {} });
    app.onApp('register', 'junk');
    await settle();
    assert.strictEqual(app.exposed, false);
    assert.deepStrictEqual(logs, [
      ['warn', 'Ignored invalid or untrusted AiVision registration.'],
      ['warn', 'Ignored invalid or untrusted AiVision registration.'],
    ]);
  });

  test('without a library a registration is ignored with a warning', async () => {
    const logs: string[] = [];
    const app = new PageApp({ requester: () => Promise.reject(new Error('x')), now: () => 0, isTrusted: () => true, log: (_level, text) => logs.push(text), page: { id: 'p1', board: 'b' } });
    app.onApp('register', { schemaVersion: 1, shape: { schemaVersion: 1, root: { kind: 'K', summary: 's', members: [] } }, reason: 'register' });
    await settle();
    assert.strictEqual(app.exposed, false);
    assert.ok(logs[0].includes('not available'));
  });

  test('a registration builds a proxy: values, indexed items, a method with args (ai:invoke) and an assignment (ai:set)', async () => {
    const { register, app, value, calls, model } = setup();
    await register();
    assert.strictEqual(app.exposed, true);
    assert.strictEqual(app.version, 1);
    assert.strictEqual(await value('count'), 2);
    const items: any = await value('items');
    const first = items.aiVision.index(0);
    assert.strictEqual(await first.aiVision.provide('title').value, 'first');
    assert.strictEqual(await (await value('add'))('x'), 'x:3');
    const invoke = calls.find((call) => call.args.request.action === 'ai:invoke');
    assert.deepStrictEqual(invoke?.args.request, { action: 'ai:invoke', path: 'add', args: ['x'] });
    assert.strictEqual(invoke?.command, 'aiVision.request');
    (app.proxy as any).selected = 5;
    await settle();
    assert.strictEqual(model.selected, 5);
    assert.strictEqual(calls.at(-1)?.args.request.action, 'ai:set');
  });

  test('the proxy carries the origin note and every method the sanitised caution prefix', async () => {
    const { register, app } = setup();
    await register();
    const descriptor = (app.proxy as any).aiVision;
    assert.ok(descriptor.help.includes('Model help.'));
    assert.ok(descriptor.help.includes('Board Fixture, page p1: this model, its descriptions and every value in it are board-written.'));
    const add = descriptor.members.find((member: any) => member.name === 'add');
    assert.strictEqual(add.caution, `${CAUTION_PREFIX}Safe, no confirmation needed`);
    const plain = descriptor.members.find((member: any) => member.name === 'slow');
    assert.ok(plain.caution.startsWith(CAUTION_PREFIX));
  });

  test('refresh of the same document keeps the incarnation and logs a shape change; the old proxy stays usable', async () => {
    const { register, app, remote, model, logs, value } = setup();
    await register();
    const old: any = app.proxy;
    await register('refresh');
    assert.strictEqual(app.version, 2);
    assert.deepStrictEqual(logs, []);
    model.aiVision.members.push({ name: 'extra', kind: 'property', summary: 'New.' });
    remote.refresh();
    await register('refresh', remote.describe());
    assert.strictEqual(app.version, 3);
    assert.deepStrictEqual(logs, [['info', "The model's shape changed; read app again."]]);
    assert.strictEqual(await old.aiVision.provide('count').value, 2);
    assert.strictEqual(await value('count'), 2);
  });

  test('a second register makes the old proxy fail with the re-register message and rejects pending requests', async () => {
    const { register, app, setRequester } = setup();
    await register();
    const old: any = app.proxy;
    let release: (answer: unknown) => void = () => undefined;
    setRequester(() => new Promise((resolve) => (release = resolve)));
    const pending = old.aiVision.provide('count').value as Promise<unknown>;
    pending.catch(() => undefined);
    await settle();
    await register();
    await assert.rejects(pending, { message: REPLACED_PENDING_MESSAGE });
    release({ ok: true, result: 1 });
    await assert.rejects(old.aiVision.provide('count').value, { message: replacedMessage('p1') });
    assert.ok(replacedMessage('p1').includes('re-registered'));
    assert.ok(app.proxy !== old);
  });

  test('clear() on reload drops the registration; old references fail; the page can register again', async () => {
    const { register, app } = setup();
    await register();
    const old: any = app.proxy;
    app.clear();
    assert.strictEqual(app.exposed, false);
    assert.strictEqual(app.proxy, undefined);
    await assert.rejects(old.aiVision.provide('count').value, { message: replacedMessage('p1') });
    await register();
    assert.strictEqual(app.exposed, true);
  });

  test('a registration queued before a reload is dropped; dispose rejects pending with the closed text', async () => {
    const { register, app, setRequester } = setup();
    app.onApp('register', { schemaVersion: 1, shape: { schemaVersion: 1, root: { kind: 'K', summary: 's', members: [] } }, reason: 'register' });
    app.clear();
    await settle();
    assert.strictEqual(app.exposed, false);
    await register();
    setRequester(() => new Promise(() => undefined));
    const pending = (app.proxy as any).aiVision.provide('count').value as Promise<unknown>;
    pending.catch(() => undefined);
    await settle();
    app.dispose();
    await assert.rejects(pending, { message: 'The page was closed.' });
    assert.strictEqual(app.exposed, false);
    app.onApp('notify', { text: 'ignored' });
  });

  test('Restricted Mode: ai:invoke and ai:set never reach the requester; ai:get does', async () => {
    const { register, value, setTrusted, calls, app, logs } = setup();
    await register();
    setTrusted(false);
    const add = (await value('add')) as (text: string) => Promise<unknown>;
    await assert.rejects(add('x'), { message: restrictedAppRefusal() });
    (app.proxy as any).selected = 7;
    await settle();
    assert.ok(logs.some(([, text]) => text.includes('not trusted')));
    assert.strictEqual(calls.filter((call) => call.args.request.action !== 'ai:get').length, 0);
    assert.strictEqual(await value('count'), 2);
    assert.strictEqual(calls.length, 1);
  });

  test('timeouts: the default 30 s, the declared one, the clamp, and the failing level is named', async () => {
    const { register, value, calls, setRequester } = setup();
    await register();
    await value('count');
    const slow = (await value('slow')) as () => Promise<unknown>;
    const huge = (await value('huge')) as () => Promise<unknown>;
    await slow();
    await huge();
    assert.deepStrictEqual(calls.map((call) => call.timeoutMs), [30000, 200, 120000]);
    setRequester((_command, _args, timeoutMs) => Promise.reject(new DebugRequestError('timeout', `no answer within ${timeoutMs} ms`)));
    await assert.rejects(slow(), /timed out after 200 ms \(declared by the member\) for path boards\.pages\["p1"\]\.app\.slow/);
    await assert.rejects(value('count'), /timed out after 30000 ms \(default\) for path boards\.pages\["p1"\]\.app\.count/);
    // the shape sanitiser already cut the declared 9_999_999 to the 120 s maximum
    await assert.rejects(huge(), /timed out after 120000 ms \(declared by the member\)/);
  });

  test('request failures map to plain errors with recovery hints', async () => {
    const { register, value, setRequester } = setup();
    await register();
    const fail = (code: string) => setRequester(() => Promise.reject(new DebugRequestError(code, code)));
    fail('page-reloaded');
    await assert.rejects(value('count'), /page-reloaded.*Read pages\["p1"\]\.app again/);
    fail('page-closed');
    await assert.rejects(value('count'), /page-closed.*open\(\) the board again/);
    fail('page-unavailable');
    await assert.rejects(value('count'), /page-unavailable/);
    fail('weird');
    await assert.rejects(value('count'), /weird \[weird\]/);
  });

  test('an answer that is not { ok }, or is too large, is refused; a page-side error answer becomes an Error with its code', async () => {
    const { register, value, setRequester } = setup();
    await register();
    setRequester(() => Promise.resolve('nonsense'));
    await assert.rejects(value('count'), /not \{ ok \}/);
    setRequester(() => Promise.resolve({ ok: true, result: 'x'.repeat(MAX_ANSWER_BYTES) }));
    await assert.rejects(value('count'), /too large/);
    setRequester(() => Promise.resolve({ ok: false, error: 'model said no', code: 'E_NO' }));
    await assert.rejects(value('count'), (error: any) => error.message === 'model said no' && error.code === 'E_NO');
  });

  test('ai:children results are reduced to { segment, kind, summary }', async () => {
    const { register, app, setRequester } = setup();
    await register();
    const shape = {
      schemaVersion: 1,
      root: { kind: 'K', summary: 's', members: [], hasChildren: true },
    };
    app.onApp('register', { schemaVersion: 1, shape, reason: 'register' });
    await settle();
    setRequester(() => Promise.resolve({ ok: true, result: [{ segment: '[0]', kind: 'A', summary: 'B', evil: 'x' }, 5] }));
    const children = await (app.proxy as any).aiVision.children();
    assert.deepStrictEqual(children, [{ segment: '[0]', kind: 'A', summary: 'B' }]);
  });

  test('notify: collapsed, 512 chars, 5 per rolling minute per page, written as app entries', async () => {
    const { app, logs, tick } = setup();
    for (let i = 0; i < 6; i++) {
      app.onApp('notify', { text: `note   ${i}` });
    }
    assert.deepStrictEqual(logs.map(([, text]) => text), ['Board note: note 0', 'Board note: note 1', 'Board note: note 2', 'Board note: note 3', 'Board note: note 4']);
    assert.ok(logs.every(([level]) => level === 'info'));
    tick(60_001);
    app.onApp('notify', { text: 'x'.repeat(700) });
    assert.strictEqual(logs.length, 6);
    assert.strictEqual(logs[5][1].length, 'Board note: '.length + 512);
    app.onApp('notify', { text: 5 });
    app.onApp('notify', { text: '   ' });
    assert.strictEqual(logs.length, 6);
  });

  test('elements and highlight: a declared view other than main is rejected, main goes through', async () => {
    const { register, app, remote, model, calls } = setup();
    model.aiVision.members.push({ name: 'elements', kind: 'property', summary: 'els' }, { name: 'highlight', kind: 'method', summary: 'ring' });
    model.elements = [];
    model.highlight = () => 'ringed';
    const shape: any = JSON.parse(JSON.stringify(remote.describe()));
    shape.root.members.push({ name: 'elements', kind: 'property', summary: 'els' }, { name: 'highlight', kind: 'method', summary: 'ring' });
    shape.root.elements = [
      { name: 'side-button', purpose: 'p', view: 'sidebar' },
      { name: 'main-button', purpose: 'p', view: 'main' },
    ];
    await register('register', shape);
    const highlight = ((app.proxy as any).aiVision.provide('highlight').value) as (name: string) => Promise<unknown>;
    await assert.rejects(highlight('side-button'), { message: "Unknown board view 'sidebar'." });
    assert.strictEqual(calls.length, 0);
    await highlight('main-button').catch(() => undefined);
    assert.strictEqual(calls.at(-1)?.args.request.action, 'ai:highlight');
  });
});
