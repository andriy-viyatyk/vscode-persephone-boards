/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCall } from '../../agent/callClassifier';
import { createPagesNode } from '../../agent/nodes/pagesNode';
import { PAGE_CONTENT_NOTICE } from '../../agent/pageContent';
import { parseScreenshotOptions, SHOT_HELP } from '../../agent/pageScreenshot';
import { splitImage } from '../../agent/resultImage';
import { SeenKindsSession } from '../../agent/seenKindsSession';
import { codedError, FakePagesPort, pageRecord, shotAnswer } from './fakeBoardPorts';

function setup() {
  const port = new FakePagesPort();
  port.records = [pageRecord('p1', 'alpha'), pageRecord('p2', 'beta', { kind: 'view', slot: 'sidebar1', visible: false })];
  const node = createPagesNode({ port });
  const page = (id: string): any => node.aiVision.index!(id) as any;
  const root = { aiVision: { kind: 'Root', summary: 'r', members: [{ name: 'pages', kind: 'property' as const, summary: 's', node: true }], provide: (name: string) => (name === 'pages' ? { value: node } : undefined) } };
  return { port, node, page, root };
}

suite('pageScreenshot', () => {
  test('the member is listed, read-only, and classified as a read', async () => {
    const { page, root } = setup();
    const member = (page('p1').aiVision.members as any[]).find((entry) => entry.name === 'screenshot');
    assert.strictEqual(member.kind, 'method');
    assert.strictEqual(member.readOnly, true);
    assert.ok(String(member.summary).includes('untrusted'));
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].screenshot', args: [] }, root), 'read');
    assert.strictEqual(await classifyCall({ path: 'pages["p1"].screenshot({"fullPage":true})' }, root), 'read');
    assert.ok(String(page('p1').aiVision.help).includes(SHOT_HELP.trim().slice(0, 40)));
  });

  test('options: defaults, normalisation and errors that carry an example', () => {
    assert.deepStrictEqual(parseScreenshotOptions(undefined), { format: 'png', maxEdge: 1568 });
    assert.deepStrictEqual(parseScreenshotOptions({ target: { ref: 'e3' }, format: 'jpeg', quality: 60, maxEdge: 500 }), { target: 'e3', format: 'jpeg', quality: 60, maxEdge: 500 });
    assert.deepStrictEqual(parseScreenshotOptions({ fullPage: true }), { fullPage: true, format: 'png', maxEdge: 1568 });
    const bad: [unknown, RegExp][] = [
      [{ format: 'gif' }, /format/],
      [{ maxEdge: 10 }, /maxEdge/],
      [{ quality: 50 }, /"jpeg" only/],
      [{ target: '#a', fullPage: true }, /cannot be combined/],
      [{ page: 'p1' }, /page/],
      [{ target: 'text=Go' }, /locator engine/],
      ['png', /options/],
    ];
    for (const [options, pattern] of bad) {
      assert.throws(() => parseScreenshotOptions(options), (error: Error) => pattern.test(error.message) && error.message.includes('boards.pages["p1"].screenshot('), JSON.stringify(options));
    }
  });

  test('result record: image on top level, envelope order, metadata, splitImage', async () => {
    const { port, page } = setup();
    port.shot = shotAnswer({ width: 640, height: 480, scale: 0.8, notes: ['1 iframe not drawn'], truncated: true });
    const result = await page('p1').screenshot({ target: '#chart', maxEdge: 640 });
    assert.deepStrictEqual(Object.keys(result).slice(0, 4), ['type', 'page', 'untrusted', 'board']);
    assert.strictEqual(result.type, 'image');
    assert.strictEqual(result.untrusted, PAGE_CONTENT_NOTICE);
    assert.strictEqual(result.page, 'p1');
    assert.strictEqual(result.board, 'alpha');
    assert.strictEqual(result.target, '#chart');
    assert.strictEqual(result.width, 640);
    assert.strictEqual(result.bytes, port.shot.bytes.length);
    assert.strictEqual(result.mimeType, 'image/png');
    assert.ok(String(result.coordinates).includes('region origin'));
    assert.strictEqual(result.truncated, true);
    assert.strictEqual(result.notes.length, 2);
    assert.deepStrictEqual(port.calls.at(-1)?.args, ['p1', { target: '#chart', format: 'png', maxEdge: 640 }]);
    const split = splitImage({ path: 'pages["p1"].screenshot', result });
    assert.ok(split);
    assert.strictEqual(split.bytes.length, port.shot.bytes.length);
    assert.strictEqual((split.metadata as any).data, undefined);
  });

  test('through the call adapter an image part with bytes metadata comes back, also in Restricted Mode', async () => {
    const { root } = setup();
    for (const isTrusted of [true, false]) {
      const adapter = createCallAdapter({ root, isTrusted: () => isTrusted, session: new SeenKindsSession() });
      const outcome = await adapter.invoke({ path: 'pages["p1"].screenshot', args: [{ maxEdge: 800 }] });
      assert.strictEqual(outcome.isError, false, outcome.blocks.join(' '));
      assert.strictEqual(outcome.images.length, 1);
      assert.strictEqual(outcome.images[0].mimeType, 'image/png');
      const text = outcome.blocks.join('\n');
      assert.ok(text.includes('"bytes"') && !text.includes('"data"'), text);
    }
  });

  test('a hidden page gives not-visible and never asks the port', async () => {
    const { port, page } = setup();
    await assert.rejects(page('p2').screenshot(), /hidden tab or view.*open\(\).*\[not-visible\]/s);
    assert.strictEqual(port.calls.filter((call) => call.method === 'screenshot').length, 0);
  });

  test('option errors are thrown before the page is resolved; coded failures get recovery text', async () => {
    const { port, page } = setup();
    await assert.rejects(page('p1').screenshot({ format: 'gif' }), /format/);
    port.failure = codedError('shot-unavailable', 'the rasterizer script could not be loaded');
    await assert.rejects(page('p1').screenshot(), /\[shot-unavailable\].*try reload\(\)/s);
    port.failure = codedError('busy', 'another screenshot');
    await assert.rejects(page('p1').screenshot(), /\[busy\].*wait and retry/s);
    port.failure = codedError('not-found', 'no element matches "#x"');
    await assert.rejects(page('p1').screenshot({ target: '#x' }), /\[not-found\]/);
  });
});
