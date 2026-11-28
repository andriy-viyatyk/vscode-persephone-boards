import * as assert from 'assert';
import type { AgentMember } from '../../agent/agentMember';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import {
  BOARD_CALL_DEFAULT_TIMEOUT_MS,
  BOARD_CALL_IMAGE_MESSAGE,
  BOARD_CALL_MAX_IN_FLIGHT,
  BOARD_CALL_PENDING_MESSAGE,
  BOARD_CALL_TIMEOUT_MESSAGE,
  BOARD_CALL_TOO_LARGE_MESSAGE,
  BOARD_CALL_TOO_MANY_MESSAGE,
  createBoardCallPort,
  type BoardCallPort,
} from '../../agent/boardCall';
import { blockedPathMessage } from '../../agent/boardCallFilter';
import { restrictedModeRefusal } from '../../agent/callResolve';

interface Fixture {
  root: IAiVisible;
  log: string[];
  release: Array<() => void>;
}

function makeRoot(): Fixture {
  const log: string[] = [];
  const release: Array<() => void> = [];
  const leaf: IAiVisible = {
    aiVision: {
      kind: 'Leaf',
      summary: 'A leaf',
      members: [
        { name: 'size', kind: 'property', summary: 'A number' },
        { name: 'big', kind: 'property', summary: 'Long text' },
        { name: 'nothing', kind: 'method', summary: 'Returns undefined', signature: 'nothing()' },
        { name: 'boom', kind: 'method', summary: 'Throws', signature: 'boom()' },
        { name: 'run', kind: 'method', summary: 'Runs', signature: 'run()' },
        { name: 'echo', kind: 'method', summary: 'Echoes', signature: 'echo(value)', readOnly: true } as AgentMember,
        { name: 'name', kind: 'property', summary: 'A name', writable: true },
        { name: 'position', kind: 'property', summary: 'Plain position and range data' },
        { name: 'where', kind: 'property', summary: 'Plain uri data' },
        { name: 'waiting', kind: 'method', summary: 'A dialog', signature: 'waiting()' },
        { name: 'hang', kind: 'method', summary: 'Never settles until released', signature: 'hang()' },
        { name: 'shot', kind: 'property', summary: 'An image' },
        { name: 'both', kind: 'property', summary: 'Two kinds of values' },
        { name: 'bad', kind: 'property', summary: 'Not clone-safe' },
      ],
    },
  };
  Object.defineProperties(leaf, {
    size: { value: 14 },
    big: { value: 'x'.repeat(5000) },
    nothing: { value: () => undefined },
    boom: { value: () => { throw new Error('kaput'); } },
    run: { value: () => { log.push('run'); return { ran: true }; } },
    echo: { value: (value: unknown) => value },
    name: { get: () => 'n', set: (value: unknown) => { log.push(`name=${String(value)}`); } },
    position: { value: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } } },
    where: { value: { $uri: 'file:///a.txt', fsPath: '/a.txt' } },
    waiting: { value: () => ({ executed: 'x', pending: true, note: 'still running' }) },
    hang: { value: () => new Promise<string>((resolve) => release.push(() => resolve('late'))) },
    shot: { value: { type: 'image', data: Buffer.from('abcdefghij').toString('base64'), mimeType: 'image/png' } },
    both: { value: { list: [1, 2, 3], deep: { a: { b: 'c' } } } },
    bad: { value: { n: undefined, f: () => 1 } },
  });
  const other: IAiVisible = { aiVision: { kind: 'Other', summary: 'Drives a window', members: [{ name: 'status', kind: 'property', summary: 'status' }] } };
  Object.defineProperty(other, 'status', { value: 'up' });
  const nodes: Record<string, IAiVisible> = { leaf, testInstance: other, screen: other };
  const root: IAiVisible = {
    aiVision: {
      kind: 'VsCode',
      summary: 'root',
      members: Object.keys(nodes).map((name) => ({ name, kind: 'property' as const, summary: name, node: true })),
      provide: (name) => (nodes[name] ? { value: nodes[name] } : undefined),
    },
  };
  return { root, log, release };
}

