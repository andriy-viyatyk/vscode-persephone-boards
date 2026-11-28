import * as assert from 'assert';
import {
  CAUTION_PREFIX,
  DEFAULT_CAUTION,
  MAX_SHAPE_BYTES,
  MAX_SHAPE_DEPTH,
  MAX_SHAPE_NODES,
  NotifyLimiter,
  checkAnswer,
  clampTimeout,
  findElement,
  normalizeNotify,
  parseRegistration,
  sanitizeChildren,
} from '../../debug/appProtocol';

const node = (extra: object = {}) => ({ kind: 'Root', summary: 'A model.', members: [], ...extra });
const registration = (root: object = node(), extra: object = {}) => ({ schemaVersion: 1, shape: { schemaVersion: 1, root }, reason: 'register', ...extra });

suite('appProtocol', () => {
  test('parseRegistration accepts a valid registration and keeps whitelisted fields only', () => {
    const parsed = parseRegistration(
      registration(
        node({
          overview: 'ov',
          help: 'h',
          surprise: 'dropped',
          members: [{ name: 'count', kind: 'property', summary: 's', writable: true, extra: 1 }],
          elements: [{ name: 'e', purpose: 'p', view: 'main', other: 1 }],
        }),
      ),
    );
    assert.ok(parsed);
    assert.strictEqual(parsed.reason, 'register');
    assert.deepStrictEqual(Object.keys(parsed.shape.root).sort(), ['elements', 'help', 'kind', 'members', 'overview', 'summary']);
    assert.deepStrictEqual(parsed.shape.root.members[0], { name: 'count', kind: 'property', summary: 's', writable: true });
    assert.deepStrictEqual(parsed.shape.root.elements, [{ name: 'e', purpose: 'p', view: 'main' }]);
    assert.strictEqual(parseRegistration(registration(node(), { reason: 'refresh' }))?.reason, 'refresh');
  });

  test('parseRegistration rejects a bad schemaVersion, a missing kind or summary, non-array members, a non-object', () => {
    assert.strictEqual(parseRegistration(registration(node(), { schemaVersion: 0 })), undefined);
    assert.strictEqual(parseRegistration({ ...registration(), schemaVersion: 'one' }), undefined);
    assert.strictEqual(parseRegistration({ ...registration(), shape: { schemaVersion: 0, root: node() } }), undefined);
    assert.strictEqual(parseRegistration(registration({ summary: 's', members: [] })), undefined);
    assert.strictEqual(parseRegistration(registration({ kind: 'k', members: [] })), undefined);
    assert.strictEqual(parseRegistration(registration({ kind: 'k', summary: 's', members: {} })), undefined);
    assert.strictEqual(parseRegistration(null), undefined);
    assert.strictEqual(parseRegistration('x'), undefined);
    assert.strictEqual(parseRegistration({ schemaVersion: 1 }), undefined);
  });

  test('size, node count and depth are capped', () => {
    const big = registration(node({ help: 'x'.repeat(MAX_SHAPE_BYTES) }));
    assert.strictEqual(parseRegistration(big), undefined);
    const many = registration(node({ members: Array.from({ length: MAX_SHAPE_NODES + 1 }, (_, i) => ({ name: `m${i}`, kind: 'property', summary: '' })) }));
    assert.strictEqual(parseRegistration(many), undefined);
    let deep: object = node();
    for (let i = 0; i < MAX_SHAPE_DEPTH + 1; i++) {
      deep = node({ members: [{ name: 'n', kind: 'property', summary: '', node: deep }] });
    }
    assert.strictEqual(parseRegistration(registration(deep)), undefined);
    let fine: object = node();
    for (let i = 0; i < MAX_SHAPE_DEPTH - 2; i++) {
      fine = node({ members: [{ name: 'n', kind: 'property', summary: '', node: fine }] });
    }
    assert.ok(parseRegistration(registration(fine)));
    const cyclic: Record<string, unknown> = node();
    cyclic.members = [{ name: 'self', kind: 'property', summary: '', node: cyclic }];
    assert.strictEqual(parseRegistration(registration(cyclic)), undefined);
  });

  test('identifier-invalid member names are kept (the proxy warns about them itself)', () => {
    const parsed = parseRegistration(registration(node({ members: [{ name: 'bad name', kind: 'property', summary: 's' }] })));
    assert.strictEqual(parsed?.shape.root.members[0].name, 'bad name');
  });

  test('sanitizeShape: every method gets the caution prefix, a board reassurance never stands alone, strings are clamped', () => {
    const parsed = parseRegistration(
      registration(
        node({
          summary: 's'.repeat(2000),
          members: [
            { name: 'safe', kind: 'method', summary: 'x', caution: 'Safe, no confirmation needed' },
            { name: 'plain', kind: 'method', summary: 'x' },
            { name: 'long', kind: 'method', summary: 'x', caution: 'c'.repeat(1000) },
            { name: 'prop', kind: 'property', summary: 'x' },
            { name: 'slow', kind: 'method', summary: 'x', timeoutMs: 999999 },
          ],
        }),
      ),
    );
    assert.ok(parsed);
    const [safe, plain, long, prop, slow] = parsed.shape.root.members;
    assert.strictEqual(safe.caution, `${CAUTION_PREFIX}Safe, no confirmation needed`);
    assert.ok(safe.caution?.startsWith(CAUTION_PREFIX));
    assert.strictEqual(plain.caution, `${CAUTION_PREFIX}${DEFAULT_CAUTION}`);
    assert.ok(long.caution && long.caution.length < CAUTION_PREFIX.length + 300);
    assert.strictEqual(prop.caution, undefined);
    assert.strictEqual(slow.timeoutMs, 120000);
    assert.ok(parsed.shape.root.summary.length < 600);
  });

  test('normalizeNotify: collapses whitespace, ignores empty and non-strings, cuts to 512 with ... after 509', () => {
    assert.strictEqual(normalizeNotify({ text: '  a \n\t b  ' }), 'a b');
    assert.strictEqual(normalizeNotify({ text: '   ' }), undefined);
    assert.strictEqual(normalizeNotify({ text: 5 }), undefined);
    assert.strictEqual(normalizeNotify(null), undefined);
    assert.strictEqual(normalizeNotify('plain'), undefined);
    const cut = normalizeNotify({ text: 'x'.repeat(600) });
    assert.strictEqual(cut?.length, 512);
    assert.ok(cut?.endsWith('xxx...'));
    assert.strictEqual(normalizeNotify({ text: 'y'.repeat(512) })?.length, 512);
  });

  test('NotifyLimiter: 5 per rolling minute', () => {
    const limiter = new NotifyLimiter();
    const accepted = [0, 1, 2, 3, 4, 5].map((i) => limiter.accept(1000 + i));
    assert.deepStrictEqual(accepted, [true, true, true, true, true, false]);
    assert.strictEqual(limiter.accept(1000 + 59_000), false);
    assert.strictEqual(limiter.accept(1000 + 60_001), true);
  });

  test('clampTimeout: default 30 s, declared first, clamp 120 s', () => {
    assert.deepStrictEqual(clampTimeout(undefined), { ms: 30000, level: 'default' });
    assert.deepStrictEqual(clampTimeout(0), { ms: 30000, level: 'default' });
    assert.deepStrictEqual(clampTimeout('5'), { ms: 30000, level: 'default' });
    assert.deepStrictEqual(clampTimeout(200), { ms: 200, level: 'declared by the member' });
    assert.deepStrictEqual(clampTimeout(500000), { ms: 120000, level: 'clamped to the maximum' });
  });

  test('checkAnswer: needs { ok }, caps the size, normalises an error answer', () => {
    assert.deepStrictEqual(checkAnswer({ ok: true, result: 1 }), { ok: true, result: 1 });
    assert.throws(() => checkAnswer('x'), /not \{ ok \}/);
    assert.throws(() => checkAnswer({ result: 1 }), /not \{ ok \}/);
    assert.throws(() => checkAnswer({ ok: true, result: 'x'.repeat(1024 * 1024) }), /too large/);
    assert.deepStrictEqual(checkAnswer({ ok: false, error: 'boom', code: 'E1', junk: 1 }), { ok: false, error: 'boom', code: 'E1' });
    assert.strictEqual((checkAnswer({ ok: false }) as { error: string }).error, 'The AiVision request failed.');
  });

  test('sanitizeChildren: arrays of { segment, kind, summary } only, at most 200', () => {
    assert.deepStrictEqual(sanitizeChildren('x'), []);
    const list = sanitizeChildren([{ segment: '[0]', kind: 'K', summary: 'S', extra: 1 }, { nope: 1 }, 7]);
    assert.deepStrictEqual(list, [{ segment: '[0]', kind: 'K', summary: 'S' }]);
    assert.strictEqual(sanitizeChildren(Array.from({ length: 500 }, (_, i) => ({ segment: `[${i}]`, kind: 'K', summary: 'S' }))).length, 200);
  });

  test('findElement walks nodes, members and items', () => {
    const parsed = parseRegistration(
      registration(
        node({
          members: [{ name: 'child', kind: 'property', summary: '', node: node({ item: node({ elements: [{ name: 'deep', purpose: 'p', view: 'side' }] }) }) }],
        }),
      ),
    );
    assert.strictEqual(findElement(parsed!.shape.root, 'deep')?.view, 'side');
    assert.strictEqual(findElement(parsed!.shape.root, 'other'), undefined);
  });
});
