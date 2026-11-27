import * as assert from 'assert';
import type { ThemeKind } from '../../bridge/protocol';
import { createBoardApi, type ThemeSource } from '../../webview/boardApi';
import { BoardBridgeError, BridgeClient } from '../../webview/bridgeClient';
import { themeKindFromClasses } from '../../webview/themeKind';

class FakeTheme implements ThemeSource {
  kind: ThemeKind | undefined = 'dark';
  subscribers = 0;
  private callbacks = new Set<() => void>();
  current(): ThemeKind | undefined {
    return this.kind;
  }
  subscribe(callback: () => void): () => void {
    this.subscribers++;
    this.callbacks.add(callback);
    return () => {
      this.subscribers--;
      this.callbacks.delete(callback);
    };
  }
  change(kind: ThemeKind): void {
    this.kind = kind;
    this.callbacks.forEach((callback) => callback());
  }
}

function makeClient(timeoutMs = 50) {
  const posted: Record<string, unknown>[] = [];
  const client = new BridgeClient({ postMessage: (message) => posted.push(message as Record<string, unknown>) }, timeoutMs);
  return { client, posted };
}

const boot = { v: 1 as const, version: '0.3.0', features: ['state' as const, 'theme' as const], themeKind: 'dark' as const };

suite('webview bridge client and boardApi', () => {
  test('request resolves, rejects with BoardBridgeError, ignores foreign traffic', async () => {
    const { client, posted } = makeClient();
    const ok = client.request('a');
    const bad = client.request('b', { x: 1 });
    client.handleMessage({ foo: 'bar' });
    client.handleMessage('x');
    client.handleMessage({ channel: 'board', v: 1, id: 1, result: 42 });
    client.handleMessage({ channel: 'board', v: 1, id: 2, error: { code: 'invalid-params', message: 'nope' } });
    client.handleMessage({ channel: 'board', v: 1, id: 99, result: 1 });
    assert.strictEqual(await ok, 42);
    await assert.rejects(bad, (e: unknown) => e instanceof BoardBridgeError && e.name === 'BoardBridgeError' && e.code === 'invalid-params');
    assert.deepStrictEqual(posted.map((m) => m.id), [1, 2]);
    assert.strictEqual(posted[1].method, 'b');
  });

  test('request times out with code internal', async () => {
    const { client } = makeClient(10);
    await assert.rejects(client.request('slow'), (e: unknown) => e instanceof BoardBridgeError && e.code === 'internal' && /did not answer/.test(e.message));
  });

  test('events reach subscribers until unsubscribed', () => {
    const { client } = makeClient();
    const seen: unknown[] = [];
    const off = client.onEvent('e', (data) => seen.push(data));
    client.handleMessage({ channel: 'board', v: 1, event: 'e', data: 1 });
    off();
    client.handleMessage({ channel: 'board', v: 1, event: 'e', data: 2 });
    assert.deepStrictEqual(seen, [1]);
  });

  test('boardApi members exist only for listed features; frozen', () => {
    const { client } = makeClient();
    const full = createBoardApi({ boot, client, theme: new FakeTheme() });
    assert.strictEqual(full.version, '0.3.0');
    assert.strictEqual(full.host, 'vscode');
    assert.deepStrictEqual([...full.features], ['state', 'theme']);
    assert.ok(full.has('state') && full.has('theme') && !full.has('fs'));
    assert.ok(Object.isFrozen(full) && Object.isFrozen(full.state) && Object.isFrozen(full.theme));
    assert.strictEqual((full as unknown as { fs?: unknown }).fs, undefined);

    const none = createBoardApi({ boot: { ...boot, features: [] }, client, theme: new FakeTheme() });
    assert.strictEqual(none.state, undefined);
    assert.strictEqual(none.theme, undefined);
    assert.ok(!none.has('state'));
  });

  test('state calls map to RPC; found:false becomes undefined, null stays null', async () => {
    const { client, posted } = makeClient();
    const api = createBoardApi({ boot, client, theme: new FakeTheme() });
    const answer = (index: number, result: unknown) => client.handleMessage({ channel: 'board', v: 1, id: posted[index].id, result });
    const get = api.state!.get('k');
    answer(0, { found: false });
    assert.strictEqual(await get, undefined);
    const getNull = api.state!.get('k');
    answer(1, { found: true, value: null });
    assert.strictEqual(await getNull, null);
    const del = api.state!.delete('k');
    answer(2, { existed: true });
    assert.strictEqual(await del, true);
    const keys = api.state!.keys();
    answer(3, { keys: ['a'] });
    assert.deepStrictEqual(await keys, ['a']);
    const set = api.state!.set('k', 1);
    answer(4, {});
    await set;
    assert.deepStrictEqual(posted.map((m) => m.method), ['state.get', 'state.get', 'state.delete', 'state.keys', 'state.set']);
  });

  test('theme: sync kind, replay on subscribe, change events, unsubscribe', () => {
    const { client } = makeClient();
    const source = new FakeTheme();
    source.kind = undefined; // body not ready: falls back to the boot seed
    const theme = createBoardApi({ boot: { ...boot, themeKind: 'high-contrast' }, client, theme: source }).theme!;
    assert.strictEqual(theme.kind, 'high-contrast');
    source.kind = 'dark'; // body class takes over, wins over the seed
    assert.strictEqual(theme.kind, 'dark');

    const seen: ThemeKind[] = [];
    const off = theme.onChange((kind) => seen.push(kind));
    assert.deepStrictEqual(seen, ['dark']);
    source.change('light');
    source.change('light'); // no duplicate
    source.change('high-contrast-light');
    assert.deepStrictEqual(seen, ['dark', 'light', 'high-contrast-light']);
    assert.strictEqual(theme.kind, 'high-contrast-light');
    off();
    assert.strictEqual(source.subscribers, 0);
    source.change('dark');
    assert.deepStrictEqual(seen, ['dark', 'light', 'high-contrast-light']);
  });

  test('document member only with the feature; request shapes; events deliver, unsubscribe, ignore malformed', async () => {
    const { client, posted } = makeClient();
    assert.strictEqual(createBoardApi({ boot, client, theme: new FakeTheme() }).document, undefined);
    assert.ok(!createBoardApi({ boot, client, theme: new FakeTheme() }).has('document'));
    const api = createBoardApi({ boot: { ...boot, features: [...boot.features, 'document' as const] }, client, theme: new FakeTheme() });
    assert.ok(api.has('document') && api.document && Object.isFrozen(api.document));
    const answer = (index: number, result: unknown) => client.handleMessage({ channel: 'board', v: 1, id: posted[index].id, result });
    const text = api.document!.getText();
    answer(0, { text: 'a\nb' });
    assert.strictEqual(await text, 'a\nb');
    const set = api.document!.setText('x');
    answer(1, { changed: true, version: 3 });
    assert.deepStrictEqual(await set, { changed: true, version: 3 });
    const save = api.document!.save();
    answer(2, { saved: false });
    assert.strictEqual(await save, false);
    const info = api.document!.info();
    answer(3, { fileName: 'f' });
    assert.deepStrictEqual(await info, { fileName: 'f' });
    assert.deepStrictEqual(posted.map((m) => [m.method, m.params]), [
      ['document.getText', {}],
      ['document.setText', { text: 'x' }],
      ['document.save', {}],
      ['document.info', {}],
    ]);

    const changes: unknown[] = [];
    const dirty: boolean[] = [];
    const offChange = api.document!.onChange((c) => changes.push(c));
    const offDirty = api.document!.onDirtyChange((d) => dirty.push(d));
    const emit = (event: string, data: unknown) => client.handleMessage({ channel: 'board', v: 1, event, data });
    emit('document.change', { version: 2, reason: 'undo', text: 't' });
    emit('document.change', { version: 3, reason: 'edit', tooLarge: true });
    emit('document.change', { version: 'x', reason: 'edit', text: 't' });
    emit('document.change', { version: 4, reason: 'weird', text: 't' });
    emit('document.change', null);
    emit('document.dirty', { isDirty: true });
    emit('document.dirty', { isDirty: 'yes' });
    emit('document.dirty', undefined);
    assert.deepStrictEqual(changes, [{ version: 2, reason: 'undo', text: 't' }, { version: 3, reason: 'edit', tooLarge: true }]);
    assert.deepStrictEqual(dirty, [true]);
    offChange();
    offDirty();
    emit('document.change', { version: 5, reason: 'edit', text: 't' });
    emit('document.dirty', { isDirty: false });
    assert.strictEqual(changes.length, 2);
    assert.strictEqual(dirty.length, 1);
  });

  test('fs member exists only with the feature, maps requests and unwraps results; frozen', async () => {
    const { client, posted } = makeClient(1000);
    assert.strictEqual(createBoardApi({ boot, client, theme: new FakeTheme() }).fs, undefined);
    const api = createBoardApi({ boot: { ...boot, features: ['state', 'theme', 'fs'] }, client, theme: new FakeTheme() });
    const fsApi = api.fs!;
    assert.ok(api.has('fs') && Object.isFrozen(fsApi));
    const answer = (index: number, result: unknown) => client.handleMessage({ channel: 'board', v: 1, id: posted[index].id, result });
    const stat = fsApi.stat('a');
    answer(0, { found: false });
    assert.strictEqual(await stat, undefined);
    const found = fsApi.stat('b');
    answer(1, { found: true, stat: { type: 'file', size: 1, mtime: 2 } });
    assert.deepStrictEqual(await found, { type: 'file', size: 1, mtime: 2 });
    const dir = fsApi.readDirectory('d');
    answer(2, { entries: [{ name: 'x', type: 'file' }] });
    assert.deepStrictEqual(await dir, [{ name: 'x', type: 'file' }]);
    const text = fsApi.readText('t', { maxBytes: 5 });
    answer(3, { text: 'hi' });
    assert.strictEqual(await text, 'hi');
    const find = fsApi.findFiles('*.md', { base: 'doc', maxResults: 3 });
    answer(4, { files: ['doc/a.md'], truncated: false });
    assert.deepStrictEqual(await find, { files: ['doc/a.md'], truncated: false });
    const written = fsApi.writeText('w', 'x', { createParents: true });
    answer(5, { size: 1 });
    assert.deepStrictEqual(await written, { size: 1 });
    const info = fsApi.info();
    answer(6, { scope: 'full', canWrite: true, multiRoot: false, folders: [] });
    assert.strictEqual((await info).scope, 'full');
    const opened = fsApi.openInEditor('o', { beside: true });
    answer(7, {});
    assert.strictEqual(await opened, undefined);
    assert.deepStrictEqual(
      posted.map((m) => [m.method, m.params]),
      [
        ['fs.stat', { path: 'a' }],
        ['fs.stat', { path: 'b' }],
        ['fs.readDirectory', { path: 'd' }],
        ['fs.readText', { path: 't', maxBytes: 5 }],
        ['fs.findFiles', { pattern: '*.md', base: 'doc', maxResults: 3 }],
        ['fs.writeText', { path: 'w', text: 'x', createParents: true }],
        ['fs.info', {}],
        ['fs.openInEditor', { path: 'o', beside: true }],
      ],
    );
  });

  test('fs.watch demultiplexes watch ids, ignores malformed and unknown events, unsubscribe sends fs.unwatch', async () => {
    const { client, posted } = makeClient(1000);
    const api = createBoardApi({ boot: { ...boot, features: ['fs'] }, client, theme: new FakeTheme() });
    const emit = (data: unknown) => client.handleMessage({ channel: 'board', v: 1, event: 'fs.change', data });
    const first: unknown[] = [];
    const second: unknown[] = [];
    const p1 = api.fs!.watch('*.md', (batch) => first.push(batch), { base: 'doc' });
    client.handleMessage({ channel: 'board', v: 1, id: posted[0].id, result: { watchId: 'w1' } });
    const off1 = await p1;
    const p2 = api.fs!.watch('*.txt', (batch) => second.push(batch));
    client.handleMessage({ channel: 'board', v: 1, id: posted[1].id, result: { watchId: 'w2' } });
    await p2;
    assert.deepStrictEqual(posted[0].params, { pattern: '*.md', base: 'doc' });
    emit({ watchId: 'w1', changes: [{ path: 'doc/a.md', kind: 'created' }], overflow: false });
    emit({ watchId: 'w2', changes: [], overflow: true });
    emit({ watchId: 'nope', changes: [], overflow: false });
    emit({ watchId: 'w1', changes: [{ path: 5, kind: 'created' }], overflow: false });
    emit({ watchId: 'w1', changes: [{ path: 'x', kind: 'renamed' }], overflow: false });
    emit({ watchId: 'w1', changes: 'x', overflow: false });
    emit({ watchId: 'w1', changes: [], overflow: 'yes' });
    emit(null);
    assert.deepStrictEqual(first, [{ changes: [{ path: 'doc/a.md', kind: 'created' }], overflow: false }]);
    assert.deepStrictEqual(second, [{ changes: [], overflow: true }]);
    off1();
    off1();
    assert.deepStrictEqual(posted.slice(2).map((m) => [m.method, m.params]), [['fs.unwatch', { watchId: 'w1' }]]);
    emit({ watchId: 'w1', changes: [], overflow: true });
    assert.strictEqual(first.length, 1);
  });

  test('document.info passes path through', async () => {
    const { client, posted } = makeClient(1000);
    const api = createBoardApi({ boot: { ...boot, features: ['document'] }, client, theme: new FakeTheme() });
    const info = api.document!.info();
    client.handleMessage({ channel: 'board', v: 1, id: posted[0].id, result: { fileName: 'a.md', path: 'doc/a.md' } });
    assert.strictEqual(((await info) as { path?: string }).path, 'doc/a.md');
  });

  test('execute member exists only with the feature; frozen; request shapes for run and runNode', async () => {
    const { client, posted } = makeClient(1000);
    assert.strictEqual(createBoardApi({ boot, client, theme: new FakeTheme() }).execute, undefined);
    assert.ok(!createBoardApi({ boot, client, theme: new FakeTheme() }).has('execute'));
    const api = createBoardApi({ boot: { ...boot, features: ['state', 'theme', 'execute'] }, client, theme: new FakeTheme() });
    const exec = api.execute!;
    assert.ok(api.has('execute') && Object.isFrozen(exec));
    const first = exec.run('git', ['status'], { cwd: 'app', root: 'board', env: { A: 'b' }, input: 'i', timeoutMs: 5, shell: false });
    const second = exec.runNode('scripts/x.js', ['1']);
    const third = exec.run('echo hi', undefined, { shell: true });
    assert.ok(Object.isFrozen(first));
    assert.deepStrictEqual([first.id, second.id, third.id], ['r1', 'r2', 'r3']);
    assert.deepStrictEqual(posted.map((m) => [m.method, m.params]), [
      ['execute.run', { id: 'r1', kind: 'program', command: 'git', args: ['status'], shell: false, root: 'board', cwd: 'app', env: { A: 'b' }, input: 'i', timeoutMs: 5 }],
      ['execute.run', { id: 'r2', kind: 'node', script: 'scripts/x.js', args: ['1'] }],
      ['execute.run', { id: 'r3', kind: 'program', command: 'echo hi', shell: true }],
    ]);
    const info = exec.info();
    client.handleMessage({ channel: 'board', v: 1, id: posted[3].id, result: { platform: 'linux' } });
    assert.deepStrictEqual(await info, { platform: 'linux' });
    assert.strictEqual(posted[3].method, 'execute.info');
  });

  test('execute events are demultiplexed by id, collect fills the result, done resolves on the exit event', async () => {
    const { client, posted } = makeClient(1000);
    const exec = createBoardApi({ boot: { ...boot, features: ['execute'] }, client, theme: new FakeTheme() }).execute!;
    const seenA: string[] = [];
    const seenB: string[] = [];
    const a = exec.run('a', [], { onOutput: (c) => seenA.push(`${c.stream}:${c.text}`), collect: true });
    const b = exec.run('b', [], { onOutput: (c) => seenB.push(`${c.stream}:${c.text}`) });
    client.handleMessage({ channel: 'board', v: 1, id: posted[0].id, result: { pid: 1 } });
    client.handleMessage({ channel: 'board', v: 1, id: posted[1].id, result: { pid: 2 } });
    const emit = (event: string, data: unknown) => client.handleMessage({ channel: 'board', v: 1, event, data });
    emit('execute.output', { id: 'r1', stream: 'stdout', text: 'one ' });
    emit('execute.output', { id: 'r2', stream: 'stderr', text: 'other' });
    emit('execute.output', { id: 'r1', stream: 'stderr', text: 'two' });
    emit('execute.output', { id: 'r1', stream: 'stdout', text: 'three' });
    // malformed and unknown-id events are ignored
    emit('execute.output', { id: 'nope', stream: 'stdout', text: 'x' });
    emit('execute.output', { id: 'r1', stream: 'other', text: 'x' });
    emit('execute.output', { id: 'r1', stream: 'stdout', text: 5 });
    emit('execute.output', null);
    emit('execute.exit', { id: 'r1', result: { exitCode: 'x' } });
    emit('execute.exit', { id: 'nope', result: {} });
    emit('execute.exit', 5);
    const result = (exitCode: number | null) => ({ exitCode, signal: null, timedOut: false, cancelled: false, stdoutTruncated: false, stderrTruncated: false, durationMs: 7 });
    emit('execute.exit', { id: 'r1', result: result(0) });
    emit('execute.exit', { id: 'r2', result: result(null) });
    assert.deepStrictEqual(seenA, ['stdout:one ', 'stderr:two', 'stdout:three']);
    assert.deepStrictEqual(seenB, ['stderr:other']);
    const doneA = await a.done;
    assert.deepStrictEqual(doneA, { ...result(0), stdout: 'one three', stderr: 'two' });
    assert.ok(Object.isFrozen(doneA));
    const doneB = await b.done;
    assert.strictEqual(doneB.exitCode, null);
    assert.strictEqual('stdout' in doneB, false);
    emit('execute.output', { id: 'r1', stream: 'stdout', text: 'after the end' });
    assert.strictEqual(seenA.length, 3);
  });

  test('a rejected execute.run rejects done and frees the id; cancel sends execute.cancel once and ignores errors', async () => {
    const { client, posted } = makeClient(1000);
    const exec = createBoardApi({ boot: { ...boot, features: ['execute'] }, client, theme: new FakeTheme() }).execute!;
    const refused = exec.run('x');
    client.handleMessage({ channel: 'board', v: 1, id: posted[0].id, error: { code: 'not-found', message: 'program not found' } });
    await assert.rejects(refused.done, (e: unknown) => e instanceof BoardBridgeError && e.code === 'not-found');
    await refused.cancel(); // nothing to cancel any more: nothing is sent
    assert.strictEqual(posted.length, 1);

    const live = exec.run('y');
    client.handleMessage({ channel: 'board', v: 1, id: posted[1].id, result: { pid: 3 } });
    const cancelled = live.cancel();
    assert.strictEqual(live.cancel(), cancelled);
    assert.deepStrictEqual(posted.slice(2).map((m) => [m.method, m.params]), [['execute.cancel', { id: 'r2' }]]);
    client.handleMessage({ channel: 'board', v: 1, id: posted[2].id, error: { code: 'internal', message: 'x' } });
    await cancelled;
    client.handleMessage({
      channel: 'board', v: 1, event: 'execute.exit',
      data: { id: 'r2', result: { exitCode: null, signal: null, timedOut: false, cancelled: true, stdoutTruncated: false, stderrTruncated: false, durationMs: 1 } },
    });
    assert.strictEqual((await live.done).cancelled, true);
  });

  test('themeKindFromClasses', () => {
    assert.strictEqual(themeKindFromClasses('vscode-dark'), 'dark');
    assert.strictEqual(themeKindFromClasses('x vscode-light y'), 'light');
    assert.strictEqual(themeKindFromClasses('vscode-high-contrast'), 'high-contrast');
    assert.strictEqual(themeKindFromClasses('vscode-high-contrast vscode-high-contrast-light'), 'high-contrast-light');
    assert.strictEqual(themeKindFromClasses(''), undefined);
  });
});

