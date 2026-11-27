/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { ExecutionRecord } from '../../agent/executionLog';
import type { CreateTerminalOptions, ExecutionHandle, TerminalInfo, TerminalsPort } from '../../agent/nodes/terminalsNode';
import { createTerminalsNode } from '../../agent/nodes/terminalsNode';
import { FakeTimers } from './fakeTimers';

class FakePort implements TerminalsPort {
  terminals: TerminalInfo[] = [];
  active: string | undefined;
  agentId: string | undefined;
  integrationAfter: 'yes' | 'no' = 'yes';
  waits: { id: string; ms: number }[] = [];
  sent: { id: string; text: string; execute: boolean }[] = [];
  closed: string[] = [];
  shown: { id: string; preserveFocus: boolean }[] = [];
  created: CreateTerminalOptions[] = [];
  executed: { id: string; command: string; max: number }[] = [];
  logs = new Map<string, ExecutionRecord[]>();
  nextHandle: ExecutionHandle = {
    ended: Promise.resolve({ exitCode: 0 }),
    snapshot: () => ({ text: 'persephone-test', droppedChars: 0 }),
  };
  private counter = 0;

  add(name: string, extra: Partial<TerminalInfo> = {}): TerminalInfo {
    const info: TerminalInfo = { id: `t${++this.counter}`, name, shellIntegration: true, exited: false, interactedWith: false, agent: false, ...extra };
    this.terminals.push(info);
    return info;
  }
  list = () => this.terminals;
  activeId = () => this.active;
  detail = async (id: string) => ({ processId: 42, creationOptions: { name: id, envKeys: ['SECRET_KEY'] } });
  records = (id: string) => this.logs.get(id) ?? [];
  create = async (options: CreateTerminalOptions) => {
    this.created.push(options);
    return this.add(options.name ?? 'Persephone', { agent: true });
  };
  agentTerminal = () => this.terminals.find((info) => info.id === this.agentId && !info.exited);
  ensureAgentTerminal = async () => {
    const existing = this.agentTerminal();
    if (existing) {
      return existing;
    }
    const info = this.add('Persephone Agent', { agent: true });
    this.agentId = info.id;
    return info;
  };
  markAgentUsed = (id: string) => {
    const info = this.terminals.find((item) => item.id === id);
    if (info) {
      info.agent = true;
    }
  };
  waitForShellIntegration = async (id: string, ms: number) => {
    this.waits.push({ id, ms });
    return this.integrationAfter === 'yes';
  };
  execute = (id: string, command: string, max: number) => {
    this.executed.push({ id, command, max });
    return this.nextHandle;
  };
  sendText = (id: string, text: string, execute: boolean) => {
    this.sent.push({ id, text, execute });
  };
  show = (id: string, preserveFocus: boolean) => {
    this.shown.push({ id, preserveFocus });
  };
  close = (id: string) => {
    this.closed.push(id);
  };
}

function setup() {
  const port = new FakePort();
  const timers = new FakeTimers();
  let clock = 1000;
  const node = createTerminalsNode({ port, timers, now: () => (clock += 10) });
  return { port, timers, node };
}