async function reject(promise: Promise<unknown>): Promise<Error & { code?: unknown }> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected a rejection');
}

suite('boardCall: createBoardCallPort', () => {
  let fx: Fixture;
  let port: BoardCallPort;
  let trusted: boolean;
  setup(() => {
    fx = makeRoot();
    trusted = true;
    port = createBoardCallPort({ root: fx.root, isTrusted: () => trusted });
  });
  const call = (path: string, options: Record<string, unknown> = {}) => port.call('b', { path, ...options });

  test('a plain value, not text blocks', async () => {
    assert.strictEqual(await call('leaf.size'), 14);
    assert.deepStrictEqual(await call('leaf.both'), { list: [1, 2, 3], deep: { a: { b: 'c' } } });
    assert.deepStrictEqual(await call('leaf.echo', { args: [{ a: [1, 'two'] }] }), { a: [1, 'two'] });
    assert.deepStrictEqual(await call('leaf.echo({"k":"v"})'), { k: 'v' });
  });

  test('plain Position / Range / Uri data comes back as is', async () => {
    assert.deepStrictEqual(await call('leaf.position'), { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } });
    assert.deepStrictEqual(await call('leaf.where'), { $uri: 'file:///a.txt', fsPath: '/a.txt' });
  });

  test('an over-long string is cut at maxLength; the default bound is far above agent size', async () => {
    const cut = (await call('leaf.big', { maxLength: 100 })) as string;
    assert.strictEqual(cut.length, 100);
    assert.strictEqual(((await call('leaf.big')) as string).length, 5000);
  });

  test('a result over the byte cap rejects with the documented text', async () => {
    const small = createBoardCallPort({ root: fx.root, isTrusted: () => true, maxBytes: 100 });
    assert.strictEqual((await reject(small.call('b', { path: 'leaf.big' }))).message, BOARD_CALL_TOO_LARGE_MESSAGE);
    assert.strictEqual(await small.call('b', { path: 'leaf.size' }), 14);
  });

  test('the resolver turns undefined into null, nested ones too; functions are dropped', async () => {
    assert.strictEqual(await call('leaf.nothing()'), null);
    assert.deepStrictEqual(await call('leaf.bad'), { n: null });
  });

  test('an image rejects; the resolver error text passes unchanged, with no code', async () => {
    assert.strictEqual((await reject(call('leaf.shot'))).message, BOARD_CALL_IMAGE_MESSAGE);
    const unknown = await reject(call('leaf.nope'));
    assert.ok(unknown.message.includes('nope'), unknown.message);
    assert.strictEqual(unknown.code, undefined);
    const thrown = await reject(call('leaf.boom()'));
    assert.ok(thrown.message.includes('kaput'), thrown.message);
    assert.strictEqual(thrown.code, undefined);
  });

  test('args and value together: the resolver error; a bad path syntax is the resolver error too', async () => {
    const both = await reject(call('leaf.name', { args: [], value: 'x' }));
    assert.ok(both.message.length > 0);
    assert.ok((await reject(call('leaf..'))).message.length > 0);
  });

  test('$describe and $help resolve descriptor objects', async () => {
    const root = (await call('$describe')) as Record<string, unknown>;
    assert.strictEqual(root.kind, 'VsCode');
    assert.ok(Array.isArray(root.members));
    const names = (root.members as Array<{ name: string }>).map((member) => member.name);
    assert.deepStrictEqual(names, ['leaf'], 'the window-driving nodes are not listed');
    const leaf = (await call('leaf.$describe')) as Record<string, unknown>;
    assert.strictEqual(leaf.path, 'leaf');
    assert.strictEqual(leaf.kind, 'Leaf');
    assert.strictEqual(leaf.summary, 'A leaf');
    assert.ok(Array.isArray(leaf.members) && Array.isArray(leaf.children));
    assert.ok(await call('leaf.$help'));
  });

  test('blocked paths reject before anything runs; the wrapper hides the nodes even from a path the filter cannot see', async () => {
    assert.strictEqual((await reject(call('testInstance.status'))).message, blockedPathMessage('testInstance'));
    assert.strictEqual((await reject(call('screen.$describe'))).message, blockedPathMessage('screen'));
    assert.strictEqual((await reject(call('boards.pages'))).message, blockedPathMessage('boards.pages'));
    assert.ok((await reject(call('testInstance .status'))).message.length > 0);
    assert.ok(!(await call('$describe') as { children: Array<{ path: string }> }).children.some((child) => /testInstance|screen/.test(child.path)));
  });

  test('settings keys of this extension and Workspace Trust are refused for method and assignment, both path forms', async () => {
    const protectedCalls: Array<[string, Record<string, unknown>]> = [
      ['settings.update("persephoneBoards.mcp.enabled", true)', {}],
      ['settings.update', { args: ['persephoneBoards.mcp.enabled', true] }],
      ['settings.reset("security.workspace.trust.enabled")', {}],
      ['settings.reset', { args: ['security.workspace.trust.enabled'] }],
      ['settings["persephoneBoards.mcp.enabled"]', { value: true }],
      ['settings["security.workspace.trust.enabled"]', { value: false }],
    ];
    for (const [path, options] of protectedCalls) {
      const error = await reject(call(path, options));
      assert.ok(error.message.startsWith('persephone.call() cannot reach "settings['), `${path}: ${error.message}`);
    }
  });

  test('Restricted Mode: reads work, methods and assignments are refused with the adapter text', async () => {
    trusted = false;
    assert.strictEqual(await call('leaf.size'), 14);
    assert.ok(await call('leaf.$help'));
    assert.strictEqual((await reject(call('leaf.run()'))).message, restrictedModeRefusal('leaf.run()'));
    assert.strictEqual((await reject(call('leaf.name', { value: 'z' }))).message, restrictedModeRefusal('leaf.name'));
    assert.deepStrictEqual(fx.log, []);
    trusted = true;
    assert.deepStrictEqual(await call('leaf.run()'), { ran: true });
    assert.deepStrictEqual(fx.log, ['run']);
  });

  test('a pending answer rejects with the proposed text', async () => {
    assert.strictEqual((await reject(call('leaf.waiting()'))).message, BOARD_CALL_PENDING_MESSAGE);
  });

  test('timeout: the per-call timeoutMs rejects "Request timed out." and the work is not cancelled; the default is 30 s', async () => {
    assert.strictEqual(BOARD_CALL_DEFAULT_TIMEOUT_MS, 30_000);
    const error = await reject(call('leaf.hang()', { timeoutMs: 30 }));
    assert.strictEqual(error.message, BOARD_CALL_TIMEOUT_MESSAGE);
    assert.strictEqual(fx.release.length, 1, 'the method was started and is still pending');
    fx.release[0]();
    const short = createBoardCallPort({ root: fx.root, isTrusted: () => true, defaultTimeoutMs: 30 });
    assert.strictEqual((await reject(short.call('b', { path: 'leaf.hang()' }))).message, BOARD_CALL_TIMEOUT_MESSAGE);
  });

  test('at most 8 calls in flight per board; a slot frees when the work settles; other boards are independent', async () => {
    assert.strictEqual(BOARD_CALL_MAX_IN_FLIGHT, 8);
    const running = Array.from({ length: 8 }, () => port.call('b', { path: 'leaf.hang()' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.strictEqual((await reject(port.call('b', { path: 'leaf.size' }))).message, BOARD_CALL_TOO_MANY_MESSAGE);
    assert.strictEqual(await port.call('other', { path: 'leaf.size' }), 14);
    fx.release.forEach((release) => release());
    assert.deepStrictEqual(await Promise.all(running), Array(8).fill('late'));
    assert.strictEqual(await port.call('b', { path: 'leaf.size' }), 14);
  });
});
