import * as assert from 'assert';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import { createCallAdapter } from '../../agent/callAdapter';
import { MAX_IMAGE_BYTES } from '../../agent/resultImage';
import { capBlocks } from '../../agent/resultText';
import { SeenKindsSession } from '../../agent/seenKindsSession';

const IMAGE_BYTES = Buffer.from('abcdefghij'.repeat(50));

interface Fixture {
  root: IAiVisible;
  calls: string[];
}

function makeRoot(): Fixture {
  const calls: string[] = [];
  const leaf: IAiVisible = {
    aiVision: {
      kind: 'Leaf',
      summary: 'A leaf',
      members: [
        { name: 'run', kind: 'method', summary: 'Runs', signature: 'run()' },
        { name: 'name', kind: 'property', summary: 'A name', writable: true },
        { name: 'boom', kind: 'method', summary: 'Throws' },
        { name: 'big', kind: 'property', summary: 'Long text' },
        { name: 'shot', kind: 'property', summary: 'An image' },
        { name: 'shots', kind: 'property', summary: 'Images in an array' },
        { name: 'badshot', kind: 'property', summary: 'Malformed image' },
        { name: 'hugeshot', kind: 'property', summary: 'Oversized image' },
      ],
    },
  };
  Object.defineProperties(leaf, {
    run: { value: () => { calls.push('run'); return 'ran'; } },
    boom: { value: () => { throw new Error('kaput'); } },
    big: { value: 'x'.repeat(5000) },
    shot: { value: { type: 'image', data: IMAGE_BYTES.toString('base64'), mimeType: 'image/png', path: 'x' } },
    shots: { value: [{ type: 'image', data: IMAGE_BYTES.toString('base64'), mimeType: 'image/png' }] },
    badshot: { value: { type: 'image', data: '', mimeType: 'image/png' } },
    hugeshot: { value: { type: 'image', data: Buffer.alloc(MAX_IMAGE_BYTES + 1).toString('base64'), mimeType: 'image/png' } },
    name: { get: () => 'leafname', set: (value: string) => { calls.push(`name=${value}`); } },
  });
  const root: IAiVisible = {
    aiVision: {
      kind: 'Root',
      summary: 'Root',
      members: [{ name: 'leaf', kind: 'property', summary: 'The leaf', node: true }],
      overview: 'Root overview mentions leaf',
    },
  };
  Object.assign(root, { leaf });
  return { root, calls };
}

function adapterFor(fixture: Fixture, trusted = () => true, extra: { now?: () => number; maxResultChars?: number } = {}) {
  return createCallAdapter({
    root: fixture.root,
    isTrusted: trusted,
    session: new SeenKindsSession(extra.now),
    maxResultChars: extra.maxResultChars,
  });
}

