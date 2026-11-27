/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// The `tasksworkspace` launch has `test-fixtures/ws-tasks` open (tasks.json: ok, fail, slow, echo-shell).
import * as assert from 'assert';
import * as vscode from 'vscode';
import { createTasksNode } from '../../agent/nodes/tasksNode';
import { createVsCodeTasksPort } from '../../agent/vscode/tasksPort';

const node = () => createTasksNode({ port: createVsCodeTasksPort() });

suite('tasks node with a tasks.json (extension host)', function () {
  this.timeout(60_000);

  teardown(async () => {
    for (const execution of vscode.tasks.taskExecutions) {
      execution.terminate();
    }
    for (let i = 0; i < 50 && vscode.tasks.taskExecutions.length > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    for (const terminal of vscode.window.terminals) {
      terminal.dispose();
    }
  });

  test('search finds the fixture tasks with source, type, group and background', async () => {
    const result: any = await node().search();
    const byName = new Map(result.items.map((item: any) => [item.name, item]));
    for (const name of ['ok', 'fail', 'slow', 'echo-shell']) {
      assert.ok(byName.has(name), `${name} in ${JSON.stringify(result.items.map((item: any) => item.key))}`);
    }
    assert.strictEqual((byName.get('ok') as any).source, 'Workspace');
    assert.strictEqual((byName.get('ok') as any).type, 'process');
    assert.strictEqual((byName.get('ok') as any).group, 'test');
    assert.strictEqual((byName.get('echo-shell') as any).type, 'shell');
    assert.strictEqual((byName.get('slow') as any).isBackground, true);
    assert.deepStrictEqual(((await node().search('group:test')) as any).items.map((item: any) => item.name), ['ok']);
    const detail: any = await node().aiVision.index!('echo-shell');
    assert.strictEqual(detail.execution.type, 'shell');
    assert.strictEqual(detail.running, false);
  });

  test('run ok finishes with exit code 0, fail with 3', async () => {
    const ok: any = await node().run('ok');
    assert.deepStrictEqual({ state: ok.state, exitCode: ok.exitCode, succeeded: ok.succeeded }, { state: 'finished', exitCode: 0, succeeded: true });
    assert.deepStrictEqual((node().running as any).items, []);
    const fail: any = await node().run('fail');
    assert.deepStrictEqual({ state: fail.state, exitCode: fail.exitCode, succeeded: fail.succeeded }, { state: 'finished', exitCode: 3, succeeded: false });
  });

  test('a background task is running after waitMs, listed, and stop ends it', async () => {
    const slow: any = await node().run('slow', { waitMs: 500 });
    assert.deepStrictEqual({ state: slow.state, timedOut: slow.timedOut }, { state: 'running', timedOut: true });
    assert.deepStrictEqual((node().running as any).items.map((item: any) => item.key), ['Workspace: slow']);
    const again: any = await node().run('slow', { waitMs: 100 });
    assert.strictEqual(again.state, 'alreadyRunning');
    assert.deepStrictEqual(await node().stop('slow'), { stopped: true, key: 'Workspace: slow' });
    for (let i = 0; i < 50 && (node().running as any).total > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.strictEqual((node().running as any).total, 0);
    assert.deepStrictEqual(await node().stop('slow'), { stopped: false, note: 'not running' });
  });

  test('an unknown task name throws with suggestions', async () => {
    await assert.rejects(node().run('oks'), /No task "oks".*Workspace: ok/);
    await assert.rejects(node().run('nothing-like-it'), /No task "nothing-like-it"/);
  });
});
