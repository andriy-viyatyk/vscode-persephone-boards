import * as assert from 'assert';
import { FRAGMENTS, createPersephoneApi } from '../../../webview/persephone/composePersephone';
import { createAiVisionApi } from '../../../webview/persephone/ai-vision-api';
import type { AiVisionPageLib, AiVisionRemoteLike } from '../../../webview/persephone/types';
import { FakeAppChannel, makeDeps } from './helpers';

/** The real library, loaded the way the extension host loads it (ESM from CJS). */
export async function realAiVisionLib(): Promise<AiVisionPageLib> {
  const remote = await import('ai-vision/remote');
  const dom = await import('ai-vision/dom');
  return {
    AI_VISION_SCHEMA_VERSION: remote.AI_VISION_SCHEMA_VERSION,
    expose: remote.expose,
    createElements: dom.createElements,
    highlightElement: dom.highlightElement,
  };
}

interface AiVisionApi {
  schemaVersion: number;
  expose(root: object): AiVisionRemoteLike;
  createElements(declarations: { name: string; purpose: string; view?: string }[]): { members: unknown[]; provide(name: string): { value: unknown } | undefined };
}

type Answer = { ok: boolean; [key: string]: unknown };

const modelRoot = (extra: object = {}, members: object[] = []) => ({
  count: 3,
  aiVision: { kind: 'TestRoot', summary: 'A test model.', members: [{ name: 'count', kind: 'property', summary: 'How many.' }, ...members] },
  ...extra,
});

