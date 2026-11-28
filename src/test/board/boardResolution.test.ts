import * as assert from 'assert';
import type { BoardEntry } from '../../board/boardEntry';
import type { BoardManifest } from '../../board/boardManifest';
import { resolveBoardForFile as resolve, type ResolveInput } from '../../board/boardResolution';

/** A local file by default (the tests below are about masks); `isLocalFile: false` is set by the scheme tests. */
const resolveBoardForFile = (input: Omit<ResolveInput, 'isLocalFile'> & { isLocalFile?: boolean }) => resolve({ isLocalFile: true, ...input });

interface Spec {
  id: string;
  fileMasks?: string[];
  folderMasks?: string[];
  priority?: number;
  status?: 'ok' | 'invalid';
  hasEntryHtml?: boolean;
  editorKind?: string;
  editorSources?: string;
  incompatible?: string;
}

function entry(spec: Spec): BoardEntry {
  const status = spec.status ?? 'ok';
  const manifest = {
    fileMasks: spec.fileMasks ?? [],
    folderMasks: spec.folderMasks ?? [],
    contentMasks: [],
    editorPriority: spec.priority ?? 0,
    editorKind: spec.editorKind ?? 'simple',
    editorSources: spec.editorSources ?? 'local',
  } as unknown as BoardManifest;
  return {
    key: spec.id,
    id: spec.id,
    folder: { fsPath: `/boards/${spec.id}` },
    source: 'global',
    status,
    name: spec.id,
    manifest: status === 'ok' ? { manifest, issues: [], raw: {}, wantsDefault: (spec.priority ?? 0) > 0 } : undefined,
    issues: [],
    ...(spec.incompatible ? { incompatible: spec.incompatible } : {}),
    hasEntryHtml: spec.hasEntryHtml ?? true,
  } as unknown as BoardEntry;
}

