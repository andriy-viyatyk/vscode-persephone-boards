import * as assert from 'assert';
import { optionalEnum, optionalLimit, requireString } from '../../agent/argChecks';
import { toJsonSafe } from '../../agent/jsonSafe';
import type { ReviveFactory } from '../../agent/reviveArgs';
import { reviveArgs } from '../../agent/reviveArgs';
import { searchItems } from '../../agent/textSearch';

class FakeUri {
  readonly scheme: string;
  readonly fsPath: string;
  constructor(
    scheme: string,
    private readonly text: string,
  ) {
    this.scheme = scheme;
    this.fsPath = text;
  }
  toString(): string {
    return `${this.scheme}://${this.text}`;
  }
}
class FakePosition {
  constructor(
    private readonly _line: number,
    private readonly _character: number,
  ) {}
  get line(): number {
    return this._line;
  }
  get character(): number {
    return this._character;
  }
}
class Widget {
  visible = true;
  _hidden = 'x';
}

suite('jsonSafe', () => {
  test('primitives, undefined, functions', () => {
    assert.strictEqual(toJsonSafe('a'), 'a');
    assert.strictEqual(toJsonSafe(NaN), 'NaN');
    assert.strictEqual(toJsonSafe(10n), '10');
    assert.strictEqual(toJsonSafe(undefined), undefined);
    assert.deepStrictEqual(toJsonSafe({ a: undefined, b: () => 1, c: 1 }), { c: 1 });
    assert.deepStrictEqual(toJsonSafe([undefined, () => 1]), [null, '[function]']);
  });

  test('Uri, Position, Range, Location duck objects', () => {
    const file = new FakeUri('file', '/a/b.txt');
    assert.deepStrictEqual(toJsonSafe(file), { $uri: 'file:///a/b.txt', fsPath: '/a/b.txt' });
    assert.deepStrictEqual(toJsonSafe(new FakeUri('untitled', 'x')), { $uri: 'untitled://x' });
    const start = new FakePosition(1, 2);
    const end = new FakePosition(3, 4);
    assert.deepStrictEqual(toJsonSafe(start), { line: 1, character: 2 });
    const range = { start, end };
    assert.deepStrictEqual(toJsonSafe(range), { start: { line: 1, character: 2 }, end: { line: 3, character: 4 } });
    assert.deepStrictEqual(toJsonSafe({ uri: file, range }), {
      uri: { $uri: 'file:///a/b.txt', fsPath: '/a/b.txt' },
      range: { start: { line: 1, character: 2 }, end: { line: 3, character: 4 } },
    });
  });

  test('Date, Error, Map, Set, bytes, class instance', () => {
    assert.strictEqual(toJsonSafe(new Date(0)), '1970-01-01T00:00:00.000Z');
    assert.deepStrictEqual(toJsonSafe(new Error('boom')), { $error: 'boom' });
    assert.deepStrictEqual(toJsonSafe(new Map([['a', 1]])), { a: 1 });
    assert.deepStrictEqual(toJsonSafe(new Set([1, 2])), [1, 2]);
    assert.deepStrictEqual(toJsonSafe(new Uint8Array(3)), { $bytes: 3 });
    assert.deepStrictEqual(toJsonSafe(new Widget()), { $type: 'Widget', visible: true });
  });

  test('cycles and limits leave markers', () => {
    const loop: Record<string, unknown> = { name: 'a' };
    loop.self = loop;
    assert.deepStrictEqual(toJsonSafe(loop), { name: 'a', self: '[circular]' });
    assert.deepStrictEqual(toJsonSafe([1, 2, 3, 4], { items: 2 }), [1, 2, '[+2 more items]']);
    assert.strictEqual(toJsonSafe('abcdef', { stringChars: 3 }), 'abc…[6 chars total]');
    assert.deepStrictEqual(toJsonSafe({ a: { b: { c: 1 } } }, { depth: 2 }), { a: { b: { $truncated: 'depth' } } });
    assert.deepStrictEqual(toJsonSafe({ a: 1, b: 2, c: 3 }, { items: 2 }), { a: 1, b: 2, $truncated: '+1 more keys' });
  });
});

