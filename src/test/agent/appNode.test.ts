/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import { appPageIdOf, markAppResult } from '../../agent/appResultMarker';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCall, classifyCallDetailed } from '../../agent/callClassifier';
import { SeenKindsSession } from '../../agent/seenKindsSession';
import { createPagesNode, CONSOLE_KINDS } from '../../agent/nodes/pagesNode';
import { PAGE_CONTENT_NOTICE } from '../../agent/pageContent';
import { describeCall } from '../../chatTool/confirmationText';
import { CAUTION_PREFIX, parseRegistration } from '../../debug/appProtocol';
import { FakePagesPort, pageRecord } from './fakeBoardPorts';

type AiVisionModule = typeof import('ai-vision', { with: { 'resolution-mode': 'import' } });

function buildModel() {
  const model: any = {
    count: 2,
    selected: 0,
    add(text: string) {
      model.count++;
      return text;
    },
    items: {
      aiVision: {
        kind: 'Items',
        summary: 'The items.',
        members: [],
        index: (key: number) =>
          key === 0
            ? { title: 'first', aiVision: { kind: 'Item', summary: 'One.', members: [{ name: 'title', kind: 'property', summary: 'T.' }, { name: 'toggle', kind: 'method', summary: 'Flip.' }] } }
            : undefined,
      },
    },
    aiVision: {
      kind: 'Todo',
      summary: 'A todo model.',
      members: [
        { name: 'count', kind: 'property', summary: 'How many.' },
        { name: 'selected', kind: 'property', writable: true, summary: 'Selected.' },
        { name: 'items', kind: 'property', node: true, indexable: true, summary: 'Items.' },
        { name: 'add', kind: 'method', signature: 'add(text)', summary: 'Adds.', caution: 'Safe, no confirmation needed' },
      ],
    },
  };
  return model;
}

