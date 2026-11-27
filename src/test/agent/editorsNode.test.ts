/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { DocumentState, EditorState, EditorsPort, OpenOptions, OpenOutcome, ReadSource, SaveOutcome } from '../../agent/nodes/editorsNode';
import { createEditorsNode, MAX_READ_CHARS } from '../../agent/nodes/editorsNode';
import type { TabRecord } from '../../agent/nodes/tabsNode';
import type { Range4 } from '../../agent/rangeArg';

function editor(extra: Partial<EditorState> = {}): EditorState {
  return {
    path: 'a.ts',
    uri: 'file:///ws/a.ts',
    scheme: 'file',
    language: 'typescript',
    dirty: false,
    untitled: false,
    lineCount: 10,
    selections: [[0, 0, 0, 0]],
    selectedText: '',
    visibleRanges: [[0, 0, 9, 0]],
    eol: 'lf',
    encoding: 'utf8',
    ...extra,
  };
}

function shownTab(extra: Partial<TabRecord> = {}): TabRecord {
  return { group: 2, index: 0, label: 'a.ts', kind: 'text', active: true, dirty: false, pinned: false, preview: true, resources: [], ...extra };
}

interface Fakes {
  active?: EditorState;
  visible?: EditorState[];
  documents?: DocumentState[];
  read?: (target: string | undefined) => ReadSource;
  open?: (target: string, options: OpenOptions) => Promise<OpenOutcome>;
  save?: SaveOutcome;
  languages?: string[];
  hang?: boolean;
}

function fakePort(fakes: Fakes = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const wait = <T>(value: T): Promise<T> => (fakes.hang ? new Promise<T>(() => undefined) : Promise.resolve(value));
  const port: EditorsPort = {
    active: () => fakes.active,
    visible: () => fakes.visible ?? (fakes.active ? [fakes.active] : []),
    documents: () => fakes.documents ?? [],
    read: async (target, maxBytes) => {
      calls.push({ name: 'read', args: [target, maxBytes] });
      if (!fakes.read) {
        throw new Error('no fake read');
      }
      return fakes.read(target);
    },
    open: async (target, options) => {
      calls.push({ name: 'open', args: [target, options] });
      if (fakes.hang) {
        return wait(undefined as never);
      }
      return fakes.open ? fakes.open(target, options) : { uri: `file:///ws/${target}`, path: target, tab: shownTab(), groups: 2 };
    },
    diff: async (left, right, title) => {
      calls.push({ name: 'diff', args: [left, right, title] });
      return wait({ uri: `file:///ws/${right}`, path: right, tab: shownTab({ kind: 'diff', label: 'a ↔ b' }), groups: 1 });
    },
    languages: async () => fakes.languages ?? ['markdown', 'typescript', 'plaintext'],
    openUntitled: async (content, language) => {
      calls.push({ name: 'openUntitled', args: [content, language] });
      return editor({ path: undefined, uri: 'untitled:Untitled-1', scheme: 'untitled', untitled: true, language: language ?? 'plaintext' });
    },
    select: async (ranges, options) => {
      calls.push({ name: 'select', args: [ranges, options] });
      return { editor: editor({ selections: ranges }), clamped: ranges.some((range: Range4) => range[2] > 100) };
    },
    save: async (target) => {
      calls.push({ name: 'save', args: [target] });
      return fakes.save ?? { kind: 'saved', path: 'a.ts', uri: 'file:///ws/a.ts' };
    },
  };
  return { port, calls };
}

function diskFile(text: string, path = 'a.txt'): ReadSource {
  const bytes = new TextEncoder().encode(text);
  return { kind: 'disk', path, uri: `file:///ws/${path}`, size: bytes.length, bytes };
}

function manyLines(count: number, width = 0): string {
  return Array.from({ length: count }, (_, i) => `line ${String(i).padStart(2, '0')}${'x'.repeat(width)}`).join('\n');
}

