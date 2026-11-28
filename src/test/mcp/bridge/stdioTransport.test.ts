import * as assert from 'assert';
import type { JsonRpcResponse } from '../../../mcp/jsonRpc';
import { createLineReader, writeMessage } from '../../../mcp/bridge/stdioTransport';

function setup() {
  const messages: unknown[] = [];
  const invalid: JsonRpcResponse[] = [];
  const reader = createLineReader((message) => messages.push(message), (response) => invalid.push(response));
  return { reader, messages, invalid };
}

suite('stdioTransport', () => {
  test('lines split across chunks and several lines in one chunk', () => {
    const { reader, messages } = setup();
    reader.push('{"a":1}\n{"b"');
    reader.push(':2}\n{"c":3}\n');
    assert.deepStrictEqual(messages, [{ a: 1 }, { b: 2 }, { c: 3 }]);
  });

  test('empty lines are ignored; a last line without newline is read at end', () => {
    const { reader, messages } = setup();
    reader.push('\n\r\n{"a":1}\n\n{"z":0}');
    assert.deepStrictEqual(messages, [{ a: 1 }]);
    reader.end();
    assert.deepStrictEqual(messages, [{ a: 1 }, { z: 0 }]);
  });

  test('invalid JSON is -32700 with a null id and an array is -32600', () => {
    const { reader, messages, invalid } = setup();
    reader.push('{nope\n[1]\n"x"\n');
    assert.strictEqual(messages.length, 0);
    assert.deepStrictEqual(invalid.map((response) => [response.id, response.error?.code]), [[null, -32700], [null, -32600], [null, -32600]]);
  });

  test('a message is written as exactly one line in one write', () => {
    const writes: string[] = [];
    writeMessage((text) => writes.push(text), { text: 'line one\nline two' });
    assert.strictEqual(writes.length, 1);
    assert.ok(writes[0].endsWith('\n'));
    assert.strictEqual(writes[0].slice(0, -1).includes('\n'), false);
    assert.deepStrictEqual(JSON.parse(writes[0]), { text: 'line one\nline two' });
  });
});
