import * as assert from 'assert';
import { describeCall, PREVIEW_CHARS } from '../../chatTool/confirmationText';

suite('confirmationText', () => {
  test('read has no confirmation', () => {
    assert.strictEqual(describeCall({ path: '' }, 'read', true).confirmation, undefined);
    assert.ok(describeCall({ path: '' }, 'read', true).invocationMessage.includes('overview'));
    assert.ok(describeCall({ path: 'a.b' }, 'read', true).invocationMessage.includes('a.b'));
  });

  test('method and assign confirm with path and kind', () => {
    const method = describeCall({ path: 'a.b', args: [1] }, 'method', true).confirmation;
    assert.ok(method?.message.includes('a.b') && method.message.includes('method call'));
    const assign = describeCall({ path: 'a.b', value: 'v' }, 'assign', true).confirmation;
    assert.ok(assign?.message.includes('a.b') && assign.message.includes('assignment'));
  });

  test('Restricted Mode shows a refusal and no confirmation', () => {
    const description = describeCall({ path: 'a.b', args: [] }, 'method', false);
    assert.strictEqual(description.confirmation, undefined);
    assert.ok(description.invocationMessage.includes('not trusted'));
  });

  test('message is plain text: control characters collapsed', () => {
    const message = describeCall({ path: 'a\n\n[x](http://evil)', value: 'b\r\nc' }, 'assign', true).confirmation?.message ?? '';
    assert.ok(!/[\r\n]/.test(message), message);
  });

  test('long value preview is truncated', () => {
    const message = describeCall({ path: 'a', value: 'x'.repeat(5000) }, 'assign', true).confirmation?.message ?? '';
    assert.ok(message.length < PREVIEW_CHARS + 100, String(message.length));
    assert.ok(message.includes('...'));
  });
});