suite('callAdapter', () => {
  test('no path returns the overview and member list', async () => {
    const outcome = await adapterFor(makeRoot()).invoke({});
    assert.strictEqual(outcome.isError, false);
    const text = outcome.blocks.join('\n');
    assert.ok(text.includes('leaf'), text);
  });

  test('unknown member returns the valid list and a suggestion', async () => {
    const outcome = await adapterFor(makeRoot()).invoke({ path: 'leef' });
    assert.strictEqual(outcome.isError, true);
    const text = outcome.blocks.join('\n');
    assert.ok(text.includes('leaf'), text);
    assert.ok(/Did you mean/i.test(text), text);
  });

  test('member lists are sent once per kind; an empty path resets', async () => {
    const adapter = adapterFor(makeRoot());
    const first = (await adapter.invoke({ path: 'leaf' })).blocks.join('\n');
    const second = (await adapter.invoke({ path: 'leaf' })).blocks.join('\n');
    assert.ok(first.includes('A name'), first);
    assert.ok(!second.includes('A name'), second);
    await adapter.invoke({});
    const third = (await adapter.invoke({ path: 'leaf' })).blocks.join('\n');
    assert.ok(third.includes('A name'), third);
  });

  test('idle expiry resets seen kinds', async () => {
    let now = 1000;
    const adapter = adapterFor(makeRoot(), () => true, { now: () => now });
    await adapter.invoke({ path: 'leaf' });
    now += 60_000;
    assert.ok(!(await adapter.invoke({ path: 'leaf' })).blocks.join('\n').includes('A name'));
    now += 11 * 60_000;
    assert.ok((await adapter.invoke({ path: 'leaf' })).blocks.join('\n').includes('A name'));
  });

  test('maxLength is honoured and clamped', async () => {
    const adapter = adapterFor(makeRoot());
    const small = (await adapter.invoke({ path: 'leaf.big', maxLength: 100 })).blocks[0];
    assert.ok(small.length < 1000, String(small.length));
    const huge = await adapter.invoke({ path: 'leaf.big', maxLength: 99_999_999 });
    assert.strictEqual(huge.isError, false);
  });

  test('total cap appends a note', () => {
    const blocks = capBlocks(['a'.repeat(50), 'b'.repeat(50)], 60);
    assert.strictEqual(blocks.length, 3);
    assert.strictEqual(blocks[0].length + blocks[1].length, 60);
    assert.ok(blocks[2].includes('output truncated: 60 of 100'));
    assert.deepStrictEqual(capBlocks(['abc'], 60), ['abc']);
  });

  test('adapter applies the cap', async () => {
    const outcome = await adapterFor(makeRoot(), () => true, { maxResultChars: 200 }).invoke({ path: 'leaf.big', maxLength: 50_000 });
    assert.ok(outcome.blocks[outcome.blocks.length - 1].includes('output truncated'));
  });

  test('trusted workspace runs methods and assignments', async () => {
    const fixture = makeRoot();
    const adapter = adapterFor(fixture);
    assert.strictEqual((await adapter.invoke({ path: 'leaf.run', args: [] })).isError, false);
    assert.strictEqual((await adapter.invoke({ path: 'leaf.run()' })).isError, false);
    assert.strictEqual((await adapter.invoke({ path: 'leaf.name', value: 'z' })).isError, false);
    assert.deepStrictEqual(fixture.calls, ['run', 'run', 'name=z']);
  });

  test('Restricted Mode refuses args, inline () and value but reads and $help work', async () => {
    const fixture = makeRoot();
    const adapter = adapterFor(fixture, () => false);
    for (const input of [{ path: 'leaf.run', args: [] }, { path: 'leaf.run()' }, { path: 'leaf.name', value: 'z' }]) {
      const outcome = await adapter.invoke(input);
      assert.strictEqual(outcome.isError, true);
      const text = outcome.blocks.join('\n');
      assert.ok(text.includes(input.path) && text.includes('not trusted'), text);
    }
    assert.deepStrictEqual(fixture.calls, []);
    assert.strictEqual((await adapter.invoke({ path: 'leaf' })).isError, false);
    assert.strictEqual((await adapter.invoke({ path: 'leaf.$help' })).isError, false);
    assert.strictEqual((await adapter.invoke({})).isError, false);
  });

  test('exceptions become error blocks', async () => {
    const outcome = await adapterFor(makeRoot()).invoke({ path: 'leaf.boom', args: [] });
    assert.strictEqual(outcome.isError, true);
    assert.ok(outcome.blocks.join('\n').includes('kaput'));
  });

  test('invalid input is an error block', async () => {
    const outcome = await adapterFor(makeRoot()).invoke({ path: 5 });
    assert.strictEqual(outcome.isError, true);
    assert.ok(outcome.blocks[0].includes('path'));
  });

  test('an image result becomes image bytes plus metadata text without the base64', async () => {
    const outcome = await adapterFor(makeRoot(), () => true, { maxResultChars: 100 }).invoke({ path: 'leaf.shot' });
    assert.strictEqual(outcome.isError, false);
    assert.strictEqual(outcome.images.length, 1);
    assert.deepStrictEqual(Array.from(outcome.images[0].bytes), Array.from(IMAGE_BYTES));
    assert.strictEqual(outcome.images[0].mimeType, 'image/png');
    const text = outcome.blocks.join(' ');
    assert.ok(text.includes('"path":"x"') && text.includes(`"bytes":${IMAGE_BYTES.length}`), text);
    assert.ok(!text.includes(IMAGE_BYTES.toString('base64').slice(0, 40)), text);
  });

  test('malformed and nested image-like values stay text', async () => {
    const adapter = adapterFor(makeRoot());
    for (const path of ['leaf.badshot', 'leaf.shots']) {
      const outcome = await adapter.invoke({ path });
      assert.deepStrictEqual(outcome.images, [], path);
    }
  });

  test('an image over the limit is refused', async () => {
    const outcome = await adapterFor(makeRoot()).invoke({ path: 'leaf.hugeshot' });
    assert.deepStrictEqual(outcome.images, []);
    assert.strictEqual(outcome.isError, true);
    assert.deepStrictEqual(outcome.blocks, [`Image too large: ${MAX_IMAGE_BYTES + 1} bytes (limit 8 MiB)`]);
  });

  test('readsOnly refuses a method (nothing runs) and allows a read', async () => {
    const fixture = makeRoot();
    const adapter = adapterFor(fixture);
    const refused = await adapter.invoke({ path: 'leaf.run', args: [] }, { readsOnly: true });
    assert.strictEqual(refused.isError, true);
    assert.ok(refused.blocks[0].includes('no longer one'));
    assert.deepStrictEqual(fixture.calls, []);
    const assign = await adapter.invoke({ path: 'leaf.name', value: 'z' }, { readsOnly: true });
    assert.strictEqual(assign.isError, true);
    assert.deepStrictEqual(fixture.calls, []);
    assert.strictEqual((await adapter.invoke({ path: 'leaf.big' }, { readsOnly: true })).isError, false);
    // without the option the method runs
    assert.strictEqual((await adapter.invoke({ path: 'leaf.run', args: [] })).isError, false);
    assert.deepStrictEqual(fixture.calls, ['run']);
  });
});