suite('boardApi settings', () => {
  const withSettings = { ...boot, features: ['state' as const, 'theme' as const, 'settings' as const] };

  test('the member exists only with the feature', () => {
    const { client } = makeClient();
    assert.strictEqual(createBoardApi({ boot, client, theme: new FakeTheme() }).settings, undefined);
    const api = createBoardApi({ boot: withSettings, client, theme: new FakeTheme() });
    assert.ok(api.settings);
    assert.strictEqual(api.has('settings'), true);
  });

  test('requests carry id and value', async () => {
    const { client, posted } = makeClient();
    const settings = createBoardApi({ boot: withSettings, client, theme: new FakeTheme() }).settings!;
    const get = settings.get('a');
    client.handleMessage({ channel: 'board', v: 1, id: 1, result: { value: 4 } });
    assert.strictEqual(await get, 4);
    const set = settings.set('a', 5);
    client.handleMessage({ channel: 'board', v: 1, id: 2, result: {} });
    await set;
    assert.deepStrictEqual(posted.map((message) => [message.method, message.params]), [['settings.get', { id: 'a' }], ['settings.set', { id: 'a', value: 5 }]]);
  });

  test('onChange fires per id, unsubscribes, ignores malformed events and does not replay', () => {
    const { client } = makeClient();
    const settings = createBoardApi({ boot: withSettings, client, theme: new FakeTheme() }).settings!;
    const seen: unknown[] = [];
    const event = (data: unknown) => client.handleMessage({ channel: 'board', v: 1, event: 'settings.change', data });
    event({ changes: [{ id: 'early', value: 1 }] });
    const unsubscribe = settings.onChange((change) => seen.push(change));
    assert.deepStrictEqual(seen, []);
    event({ changes: [{ id: 'a', value: 1 }, { id: 'b', value: 'x' }] });
    event({ changes: [{ id: 'a' }] });
    event({ changes: 'nope' });
    event({ changes: [{ id: 'a', value: 1 }, { id: 3, value: 1 }] });
    event(undefined);
    assert.deepStrictEqual(seen, [{ id: 'a', value: 1 }, { id: 'b', value: 'x' }]);
    unsubscribe();
    event({ changes: [{ id: 'c', value: true }] });
    assert.strictEqual(seen.length, 2);
  });

  test('per-call request timeout overrides the client default; the default is unchanged', async () => {
    const { client } = makeClient(10);
    const slow = client.request('slow', {}, { timeoutMs: 300 });
    const quick = client.request('quick');
    await assert.rejects(quick, (e: unknown) => e instanceof BoardBridgeError && /did not answer/.test(e.message));
    await new Promise((resolve) => setTimeout(resolve, 60));
    client.handleMessage({ channel: 'board', v: 1, id: 1, result: 'late but fine' });
    assert.strictEqual(await slow, 'late but fine');
  });

  test('network member exists only with the feature; frozen', () => {
    const { client } = makeClient();
    assert.strictEqual(createBoardApi({ boot, client, theme: new FakeTheme() }).network, undefined);
    assert.ok(!createBoardApi({ boot, client, theme: new FakeTheme() }).has('network'));
    const api = createBoardApi({ boot: { ...boot, features: ['state', 'theme', 'network'] }, client, theme: new FakeTheme() });
    assert.ok(api.has('network') && Object.isFrozen(api.network));
  });

  const hostAnswer = { status: 201, statusText: 'Created', headers: { 'content-type': 'application/json' }, url: 'https://e.test/x', redirected: true, body: '{"a":1}' };

  test('network.fetch sends the right wire params; ok, text() and json() on the answer; info()', async () => {
    const { client, posted } = makeClient(1000);
    const network = createBoardApi({ boot: { ...boot, features: ['network'] }, client, theme: new FakeTheme() }).network!;
    const first = network.fetch('https://e.test/x');
    assert.deepStrictEqual(posted[0].params, { id: 'n1', url: 'https://e.test/x' });
    assert.strictEqual(posted[0].method, 'network.fetch');
    client.handleMessage({ channel: 'board', v: 1, id: posted[0].id, result: hostAnswer });
    const response = await first;
    assert.strictEqual(response.ok, true);
    assert.strictEqual(response.status, 201);
    assert.strictEqual(response.redirected, true);
    assert.strictEqual(response.text(), '{"a":1}');
    assert.deepStrictEqual(response.json(), { a: 1 });
    assert.ok(Object.isFrozen(response));
    const second = network.fetch('https://e.test/y', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: 'raw', timeoutMs: 5000, maxBytes: 100 });
    assert.deepStrictEqual(posted[1].params, {
      id: 'n2',
      url: 'https://e.test/y',
      method: 'POST',
      headers: { Authorization: 'Bearer t' },
      body: 'raw',
      timeoutMs: 5000,
      maxBytes: 100,
    });
    client.handleMessage({ channel: 'board', v: 1, id: posted[1].id, result: { ...hostAnswer, status: 404, body: 'not json' } });
    const notFound = await second;
    assert.strictEqual(notFound.ok, false);
    assert.throws(() => notFound.json(), SyntaxError);
    const info = network.info();
    client.handleMessage({ channel: 'board', v: 1, id: posted[2].id, result: { mode: 'internet' } });
    assert.deepStrictEqual(await info, { mode: 'internet' });
    assert.strictEqual(posted[2].method, 'network.info');
  });

  test('network.fetch: an object body becomes JSON with content-type unless one is set', async () => {
    const { client, posted } = makeClient(1000);
    const network = createBoardApi({ boot: { ...boot, features: ['network'] }, client, theme: new FakeTheme() }).network!;
    void network.fetch('https://e.test/', { method: 'POST', body: { a: 1 } }).catch(() => undefined);
    void network.fetch('https://e.test/', { method: 'POST', body: { a: 1 }, headers: { 'Content-Type': 'application/vnd.x+json' } }).catch(() => undefined);
    assert.deepStrictEqual((posted[0].params as { headers: unknown; body: unknown }).headers, { 'content-type': 'application/json' });
    assert.strictEqual((posted[0].params as { body: unknown }).body, '{"a":1}');
    assert.deepStrictEqual((posted[1].params as { headers: unknown }).headers, { 'Content-Type': 'application/vnd.x+json' });
  });

  test('network.fetch: host errors reject with BoardBridgeError; a bad answer is internal', async () => {
    const { client, posted } = makeClient(1000);
    const network = createBoardApi({ boot: { ...boot, features: ['network'] }, client, theme: new FakeTheme() }).network!;
    const denied = network.fetch('http://127.0.0.1/');
    client.handleMessage({ channel: 'board', v: 1, id: posted[0].id, error: { code: 'permission-denied', message: 'nope' } });
    await assert.rejects(denied, (e: unknown) => e instanceof BoardBridgeError && e.code === 'permission-denied');
    const odd = network.fetch('https://e.test/');
    client.handleMessage({ channel: 'board', v: 1, id: posted[1].id, result: { status: 'x' } });
    await assert.rejects(odd, (e: unknown) => e instanceof BoardBridgeError && e.code === 'internal');
  });

  test('network.fetch: abort sends network.cancel and rejects AbortError; an already aborted signal sends nothing', async () => {
    const { client, posted } = makeClient(1000);
    const network = createBoardApi({ boot: { ...boot, features: ['network'] }, client, theme: new FakeTheme() }).network!;
    const controller = new AbortController();
    const pending = network.fetch('https://e.test/', { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, (e: unknown) => e instanceof Error && e.name === 'AbortError');
    assert.deepStrictEqual(posted.map((m) => m.method), ['network.fetch', 'network.cancel']);
    assert.deepStrictEqual(posted[1].params, { id: 'n1' });
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(network.fetch('https://e.test/', { signal: aborted.signal }), (e: unknown) => e instanceof Error && e.name === 'AbortError');
    assert.strictEqual(posted.length, 2);
  });

  test('network.fetch: the wire answer timeout is the call timeout plus slack (default 30 s plus slack)', () => {
    const options: ({ timeoutMs?: number } | undefined)[] = [];
    const spy = { request: (_method: string, _params?: unknown, opts?: { timeoutMs?: number }) => (options.push(opts), new Promise(() => undefined)) };
    const network = createBoardApi({ boot: { ...boot, features: ['network'] }, client: spy as unknown as BridgeClient, theme: new FakeTheme() }).network!;
    void network.fetch('https://e.test/', { timeoutMs: 100_000 });
    void network.fetch('https://e.test/');
    assert.deepStrictEqual(options, [{ timeoutMs: 105_000 }, { timeoutMs: 35_000 }]);
  });
});
