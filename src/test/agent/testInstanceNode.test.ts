import * as assert from 'assert';
import type { AgentMember } from '../../agent/agentMember';
import { createAgentTree } from '../../agent/agentTree';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCallDetailed, type CallKind } from '../../agent/callClassifier';
import { SeenKindsSession } from '../../agent/seenKindsSession';
import type { ForwardOutcome, ForwardRequest } from '../../vision/forwardClient';
import {
  DEFAULT_FORWARD_TIMEOUT_MS,
  DEFAULT_INNER_MAX_LENGTH,
  FORWARD_CONFIRM_MAX_CHARS,
  createTestInstanceNode,
  createUnavailableTestInstancePort,
  type TestInstancePort,
  type TestInstanceStatus,
} from '../../agent/nodes/testInstanceNode';

class FakePort implements TestInstancePort {
  trusted = true;
  remote = false;
  isNested = false;
  folderList = [
    { name: 'app', path: process.platform === 'win32' ? 'C:\\work\\app' : '/work/app' },
    { name: 'lib', path: process.platform === 'win32' ? 'C:\\work\\lib' : '/work/lib' },
  ];
  started: Array<{ folder: string }> = [];
  statusCalls = 0;
  running = false;
  status(): TestInstanceStatus {
    this.statusCalls++;
    return { state: this.running ? 'running' : 'stopped', profile: '/p', note: 'n', ...(this.running ? { pid: 5, cdpPort: 1, inspectPort: 2 } : {}) };
  }
  async start(request: { folder: string }): Promise<TestInstanceStatus> {
    this.started.push(request);
    this.running = true;
    return this.status();
  }
  async stop(): Promise<{ wasRunning: boolean; pid?: number }> {
    const was = this.running;
    this.running = false;
    return was ? { wasRunning: true, pid: 5 } : { wasRunning: false };
  }
  folders() {
    return this.folderList;
  }
  isRemote() {
    return this.remote;
  }
  isTrusted() {
    return this.trusted;
  }
  nested() {
    return this.isNested;
  }
  classifyAnswer: CallKind | Error = 'read';
  classifyCalls: ForwardRequest[] = [];
  invoked: Array<ForwardRequest & { expect: string; timeoutMs: number }> = [];
  invokeOutcome: ForwardOutcome = { blocks: ['{"result":"inner"}'], images: [], isError: false };
  async forwardClassify(request: ForwardRequest): Promise<CallKind> {
    this.classifyCalls.push(request);
    if (this.classifyAnswer instanceof Error) {
      throw this.classifyAnswer;
    }
    return this.classifyAnswer;
  }
  async forwardInvoke(request: ForwardRequest & { expect: 'read' | 'mutation'; timeoutMs: number }): Promise<ForwardOutcome> {
    this.invoked.push(request);
    return this.invokeOutcome;
  }
}

const absolute = process.platform === 'win32' ? 'D:\\other\\dir' : '/other/dir';

suite('testInstanceNode', () => {
  test('status is a read-only property, a pure read with no token; start and stop are confirmed methods', () => {
    const port = new FakePort();
    const node = createTestInstanceNode({ port });
    const members = node.aiVision.members as AgentMember[];
    assert.strictEqual(members.find((member) => member.name === 'status')?.kind, 'property');
    for (const name of ['start', 'stop']) {
      const member = members.find((candidate) => candidate.name === name)!;
      assert.strictEqual(member.kind, 'method');
      assert.ok(!member.readOnly, name);
      assert.ok(member.caution && member.caution.length > 20, name);
    }
    const status = node.status;
    assert.strictEqual(status.state, 'stopped');
    assert.ok(!JSON.stringify(status).toLowerCase().includes('token'));
    assert.strictEqual(port.statusCalls, 1);
  });

  test('$help states not-a-sandbox, Restricted Mode, the profile and the folder option', () => {
    const raw = createTestInstanceNode({ port: new FakePort() }).aiVision.help;
    const help = typeof raw === 'function' ? raw() : (raw ?? '');
    for (const word of ['not a sandbox', 'Restricted Mode', 'own profile', 'folder', 'localhost']) {
      assert.ok(help.includes(word), word);
    }
  });

  test('start defaults to the first workspace folder; by name and by absolute path', async () => {
    const port = new FakePort();
    const node = createTestInstanceNode({ port });
    await node.start();
    await node.stop();
    await node.start({ folder: 'lib' });
    await node.stop();
    await node.start({ folder: absolute });
    assert.deepStrictEqual(port.started.map((request) => request.folder), [port.folderList[0].path, port.folderList[1].path, absolute]);
  });

  test('refusals: untrusted, remote, nested, no folder, unknown name lists names, relative path, bad options', async () => {
    const port = new FakePort();
    const node = createTestInstanceNode({ port });
    port.trusted = false;
    await assert.rejects(node.start(), /trust this workspace first/);
    port.trusted = true;
    port.remote = true;
    await assert.rejects(node.start(), /local only/);
    port.remote = false;
    port.isNested = true;
    await assert.rejects(node.start(), /does not launch test instances/);
    port.isNested = false;
    await assert.rejects(node.start({ folder: 'nope' }), (error: Error) => error.message.includes('"app"') && error.message.includes('"lib"') && error.message.includes('nope'));
    await assert.rejects(node.start({ folder: 'sub/dir' }), /absolute path/);
    await assert.rejects(node.start({ folder: 5 }), /Example: testInstance\.start/);
    await assert.rejects(node.start({ fodler: 'app' }), /Did you mean folder/);
    port.folderList = [];
    await assert.rejects(node.start(), /No workspace folder is open/);
    assert.strictEqual(port.started.length, 0);
    await node.start({ folder: absolute }); // an absolute path works without a workspace folder
    assert.strictEqual(port.started.length, 1);
  });

  test('stop reports not running when nothing runs', async () => {
    const port = new FakePort();
    const node = createTestInstanceNode({ port });
    assert.deepStrictEqual(await node.stop(), { stopped: false, note: 'not running' });
    await node.start();
    assert.deepStrictEqual(await node.stop(), { stopped: true, pid: 5 });
  });

  test('the unavailable port reports unavailable and refuses start and stop', async () => {
    const node = createTestInstanceNode({ port: createUnavailableTestInstancePort() });
    assert.strictEqual(node.status.state, 'unavailable');
    await assert.rejects(node.start(), /not available here/);
    await assert.rejects(node.stop(), /not available here/);
    await assert.rejects(node.call('x'), /not available here/);
  });
});

