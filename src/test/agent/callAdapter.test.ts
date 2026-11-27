import * as assert from 'assert';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import { createCallAdapter } from '../../agent/callAdapter';
import { capBlocks } from '../../agent/resultText';
import { SeenKindsSession } from '../../agent/seenKindsSession';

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
      ],
    },
  };
  Object.defineProperties(leaf, {
    run: { value: () => { calls.push('run'); return 'ran'; } },
    boom: { value: () => { throw new Error('kaput'); } },
    big: { value: 'x'.repeat(5000) },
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
});