const factory: ReviveFactory = {
  uri: (value) => ({ uri: value }),
  file: (path) => ({ file: path }),
  position: (line, character) => ({ pos: [line, character] }),
  range: (a, b, c, d) => ({ range: [a, b, c, d] }),
};

suite('reviveArgs', () => {
  test('each form', () => {
    assert.deepStrictEqual(reviveArgs({ $uri: 'file:///x' }, factory), { uri: 'file:///x' });
    assert.deepStrictEqual(reviveArgs({ $file: 'C:\\x' }, factory), { file: 'C:\\x' });
    assert.deepStrictEqual(reviveArgs({ $position: [1, 2] }, factory), { pos: [1, 2] });
    assert.deepStrictEqual(reviveArgs({ $range: [0, 1, 2, 3] }, factory), { range: [0, 1, 2, 3] });
  });

  test('nested in arrays and objects', () => {
    assert.deepStrictEqual(reviveArgs([{ $file: 'a' }, { selection: { $range: [0, 0, 1, 0] }, n: 1 }], factory), [{ file: 'a' }, { selection: { range: [0, 0, 1, 0] }, n: 1 }]);
  });

  test('malformed payloads throw with the expected form', () => {
    assert.throws(() => reviveArgs({ $position: [1] }, factory), /Malformed \$position/);
    assert.throws(() => reviveArgs({ $uri: 5 }, factory), /Malformed \$uri/);
    assert.throws(() => reviveArgs({ $range: 'x' }, factory), /\$range/);
  });

  test('an object with more than one key is left alone', () => {
    assert.deepStrictEqual(reviveArgs({ $uri: 'x', other: 1 }, factory), { $uri: 'x', other: 1 });
    assert.strictEqual(reviveArgs(5, factory), 5);
  });
});

suite('textSearch', () => {
  const ids = ['workbench.action.splitEditor', 'workbench.action.splitEditorRight', 'editor.action.formatDocument', 'git.commit'];
  const text = (item: string) => item;

  test('AND tokens match camelCase words and the raw id', () => {
    assert.deepStrictEqual(searchItems(ids, 'split editor', { text, limit: 10 }).items, ids.slice(0, 2));
    assert.strictEqual(searchItems(ids, 'splitEditor', { text, limit: 10 }).total, 2);
    assert.strictEqual(searchItems(ids, 'split git', { text, limit: 10 }).total, 0);
  });

  test('rank orders, ties keep input order; limit caps and total counts', () => {
    const ranked = searchItems(ids, 'editor', { text, limit: 2, rank: (item) => (item === 'editor.action.formatDocument' ? 0 : 1) });
    assert.strictEqual(ranked.total, 3);
    assert.deepStrictEqual(ranked.items, ['editor.action.formatDocument', 'workbench.action.splitEditor']);
  });

  test('filters', () => {
    const found = searchItems(ids, 'is:git', { text, limit: 10, filters: { is: (item, value) => item.startsWith(value) } });
    assert.deepStrictEqual(found.items, ['git.commit']);
  });

  test('limit validation', () => {
    assert.strictEqual(optionalLimit(undefined, 40, 'x'), 40);
    assert.strictEqual(optionalLimit(500, 40, 'x'), 100);
    assert.strictEqual(optionalLimit(7, 40, 'x'), 7);
    assert.throws(() => optionalLimit(1.5, 40, 'x'), /positive integer/);
    assert.throws(() => optionalLimit(0, 40, 'x'), /positive integer/);
  });

  test('argChecks', () => {
    assert.throws(() => requireString('', 'query', 'x.search("a")'), /Example: x.search/);
    assert.throws(() => optionalEnum('nope', 'target', ['user', 'workspace'] as const, 'ex'), /"user", "workspace"/);
    assert.strictEqual(optionalEnum(undefined, 'target', ['user'] as const, 'ex'), undefined);
  });
});