suite('resolveBoardForFile', () => {
  test('single match', () => {
    const a = entry({ id: 'a', fileMasks: ['*.todo'] });
    const result = resolveBoardForFile({ fileName: 'x.todo', entries: [a, entry({ id: 'b', fileMasks: ['*.md'] })] });
    assert.deepStrictEqual(result, { kind: 'board', entry: a, via: 'match' });
  });

  test('higher priority wins', () => {
    const low = entry({ id: 'low', fileMasks: ['*.todo'], priority: 1 });
    const high = entry({ id: 'high', fileMasks: ['*.todo'], priority: 9 });
    const result = resolveBoardForFile({ fileName: 'x.todo', entries: [low, high] });
    assert.ok(result.kind === 'board' && result.entry === high);
  });

  test('equal priority gives choose in registry order, dropping lower priorities', () => {
    const a = entry({ id: 'a', fileMasks: ['*.todo'], priority: 5 });
    const b = entry({ id: 'b', fileMasks: ['*.todo'], priority: 5 });
    const c = entry({ id: 'c', fileMasks: ['*.todo'], priority: 1 });
    const result = resolveBoardForFile({ fileName: 'x.todo', entries: [a, b, c] });
    assert.ok(result.kind === 'choose');
    assert.deepStrictEqual(result.candidates.map((e) => e.id), ['a', 'b']);
  });

  test('priority 0 is still a candidate', () => {
    const a = entry({ id: 'a', fileMasks: ['*.todo'], priority: 0 });
    assert.strictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [a] }).kind, 'board');
  });

  test('invalid, index-less and non-matching entries are skipped', () => {
    const entries = [
      entry({ id: 'bad', fileMasks: ['*.todo'], status: 'invalid' }),
      entry({ id: 'noindex', fileMasks: ['*.todo'], hasEntryHtml: false }),
      entry({ id: 'other', fileMasks: ['*.md'] }),
    ];
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', entries }), { kind: 'none' });
  });

  test('folderMasks gate applies only when the folder is known', () => {
    const a = entry({ id: 'a', fileMasks: ['*.todo'], folderMasks: ['work'] });
    assert.strictEqual(resolveBoardForFile({ fileName: 'x.todo', folder: '/p/work', entries: [a] }).kind, 'board');
    assert.strictEqual(resolveBoardForFile({ fileName: 'x.todo', folder: '/p/home', entries: [a] }).kind, 'none');
    assert.strictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [a] }).kind, 'board');
  });

  test('association beats a higher-priority match', () => {
    const high = entry({ id: 'high', fileMasks: ['*.todo'], priority: 9 });
    const forced = entry({ id: 'forced', fileMasks: ['*.other'] });
    const result = resolveBoardForFile({ fileName: 'x.todo', entries: [high, forced], associations: { '*.todo': 'forced' } });
    assert.deepStrictEqual(result, { kind: 'board', entry: forced, via: 'association' });
  });

  test('association to a missing or invalid board falls through', () => {
    const a = entry({ id: 'a', fileMasks: ['*.todo'] });
    const bad = entry({ id: 'bad', status: 'invalid' });
    const result = resolveBoardForFile({ fileName: 'x.todo', entries: [a, bad], associations: { '*.todo': 'bad', '*.t*': 'ghost' } });
    assert.deepStrictEqual(result, { kind: 'board', entry: a, via: 'match' });
  });

  test('longest association mask wins', () => {
    const generic = entry({ id: 'generic' });
    const specific = entry({ id: 'specific' });
    const result = resolveBoardForFile({
      fileName: 'a.todo',
      entries: [generic, specific],
      associations: { '*': 'generic', '*.todo': 'specific' },
    });
    assert.ok(result.kind === 'board' && result.entry === specific);
  });

  test('basename match is case-insensitive', () => {
    const a = entry({ id: 'a', fileMasks: ['*.todo'] });
    assert.strictEqual(resolveBoardForFile({ fileName: 'X.TODO', entries: [a] }).kind, 'board');
  });

  test('no entries gives none', () => {
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [] }), { kind: 'none' });
  });

  test('editorSources local is not offered for a non-file document; any is', () => {
    const local = entry({ id: 'local', fileMasks: ['*.todo'] });
    const any = entry({ id: 'any', fileMasks: ['*.todo'], editorSources: 'any' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [local] }), { kind: 'none' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [local, any] }), { kind: 'board', entry: any, via: 'match' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: true, entries: [local] }), { kind: 'board', entry: local, via: 'match' });
    // an association to a local-only board does not apply to a non-file document either
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [local], associations: { '*.todo': 'local' } }), { kind: 'none' });
    assert.strictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [any], associations: { '*.todo': 'any' } }).kind, 'board');
  });

  test('a content-host board ignores editorSources: offered for a non-file document, a simple board still is not', () => {
    const content = entry({ id: 'content', fileMasks: ['*.todo'], editorKind: 'content-host' });
    const simple = entry({ id: 'simple', fileMasks: ['*.todo'] });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [simple, content] }), { kind: 'board', entry: content, via: 'match' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [simple] }), { kind: 'none' });
    assert.strictEqual(
      resolveBoardForFile({ fileName: 'x.todo', isLocalFile: false, entries: [content], associations: { '*.todo': 'content' } }).kind,
      'board',
    );
  });

  test('stream-host is never offered, by association or by mask', () => {
    const stream = entry({ id: 'stream', fileMasks: ['*.todo'], editorKind: 'stream-host', editorSources: 'any' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [stream] }), { kind: 'none' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [stream], associations: { '*.todo': 'stream' } }), { kind: 'none' });
    for (const editorKind of ['simple', 'content-host']) {
      assert.strictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [entry({ id: 'k', fileMasks: ['*.todo'], editorKind })] }).kind, 'board', editorKind);
    }
  });

  test('an incompatible board is never offered', () => {
    const incompatible = entry({ id: 'bad', fileMasks: ['*.todo'], incompatible: 'Requires bridge 9.0.0 or newer (current 1.67.0).' });
    const good = entry({ id: 'good', fileMasks: ['*.todo'] });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [incompatible] }), { kind: 'none' });
    assert.deepStrictEqual(resolveBoardForFile({ fileName: 'x.todo', entries: [incompatible, good], associations: { '*.todo': 'bad' } }), { kind: 'board', entry: good, via: 'match' });
  });
});
