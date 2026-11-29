// `persephone.busy`: a strict boolean from an untrusted page, ignored for a content host, never gated by a permission.
import * as assert from 'assert';
import type { BridgeMethod, MethodContext } from '../../bridge/bridgeMethods';
import { createPersephoneBusyMethods } from '../../bridge/persephoneBusyMethods';
import { PERSEPHONE_METHODS } from '../../bridge/protocol';

function setup(contentHost = false) {
  const sets: boolean[] = [];
  const warnings: string[] = [];
  const methods = createPersephoneBusyMethods({ set: (busy) => void sets.push(busy), contentHost, log: { warn: (message) => void warnings.push(message) } });
  const call = (params: unknown) => {
    const method = methods.find((candidate: BridgeMethod) => candidate.name === PERSEPHONE_METHODS.setBusy);
    assert.ok(method);
    return method.handler({ params } as MethodContext);
  };
  return { methods, sets, warnings, call };
}

suite('persephone.busy method', () => {
  test('one method, no requires', () => {
    const { methods } = setup();
    assert.deepStrictEqual(methods.map((method) => method.name), ['persephone.busy']);
    assert.strictEqual(methods[0].requires, undefined);
  });

  test('only a real boolean counts', () => {
    const { call, sets } = setup();
    for (const params of [undefined, null, 'true', {}, { busy: 1 }, { busy: 'true' }, { busy: null }, { busy: [true] }, [true]]) {
      assert.deepStrictEqual(call(params), {});
    }
    assert.deepStrictEqual(sets, []);
    call({ busy: true });
    call({ busy: false });
    assert.deepStrictEqual(sets, [true, false]);
  });

  test('a content host ignores it and warns once', () => {
    const { call, sets, warnings } = setup(true);
    call({ busy: true });
    call({ busy: true });
    assert.deepStrictEqual(sets, []);
    assert.strictEqual(warnings.length, 1);
  });
});
