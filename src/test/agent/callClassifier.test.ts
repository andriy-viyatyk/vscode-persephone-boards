import * as assert from 'assert';
import type { AgentMember } from '../../agent/agentMember';
import { createAgentTree, NODE_ENTRIES } from '../../agent/agentTree';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCall, classifyCallDetailed } from '../../agent/callClassifier';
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
      // A path ending in an index ignores `args` in the resolver: a read, whatever the args.
      [{ path: 'thing["one"]', args: [] }, 'read'],
      [{ path: 'thing["zzz"]', args: ['x'] }, 'read'],
      [{ path: 'thing.search()["one"]', args: [] }, 'method'],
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
    assert.strictEqual((await adapter.invoke({ path: 'thing["one"]', args: [] })).isError, false);
    assert.deepStrictEqual(fixture.calls, ['search', 'search']);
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

suite('callClassifier: classifyArgs and details', () => {
  function dynamicRoot(answer: 'read' | 'method' | 'throw') {
    const seen: unknown[][] = [];
    const members: AgentMember[] = [
      {
        name: 'dyn',
        kind: 'method',
        summary: 'Dynamic',
        readOnly: false,
        caution: 'Careful with dyn.',
        classifyArgs: async (args) => {
          seen.push(args);
          if (answer === 'throw') {
            throw new Error('nope');
          }
          return answer;
        },
        describeArgs: (args) => ({ title: 'T', text: `dyn with ${JSON.stringify(args)}` }),
      },
      { name: 'both', kind: 'method', summary: 'Precedence', readOnly: true, classifyArgs: async () => 'method' },
      { name: 'plain', kind: 'method', summary: 'Plain', caution: 'Plain caution.' },
    ];
    const thing: IAiVisible = { aiVision: { kind: 'Thing', summary: 'Thing', members } };
    const root: IAiVisible = { aiVision: { kind: 'Root', summary: 'Root', members: [{ name: 'thing', kind: 'property', summary: 'Thing', node: true }] } };
    Object.defineProperty(root, 'thing', { get: () => thing });
    return { root, seen };
  }

  test('classifyArgs decides read / method; args come from input.args and from the path syntax; a throw is method', async () => {
    const reads = dynamicRoot('read');
    assert.strictEqual(await classifyCall({ path: 'thing.dyn', args: ['a'] }, reads.root), 'read');
    assert.strictEqual(await classifyCall({ path: 'thing.dyn("x")' }, reads.root), 'read');
    assert.deepStrictEqual(reads.seen, [['a'], ['x']]);
    const methods = dynamicRoot('method');
    assert.strictEqual(await classifyCall({ path: 'thing.dyn', args: [] }, methods.root), 'method');
    assert.strictEqual(await classifyCall({ path: 'thing.dyn("x")' }, methods.root), 'method');
    const throwing = dynamicRoot('throw');
    assert.strictEqual(await classifyCall({ path: 'thing.dyn', args: [] }, throwing.root), 'method');
  });

  test('classifyArgs takes precedence over readOnly', async () => {
    const { root } = dynamicRoot('read');
    assert.strictEqual(await classifyCall({ path: 'thing.both', args: [] }, root), 'method');
  });

  test('classifyCallDetailed: detail from describeArgs only for non-reads; caution for every non-read method', async () => {
    const read = await classifyCallDetailed({ path: 'thing.dyn', args: ['a'] }, dynamicRoot('read').root);
    assert.deepStrictEqual(read, { kind: 'read' });
    const method = await classifyCallDetailed({ path: 'thing.dyn', args: ['a'] }, dynamicRoot('method').root);
    assert.deepStrictEqual(method, { kind: 'method', detail: { title: 'T', text: 'dyn with ["a"]' }, caution: 'Careful with dyn.' });
    const plain = await classifyCallDetailed({ path: 'thing.plain', args: [] }, dynamicRoot('read').root);
    assert.deepStrictEqual(plain, { kind: 'method', caution: 'Plain caution.' });
    assert.deepStrictEqual(await classifyCallDetailed({ path: 'thing.nope', args: [] }, dynamicRoot('read').root), { kind: 'method' });
  });
});
