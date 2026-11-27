/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// Real terminals through the real port. Shell integration activates in the 1.101 test host on Windows (spike), but the
// strict assertions are gated on the result mode so the test is not flaky where it does not. Every terminal the test
// opens is disposed in teardown.
import * as assert from 'assert';
import * as vscode from 'vscode';
import { createTerminalsNode } from '../../agent/nodes/terminalsNode';
import { createVsCodeTerminalsPort } from '../../agent/vscode/terminalsPort';

const node = () => createTerminalsNode({ port: createVsCodeTerminalsPort() });

suite('terminals node (extension host)', function () {
  this.timeout(60_000);
  let before: Set<vscode.Terminal>;

  setup(() => {
    before = new Set(vscode.window.terminals);
  });

  teardown(async () => {
    for (const terminal of vscode.window.terminals) {
      if (!before.has(terminal)) {
        terminal.dispose();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  });

  test('create then list shows it; index detail hides env values; dispose removes it', async () => {
    const created: any = await node().create({ name: 'ps-test-create', env: { PS_SECRET: 'super-secret-value' }, show: false });
    assert.strictEqual(created.name, 'ps-test-create');
    assert.strictEqual(created.agent, true);
    const listed: any = node().list;
    assert.ok(listed.items.some((item: any) => item.id === created.id && item.name === 'ps-test-create'));
    const detail: any = await node().aiVision.index!(created.id);
    assert.strictEqual(detail.name, 'ps-test-create');
    assert.deepStrictEqual(detail.creationOptions.envKeys, ['PS_SECRET']);
    assert.ok(!JSON.stringify(detail).includes('super-secret-value'));
    assert.deepStrictEqual(node().dispose(created.id), { id: created.id, disposed: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(!(node().list as any).items.some((item: any) => item.id === created.id));
    await assert.rejects(Promise.resolve(node().aiVision.index!(created.id)), /No item/);
  });

  test('create rejects a cwd that does not exist', async () => {
    await assert.rejects(node().create({ cwd: 'definitely/not/here', show: false }), /does not exist|no workspace folder/);
  });

  test('run echo: exit code and output with shell integration, otherwise the documented fallback', async () => {
    const created: any = await node().create({ name: 'ps-test-run', show: false });
    const result: any = await node().run('echo persephone-test', { terminal: created.id, timeoutMs: 30_000 });
    if (result.mode === 'shellIntegration') {
      assert.strictEqual(result.exitCode, 0);
      assert.strictEqual(result.succeeded, true);
      assert.strictEqual(result.timedOut, false);
      assert.ok(result.output.includes('persephone-test'), JSON.stringify(result.output));
      assert.ok(!result.output.includes('\u001b'), 'no escape sequences');
      const recorded: any = node().output(created.id);
      assert.strictEqual(recorded.items.length, 1);
      assert.strictEqual(recorded.items[0].exitCode, 0);
      assert.ok(recorded.items[0].output.includes('persephone-test'));
    } else {
      assert.strictEqual(result.mode, 'sendText');
      assert.strictEqual(result.started, true);
      assert.strictEqual(result.outputAvailable, false);
    }
    node().dispose(created.id);
  });

  test('run in the agent terminal, then a long command times out with timedOut and interrupt stops it', async () => {
    const ok: any = await node().run('echo agent-terminal');
    const agentId = ok.terminal;
    assert.ok(agentId);
    assert.ok((node().list as any).items.some((item: any) => item.id === agentId && item.name === 'Persephone Agent'));
    if (ok.mode === 'shellIntegration') {
      const slow: any = await node().run('node -e "setTimeout(() => {}, 20000)"', { timeoutMs: 1500 });
      assert.strictEqual(slow.timedOut, true);
      assert.strictEqual(slow.exitCode, null);
      assert.ok(slow.note.includes('interrupt'));
      node().interrupt(agentId);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    node().dispose(agentId);
  });

  test('sendText without waiting and output of an unused terminal', async () => {
    const created: any = await node().create({ name: 'ps-test-send', show: false });
    const sent: any = node().sendText(created.id, 'echo typed', true);
    assert.strictEqual(sent.sent, true);
    assert.strictEqual((node().output(created.id) as any).total >= 0, true);
    node().dispose(created.id);
  });
});
