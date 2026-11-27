/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { RunningTask, TaskRecord, TaskRunHandle, TasksPort } from '../../agent/nodes/tasksNode';
import { createTasksNode } from '../../agent/nodes/tasksNode';
import type { TaskEndInfo } from '../../agent/taskRunTracker';
import { FakeTimers } from './fakeTimers';

function record(name: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  const source = extra.source ?? 'Workspace';
  return { key: `${source}: ${name}`, name, source, type: 'process', isBackground: false, scope: 'folder:ws', definition: { type: 'process' }, problemMatchers: [], execution: { type: 'process' }, ...extra };
}

class FakePort implements TasksPort {
  tasks: TaskRecord[] = [record('ok', { group: 'test' }), record('fail'), record('build', { group: 'build', isDefaultOfGroup: true, detail: 'compile it' }), record('test', { source: 'npm', detail: 'jest', type: 'npm' }), record('watch', { isBackground: true }), record('test', { source: 'gulp', type: 'gulp' })];
  runningTasks: RunningTask[] = [];
  started: string[] = [];
  terminated: string[] = [];
  end: Promise<TaskEndInfo> = Promise.resolve({ exitCode: 0, hadProcess: true });
  startError: Error | undefined;
  fetch = async () => this.tasks;
  running = () => this.runningTasks;
  start = async (key: string): Promise<TaskRunHandle> => {
    if (this.startError) {
      throw this.startError;
    }
    this.started.push(key);
    return { ended: this.end };
  };
  terminate = (key: string) => {
    this.terminated.push(key);
    const found = this.runningTasks.some((task) => task.key === key);
    this.runningTasks = this.runningTasks.filter((task) => task.key !== key);
    return found;
  };
}

function setup() {
  const port = new FakePort();
  const timers = new FakeTimers();
  let clock = 0;
  return { port, timers, node: createTasksNode({ port, timers, now: () => (clock += 5) }) };
}

