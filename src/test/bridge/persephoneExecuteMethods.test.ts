// The `persephone.execute.*` method table: no `requires`, only `BridgeFailure`s escape, `jobs` is ungated, binary stdin is base64.
import * as assert from 'assert';
import type { BridgeMethod, MethodContext } from '../../bridge/bridgeMethods';
import { createPersephoneExecuteMethods, type BoardJobsPort } from '../../bridge/persephoneExecuteMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from '../../bridge/protocol';

function setup() {
  const calls: unknown[][] = [];
  const port: BoardJobsPort = {
    start: async (request) => {
      calls.push(['start', request]);
      return {};
    },
    stdin: (...args) => void calls.push(['stdin', ...args]),
    endStdin: (...args) => void calls.push(['endStdin', ...args]),
    kill: (...args) => void calls.push(['kill', ...args]),
    ack: (...args) => void calls.push(['ack', ...args]),
    list: () => [{ jobId: 'a', command: 'x' }],
  };
  const methods = createPersephoneExecuteMethods(port);
  const call = (name: string, params: unknown) => {
    const method = methods.find((candidate: BridgeMethod) => candidate.name === name);
    assert.ok(method, name);
    return method.handler({ params } as MethodContext);
  };
  return { methods, calls, call };
}

suite('persephone.execute methods', () => {
  test('exactly the planned names, none with requires', () => {
    const { methods } = setup();
    assert.deepStrictEqual(
      methods.map((method) => method.name).sort(),
      [
        PERSEPHONE_METHODS.executeAck,
        PERSEPHONE_METHODS.executeEndStdin,
        PERSEPHONE_METHODS.executeJobs,
        PERSEPHONE_METHODS.executeKill,
        PERSEPHONE_METHODS.executeStart,
        PERSEPHONE_METHODS.executeStdin,
      ].sort(),
    );
    assert.ok(methods.every((method) => method.requires === undefined));
  });

  test('start validates and forwards; a bad payload is a BridgeFailure, never another error', async () => {
    const { call, calls } = setup();
    await call(PERSEPHONE_METHODS.executeStart, { jobId: 'j1', command: 'echo', opts: { shell: false } });
    assert.strictEqual((calls[0][1] as { command: string }).command, 'echo');
    for (const bad of [undefined, null, 5, { jobId: 'j1' }, { jobId: 'j1', command: 7 }]) {
      await assert.rejects(Promise.resolve().then(() => call(PERSEPHONE_METHODS.executeStart, bad)), (error: unknown) => error instanceof BridgeFailure);
    }
  });

  test('stdin: text as is, base64 decoded to bytes, anything else ignored', () => {
    const { call, calls } = setup();
    call(PERSEPHONE_METHODS.executeStdin, { jobId: 'j', text: 'hi' });
    call(PERSEPHONE_METHODS.executeStdin, { jobId: 'j', base64: Buffer.from([1, 2, 255]).toString('base64') });
    call(PERSEPHONE_METHODS.executeStdin, { jobId: 'j' });
    call(PERSEPHONE_METHODS.executeStdin, { text: 'no id' });
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls[0], ['stdin', 'j', 'hi']);
    assert.deepStrictEqual(Array.from(calls[1][2] as Uint8Array), [1, 2, 255]);
  });

  test('endStdin, kill, ack ignore malformed payloads; they never throw', () => {
    const { call, calls } = setup();
    for (const name of [PERSEPHONE_METHODS.executeEndStdin, PERSEPHONE_METHODS.executeKill, PERSEPHONE_METHODS.executeAck]) {
      for (const bad of [undefined, null, 5, [], { jobId: 3 }]) {
        assert.deepStrictEqual(call(name, bad), {});
      }
    }
    assert.strictEqual(calls.length, 0);
    call(PERSEPHONE_METHODS.executeKill, { jobId: 'j', signal: 'SIGINT' });
    call(PERSEPHONE_METHODS.executeAck, { jobId: 'j', bytes: 5 });
    call(PERSEPHONE_METHODS.executeAck, { jobId: 'j', bytes: '5' });
    assert.deepStrictEqual(calls, [['kill', 'j', 'SIGINT'], ['ack', 'j', 5]]);
  });

  test('jobs is ungated and lists the port jobs', () => {
    const { call } = setup();
    assert.deepStrictEqual(call(PERSEPHONE_METHODS.executeJobs, {}), { jobs: [{ jobId: 'a', command: 'x' }] });
  });
});
