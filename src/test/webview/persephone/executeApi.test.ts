// `persephone.execute` / `executeNode` / `getJobs` over a fake bridge client.
import * as assert from 'assert';
import { PERSEPHONE_EXECUTE_EVENT, PERSEPHONE_METHODS } from '../../../bridge/protocol';
import { createExecuteApi } from '../../../webview/persephone/execute-api';
import type { IExecuteHandle, IExecuteOptions } from '../../../webview/persephone/executeTypes';
import { makeDeps } from './helpers';

interface Api {
  execute(command: unknown, options?: IExecuteOptions): IExecuteHandle;
  executeNode(script: string, args?: string[], options?: IExecuteOptions): IExecuteHandle;
  getJobs(): Promise<Array<{ jobId: string; command: string; name?: string; kill(signal?: string): void; write(data: string | Uint8Array): void; endStdin(): void }>>;
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function build() {
  const env = makeDeps();
  const api = createExecuteApi(env.deps).api as Api;
  const sent = (method: string) => env.transport.posted.filter((message) => message.method === method);
  const output = (jobId: string, kind: 'stdout' | 'stderr', chunk: Uint8Array | string) => env.transport.event(PERSEPHONE_EXECUTE_EVENT, { jobId, kind, chunk });
  const exit = (jobId: string, code: number | null = 0, signal: string | null = null) => env.transport.event(PERSEPHONE_EXECUTE_EVENT, { jobId, kind: 'exit', code, signal });
  return { ...env, api, sent, output, exit };
}

suite('persephone.execute (page)', () => {
  test('the jobId has Persephone form; start is one request carrying command, args, node and options', () => {
    const env = build();
    const handle = env.api.execute('echo hi', { cwd: 'x', name: 'n', shell: false });
    assert.match(handle.jobId, /^b_\d+_\d+$/);
    const [start] = env.sent(PERSEPHONE_METHODS.executeStart);
    assert.deepStrictEqual(start.params, { jobId: handle.jobId, command: 'echo hi', opts: { cwd: 'x', name: 'n', shell: false } });
  });

  test('executeNode drops shell and sends node + args', () => {
    const env = build();
    env.api.executeNode('a.js', ['1', '2'], { shell: true, env: { A: 'b' } });
    const [start] = env.sent(PERSEPHONE_METHODS.executeStart);
    assert.deepStrictEqual((start.params as { opts: unknown; node: boolean; args: string[] }), {
      jobId: (start.params as { jobId: string }).jobId,
      command: 'a.js',
      opts: { env: { A: 'b' } },
      node: true,
      args: ['1', '2'],
    });
  });

  test('a non-string command is not rejected page-side: it is sent and answered by the error event', async () => {
    const env = build();
    const handle = env.api.execute(42);
    const errors: string[] = [];
    handle.on('error', (info) => errors.push(info.message));
    const [start] = env.sent(PERSEPHONE_METHODS.executeStart);
    assert.strictEqual((start.params as { command: unknown }).command, 42);
    env.transport.fail(start.id, 'invalid-params', 'persephone.execute() requires a command string.');
    await flush();
    assert.deepStrictEqual(errors, ['persephone.execute() requires a command string.']);
  });

  test('a start rejection (permission denial, spawn failure) is the error event exactly once, never a throw', async () => {
    const env = build();
    const handle = env.api.execute('x');
    const events: string[] = [];
    handle.on('error', (info) => events.push(info.message));
    const text = handle.getText();
    const [start] = env.sent(PERSEPHONE_METHODS.executeStart);
    env.transport.fail(start.id, 'permission-denied', 'permission-denied: "execute" is not enabled in board-manifest.json');
    await assert.rejects(text, /^Error: permission-denied: "execute" is not enabled in board-manifest\.json$/);
    assert.deepStrictEqual(events, ['permission-denied: "execute" is not enabled in board-manifest.json']);
  });

  test('output events are delivered by job id, base64 and typed arrays alike; one ack per chunk, before the callback runs', async () => {
    const env = build();
    const a = env.api.execute('a');
    const b = env.api.execute('b');
    const seen: Array<[string, string]> = [];
    const ackBeforeCallback: boolean[] = [];
    a.on('stdout', (chunk) => {
      seen.push(['a', new TextDecoder().decode(chunk)]);
      ackBeforeCallback.push(env.sent(PERSEPHONE_METHODS.executeAck).length === seen.length);
    });
    b.on('stderr', (chunk) => seen.push(['b', new TextDecoder().decode(chunk)]));
    env.output(a.jobId, 'stdout', new TextEncoder().encode('one'));
    env.output(a.jobId, 'stdout', Buffer.from('two').toString('base64'));
    env.output(b.jobId, 'stderr', new TextEncoder().encode('err'));
    env.output('other-job', 'stdout', new TextEncoder().encode('ignored'));
    assert.deepStrictEqual(seen, [['a', 'one'], ['a', 'two'], ['b', 'err']]);
    assert.deepStrictEqual(ackBeforeCallback, [true, true]);
    const acks = env.sent(PERSEPHONE_METHODS.executeAck).map((message) => message.params);
    assert.deepStrictEqual(acks, [
      { jobId: a.jobId, bytes: 3 },
      { jobId: a.jobId, bytes: 3 },
      { jobId: b.jobId, bytes: 3 },
    ]);
  });

  test('exit is delivered, the handler unsubscribes, later events are ignored', () => {
    const env = build();
    const handle = env.api.execute('a');
    const exits: unknown[] = [];
    handle.on('exit', (info) => exits.push(info));
    env.exit(handle.jobId, 7, null);
    env.exit(handle.jobId, 8, null);
    env.output(handle.jobId, 'stdout', 'late');
    assert.deepStrictEqual(exits, [{ code: 7, signal: null }]);
    assert.strictEqual(env.sent(PERSEPHONE_METHODS.executeAck).length, 0);
  });

  test('write (text and bytes), endStdin and kill go through fire; a finished handle sends nothing', () => {
    const env = build();
    const handle = env.api.execute('a');
    handle.write('hi');
    handle.write(new Uint8Array([1, 255]));
    handle.write(new Uint8Array([9]).buffer as unknown as Uint8Array);
    handle.endStdin();
    handle.kill('SIGINT');
    assert.deepStrictEqual(env.sent(PERSEPHONE_METHODS.executeStdin).map((message) => message.params), [
      { jobId: handle.jobId, text: 'hi' },
      { jobId: handle.jobId, base64: Buffer.from([1, 255]).toString('base64') },
      { jobId: handle.jobId, base64: Buffer.from([9]).toString('base64') },
    ]);
    assert.deepStrictEqual(env.sent(PERSEPHONE_METHODS.executeEndStdin)[0].params, { jobId: handle.jobId });
    assert.deepStrictEqual(env.sent(PERSEPHONE_METHODS.executeKill)[0].params, { jobId: handle.jobId, signal: 'SIGINT' });
    env.exit(handle.jobId);
    handle.write('x');
    handle.kill();
    assert.strictEqual(env.sent(PERSEPHONE_METHODS.executeKill).length, 1);
  });

  test('getJobs returns control-only entries', async () => {
    const env = build();
    const jobs = env.api.getJobs();
    const [request] = env.sent(PERSEPHONE_METHODS.executeJobs);
    env.transport.respond(request.id, { jobs: [{ jobId: 'b_1_1', command: 'dev', name: 'dev server' }, { jobId: 'b_2_1', command: 'x' }] });
    const list = await jobs;
    assert.deepStrictEqual(list.map((job) => [job.jobId, job.command, job.name]), [['b_1_1', 'dev', 'dev server'], ['b_2_1', 'x', undefined]]);
    for (const job of list) {
      assert.deepStrictEqual(Object.keys(job).sort(), job.name === undefined ? ['command', 'endStdin', 'jobId', 'kill', 'write'] : ['command', 'endStdin', 'jobId', 'kill', 'name', 'write']);
    }
    list[0].kill('SIGTERM');
    list[0].write('in');
    list[0].endStdin();
    assert.deepStrictEqual(env.sent(PERSEPHONE_METHODS.executeKill)[0].params, { jobId: 'b_1_1', signal: 'SIGTERM' });
    assert.deepStrictEqual(env.sent(PERSEPHONE_METHODS.executeStdin)[0].params, { jobId: 'b_1_1', text: 'in' });
    assert.deepStrictEqual(env.sent(PERSEPHONE_METHODS.executeEndStdin)[0].params, { jobId: 'b_1_1' });
  });

  test('a getJobs transport failure rejects with a plain Error', async () => {
    const env = build();
    const jobs = env.api.getJobs();
    env.transport.fail(env.sent(PERSEPHONE_METHODS.executeJobs)[0].id, 'internal', 'internal error');
    await assert.rejects(jobs, (error: Error & { code?: string }) => error.constructor === Error && error.code === undefined && error.message === 'internal error');
  });
});