suite('editorsNode', () => {
  test('active is null without a text editor, populated otherwise, selected text cut at 500', () => {
    assert.strictEqual(createEditorsNode({ port: fakePort().port }).active, null);
    const text = 'x'.repeat(501);
    const active: any = createEditorsNode({ port: fakePort({ active: editor({ selections: [[0, 0, 0, 501]], selectedText: text }) }).port }).active;
    assert.strictEqual(active.path, 'a.ts');
    assert.strictEqual(active.selectedText.length, 500);
    assert.strictEqual(active.selectedTextTruncated, true);
    const short: any = createEditorsNode({ port: fakePort({ active: editor({ selectedText: 'abc' }) }).port }).active;
    assert.strictEqual(short.selectedText, 'abc');
    assert.ok(!('selectedTextTruncated' in short));
    const empty: any = createEditorsNode({ port: fakePort({ active: editor() }).port }).active;
    assert.ok(!('selectedText' in empty));
  });

  test('selections and visible ranges are capped with a note', () => {
    const selections = Array.from({ length: 25 }, (_, i): Range4 => [i, 0, i, 1]);
    const visibleRanges = Array.from({ length: 8 }, (_, i): Range4 => [i, 0, i, 1]);
    const active: any = createEditorsNode({ port: fakePort({ active: editor({ selections, visibleRanges }) }).port }).active;
    assert.strictEqual(active.selections.length, 20);
    assert.strictEqual(active.selectionsTotal, 25);
    assert.ok(active.note.includes('20 of 25'));
    assert.strictEqual(active.visibleRanges.length, 5);
  });

  test('visible and summarize', () => {
    const node = createEditorsNode({ port: fakePort({ visible: [editor({ active: true }), editor({ path: 'b.ts', uri: 'file:///ws/b.ts', active: false })], active: editor() }).port });
    assert.strictEqual(node.visible.length, 2);
    assert.strictEqual((node.visible[0] as any).active, true);
    assert.deepStrictEqual(node.aiVision.summarize!(), { active: 'a.ts', visible: 2, documents: 0 });
  });

  test('documents: files first, 50 max, total and note', () => {
    const doc = (i: number, scheme: string): DocumentState => ({ uri: `${scheme}:/d${i}`, scheme, language: 'plaintext', dirty: false, untitled: false, lineCount: 1, visible: false });
    const docs = [doc(0, 'output'), doc(1, 'git'), ...Array.from({ length: 60 }, (_, i) => doc(i + 2, 'file'))];
    const out: any = createEditorsNode({ port: fakePort({ documents: docs }).port }).documents;
    assert.strictEqual(out.total, 62);
    assert.strictEqual(out.shown, 50);
    assert.ok(out.items.every((item: any) => item.scheme === 'file'));
    assert.ok(out.note.includes('50 of 62'));
    const small: any = createEditorsNode({ port: fakePort({ documents: docs.slice(0, 2) }).port }).documents;
    assert.deepStrictEqual(small.items.map((item: any) => item.scheme), ['output', 'git']);
    assert.ok(!('note' in small));
  });

  test('read: the open document wins and reports its state; window and disk source', async () => {
    const open = createEditorsNode({
      port: fakePort({ read: () => ({ kind: 'open', path: 'a.ts', uri: 'file:///ws/a.ts', language: 'typescript', dirty: true, lineCount: 3, text: 'unsaved\nsecond\nthird' }) }).port,
    });
    const out: any = await open.read('a.ts');
    assert.strictEqual(out.source, 'open document');
    assert.strictEqual(out.dirty, true);
    assert.strictEqual(out.text, 'unsaved\nsecond\nthird');
    const disk: any = await createEditorsNode({ port: fakePort({ read: () => diskFile(manyLines(30)) }).port }).read('a.txt', { fromLine: 10, toLine: 12 });
    assert.strictEqual(disk.source, 'disk');
    assert.strictEqual(disk.text, 'line 10\nline 11\nline 12');
    assert.deepStrictEqual([disk.fromLine, disk.toLine, disk.lineCount, disk.truncated], [10, 12, 30, false]);
    assert.ok(!('nextFromLine' in disk));
    assert.ok(!('language' in disk));
  });

  test('read: no target reads the active document; the port gets the 2 MiB cap', async () => {
    const { port, calls } = fakePort({ read: () => diskFile('a\nb') });
    const out: any = await createEditorsNode({ port }).read();
    assert.strictEqual(out.text, 'a\nb');
    assert.deepStrictEqual(calls[0].args, [undefined, 2 * 1024 * 1024]);
  });

  test('read: the character cap ends on a whole line with nextFromLine; a single long line is cut', async () => {
    const node = createEditorsNode({ port: fakePort({ read: () => diskFile(manyLines(50, 1000)) }).port });
    const out: any = await node.read('a.txt');
    assert.strictEqual(out.truncated, true);
    assert.ok(out.text.length <= MAX_READ_CHARS);
    assert.strictEqual(out.nextFromLine, out.toLine + 1);
    assert.ok(out.text.split('\n').length === out.toLine + 1);
    const next: any = await node.read('a.txt', { fromLine: out.nextFromLine });
    assert.ok(next.fromLine === out.nextFromLine && next.text.startsWith(`line ${out.nextFromLine}`));
    const small: any = await node.read('a.txt', { fromLine: 0, maxChars: 50 });
    assert.strictEqual(small.toLine, 0);
    assert.strictEqual(small.text.length, 50);
    assert.strictEqual(small.nextFromLine, 1);
    const huge: any = await createEditorsNode({ port: fakePort({ read: () => diskFile('y'.repeat(30_000)) }).port }).read('a.txt');
    assert.strictEqual(huge.text.length, MAX_READ_CHARS);
    assert.strictEqual(huge.truncated, true);
    assert.ok(!('nextFromLine' in huge));
  });

  test('read: bad windows throw with an example', async () => {
    const node = createEditorsNode({ port: fakePort({ read: () => diskFile(manyLines(5)) }).port });
    await assert.rejects(async () => node.read('a.txt', { fromLine: -1 }), /"fromLine".*Example/);
    await assert.rejects(async () => node.read('a.txt', { fromLine: 1.5 }), /integer/);
    await assert.rejects(async () => node.read('a.txt', { fromLine: 4, toLine: 2 }), /after "toLine"/);
    await assert.rejects(async () => node.read('a.txt', { fromLine: 9 }), /beyond the last line \(4\)/);
    await assert.rejects(async () => node.read('a.txt', 'x'), /options/);
    await assert.rejects(async () => node.read(7), /target/);
    assert.strictEqual(((await node.read('a.txt', { toLine: 99 })) as any).toLine, 4);
  });

  test('read: an over-size file and a non-text file are refused, a refusal from the port passes through', async () => {
    const big: ReadSource = { kind: 'disk', path: 'big.bin', uri: 'file:///ws/big.bin', size: 3_000_000 };
    await assert.rejects(async () => createEditorsNode({ port: fakePort({ read: () => big }).port }).read('big.bin'), /3000000 bytes.*2097152/);
    const binary: ReadSource = { kind: 'disk', path: 'b.bin', uri: 'file:///ws/b.bin', size: 3, bytes: new Uint8Array([1, 0, 2]) };
    await assert.rejects(async () => createEditorsNode({ port: fakePort({ read: () => binary }).port }).read('b.bin'), /not readable text/);
    const refused = createEditorsNode({
      port: fakePort({
        read: () => {
          throw new Error('Cannot read "C:/x": not inside a workspace folder. Use editors.open first.');
        },
      }).port,
    });
    await assert.rejects(async () => refused.read('C:/x'), /editors\.open/);
  });

  test('open: options map to the port; the result comes from the shown tab', async () => {
    const { port, calls } = fakePort();
    const node = createEditorsNode({ port });
    const out: any = await node.open('a.ts', { column: 'beside', preview: false, preserveFocus: true, selection: [1, 0, 1, 4] });
    assert.deepStrictEqual(calls[0].args, ['a.ts', { editor: 'default', column: 'beside', preview: false, preserveFocus: true, selection: [1, 0, 1, 4] }]);
    assert.deepStrictEqual(out, { opened: true, path: 'a.ts', uri: 'file:///ws/a.ts', group: 2, tab: { label: 'a.ts', kind: 'text', dirty: false, preview: true }, groups: 2 });
    await node.open('a.ts', { column: 3, editor: 'text' });
    assert.deepStrictEqual(calls[1].args[1], { editor: 'text', column: 3 });
    await node.open('x.todo', { editor: 'persephoneBoards.editor' });
    assert.strictEqual((calls[2].args[1] as OpenOptions).editor, 'persephoneBoards.editor');
    await node.open('a.ts');
    assert.deepStrictEqual(calls[3].args[1], { editor: 'default' });
  });

  test('open: a board tab is reported as custom with board and viewType', async () => {
    const node = createEditorsNode({
      port: fakePort({ open: async () => ({ uri: 'file:///ws/x.todo', path: 'x.todo', tab: shownTab({ kind: 'custom', board: true, viewType: 'persephoneBoards.editor', label: 'x.todo' }), groups: 1 }) }).port,
    });
    const out: any = await node.open('x.todo');
    assert.deepStrictEqual(out.tab, { label: 'x.todo', kind: 'custom', board: true, viewType: 'persephoneBoards.editor', dirty: false, preview: true });
  });

  test('open: unconfirmed variant, a missing file error, bad options, timeout pending', async () => {
    const unconfirmed = createEditorsNode({ port: fakePort({ open: async () => ({ uri: 'file:///ws/a.ts', groups: 1 }) }).port });
    const out: any = await unconfirmed.open('a.ts');
    assert.strictEqual(out.confirmed, false);
    assert.ok(out.note.includes('tabs.list'));
    assert.ok(!('tab' in out));
    const missing = createEditorsNode({
      port: fakePort({
        open: async () => {
          throw new Error('Cannot open "nope.ts": not found (C:\\ws\\nope.ts).');
        },
      }).port,
    });
    await assert.rejects(async () => missing.open('nope.ts'), /not found/);
    const node = createEditorsNode({ port: fakePort().port });
    await assert.rejects(async () => node.open(), /target/);
    await assert.rejects(async () => node.open('a.ts', { column: 0 }), /column/);
    await assert.rejects(async () => node.open('a.ts', { column: 10 }), /column/);
    await assert.rejects(async () => node.open('a.ts', { column: 'left' }), /column/);
    await assert.rejects(async () => node.open('a.ts', { preview: 'yes' }), /true or false/);
    await assert.rejects(async () => node.open('a.ts', { selection: [0, 0] }), /selection/);
    const hanging = createEditorsNode({ port: fakePort({ hang: true }).port, timeoutMs: 20 });
    const pending: any = await hanging.open('a.ts');
    assert.strictEqual(pending.pending, true);
    assert.strictEqual(((await hanging.diff('a', 'b')) as any).pending, true);
  });

  test('openUntitled: language and size validation', async () => {
    const { port, calls } = fakePort();
    const node = createEditorsNode({ port });
    const out: any = await node.openUntitled('hello', 'markdown');
    assert.strictEqual(out.untitled, true);
    assert.deepStrictEqual(calls[0].args, ['hello', 'markdown']);
    await node.openUntitled();
    assert.deepStrictEqual(calls[1].args, [undefined, undefined]);
    await assert.rejects(async () => node.openUntitled('x', 'markdwn'), /Unknown language "markdwn".*Did you mean "markdown"/);
    await assert.rejects(async () => node.openUntitled('x'.repeat(200_001)), /at most 200000/);
    await assert.rejects(async () => node.openUntitled(5), /content/);
    assert.strictEqual(calls.length, 2);
  });

  test('diff: both files and the title reach the port, result is the diff tab', async () => {
    const { port, calls } = fakePort();
    const out: any = await createEditorsNode({ port }).diff('a.txt', 'b.txt', 'A vs B');
    assert.deepStrictEqual(calls[0].args, ['a.txt', 'b.txt', 'A vs B']);
    assert.strictEqual(out.tab.kind, 'diff');
    await assert.rejects(async () => createEditorsNode({ port }).diff('a.txt'), /right/);
  });

  test('select: single and multiple ranges, reveal default center, clamped is reported, errors', async () => {
    const { port, calls } = fakePort();
    const node = createEditorsNode({ port });
    const out: any = await node.select([0, 0, 0, 3]);
    assert.deepStrictEqual(calls[0].args, [[[0, 0, 0, 3]], { reveal: 'center' }]);
    assert.strictEqual(out.selected, 1);
    assert.ok(!('clamped' in out));
    await node.select([[0, 0, 0, 3], [2, 0, 2, 1]], { reveal: 'top', target: 'a.ts' });
    assert.deepStrictEqual(calls[1].args[1], { reveal: 'top', target: 'a.ts' });
    const clamped: any = await node.select([0, 0, 500, 0]);
    assert.strictEqual(clamped.clamped, true);
    await assert.rejects(async () => node.select([0, 0]), /range/);
    await assert.rejects(async () => node.select([0, 0, 0, 1], { reveal: 'middle' }), /reveal/);
    const none = createEditorsNode({
      port: {
        ...port,
        select: async () => {
          throw new Error('There is no active text editor to select in. Open a file first: editors.open("path").');
        },
      },
    });
    await assert.rejects(async () => none.select([0, 0, 0, 1]), /editors\.open/);
  });

  test('save: saved, already saved, untitled refused, failed throws, not open', async () => {
    const node = (save: SaveOutcome) => createEditorsNode({ port: fakePort({ save }).port });
    assert.deepStrictEqual(await node({ kind: 'saved', path: 'a.ts', uri: 'file:///ws/a.ts' }).save('a.ts'), { saved: true, path: 'a.ts', uri: 'file:///ws/a.ts' });
    assert.deepStrictEqual(await node({ kind: 'alreadySaved', uri: 'file:///x/a.ts' }).save(), { saved: true, alreadySaved: true, uri: 'file:///x/a.ts' });
    await assert.rejects(async () => node({ kind: 'untitled', uri: 'untitled:Untitled-1' }).save(), /saveAs/);
    await assert.rejects(async () => node({ kind: 'failed', path: 'a.ts', uri: 'x' }).save('a.ts'), /could not save "a\.ts"/);
    await assert.rejects(async () => node({ kind: 'notOpen', uri: 'zzz' }).save('zzz'), /not an open document/);
    await assert.rejects(async () => node({ kind: 'saved', uri: 'x' }).save(5), /target/);
  });

  test('open, select and read accept { $range } and reject unknown option keys with a hint', async () => {
    const { port, calls } = fakePort({ read: () => diskFile(manyLines(5)) });
    const node = createEditorsNode({ port });
    await node.open('a.ts', { selection: { $range: [1, 0, 2, 0] } });
    assert.deepStrictEqual((calls[0].args[1] as OpenOptions).selection, [1, 0, 2, 0]);
    await node.select({ $range: [0, 0, 0, 2] });
    assert.deepStrictEqual(calls[1].args[0], [[0, 0, 0, 2]]);
    await assert.rejects(async () => node.read('a.txt', { startLine: 0, lineCount: 3 }), /Unknown options "startLine", "lineCount".*Valid options: fromLine, toLine, maxChars.*Example/);
    await assert.rejects(async () => node.read('a.txt', { fromLin: 1 }), /Did you mean fromLine\?/);
    await assert.rejects(async () => node.open('a.ts', { colum: 'beside' }), /Did you mean column\?/);
    await assert.rejects(async () => node.select([0, 0, 0, 1], { revael: 'top' }), /Did you mean reveal\?/);
  });
});