suite('tasksNode', () => {
  test('search: no query lists all, default of group first then Workspace then alphabetical', async () => {
    const { node } = setup();
    const out: any = await node.search();
    assert.strictEqual(out.total, 6);
    assert.deepStrictEqual(out.items.map((item: any) => item.key), ['Workspace: build', 'Workspace: fail', 'Workspace: ok', 'Workspace: watch', 'gulp: test', 'npm: test']);
    assert.strictEqual(out.items[0].isDefaultOfGroup, true);
    assert.strictEqual(out.items[0].detail, 'compile it');
    assert.ok(out.note.length > 0);
  });

  test('search: words, filters, background, limit', async () => {
    const { node } = setup();
    const keys = async (query: string, limit?: number) => ((await node.search(query, limit)) as any).items.map((item: any) => item.key);
    assert.deepStrictEqual(await keys('jest'), ['npm: test']);
    assert.deepStrictEqual(await keys('source:npm'), ['npm: test']);
    assert.deepStrictEqual(await keys('group:build'), ['Workspace: build']);
    assert.deepStrictEqual(await keys('type:gulp test'), ['gulp: test']);
    assert.deepStrictEqual(await keys('background'), ['Workspace: watch']);
    assert.deepStrictEqual(await keys('test', 2), ['Workspace: ok', 'gulp: test']);
    const limited: any = await node.search('test', 1);
    assert.strictEqual(limited.total, 3);
    assert.strictEqual(limited.shown, 1);
    await assert.rejects(node.search('x', 0), /limit/);
  });

  test('index: by key, by unique name, ambiguous name, unknown rejects', async () => {
    const { port, node } = setup();
    port.runningTasks = [{ key: 'Workspace: watch', isBackground: true }];
    const index = node.aiVision.index!;
    const byKey: any = await index('workspace: ok');
    assert.strictEqual(byKey.key, 'Workspace: ok');
    assert.strictEqual(byKey.scope, 'folder:ws');
    assert.strictEqual(byKey.running, false);
    assert.strictEqual(((await index('watch')) as any).running, true);
    assert.deepStrictEqual(await index('test'), { ambiguous: true, matches: ['npm: test', 'gulp: test'] });
    await assert.rejects(Promise.resolve(index('okk')), /No item "okk" in "tasks".*Workspace: ok/);
  });

  test('run: finished with the exit code, by bare name', async () => {
    const { port, node } = setup();
    const out: any = await node.run('ok');
    assert.deepStrictEqual({ state: out.state, key: out.key, exitCode: out.exitCode, succeeded: out.succeeded, outputAvailable: out.outputAvailable }, { state: 'finished', key: 'Workspace: ok', exitCode: 0, succeeded: true, outputAvailable: false });
    assert.ok(out.note.includes('diagnostics'));
    assert.deepStrictEqual(port.started, ['Workspace: ok']);
    port.end = Promise.resolve({ exitCode: 3, hadProcess: true });
    const failed: any = await node.run('Workspace: fail');
    assert.deepStrictEqual({ state: failed.state, exitCode: failed.exitCode, succeeded: failed.succeeded }, { state: 'finished', exitCode: 3, succeeded: false });
  });

  test('run: a task without a process ends with no exit code; a terminated one says so', async () => {
    const { port, node } = setup();
    port.end = Promise.resolve({ exitCode: undefined, hadProcess: false });
    const custom: any = await node.run('ok');
    assert.deepStrictEqual({ state: custom.state, exitCode: custom.exitCode, succeeded: custom.succeeded }, { state: 'finished', exitCode: null, succeeded: null });
    port.end = Promise.resolve({ exitCode: undefined, hadProcess: true });
    const killed: any = await node.run('ok');
    assert.deepStrictEqual({ state: killed.state, exitCode: killed.exitCode }, { state: 'terminated', exitCode: null });
  });

  test('run: a background task is running after waitMs; waitMs 0 only starts', async () => {
    const { port, timers, node } = setup();
    port.end = new Promise(() => undefined);
    const pending = node.run('watch', { waitMs: 1000 });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    timers.fireAll();
    const out: any = await pending;
    assert.deepStrictEqual({ state: out.state, timedOut: out.timedOut }, { state: 'running', timedOut: true });
    assert.ok(out.note.includes('tasks.stop("Workspace: watch")'));
    const started: any = await node.run('ok', { waitMs: 0 });
    assert.strictEqual(started.state, 'started');
  });

  test('run: alreadyRunning does not start a second copy; unknown and ambiguous names list candidates; validation', async () => {
    const { port, node } = setup();
    port.runningTasks = [{ key: 'Workspace: ok', isBackground: false }];
    const again: any = await node.run('ok');
    assert.strictEqual(again.state, 'alreadyRunning');
    assert.strictEqual(port.started.length, 0);
    await assert.rejects(node.run('okk'), /No task "okk".*Did you mean "Workspace: ok"/);
    await assert.rejects(node.run('test'), /ambiguous.*"npm: test".*"gulp: test"/);
    await assert.rejects(node.run('ok', { waitMs: 200000 }), /waitMs/);
    await assert.rejects(node.run('ok', { wait: 1 }), /Unknown option "wait"/);
    await assert.rejects(node.run(''), /task/);
  });

  test('run: an executeTask error is wrapped with the key', async () => {
    const { port, node } = setup();
    port.startError = new Error('cannot start a process here');
    await assert.rejects(node.run('ok'), /Could not run task Workspace: ok: cannot start a process here/);
  });

  test('running property, stop running and not running, summarize', async () => {
    const { port, node } = setup();
    assert.deepStrictEqual(node.running, { total: 0, items: [] });
    port.runningTasks = [{ key: 'Workspace: watch', isBackground: true, startedAtMs: 5 }];
    assert.deepStrictEqual(node.running, { total: 1, items: [{ key: 'Workspace: watch', isBackground: true, startedAtMs: 5 }] });
    assert.deepStrictEqual(node.aiVision.summarize!(), { running: 1 });
    assert.deepStrictEqual(await node.stop('watch'), { stopped: true, key: 'Workspace: watch' });
    assert.deepStrictEqual(port.terminated, ['Workspace: watch']);
    assert.deepStrictEqual(await node.stop('watch'), { stopped: false, note: 'not running' });
  });

  test('member flags: only search is read-only; run and stop carry a caution', () => {
    const { node } = setup();
    const members = node.aiVision.members as any[];
    assert.deepStrictEqual(members.filter((member) => member.readOnly).map((member) => member.name), ['search']);
    assert.ok(members.find((member) => member.name === 'run').caution && members.find((member) => member.name === 'stop').caution);
    assert.ok(String(node.aiVision.help).includes('NO task output'));
  });
});