suite('terminalsNode', () => {
  test('list shows ids and states; active; summarize', () => {
    const { port, node } = setup();
    port.add('bash', { shell: 'bash', cwd: '/w' });
    port.add('zsh', { agent: true });
    port.active = 't2';
    const list: any = node.list;
    assert.strictEqual(list.total, 2);
    assert.strictEqual(list.activeId, 't2');
    assert.deepStrictEqual(list.items[0], { id: 't1', name: 'bash', shell: 'bash', shellIntegration: true, exited: false, interactedWith: false, cwd: '/w', agent: false });
    assert.strictEqual((node.active as any).id, 't2');
    assert.deepStrictEqual(node.aiVision.summarize!(), { total: 2, agentTerminals: 1, activeId: 't2' });
    port.active = undefined;
    assert.strictEqual(node.active, null);
  });

  test('index by id, name and position; detail never shows env values; unknown rejects with a "No item" error', async () => {
    const { port, node } = setup();
    port.add('build');
    port.logs.set('t1', [{ command: 'x', startedAt: 1, endedAt: 2, exitCode: 0, output: '', droppedChars: 0 }]);
    const index = node.aiVision.index!;
    for (const key of ['t1', 'BUILD', 0]) {
      const detail: any = await index(key);
      assert.strictEqual(detail.id, 't1');
      assert.strictEqual(detail.processId, 42);
      assert.strictEqual(detail.executions, 1);
      assert.ok(!JSON.stringify(detail).includes('secret-value'));
      assert.deepStrictEqual(detail.creationOptions.envKeys, ['SECRET_KEY']);
    }
    await assert.rejects(Promise.resolve(index('t9')), /No item "t9" in "terminals".*t1/);
  });

  test('name resolution: unique name works, ambiguous and unknown names throw with the list', () => {
    const { port, node } = setup();
    port.add('dup');
    port.add('dup');
    port.add('solo');
    assert.strictEqual((node.interrupt('solo') as any).id, 't3');
    assert.throws(() => node.interrupt('dup'), /ambiguous.*t1.*t2/);
    assert.throws(() => node.interrupt('nope'), /No terminal "nope".*t1/);
    assert.throws(() => node.interrupt(7), /No terminal at position 7/);
    assert.throws(() => node.interrupt(undefined), /terminal/);
  });

  test('run: happy path in the agent terminal, shown, shell integration waited for', async () => {
    const { port, node } = setup();
    const out: any = await node.run('echo persephone-test');
    assert.strictEqual(out.mode, 'shellIntegration');
    assert.strictEqual(out.exitCode, 0);
    assert.strictEqual(out.succeeded, true);
    assert.strictEqual(out.timedOut, false);
    assert.strictEqual(out.output, 'persephone-test');
    assert.strictEqual(out.terminal, 't1');
    assert.deepStrictEqual(port.shown, [{ id: 't1', preserveFocus: true }]);
    assert.deepStrictEqual(port.waits, [{ id: 't1', ms: 5000 }]);
    assert.deepStrictEqual(port.executed, [{ id: 't1', command: 'echo persephone-test', max: 8000 }]);
    await node.run('again', { maxOutputChars: 500 });
    assert.strictEqual(port.terminals.length, 1, 'the agent terminal is reused');
    assert.strictEqual(port.executed[1].max, 500);
  });

  test('run: non-zero exit, unknown exit code, run in a named terminal marks it', async () => {
    const { port, node } = setup();
    const user = port.add('mine');
    port.nextHandle = { ended: Promise.resolve({ exitCode: 3 }), snapshot: () => ({ text: 'boom', droppedChars: 7 }) };
    const failed: any = await node.run('exit 3', { terminal: 'mine' });
    assert.deepStrictEqual({ code: failed.exitCode, ok: failed.succeeded, trunc: failed.outputTruncated, dropped: failed.droppedChars, terminal: failed.terminal }, { code: 3, ok: false, trunc: true, dropped: 7, terminal: 't1' });
    assert.strictEqual(user.agent, true);
    assert.deepStrictEqual(port.shown, [], 'a named terminal is not revealed');
    port.nextHandle = { ended: Promise.resolve({ exitCode: undefined }), snapshot: () => ({ text: '', droppedChars: 0 }) };
    const unknown: any = await node.run('x', { terminal: 't1' });
    assert.strictEqual(unknown.exitCode, null);
    assert.strictEqual(unknown.succeeded, null);
    assert.ok(unknown.note.includes('unknown'));
  });

  test('run: no shell integration falls back to sendText', async () => {
    const { port, node } = setup();
    port.integrationAfter = 'no';
    port.add('cmd', { shell: 'cmd', shellIntegration: false });
    const out: any = await node.run('dir', { terminal: 'cmd' });
    assert.strictEqual(out.mode, 'sendText');
    assert.strictEqual(out.started, true);
    assert.strictEqual(out.outputAvailable, false);
    assert.ok(out.note.includes('shell: cmd'));
    assert.deepStrictEqual(port.sent, [{ id: 't1', text: 'dir', execute: true }]);
    assert.strictEqual(port.executed.length, 0);
  });

  test('run: the shell integration wait uses the configured constant', async () => {
    const port = new FakePort();
    const node = createTerminalsNode({ port, shellIntegrationWaitMs: 123 });
    await node.run('echo x');
    assert.strictEqual(port.waits[0].ms, 123);
  });

  test('run: command timeout returns partial output and timedOut', async () => {
    const { port, timers, node } = setup();
    port.nextHandle = { ended: new Promise(() => undefined), snapshot: () => ({ text: 'partial', droppedChars: 0 }) };
    const pending = node.run('sleep 100', { timeoutMs: 2000 });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    timers.fireAll();
    const out: any = await pending;
    assert.strictEqual(out.timedOut, true);
    assert.strictEqual(out.output, 'partial');
    assert.strictEqual(out.exitCode, null);
    assert.ok(out.note.includes('terminals.interrupt("t1")'));
  });

  test('run: validation', async () => {
    const { port, node } = setup();
    await assert.rejects(node.run('a\nb'), /single line/);
    await assert.rejects(node.run(''), /command/);
    await assert.rejects(node.run('x'.repeat(8193)), /8192/);
    await assert.rejects(node.run('x', { timeoutMs: 999999 }), /timeoutMs/);
    await assert.rejects(node.run('x', { maxOutputChars: 10 }), /maxOutputChars/);
    await assert.rejects(node.run('x', { timeout: 5 }), /Unknown option "timeout"/);
    port.add('gone', { exited: true });
    await assert.rejects(node.run('x', { terminal: 'gone' }), /has exited/);
    assert.strictEqual(port.executed.length, 0);
  });

  test('create: options are checked and passed on', async () => {
    const { port, node } = setup();
    const item: any = await node.create({ name: 'work', cwd: 'sub', env: { A_B: '1' }, show: false });
    assert.strictEqual(item.name, 'work');
    assert.deepStrictEqual(port.created[0], { name: 'work', cwd: 'sub', env: { A_B: '1' }, show: false });
    await node.create();
    assert.deepStrictEqual(port.created[1], { show: true });
    await assert.rejects(node.create({ name: 'n'.repeat(61) }), /60/);
    await assert.rejects(node.create({ env: { 'bad key': '1' } }), /valid variable name/);
    await assert.rejects(node.create({ env: { A: 1 } }), /string/);
    await assert.rejects(node.create({ env: { A: 'x'.repeat(2001) } }), /2000/);
    await assert.rejects(node.create({ env: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`K${i}`, 'v'])) }), /at most 32/);
    await assert.rejects(node.create({ shellPath: 'x' }), /Unknown option "shellPath"/);
  });

  test('create propagates a missing cwd error from the port', async () => {
    const { port, node } = setup();
    port.create = async () => {
      throw new Error('"cwd" "nope" does not exist');
    };
    await assert.rejects(node.create({ cwd: 'nope' }), /does not exist/);
  });

  test('output reads only recorded executions; user terminals are not recorded', () => {
    const { port, node } = setup();
    const agent = port.add('agent', { agent: true });
    const user = port.add('user');
    const record = (command: string, output = 'o'): ExecutionRecord => ({ command, startedAt: 0, endedAt: 1000, exitCode: 0, output, droppedChars: 0 });
    port.logs.set(agent.id, [record('a'), record('b'), record('c', 'x'.repeat(50))]);
    const last: any = node.output(agent.id);
    assert.deepStrictEqual(last.items.map((item: any) => item.command), ['c']);
    assert.strictEqual(last.total, 3);
    const two: any = node.output('agent', 2, 10);
    assert.deepStrictEqual(two.items.map((item: any) => item.command), ['b', 'c']);
    assert.ok(two.items[1].output.endsWith('x'.repeat(10)) && two.items[1].outputTruncated === true);
    const notRecorded: any = node.output(user.id);
    assert.strictEqual(notRecorded.items.length, 0);
    assert.ok(notRecorded.note.includes('Not recorded'));
    assert.throws(() => node.output(agent.id, 11), /count/);
    port.agentId = agent.id;
    assert.strictEqual((node.output() as any).terminal, agent.id, 'defaults to the agent terminal');
  });

  test('sendText, interrupt, show and dispose', () => {
    const { port, node } = setup();
    port.add('one');
    node.sendText('t1', 'ls', false);
    node.interrupt('t1');
    node.show('t1', false);
    port.active = 't1';
    node.show();
    assert.deepStrictEqual(port.sent, [
      { id: 't1', text: 'ls', execute: false },
      { id: 't1', text: '\u0003', execute: false },
    ]);
    assert.deepStrictEqual(port.shown[0], { id: 't1', preserveFocus: false });
    assert.throws(() => node.sendText('t1', 5), /string/);
    assert.deepStrictEqual(node.dispose('t1'), { id: 't1', disposed: true });
    assert.deepStrictEqual(port.closed, ['t1']);
    port.active = undefined;
    assert.throws(() => node.show(), /No terminal given/);
  });

  test('member flags: only output is read-only, every mutating member has a caution', () => {
    const { node } = setup();
    const members = node.aiVision.members as any[];
    assert.deepStrictEqual(members.filter((member) => member.readOnly).map((member) => member.name), ['output']);
    for (const member of members.filter((item) => item.kind === 'method' && !item.readOnly)) {
      assert.ok(member.caution, member.name);
    }
    assert.ok(String(node.aiVision.help).includes('0-based'));
  });
});
