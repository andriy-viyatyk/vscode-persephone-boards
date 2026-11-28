import * as assert from 'assert';
import { describeCall } from '../../chatTool/confirmationText';
import { createVsCodeConfirm, dialogText, type DialogItem, type ShowWarning } from '../../mcp/confirmDialog';
import type { ConfirmationRequest } from '../../mcp/confirmationPolicy';

const request = (extra: Partial<ConfirmationRequest> = {}): ConfirmationRequest => ({
  input: { path: 'boards.create', args: ['clock'] },
  classification: { kind: 'method', caution: 'Writes files.' },
  ...extra,
});

interface Shown {
  message: string;
  options: { modal: true; detail: string };
  items: DialogItem[];
  answer: (title: string | undefined) => void;
}

function fakeDialog() {
  const shown: Shown[] = [];
  const showWarning: ShowWarning = (message, options, ...items) =>
    new Promise((resolve) => {
      shown.push({ message, options, items, answer: (title) => resolve(title === undefined ? undefined : items.find((item) => item.title === title)) });
    });
  return { shown, showWarning };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

suite('confirmDialog', () => {
  test('buttons, close affordance, origin prefix, session line and expiry', async () => {
    const { shown, showWarning } = fakeDialog();
    const confirm = createVsCodeConfirm({ showWarning });
    const pending = confirm(request({ sessionKey: 'boards.create' }), () => false);
    await tick();
    assert.deepStrictEqual(shown[0].items.map((item) => item.title), ['Allow once', 'Allow for this session', 'Deny']);
    assert.strictEqual(shown[0].items[2].isCloseAffordance, true);
    assert.ok(shown[0].message.startsWith('MCP agent: '));
    assert.strictEqual(shown[0].options.modal, true);
    assert.ok(shown[0].options.detail.includes('Session allow covers: boards.create'));
    assert.ok(shown[0].options.detail.includes('expires in 120 s'));
    shown[0].answer('Allow for this session');
    assert.strictEqual(await pending, 'session');
  });

  test('without a session key there is no session button or line', async () => {
    const { shown, showWarning } = fakeDialog();
    const confirm = createVsCodeConfirm({ showWarning });
    const pending = confirm(request(), () => false);
    await tick();
    assert.deepStrictEqual(shown[0].items.map((item) => item.title), ['Allow once', 'Deny']);
    assert.ok(!shown[0].options.detail.includes('Session allow'));
    shown[0].answer('Allow once');
    assert.strictEqual(await pending, 'once');
  });

  test('undefined (Escape) and Deny are a deny', async () => {
    const { shown, showWarning } = fakeDialog();
    const confirm = createVsCodeConfirm({ showWarning });
    const first = confirm(request(), () => false);
    await tick();
    shown[0].answer(undefined);
    assert.strictEqual(await first, 'deny');
    const second = confirm(request(), () => false);
    await tick();
    shown[1].answer('Deny');
    assert.strictEqual(await second, 'deny');
  });

  test('the timeout wins over a dialog nobody answers, and a late answer is ignored', async () => {
    const { shown, showWarning } = fakeDialog();
    const confirm = createVsCodeConfirm({ showWarning, timeoutMs: 20 });
    assert.strictEqual(await confirm(request(), () => false), 'timeout');
    shown[0].answer('Allow once'); // late: must not throw or change anything
  });

  test('two concurrent requests show one dialog at a time and a queued one re-checks the session set', async () => {
    const { shown, showWarning } = fakeDialog();
    const confirm = createVsCodeConfirm({ showWarning });
    let covered = false;
    const first = confirm(request({ sessionKey: 'boards.create' }), () => false);
    const second = confirm(request({ sessionKey: 'boards.create' }), () => covered);
    await tick();
    assert.strictEqual(shown.length, 1);
    covered = true;
    shown[0].answer('Allow for this session');
    assert.strictEqual(await first, 'session');
    assert.strictEqual(await second, 'session');
    assert.strictEqual(shown.length, 1, 'the second never showed a dialog');
  });

  test('the sixth pending request is busy', async () => {
    const { shown, showWarning } = fakeDialog();
    const confirm = createVsCodeConfirm({ showWarning, maxPending: 5 });
    const pending = Array.from({ length: 5 }, () => confirm(request(), () => false));
    assert.strictEqual(await confirm(request(), () => false), 'busy');
    await tick();
    for (let i = 0; i < 5; i++) {
      shown[i]?.answer('Deny');
      await tick();
    }
    assert.deepStrictEqual(await Promise.all(pending), ['deny', 'deny', 'deny', 'deny', 'deny']);
  });

  test('the dialog text is describeCall text (no second copy)', () => {
    const input = request().input;
    const classification = request().classification;
    const expected = describeCall(input, 'method', true, { caution: classification.caution }).confirmation!;
    const text = dialogText(request(), 120_000);
    assert.strictEqual(text.title, `MCP agent: ${expected.title}`);
    assert.ok(text.detail.startsWith(expected.message));
  });
});