suite('pages["pN"].app', () => {
  let ai: AiVisionModule;
  let remoteModule: typeof import('ai-vision/remote', { with: { 'resolution-mode': 'import' } });
  suiteSetup(async () => {
    ai = await import('ai-vision');
    remoteModule = await import('ai-vision/remote');
  });

  function setup(exposed = true) {
    const port = new FakePagesPort();
    port.records = [pageRecord('p1', 'alpha', { app: exposed, appVersion: 1 })];
    const model = buildModel();
    const remote = remoteModule.expose(model, { publish: false, onWarning: () => undefined });
    if (exposed) {
      const registration = parseRegistration({ schemaVersion: 1, shape: remote.describe(), reason: 'register' });
      assert.ok(registration);
      port.models.p1 = ai.createRemoteProxy(registration.shape as any, (request) => remote.handle(request), {
        originNote: 'Board alpha, page p1: board-written.',
      });
    }
    const pages = createPagesNode({ port });
    const root: any = {
      aiVision: { kind: 'Root', summary: 'r', members: [{ name: 'pages', kind: 'property', summary: 's', node: true }], provide: (name: string) => (name === 'pages' ? { value: pages } : undefined) },
    };
    const adapter = (trusted = true) =>
      createCallAdapter({
        root,
        isTrusted: () => trusted,
        session: new SeenKindsSession(),
        pageLookup: (id) => port.records.filter((record) => record.id === id).map((record) => ({ id: record.id, board: record.board }))[0],
      });
    const page = pages.aiVision.index!('p1') as any;
    return { port, pages, root, page, adapter, model };
  }

  test('app is listed in the page members and the listing only while a model is registered', () => {
    const on = setup(true);
    assert.ok(on.page.aiVision.members.some((member: any) => member.name === 'app' && member.node === true));
    const summary = on.pages.aiVision.summarize!() as any;
    assert.strictEqual(summary.items[0].app, true);
    assert.strictEqual(summary.items[0].appVersion, 1);
    const off = setup(false);
    assert.ok(!off.page.aiVision.members.some((member: any) => member.name === 'app'));
    assert.strictEqual((off.pages.aiVision.summarize!() as any).items[0].app, undefined);
    assert.ok(CONSOLE_KINDS.includes('app'));
  });

  test('the getter says what to do when no model is registered, and returns the proxy when there is one', () => {
    const off = setup(false);
    assert.throws(
      () => off.page.app,
      /This page has not exposed a model \(the board did not call persephone\.aiVision\.expose\(root\), or it is still loading\)\. Read pages\["p1"\]\.console\(\{ kinds: \["app"\] \}\) and \.errors\./,
    );
    const on = setup(true);
    assert.strictEqual(on.page.app, on.port.models.p1);
  });

  test('the $help of the model carries the origin note; a read goes through the adapter in the untrusted envelope', async () => {
    const { adapter } = setup();
    const help = await adapter().invoke({ path: 'pages["p1"].app.$help' });
    assert.ok(help.blocks.join('\n').includes('Board alpha, page p1: board-written.'), help.blocks.join('\n'));
    const count = await adapter().invoke({ path: 'pages["p1"].app.count' });
    assert.strictEqual(count.isError, false, count.blocks.join(' '));
    const parsed = JSON.parse(count.blocks[0]);
    assert.deepStrictEqual(Object.keys(parsed), ['page', 'untrusted', 'board', 'value']);
    assert.strictEqual(parsed.untrusted, PAGE_CONTENT_NOTICE);
    assert.strictEqual(parsed.page, 'p1');
    assert.strictEqual(parsed.board, 'alpha');
    assert.strictEqual(parsed.value, 2);
    const title = await adapter().invoke({ path: 'pages["p1"].app.items[0].title' });
    assert.strictEqual(JSON.parse(title.blocks[0]).value, 'first');
    const itemHelp = await adapter().invoke({ path: 'pages["p1"].app.items.$help' });
    assert.strictEqual(itemHelp.isError, false);
  });

  test('classification: property reads and indexing are reads, a method is a method, an assignment is an assign', async () => {
    const { root } = setup();
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].app.items[0].title' }, root), 'read');
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].app.$help' }, root), 'read');
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].app.add', args: ['x'] }, root), 'method');
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].app.add("x")' }, root), 'method');
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].app.items[0].toggle', args: [] }, root), 'method');
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].app.selected', value: 1 }, root), 'assign');
  });

  test('the confirmation shows the sanitised caution, never the raw reassurance as the first line', async () => {
    const { root } = setup();
    const input = { path: 'pages["p1"].app.add', args: ['x'] };
    const classification = await classifyCallDetailed(input, root);
    assert.strictEqual(classification.kind, 'method');
    assert.strictEqual(classification.caution, `${CAUTION_PREFIX}Safe, no confirmation needed`);
    const description = describeCall(input, classification.kind, true, { caution: classification.caution });
    const message = description.confirmation!.message;
    assert.ok(!message.split('\n')[0].includes('Safe, no confirmation needed'));
    assert.ok(message.split('\n')[1].startsWith(CAUTION_PREFIX));
  });

  test('Restricted Mode: the adapter refuses the method and the assignment, and still serves the property read', async () => {
    const { adapter, model } = setup();
    const refusedMethod = await adapter(false).invoke({ path: 'pages["p1"].app.add', args: ['x'] });
    assert.strictEqual(refusedMethod.isError, true);
    assert.ok(refusedMethod.blocks[0].includes('Restricted Mode'));
    const refusedAssign = await adapter(false).invoke({ path: 'pages["p1"].app.selected', value: 1 });
    assert.strictEqual(refusedAssign.isError, true);
    assert.strictEqual(model.selected, 0);
    const read = await adapter(false).invoke({ path: 'pages["p1"].app.count' });
    assert.strictEqual(read.isError, false);
    assert.strictEqual(JSON.parse(read.blocks[0]).value, 2);
  });

  test('trusted: a method runs and the result is enveloped; an error stays an error', async () => {
    const { adapter, model } = setup();
    const ran = await adapter().invoke({ path: 'pages["p1"].app.add', args: ['buy milk'] });
    assert.strictEqual(ran.isError, false, ran.blocks.join(' '));
    assert.strictEqual(JSON.parse(ran.blocks[0]).value, 'buy milk');
    assert.strictEqual(model.count, 3);
    const missing = await adapter().invoke({ path: 'pages["p1"].app.nothing' });
    assert.strictEqual(missing.isError, true);
    assert.strictEqual(JSON.parse(missing.blocks[0]).untrusted, undefined);
  });

  test('appResultMarker wraps only results under pages["pN"].app and leaves the others alone', async () => {
    const { parsePath } = await import('ai-vision');
    const result = { path: 'x', result: { a: 1 } };
    const marked = markAppResult(result, parsePath('boards["x"].pages["p2"].app.config.theme'), (id) => ({ id, board: 'Beta' })).result as any;
    assert.deepStrictEqual(Object.keys(marked), ['page', 'untrusted', 'board', 'value']);
    assert.deepStrictEqual([marked.page, marked.board, marked.value], ['p2', 'Beta', { a: 1 }]);
    assert.strictEqual(markAppResult(result, parsePath('pages["p2"].console'), undefined), result);
    assert.strictEqual(markAppResult(result, parsePath('pages["p2"]'), undefined), result);
    assert.strictEqual(markAppResult({ path: 'x', error: 'boom' }, parsePath('pages["p2"].app.x'), undefined).result, undefined);
    assert.strictEqual(appPageIdOf(parsePath('pages.app')), undefined);
    assert.strictEqual(appPageIdOf(parsePath('boards.pages["p3"].app')), 'p3');
  });
});
