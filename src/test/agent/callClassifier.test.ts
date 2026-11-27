import * as assert from 'assert';
import type { AgentMember } from '../../agent/agentMember';
import { createAgentTree, NODE_ENTRIES } from '../../agent/agentTree';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCall } from '../../agent/callClassifier';
import { SeenKindsSession } from '../../agent/seenKindsSession';

interface Fixture {
  root: IAiVisible;
  calls: string[];
}

function makeFixture(): Fixture {
  const calls: string[] = [];
  const members: AgentMember[] = [
    { name: 'search', kind: 'method', summary: 'Searches', readOnly: true },
    { name: 'run', kind: 'method', summary: 'Runs' },
    { name: 'name', kind: 'property', summary: 'A name', writable: true },
  ];
  const node: IAiVisible = {
    aiVision: {
      kind: 'Thing',
      summary: 'Thing',
      members,
      index: (key) => (key === 'one' ? node : undefined),
    },
  };
  Object.defineProperties(node, {
    search: { value: () => { calls.push('search'); return ['hit']; } },
    run: { value: () => { calls.push('run'); return 'ran'; } },
  });
  const root: IAiVisible = {
    aiVision: { kind: 'Root', summary: 'Root', members: [{ name: 'thing', kind: 'property', summary: 'Thing', node: true }] },
  };
  Object.defineProperty(root, 'thing', { get: () => node });
  return { root, calls };
}

suite('callClassifier', () => {
  test('classification table', async () => {
    const { root } = makeFixture();
    const cases: [Parameters<typeof classifyCall>[0], string][] = [
      [{ path: '' }, 'read'],
      [{ path: 'thing' }, 'read'],
      [{ path: 'thing.$help' }, 'read'],
      [{ path: 'thing.run' }, 'read'],
      [{ path: 'thing.search', args: ['x'] }, 'read'],
      [{ path: 'thing.search("x")' }, 'read'],
      [{ path: 'thing.run', args: [] }, 'method'],
      [{ path: 'thing.run()' }, 'method'],
      [{ path: 'thing.name', args: ['x'] }, 'read'],
      [{ path: 'thing.name', value: 'z' }, 'assign'],
      [{ path: 'thing.name', value: null }, 'assign'],
      [{ path: 'thing.nope', args: [] }, 'method'],
      [{ path: 'nope.search', args: [] }, 'method'],
      [{ path: 'thing.search().x' }, 'method'],
      [{ path: 'thing["one"].search', args: [] }, 'read'],
      [{ path: 'thing["one"].run', args: [] }, 'method'],
      [{ path: 'thing["zzz"].search', args: [] }, 'method'],
      [{ path: 'a.[[[(' }, 'read'],
    ];
    for (const [input, expected] of cases) {
      assert.strictEqual(await classifyCall(input, root), expected, JSON.stringify(input));
    }
  });

  test('classification invokes nothing', async () => {
    const { root, calls } = makeFixture();
    await classifyCall({ path: 'thing.run()' }, root);
    await classifyCall({ path: 'thing.search', args: [] }, root);
    assert.deepStrictEqual(calls, []);
  });

  test('Restricted Mode: readOnly runs, mutating is refused and not executed', async () => {
    const fixture = makeFixture();
    const adapter = createCallAdapter({ root: fixture.root, isTrusted: () => false, session: new SeenKindsSession() });
    assert.strictEqual((await adapter.invoke({ path: 'thing.search', args: ['x'] })).isError, false);
    assert.strictEqual((await adapter.invoke({ path: 'thing.search("x")' })).isError, false);
    const refused = await adapter.invoke({ path: 'thing.run', args: [] });
    assert.strictEqual(refused.isError, true);
    assert.deepStrictEqual(fixture.calls, ['search', 'search']);
  });

  test('walks through the real agent tree (provide)', async () => {
    const { root: thing, calls } = makeFixture();
    const node = (thing as unknown as { thing: IAiVisible }).thing;
    const tree = createAgentTree([...NODE_ENTRIES, { name: 'thing', summary: 'Thing', create: () => node }]);
    assert.strictEqual(await classifyCall({ path: 'thing.search', args: ['x'] }, tree), 'read');
    assert.strictEqual(await classifyCall({ path: 'thing.run', args: [] }, tree), 'method');
    const adapter = createCallAdapter({ root: tree, isTrusted: () => false, session: new SeenKindsSession() });
    assert.strictEqual((await adapter.invoke({ path: 'thing.search', args: ['x'] })).isError, false);
    assert.deepStrictEqual(calls, ['search']);
  });
});
