import * as assert from 'assert';
import { CdpTimeoutError } from '../../vision/cdpClient';
import type { CdpTarget } from '../../vision/cdpTargets';
import { ForwardError } from '../../vision/forwardError';
import { createInspectorEvaluator, type EvaluateConnection } from '../../vision/inspectorEvaluator';

const NODE: CdpTarget = { id: 'N', type: 'node', url: '', title: 'exthost', webSocketDebuggerUrl: 'ws://127.0.0.1:9300/N' };
const PAGE: CdpTarget = { id: 'P', type: 'page', url: 'x', title: 'p', webSocketDebuggerUrl: 'ws://127.0.0.1:9300/P' };

function make(options: { targets?: CdpTarget[]; listError?: Error; connectError?: Error; sendError?: Error; reply?: unknown } = {}) {
  const log = { connected: [] as string[], sent: [] as Array<{ method: string; params: Record<string, unknown>; timeoutMs: number }>, closed: 0 };
  const evaluator = createInspectorEvaluator({
    listTargets: async () => {
      if (options.listError) {
        throw options.listError;
      }
      return options.targets ?? [PAGE, NODE];
    },
    connect: async (url): Promise<EvaluateConnection> => {
      if (options.connectError) {
        throw options.connectError;
      }
      log.connected.push(url);
      return {
        send: async (method, params, sendOptions) => {
          log.sent.push({ method, params, timeoutMs: sendOptions.timeoutMs });
          if (options.sendError) {
            throw options.sendError;
          }
          return options.reply ?? { result: { value: 'ok' } };
        },
        close: () => {
          log.closed++;
        },
      };
    },
  });
  return { evaluator, log };
}

suite('inspectorEvaluator', () => {
  test('picks the node target, evaluates with awaitPromise and returnByValue, and closes', async () => {
    const { evaluator, log } = make();
    assert.deepStrictEqual(await evaluator.evaluate(9300, '1+1', { timeoutMs: 7000 }), { value: 'ok' });
    assert.deepStrictEqual(log.connected, [NODE.webSocketDebuggerUrl]);
    assert.strictEqual(log.sent[0].method, 'Runtime.evaluate');
    assert.strictEqual(log.sent[0].params.expression, '1+1');
    assert.strictEqual(log.sent[0].params.awaitPromise, true);
    assert.strictEqual(log.sent[0].params.returnByValue, true);
    assert.strictEqual(log.sent[0].timeoutMs, 7000);
    assert.strictEqual(log.closed, 1);
  });

  test('an exception is returned as text and the connection is closed', async () => {
    const { evaluator, log } = make({ reply: { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom' } } } });
    assert.deepStrictEqual(await evaluator.evaluate(9300, 'x', { timeoutMs: 1000 }), { exception: 'Error: boom' });
    assert.strictEqual(log.closed, 1);
  });

  test('a timeout becomes a ForwardError timeout (not cancelled) and the connection is closed', async () => {
    const { evaluator, log } = make({ sendError: new CdpTimeoutError('Runtime.evaluate', 3000) });
    await assert.rejects(
      evaluator.evaluate(9300, 'x', { timeoutMs: 3000 }),
      (error: ForwardError) => error.code === 'timeout' && error.message.includes('3 s') && error.message.includes('not cancelled'),
    );
    assert.strictEqual(log.closed, 1);
  });

  test('no node target, a list failure and a connect failure are unreachable; a send failure closes', async () => {
    for (const options of [{ targets: [PAGE] }, { targets: [] }, { listError: new Error('refused') }, { connectError: new Error('refused') }]) {
      await assert.rejects(make(options).evaluator.evaluate(9300, 'x', { timeoutMs: 1000 }), (error: ForwardError) => error.code === 'unreachable' && error.message.includes('9300'));
    }
    const { evaluator, log } = make({ sendError: new Error('socket closed') });
    await assert.rejects(evaluator.evaluate(9300, 'x', { timeoutMs: 1000 }), (error: ForwardError) => error.code === 'unreachable');
    assert.strictEqual(log.closed, 1);
  });
});