suite('persephone.aiVision (page side)', () => {
  let lib: AiVisionPageLib;
  suiteSetup(async () => {
    lib = await realAiVisionLib();
  });

  function setup() {
    const channel = new FakeAppChannel();
    const warnings: unknown[][] = [];
    const { deps } = makeDeps({ aiVision: { lib, channel }, log: { error: () => undefined, warn: (...args: unknown[]) => void warnings.push(args) } });
    const api = (createAiVisionApi(deps).api as { aiVision: AiVisionApi }).aiVision;
    const request = (body: unknown) => channel.handlers.get('aiVision.request')!({ request: body }) as Promise<Answer>;
    return { channel, api, request, warnings };
  }

  test('the fragment owns exactly aiVision with schemaVersion, expose, createElements; it collides with a second owner', () => {
    const { api } = setup();
    assert.deepStrictEqual(Object.keys(api).sort(), ['createElements', 'expose', 'schemaVersion']);
    assert.strictEqual(api.schemaVersion, 1);
    assert.ok(createPersephoneApi(makeDeps({ aiVision: { lib, channel: new FakeAppChannel() } }).deps));
    const { deps } = makeDeps({ aiVision: { lib, channel: new FakeAppChannel() } });
    assert.throws(() => createPersephoneApi(deps, [...FRAGMENTS, () => ({ api: { aiVision: {} } })]), { message: 'Duplicate board API member aiVision.' });
  });

  test('expose posts one register with the shape; window.__aiVision stays unset', () => {
    const { channel, api } = setup();
    const wrapper = api.expose(modelRoot());
    assert.strictEqual(channel.emitted.length, 1);
    const sent = channel.emitted[0];
    assert.strictEqual(sent.event, 'register');
    const data = sent.data as { schemaVersion: number; shape: { root: { kind: string } }; reason: string };
    assert.strictEqual(data.schemaVersion, 1);
    assert.strictEqual(data.shape.root.kind, 'TestRoot');
    assert.strictEqual(data.reason, 'register');
    assert.strictEqual((globalThis as { __aiVision?: unknown }).__aiVision, undefined);
    assert.strictEqual(wrapper.schemaVersion, 1);
    assert.strictEqual(wrapper.version, 1);
  });

  test('a second expose replaces the first: the old wrapper answers "replaced" and posts nothing more', async () => {
    const { channel, api } = setup();
    const first = api.expose(modelRoot());
    const second = api.expose(modelRoot({ count: 9 }));
    assert.strictEqual(channel.emitted.length, 2);
    assert.strictEqual(channel.emitted[1].event, 'register');
    assert.deepStrictEqual(await first.handle({ action: 'ai:get', path: 'count' }), { ok: false, error: 'The AiVision remote has been replaced.' });
    first.refresh();
    first.notify('stale');
    first.dispose();
    assert.strictEqual(channel.emitted.length, 2);
    assert.deepStrictEqual(await second.handle({ action: 'ai:get', path: 'count' }), { ok: true, result: 9 });
    second.dispose();
    assert.deepStrictEqual(await second.handle({ action: 'ai:get', path: 'count' }), { ok: false, error: 'The AiVision remote has been replaced.' });
  });

  test('refresh posts reason refresh; notify posts { text }', () => {
    const { channel, api } = setup();
    const wrapper = api.expose(modelRoot());
    wrapper.refresh();
    assert.strictEqual((channel.emitted[1].data as { reason: string }).reason, 'refresh');
    assert.strictEqual(wrapper.version, 2);
    wrapper.notify('x');
    assert.deepStrictEqual(channel.emitted[2], { event: 'notify', data: { text: 'x' } });
  });

  test('a root without a descriptor throws the library text and registers nothing', () => {
    const { channel, api } = setup();
    assert.throws(() => api.expose({}), { message: 'The exposed root must carry an AiVision descriptor.' });
    assert.strictEqual(channel.emitted.length, 0);
  });

  test('createElements: duplicate name and a second set throw with the exact texts', () => {
    const { api } = setup();
    assert.throws(() => api.createElements([{ name: 'a', purpose: 'p' }, { name: 'a', purpose: 'q' }]), { message: 'Duplicate AiVision element name "a".' });
    api.createElements([{ name: 'a', purpose: 'p' }]);
    assert.throws(() => api.createElements([{ name: 'b', purpose: 'p' }]), {
      message: 'Only one complete AiVision element declaration set may be registered per frame.',
    });
  });

  test('declared element views are added to the shape elements', () => {
    const { channel, api } = setup();
    const elements = api.createElements([{ name: 'side', purpose: 'On the side', view: 'sidebar' }, { name: 'main-one', purpose: 'Main' }]);
    api.expose({
      aiVision: {
        kind: 'WithElements',
        summary: 's',
        members: elements.members,
        elements: [{ name: 'side', purpose: 'On the side' }, { name: 'main-one', purpose: 'Main' }],
        provide: elements.provide,
      },
    });
    const shape = (channel.emitted[0].data as { shape: { root: { elements: { name: string; view?: string }[] } } }).shape;
    assert.deepStrictEqual(shape.root.elements.map((element) => [element.name, element.view]), [['side', 'sidebar'], ['main-one', undefined]]);
  });

  test('the aiVision.request command: not exposed before expose, remote.handle after, a replaced answer when swapped meanwhile', async () => {
    const { channel, api, request } = setup();
    assert.deepStrictEqual(await request({ action: 'ai:get', path: '' }).then((answer) => answer.error), 'The board has not exposed an AiVision root.');
    assert.deepStrictEqual(await request('garbage'), { ok: false, error: 'The AiVision request is malformed.' });
    api.expose(modelRoot());
    assert.deepStrictEqual(await request({ action: 'ai:get', path: 'count' }), { ok: true, result: 3 });
    api.expose(modelRoot({ wait: () => new Promise((resolve) => setTimeout(() => resolve('late'), 30)) }, [{ name: 'wait', kind: 'method', summary: 'waits' }]));
    const pending = request({ action: 'ai:invoke', path: 'wait', args: [] });
    api.expose(modelRoot());
    assert.deepStrictEqual(await pending, { ok: false, error: 'The AiVision remote has been replaced.' });
    assert.strictEqual(channel.emitted.filter((entry) => entry.event === 'register').length, 3);
  });

  test('library warnings go to log.warn with the persephone.aiVision prefix', () => {
    const { api, warnings } = setup();
    api.expose({ aiVision: { kind: 'Bad', summary: 's', members: [{ name: 'a', kind: 'property', node: true, summary: 'x' }] }, a: { aiVision: { kind: 'K', summary: 's', members: [] } } });
    for (const warning of warnings) {
      assert.strictEqual(warning[0], '[persephone.aiVision]');
    }
  });
});
