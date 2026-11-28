import * as assert from 'assert';
import type { CallAdapter, CallOutcome } from '../../agent/callAdapter';
import type { ConfirmationGate, GateDecision } from '../../mcp/confirmationPolicy';
import { createGatedInvoker } from '../../mcp/gatedInvoker';

function setup(decision: GateDecision) {
  const invocations: Array<{ raw: unknown; options?: { readsOnly?: boolean } }> = [];
  const adapter: CallAdapter = {
    invoke: async (raw, options): Promise<CallOutcome> => {
      invocations.push({ raw, options });
      return { blocks: ['ran'], images: [], isError: false };
    },
  };
  const gate: ConfirmationGate = { decide: async () => decision, reset: () => undefined };
  return { invoker: createGatedInvoker({ adapter, gate }), invocations };
}

suite('gatedInvoker', () => {
  test('an allowed call reaches the adapter with the original input', async () => {
    const { invoker, invocations } = setup({ run: true, readsOnly: false });
    const input = { path: 'boards.create', args: ['a'] };
    assert.deepStrictEqual((await invoker.invoke(input)).blocks, ['ran']);
    assert.strictEqual(invocations[0].raw, input);
    assert.strictEqual(invocations[0].options, undefined);
  });

  test('a read passes readsOnly', async () => {
    const { invoker, invocations } = setup({ run: true, readsOnly: true });
    await invoker.invoke({ path: '' });
    assert.deepStrictEqual(invocations[0].options, { readsOnly: true });
  });

  test('a denied call never reaches the adapter', async () => {
    const outcome: CallOutcome = { blocks: ['Denied'], images: [], isError: true };
    const { invoker, invocations } = setup({ run: false, outcome });
    assert.strictEqual(await invoker.invoke({ path: 'x.y', args: [] }), outcome);
    assert.strictEqual(invocations.length, 0);
  });
});