suite('testInstance.call', () => {
  function setup(trusted = true) {
    const port = new FakePort();
    port.running = true;
    const node = createTestInstanceNode({ port });
    const root = createAgentTree([{ name: 'testInstance', summary: 'x', create: () => node }]);
    const adapter = createCallAdapter({ root, isTrusted: () => trusted, session: new SeenKindsSession() });
    return { port, node, root, adapter };
  }

  test('call is a method without readOnly, with classifyArgs, describeArgs and a caution', () => {
    const member = (setup().node.aiVision.members as AgentMember[]).find((candidate) => candidate.name === 'call')!;
    assert.strictEqual(member.kind, 'method');
    assert.ok(!member.readOnly);
    assert.ok(member.classifyArgs && member.describeArgs);
    assert.ok(member.caution?.includes('ask you first'));
  });

  test('the fake answering read: three call forms classify as read, run untrusted and send expect read', async () => {
    const { port, root, adapter } = setup(false);
    const forms = [
      { path: 'testInstance.call("boards.list()")' },
      { path: 'testInstance.call', args: ['boards.list()'] },
      { path: 'testInstance.call("workspace.info", [])' },
    ];
    let first = '';
    for (const form of forms) {
      assert.strictEqual((await classifyCallDetailed(form, root)).kind, 'read', JSON.stringify(form));
      const outcome = await adapter.invoke(form);
      assert.strictEqual(outcome.isError, false, outcome.blocks.join('\n'));
      first = first || outcome.blocks[0];
    }
    assert.strictEqual(port.invoked.length, 3);
    assert.ok(port.invoked.every((request) => request.expect === 'read'));
    const record = JSON.parse(first);
    assert.strictEqual(record.forwarded, 'boards.list()');
    assert.deepStrictEqual(Object.keys(record).slice(0, 2), ['forwarded', 'untrusted']);
  });

  test('the fake answering method: classified method with the detail, refused in Restricted Mode with nothing sent, runs trusted with expect mutation', async () => {
    const { port, root, adapter } = setup();
    port.classifyAnswer = 'method';
    const form = { path: 'testInstance.call', args: ['boards["b"].open()', [1]] };
    const classified = await classifyCallDetailed(form, root);
    assert.strictEqual(classified.kind, 'method');
    assert.ok(classified.detail?.title?.includes('TEST INSTANCE'));
    assert.ok(classified.detail?.text.includes('boards["b"].open()') && classified.detail.text.includes('[1]'));
    assert.ok(classified.caution?.includes('ask you first'));
    const untrusted = setup(false);
    untrusted.port.classifyAnswer = 'method';
    const refused = await untrusted.adapter.invoke(form);
    assert.ok(refused.isError && refused.blocks[0].includes('Restricted Mode'));
    assert.strictEqual(untrusted.port.invoked.length, 0);
    const ok = await adapter.invoke(form);
    assert.strictEqual(ok.isError, false);
    assert.strictEqual(port.invoked.length, 1);
    assert.strictEqual(port.invoked[0].expect, 'mutation');
  });

  test('a rejecting forwardClassify classifies as method; not running and invalid args classify as read and call nothing', async () => {
    const { port, root, adapter } = setup();
    port.classifyAnswer = new Error('unreachable');
    assert.strictEqual((await classifyCallDetailed({ path: 'testInstance.call', args: ['x()'] }, root)).kind, 'method');
    port.running = false;
    assert.strictEqual((await classifyCallDetailed({ path: 'testInstance.call', args: ['x()'] }, root)).kind, 'read');
    const stopped = await adapter.invoke({ path: 'testInstance.call', args: ['x()'] });
    assert.ok(stopped.isError && stopped.blocks.join('').includes('not running'));
    port.running = true;
    assert.strictEqual((await classifyCallDetailed({ path: 'testInstance.call', args: [5] }, root)).kind, 'read');
    const invalid = await adapter.invoke({ path: 'testInstance.call', args: [5] });
    assert.ok(invalid.isError);
    assert.strictEqual(port.invoked.length, 0);
  });

  test('the confirmation detail shows a 1400-character inner path whole; over 1500 is refused and nothing is sent', async () => {
    const { port, root, adapter } = setup();
    port.classifyAnswer = 'method';
    const long = `commands.execute("${'a'.repeat(1400)}")`;
    const shown = await classifyCallDetailed({ path: 'testInstance.call', args: [long] }, root);
    assert.ok(shown.detail?.text.includes(long));
    assert.strictEqual((await adapter.invoke({ path: 'testInstance.call', args: [long] })).isError, false);
    const tooLong = `commands.execute("${'b'.repeat(FORWARD_CONFIRM_MAX_CHARS)}")`;
    const refused = await adapter.invoke({ path: 'testInstance.call', args: [tooLong] });
    assert.ok(refused.isError && refused.blocks.join('').includes('too long to show in the confirmation'));
    assert.strictEqual(port.invoked.length, 1);
    const detail = (await classifyCallDetailed({ path: 'testInstance.call', args: [tooLong] }, root)).detail;
    assert.ok(detail && detail.text.includes('will be refused') && detail.text.length < 400);
    // a read of any length is fine
    port.classifyAnswer = 'read';
    assert.strictEqual((await adapter.invoke({ path: 'testInstance.call', args: [tooLong] })).isError, false);
  });

  test('run-time re-check: read at prepare, method at run time -> expect read, and the hook refusal is the result', async () => {
    const { port, root, adapter } = setup();
    const form = { path: 'testInstance.call', args: ['boards.list()'] };
    port.classifyAnswer = 'read';
    assert.strictEqual((await classifyCallDetailed(form, root)).kind, 'read'); // prepare
    port.classifyAnswer = 'method'; // the tree changed
    port.invokeOutcome = {
      blocks: ['Refused: the forwarded call was checked as a read, but it is no longer one (the tree changed). Check it again.'],
      images: [],
      isError: true,
    };
    const outcome = await adapter.invoke(form);
    assert.strictEqual(port.invoked.length, 1);
    assert.strictEqual(port.invoked[0].expect, 'read');
    const text = outcome.blocks.join('');
    assert.ok(text.includes('no longer one'));
    assert.ok(/"error":\s*true/.test(text), text);
  });

  test('options: timeout range, unknown option, defaults and per-call values reach forwardInvoke', async () => {
    const { port, node } = setup();
    await node.call('boards.list()');
    assert.strictEqual(port.invoked[0].maxLength, DEFAULT_INNER_MAX_LENGTH);
    assert.strictEqual(port.invoked[0].maxLength, 18_000);
    assert.strictEqual(port.invoked[0].timeoutMs, DEFAULT_FORWARD_TIMEOUT_MS);
    assert.strictEqual(port.invoked[0].timeoutMs, 30_000);
    await node.call('boards.list()', [], { timeoutMs: 5000, maxLength: 99 });
    assert.strictEqual(port.invoked[1].timeoutMs, 5000);
    assert.strictEqual(port.invoked[1].maxLength, 99);
    await assert.rejects(node.call('x', [], { timeoutMs: 999 }), /between 1000 and 120000/);
    await assert.rejects(node.call('x', [], { timeoutMs: 120_001 }), /Example: /);
    await assert.rejects(node.call('x', [], { timeoutmS: 5000 }), /Did you mean/);
    await assert.rejects(node.call('x', 'notarray'), /"args" must be an array/);
    await assert.rejects(node.call(5), /"path" must be a string/);
    assert.strictEqual(port.invoked.length, 2);
  });

  test('nested refusal for call and stop; $help names the dialog, Restricted Mode, untrusted data and not-a-sandbox', async () => {
    const { port, node } = setup();
    port.isNested = true;
    await assert.rejects(node.call('boards.list()'), /does not forward calls/);
    await assert.rejects(node.stop(), /does not stop test instances/);
    assert.strictEqual(port.invoked.length, 0);
    const raw = node.aiVision.help;
    const help = typeof raw === 'function' ? raw() : (raw ?? '');
    for (const word of ['dialog', 'Restricted Mode', 'untrusted', 'not a sandbox', 'testInstance.call', '1500']) {
      assert.ok(help.includes(word), word);
    }
  });
});
