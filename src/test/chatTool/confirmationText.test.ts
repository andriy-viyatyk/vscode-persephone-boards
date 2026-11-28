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

  test('a member detail replaces the args preview and the title, in full and as plain text', () => {
    const longText = `run in the test instance: ${'p'.repeat(1400)}`;
    const description = describeCall({ path: 'testInstance.call', args: ['x'.repeat(5000)] }, 'method', true, { detail: { title: 'Custom title', text: `${longText}\nline` } });
    assert.strictEqual(description.confirmation?.title, 'Custom title');
    assert.ok(description.confirmation.message.includes(longText));
    assert.ok(!description.confirmation.message.includes('xxxxx'));
    assert.ok(!/[\r\n]/.test(description.confirmation.message));
    const untitled = describeCall({ path: 'a', args: [] }, 'method', true, { detail: { text: 'detail' } });
    assert.strictEqual(untitled.confirmation?.title, 'Persephone: run a VS Code action');
  });

  test('the member caution is the second line of every confirmation, plain; absent without one; never in a read or a refusal', () => {
    const withCaution = describeCall({ path: 'testInstance.start', args: [] }, 'method', true, { caution: 'Launches a window.\r\n[x](http://evil) more' });
    const lines = withCaution.confirmation?.message.split('\n') ?? [];
    assert.strictEqual(lines.length, 2);
    assert.ok(lines[0].includes('method call on path: testInstance.start'));
    assert.ok(lines[1].startsWith('Launches a window.'));
    assert.ok(!/[\r]/.test(lines[1]));
    const assign = describeCall({ path: 'a', value: 1 }, 'assign', true, { caution: 'Be careful.' });
    assert.ok(assign.confirmation?.message.endsWith('\nBe careful.'));
    assert.ok(!describeCall({ path: 'a', args: [] }, 'method', true).confirmation?.message.includes('\n'));
    assert.strictEqual(describeCall({ path: 'a' }, 'read', true, { caution: 'c' }).confirmation, undefined);
    assert.strictEqual(describeCall({ path: 'a', args: [] }, 'method', false, { caution: 'c' }).confirmation, undefined);
  });

  test('long value preview is truncated', () => {
    const message = describeCall({ path: 'a', value: 'x'.repeat(5000) }, 'assign', true).confirmation?.message ?? '';
    assert.ok(message.length < PREVIEW_CHARS + 100, String(message.length));
    assert.ok(message.includes('...'));
  });
});
