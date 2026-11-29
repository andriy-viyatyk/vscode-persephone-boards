import * as assert from 'assert';
import { describeCall } from '../../chatTool/callProgressText';

suite('callProgressText', () => {
  test('a read names the path, the empty path is the overview', () => {
    assert.ok(describeCall({ path: '' }, 'read', true).includes('overview'));
    assert.ok(describeCall({ path: 'a.b' }, 'read', true).includes('a.b'));
  });

  test('a method call and an assignment are described as running', () => {
    assert.strictEqual(describeCall({ path: 'a.b', args: [1] }, 'method', true), 'Running method call on a.b');
    assert.strictEqual(describeCall({ path: 'a.b', value: 'v' }, 'assign', true), 'Running assignment on a.b');
  });

  test('an untrusted workspace gets the Restricted Mode refusal text', () => {
    const text = describeCall({ path: 'a.b', args: [] }, 'method', false);
    assert.ok(text.startsWith('Refused') && text.includes('Restricted Mode'), text);
  });

  test('agent-controlled path text cannot fake layout', () => {
    const text = describeCall({ path: 'a\n\n[x](http://evil)' }, 'assign', true);
    assert.ok(!text.includes('\n'), text);
  });
});
