import * as assert from 'assert';
import type { CallClassification } from '../../agent/callClassifier';
import type { CallInput } from '../../agent/callInput';
import type { PathSegment } from '../../agent/aiVisionLoader';
import { createConfirmationGate, type ConfirmationAnswer, type ConfirmationRequest } from '../../mcp/confirmationPolicy';

// A tiny stand-in for ai-vision's parsePath: dotted names, `[..]` indexes.
function fakeParsePath(path: string): PathSegment[] {
  if (path.includes('(')) {
    throw new Error('syntax');
  }
  const segments: PathSegment[] = [];
  for (const part of path.split('.')) {
    const match = /^([A-Za-z]+)((?:\[[^\]]*\])*)$/.exec(part);
    if (!match) {
      throw new Error('syntax');
    }
    segments.push({ type: 'member', name: match[1] });
    for (const index of match[2].match(/\[[^\]]*\]/g) ?? []) {
      segments.push({ type: 'index', key: index.slice(1, -1) });
    }
  }
  return segments;
}

function setup(options: { answers?: ConfirmationAnswer[]; trusted?: boolean; classification?: (input: CallInput) => CallClassification } = {}) {
  const requests: ConfirmationRequest[] = [];
  const answers = [...(options.answers ?? [])];
  const gate = createConfirmationGate({
    classify: async (input) => (options.classification ? options.classification(input) : input.path.startsWith('guides') ? { kind: 'read' } : { kind: 'method' }),
    isTrusted: () => options.trusted ?? true,
    confirm: async (request, recheck) => {
      requests.push(request);
      return recheck() ? 'session' : (answers.shift() ?? 'deny');
    },
    parsePath: fakeParsePath,
  });
  return { gate, requests };
}

suite('confirmationPolicy', () => {
  test('a read never confirms and runs readsOnly', async () => {
    const { gate, requests } = setup();
    assert.deepStrictEqual(await gate.decide({ path: 'guides' }), { run: true, readsOnly: true });
    assert.strictEqual(requests.length, 0);
  });

  test('a non-read confirms; once runs and asks again next time', async () => {
    const { gate, requests } = setup({ answers: ['once', 'once'] });
    assert.deepStrictEqual(await gate.decide({ path: 'boards.create', args: ['a'] }), { run: true, readsOnly: false });
    assert.deepStrictEqual(await gate.decide({ path: 'boards.create', args: ['b'] }), { run: true, readsOnly: false });
    assert.strictEqual(requests.length, 2);
  });

  test('session runs, covers the same key with any arguments, and asks for another key', async () => {
    const { gate, requests } = setup({ answers: ['session', 'once'] });
    await gate.decide({ path: 'boards.create', args: ['a'] });
    assert.strictEqual(requests[0].sessionKey, 'boards.create');
    assert.deepStrictEqual(await gate.decide({ path: 'boards.create', args: ['other'] }), { run: true, readsOnly: false });
    assert.strictEqual(requests.length, 1, 'no second dialog');
    await gate.decide({ path: 'boards["a"].open', args: [] });
    assert.strictEqual(requests.length, 2);
    assert.strictEqual(requests[1].sessionKey, 'boards[].open');
  });

  test('a key that is not listed is offered without the session option; a session answer counts as once', async () => {
    const { gate, requests } = setup({ answers: ['session', 'session'] });
    await gate.decide({ path: 'commands.execute', args: ['x'] });
    assert.strictEqual(requests[0].sessionKey, undefined);
    await gate.decide({ path: 'commands.execute', args: ['x'] });
    assert.strictEqual(requests.length, 2, 'asks every time');
  });

  test('deny, timeout and busy return isError results with their messages', async () => {
    const { gate } = setup({ answers: ['deny', 'timeout', 'busy'] });
    const texts: string[] = [];
    for (let i = 0; i < 3; i++) {
      const decision = await gate.decide({ path: 'boards.create', args: [] });
      assert.ok(!decision.run);
      if (!decision.run) {
        assert.strictEqual(decision.outcome.isError, true);
        texts.push(decision.outcome.blocks[0]);
      }
    }
    assert.ok(texts[0].includes('Do not repeat the call'));
    assert.ok(texts[1].includes('no answer from the user within 120 s'));
    assert.ok(texts[2].includes('too many confirmations'));
  });

  test('untrusted and invalid input skip the dialog', async () => {
    const untrusted = setup({ trusted: false });
    assert.deepStrictEqual(await untrusted.gate.decide({ path: 'boards.create', args: [] }), { run: true, readsOnly: false });
    assert.strictEqual(untrusted.requests.length, 0);
    const invalid = setup();
    assert.deepStrictEqual(await invalid.gate.decide({ path: 5 }), { run: true, readsOnly: false });
    assert.strictEqual(invalid.requests.length, 0);
  });

  test('a call with a detail is never session-eligible, and an assignment has no session option', async () => {
    const { gate, requests } = setup({
      answers: ['once', 'once'],
      classification: (input) => (input.value !== undefined ? { kind: 'assign' } : { kind: 'method', detail: { text: 'click at 1,2' } }),
    });
    await gate.decide({ path: 'boards.create', args: [] });
    await gate.decide({ path: 'boards.create', value: 1 });
    assert.strictEqual(requests[0].sessionKey, undefined);
    assert.strictEqual(requests[1].sessionKey, undefined);
  });

  test('reset() forgets session allows', async () => {
    const { gate, requests } = setup({ answers: ['session', 'once'] });
    await gate.decide({ path: 'boards.create', args: [] });
    gate.reset();
    await gate.decide({ path: 'boards.create', args: [] });
    assert.strictEqual(requests.length, 2);
  });

  test('a queued call re-checks the session set (the confirm port is handed a recheck)', async () => {
    const { gate, requests } = setup({ answers: ['session'] });
    await gate.decide({ path: 'boards.create', args: [] });
    // The second call finds the key covered before it ever reaches the port.
    assert.deepStrictEqual(await gate.decide({ path: 'boards.create', args: [] }), { run: true, readsOnly: false });
    assert.strictEqual(requests.length, 1);
  });
});
