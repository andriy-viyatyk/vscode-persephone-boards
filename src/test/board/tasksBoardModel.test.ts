// Tests of the Tasks board: its pure model (.boards/tasks-board/tasks-model.js), the repo's real task documents,
// the manifest and the structural XSS / colour guards. The DOM layer (app.js) is checked in the test instance.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { matchesBoardMaskParts } from '../../board/fileMask';
import { parseBoardManifest } from '../../board/boardManifest';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BOARD_DIR = path.join(REPO_ROOT, '.boards', 'tasks-board');

interface Item {
  key: string;
  path: string;
  kind: string;
  id: string;
  title: string;
  status: string;
  epic: string;
  priority: string;
  phase: number | null;
  dependsOn: string[];
  notBefore: string;
  updated: string;
  tags: string[];
  extra: Record<string, unknown>;
  warnings: string[];
  scheduled: boolean;
  due: boolean;
  blockedBy: string[];
  progress: { done: number; total: number } | null;
}
interface View {
  scope: string;
  kind: string;
  status: string[];
  epic: string[];
  priority: string[];
  text: string;
  onlyWarnings: boolean;
  sort: { col: string; dir: string };
}
interface Model {
  items: Item[];
  byId: Record<string, Item>;
  summary: { tasks: number; epics: number; active: number; withWarnings: number };
}
interface TasksModel {
  parseFrontmatter(text: string): { data: Record<string, unknown>; warnings: string[]; bodyLine: number };
  isDocumentPath(path: string): boolean;
  joinPath(dir: string, rel: string): string;
  toRelative(base: string, path: string): string | null;
  normalizeSeparators(path: string): string;
  tokenizeInline(text: string): { type: string; text: string; target?: string }[];
  resolveDocLink(dir: string, target: string): string | null;
  normalizeItem(doc: { path: string; text?: string; error?: string }): Item;
  buildModel(docs: { path: string; text?: string; error?: string }[], today?: string): Model;
  isActive(item: Item): boolean;
  compareIds(a: string, b: string): number;
  emptyView(): View;
  applyView(items: Item[], view: View): Item[];
  facetCounts(items: Item[], view: View, facet: string): { value: string; count: number }[];
  hasActiveFilters(view: View): boolean;
  groupByEpic(items: Item[]): Item[];
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const T = require(path.join(BOARD_DIR, 'tasks-model.js')) as TasksModel;

const fm = (...lines: string[]) => ['---', ...lines, '---', '', '# body'].join('\n');
const task = (id: string, extra: Record<string, string> = {}, folder = `${id}-x`) => ({
  path: `doc/tasks/${folder}/README.md`,
  text: fm(`id: ${id}`, 'kind: task', `title: Title ${id}`, `status: ${extra.status ?? 'planned'}`, ...Object.entries(extra).filter(([k]) => k !== 'status').map(([k, v]) => `${k}: ${v}`)),
});
const epic = (id: string, status = 'active') => ({
  path: `doc/epics/${id}.md`,
  text: fm(`id: ${id}`, 'kind: epic', `title: Epic ${id}`, `status: ${status}`, 'phase: 3'),
});

suite('tasks board: frontmatter parser', () => {
  test('value forms', () => {
    const { data, warnings, bodyLine } = T.parseFrontmatter(
      fm(
        'id: US-001',
        'title: "A: b \\"q\\" \\\\ c"',
        "alias: 'it''s'",
        'plain:   spaced value   # comment',
        'hash: a#b',
        'list: [a, b ,"c, d", \'e\']',
        'empty: []',
        'blank:',
        'tags: [x]  # trailing',
        'extra_key: 1',
        '# a comment line',
        '',
        'phase: 3',
      ),
    );
    assert.deepStrictEqual(warnings, []);
    assert.strictEqual(data.id, 'US-001');
    assert.strictEqual(data.title, 'A: b "q" \\ c');
    assert.strictEqual(data.alias, "it's");
    assert.strictEqual(data.plain, 'spaced value');
    assert.strictEqual(data.hash, 'a#b');
    assert.deepStrictEqual(data.list, ['a', 'b', 'c, d', 'e']);
    assert.deepStrictEqual(data.empty, []);
    assert.strictEqual(data.blank, '');
    assert.deepStrictEqual(data.tags, ['x']);
    assert.strictEqual(data.extra_key, '1');
    assert.strictEqual(data.phase, '3', 'scalars stay strings');
    assert.ok(bodyLine > 10);
  });

  test('backtick title in quotes, CRLF input and a BOM', () => {
    const text = '﻿' + fm('id: US-013', 'title: "`fs` bridge feature"', 'status: done').replace(/\n/g, '\r\n');
    const { data, warnings } = T.parseFrontmatter(text);
    assert.deepStrictEqual(warnings, []);
    assert.strictEqual(data.title, '`fs` bridge feature');
    assert.strictEqual(data.status, 'done');
  });

  test('no frontmatter, unclosed block and a runaway block', () => {
    assert.deepStrictEqual(T.parseFrontmatter('# just text\n').warnings, ['no frontmatter']);
    assert.deepStrictEqual(T.parseFrontmatter('\n---\nid: x\n---\n').warnings, ['no frontmatter']);
    assert.deepStrictEqual(T.parseFrontmatter('---\nid: x\ntitle: y\n').warnings, ['no frontmatter']);
    const longBlock = ['---', ...Array.from({ length: 100 }, (_, i) => `k${i}: v`), '---'].join('\n');
    assert.deepStrictEqual(T.parseFrontmatter(longBlock).warnings, ['no frontmatter']);
    assert.deepStrictEqual(T.parseFrontmatter('---   \nid: x\n---  \n').data, { id: 'x' });
  });

  test('unsupported lines warn and are skipped; duplicates and open quotes warn', () => {
    const { data, warnings } = T.parseFrontmatter(
      fm('id: US-1', 'nested:', '  child: 1', '- item', 'id: US-2', 'title: "open', 'list: [a, b', 'q: [a, "b]', 'ok: yes'),
    );
    assert.strictEqual(data.ok, 'yes');
    assert.strictEqual(data.id, 'US-2');
    assert.strictEqual(data.title, '"open');
    assert.ok(warnings.includes('line 4: unsupported YAML'));
    assert.ok(warnings.includes('line 5: unsupported YAML'));
    assert.ok(warnings.includes('line 6: duplicate key id'));
    assert.ok(warnings.some((w) => w.includes('unterminated quote')));
    assert.ok(warnings.some((w) => w.includes('unterminated list')));
  });
});

suite('tasks board: model', () => {
  test('normalizeItem: fallbacks from path and heading, never throws', () => {
    const noBlock = T.normalizeItem({ path: 'doc/tasks/US-009-foo/README.md', text: '# US-009: Foo\n' });
    assert.strictEqual(noBlock.kind, 'task');
    assert.strictEqual(noBlock.id, 'US-009');
    assert.strictEqual(noBlock.title, 'US-009: Foo');
    assert.deepStrictEqual(noBlock.warnings, ['no frontmatter']);
    const epicNoBlock = T.normalizeItem({ path: 'doc/epics/EPIC-004.md', text: '' });
    assert.strictEqual(epicNoBlock.kind, 'epic');
    assert.strictEqual(epicNoBlock.id, 'EPIC-004');
    const partial = T.normalizeItem({ path: 'doc/tasks/US-010-a/README.md', text: fm('status: nonsense', 'priority: urgent', 'phase: x') });
    assert.strictEqual(partial.id, 'US-010');
    assert.strictEqual(partial.title, 'body');
    for (const expected of ['missing kind', 'missing id', 'missing title', 'unknown status "nonsense"', 'unknown priority "urgent"', 'phase is not a number']) {
      assert.ok(partial.warnings.includes(expected), expected);
    }
    const unreadable = T.normalizeItem({ path: 'doc/tasks/US-011-a/README.md', error: 'not-text: invalid' });
    assert.strictEqual(unreadable.id, 'US-011');
    assert.ok(unreadable.warnings[0].includes('not-text'));
    const mismatch = T.normalizeItem({ path: 'doc/tasks/US-012-a/README.md', text: fm('id: US-099', 'kind: task', 'title: t', 'status: planned') });
    assert.ok(mismatch.warnings.some((w) => w.includes('does not match')));
  });

  test('unknown keys are kept, phase becomes a number, lists are lists', () => {
    const item = T.normalizeItem({
      path: 'doc/epics/EPIC-001.md',
      text: fm('id: EPIC-001', 'kind: epic', 'title: t', 'status: active', 'phase: 2', 'owner: me', 'dependsOn: US-1', 'tags: [a, b]'),
    });
    assert.strictEqual(item.phase, 2);
    assert.deepStrictEqual(item.extra, { owner: 'me' });
    assert.deepStrictEqual(item.dependsOn, ['US-1']);
    assert.deepStrictEqual(item.tags, ['a', 'b']);
    assert.deepStrictEqual(item.warnings, []);
  });

  test('isDocumentPath skips the template and epics/completed.md', () => {
    assert.strictEqual(T.isDocumentPath('tasks/US-001-a/README.md'), true);
    assert.strictEqual(T.isDocumentPath('tasks/_template/README.md'), false);
    assert.strictEqual(T.isDocumentPath('epics/EPIC-003.md'), true);
    assert.strictEqual(T.isDocumentPath('epics/completed.md'), false);
  });

  test('Active versus All for every status', () => {
    const active = (kind: string, status: string) => T.isActive({ kind, status } as Item);
    for (const status of ['planned', 'ready', 'implementing', 'implemented']) {
      assert.strictEqual(active('task', status), true, status);
    }
    for (const status of ['done', 'abandoned']) {
      assert.strictEqual(active('task', status), false, status);
    }
    for (const status of ['planned', 'active']) {
      assert.strictEqual(active('epic', status), true, status);
    }
    for (const status of ['done', 'abandoned']) {
      assert.strictEqual(active('epic', status), false, status);
    }
    assert.strictEqual(active('task', 'weird'), true, 'unknown status stays visible');
  });

  test('scheduled and due use the injected today', () => {
    const docs = [task('US-001', { notBefore: '2026-12-01' }), task('US-002', { status: 'ready', notBefore: '2026-12-01' })];
    const before = T.buildModel(docs, '2026-11-30');
    assert.deepStrictEqual([before.byId['US-001'].scheduled, before.byId['US-001'].due], [true, false]);
    assert.strictEqual(before.byId['US-002'].scheduled, false, 'only planned tasks are scheduled');
    const after = T.buildModel(docs, '2026-12-01');
    assert.strictEqual(after.byId['US-001'].due, true);
  });

  test('epic counts, blockedBy and dangling references', () => {
    const model = T.buildModel([
      epic('EPIC-001'),
      task('US-001', { status: 'done', epic: 'EPIC-001' }),
      task('US-002', { status: 'implementing', epic: 'EPIC-001', dependsOn: '[US-001]' }),
      task('US-003', { epic: 'EPIC-001', dependsOn: '[US-002, US-777]' }),
      task('US-004', { epic: 'EPIC-404' }),
    ]);
    assert.deepStrictEqual(model.byId['EPIC-001'].progress && { done: model.byId['EPIC-001'].progress.done, total: model.byId['EPIC-001'].progress.total }, { done: 1, total: 3 });
    assert.deepStrictEqual(model.byId['US-002'].blockedBy, []);
    assert.deepStrictEqual(model.byId['US-003'].blockedBy, ['US-002']);
    assert.ok(model.byId['US-003'].warnings.includes('dependency US-777 not found'));
    assert.ok(model.byId['US-004'].warnings.includes('epic EPIC-404 not found'));
    assert.strictEqual(model.byId['US-001'].warnings.length, 0);
    assert.deepStrictEqual(model.summary, { tasks: 4, epics: 1, active: 4, withWarnings: 2 });
  });

  test('a duplicate id warns on both documents', () => {
    const model = T.buildModel([task('US-001', {}, 'US-001-a'), task('US-001', {}, 'US-001-b')]);
    assert.ok(model.items.every((item) => item.warnings.includes('duplicate id US-001')));
  });
});

suite('tasks board: sort and view', () => {
  const docs = [
    epic('EPIC-002', 'planned'),
    epic('EPIC-001'),
    task('US-10', { status: 'planned', priority: 'low', updated: '2026-01-02', epic: 'EPIC-001', tags: '[bridge]' }),
    task('US-9', { status: 'implementing', priority: 'high', updated: '2026-01-01', epic: 'EPIC-001' }),
    task('US-2', { status: 'done', updated: '2026-01-05' }),
    task('US-3', { status: 'abandoned' }),
    task('US-4', { status: 'ready', priority: 'medium', epic: 'EPIC-002' }),
    task('US-5', { status: 'implemented', epic: 'EPIC-002' }),
  ];
  const model = T.buildModel(docs, '2026-11-27');
  const ids = (list: Item[]) => list.map((item) => item.id);
  const view = (patch: Partial<View> = {}): View => ({ ...T.emptyView(), ...patch });

  test('natural id order', () => {
    assert.ok(T.compareIds('US-9', 'US-10') < 0);
    assert.ok(T.compareIds('US-10', 'US-9') > 0);
    assert.ok(T.compareIds('EPIC-3', 'US-1') < 0);
    assert.strictEqual(T.compareIds('US-7', 'US-7'), 0);
    assert.deepStrictEqual(ids(T.applyView(model.items, view({ scope: 'all', sort: { col: 'id', dir: 'asc' } }))), ['EPIC-001', 'EPIC-002', 'US-2', 'US-3', 'US-4', 'US-5', 'US-9', 'US-10']);
  });

  test('default sort is status order, not alphabet; active scope hides done and abandoned', () => {
    assert.deepStrictEqual(ids(T.applyView(model.items, view())), ['EPIC-001', 'US-9', 'EPIC-002', 'US-5', 'US-4', 'US-10']);
    assert.deepStrictEqual(ids(T.applyView(model.items, view({ scope: 'all' }))), ['EPIC-001', 'US-9', 'EPIC-002', 'US-5', 'US-4', 'US-10', 'US-2', 'US-3']);
  });

  test('priority and updated sorts, descending', () => {
    const tasks = view({ scope: 'all', kind: 'task' });
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...tasks, sort: { col: 'priority', dir: 'asc' } })).slice(0, 3), ['US-9', 'US-4', 'US-10']);
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...tasks, sort: { col: 'updated', dir: 'desc' } })).slice(0, 3), ['US-2', 'US-10', 'US-9']);
  });

  test('facets, text search (AND, case-insensitive), empty selections and facet counts', () => {
    const all = view({ scope: 'all', sort: { col: 'id', dir: 'asc' } });
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...all, status: ['done', 'abandoned'] })), ['US-2', 'US-3']);
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...all, epic: ['EPIC-001'] })), ['EPIC-001', 'US-9', 'US-10']);
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...all, priority: ['(none)'], kind: 'task' })), ['US-2', 'US-3', 'US-5']);
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...all, text: 'BRIDGE planned' })), ['US-10']);
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...all, text: 'epic-002 ready' })), ['US-4']);
    assert.deepStrictEqual(ids(T.applyView(model.items, { ...all, text: 'nothing like this' })), []);
    assert.strictEqual(T.hasActiveFilters(all), false);
    assert.strictEqual(T.hasActiveFilters({ ...all, text: ' x' }), true);

    const statuses = T.facetCounts(model.items, view({ epic: ['EPIC-001'] }), 'status');
    assert.deepStrictEqual(statuses, [
      { value: 'implementing', count: 1 },
      { value: 'planned', count: 1 },
      { value: 'active', count: 1 },
    ]);
    const epics = T.facetCounts(model.items, view({ epic: ['EPIC-002'], status: ['done'] }), 'epic');
    assert.deepStrictEqual(epics.find((entry) => entry.value === 'EPIC-002'), { value: 'EPIC-002', count: 0 }, 'a selected value stays listed');
  });

  test('groupByEpic puts tasks beneath their epic', () => {
    const grouped = T.groupByEpic(T.applyView(model.items, view({ sort: { col: 'id', dir: 'asc' } })));
    assert.deepStrictEqual(ids(grouped), ['EPIC-001', 'US-9', 'US-10', 'EPIC-002', 'US-4', 'US-5']);
  });
});

suite('tasks board: inline markdown', () => {
  const kinds = (text: string) => T.tokenizeInline(text).map((t) => `${t.type}:${t.text}${t.target !== undefined ? '>' + t.target : ''}`);

  test('code, bold, italic and links become tokens', () => {
    assert.deepStrictEqual(kinds('a `x` **b** *c* [d](e.md) f'), ['text:a ', 'code:x', 'text: ', 'bold:b', 'text: ', 'italic:c', 'text: ', 'link:d>e.md', 'text: f']);
    assert.deepStrictEqual(kinds('plain'), ['text:plain']);
    assert.deepStrictEqual(kinds(''), []);
  });

  test('hostile and unbalanced input stays literal text', () => {
    assert.deepStrictEqual(kinds('<script>alert(1)</script>'), ['text:<script>alert(1)</script>']);
    assert.deepStrictEqual(kinds('**open and `tick'), ['text:**open and `tick']);
    assert.deepStrictEqual(kinds('2 * 3 * 4'), ['text:2 * 3 * 4']);
    assert.deepStrictEqual(kinds('[no target] (x.md)'), ['text:[no target] (x.md)']);
    assert.deepStrictEqual(kinds('[a](javascript:alert(1))'), ['link:a>javascript:alert(1', 'text:)']);
    assert.deepStrictEqual(kinds('[<img onerror=x>](a.md)'), ['link:<img onerror=x>>a.md']);
  });

  test('resolveDocLink accepts only relative markdown files that stay inside the root', () => {
    assert.strictEqual(T.resolveDocLink('doc/tasks/US-1-a', '../US-2-b/README.md'), 'doc/tasks/US-2-b/README.md');
    assert.strictEqual(T.resolveDocLink('doc', 'epics/EPIC-003.md#top'), 'doc/epics/EPIC-003.md');
    assert.strictEqual(T.resolveDocLink('doc', './roadmap.md?x=1'), 'doc/roadmap.md');
    assert.strictEqual(T.resolveDocLink('', 'a.md'), 'a.md');
    for (const bad of ['javascript:alert(1)', 'https://x/y.md', 'file:///x.md', '/etc/x.md', 'C:/x.md', 'a' + String.fromCharCode(92) + 'b.md', 'a.txt', '#top', '', '../../../x.md', 'a\u0001.md']) {
      assert.strictEqual(T.resolveDocLink('doc', bad), null, bad);
    }
  });
});

suite('tasks board: repo documents and guards', () => {
  const walk = (dir: string, accept: (file: string) => boolean): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full, accept) : accept(full) ? [full] : [];
    });

  test('the real task and epic documents of this repo parse without warnings (task-docs format)', () => {
    const docDir = path.join(REPO_ROOT, 'doc');
    const files = [
      ...walk(path.join(docDir, 'tasks'), (file) => path.basename(file) === 'README.md'),
      ...walk(path.join(docDir, 'epics'), (file) => /^EPIC-\d+.*\.md$/.test(path.basename(file))),
    ];
    const docs = files
      .map((file) => ({ path: path.relative(path.join(REPO_ROOT, 'doc'), file).replace(/\\/g, '/'), text: fs.readFileSync(file, 'utf8') }))
      .filter((doc) => T.isDocumentPath(doc.path));
    assert.ok(docs.length >= 17, `expected at least 17 documents, found ${docs.length}`);
    const model = T.buildModel(docs);
    for (const item of model.items) {
      assert.deepStrictEqual(item.warnings, [], `${item.path}: ${item.warnings.join('; ')}`);
      const heading = /^#\s+(.+)$/m.exec(docs.find((doc) => doc.path === item.path)!.text.replace(/^---[\s\S]*?\n---\r?\n/, ''));
      assert.ok(heading, `${item.path} has an H1`);
      assert.strictEqual(heading![1].trim().replace(/^(US-\d+|EPIC-\d+): /, ''), item.title, `${item.path} title equals its H1`);
      if (item.kind === 'task' && item.epic !== '') {
        assert.strictEqual(model.byId[item.epic]?.kind, 'epic', `${item.id} epic resolves`);
      }
    }
  });

  test('manifest: no issues, claims active-work.md in doc, board file scope with a folder pick, content host', () => {
    const parsed = parseBoardManifest(JSON.parse(fs.readFileSync(path.join(BOARD_DIR, 'board-manifest.json'), 'utf8')));
    assert.deepStrictEqual(parsed.issues, []);
    const manifest = parsed.manifest;
    const claims = (file: string, folder?: string) => matchesBoardMaskParts(file, folder, manifest.fileMasks ?? [], manifest.folderMasks ?? []);
    assert.strictEqual(claims('active-work.md', '/repo/doc'), true);
    assert.strictEqual(claims('active-work.md', 'doc'), true);
    assert.strictEqual(claims('active-work.md', '/repo/other'), false);
    assert.strictEqual(claims('notes.md', '/repo/doc'), false);
    assert.strictEqual(manifest.permissions.flags.fileSystem, 'board');
    assert.strictEqual(manifest.minBridgeVersion, '1.39.0');
    assert.strictEqual(manifest.editorKind, 'content-host');
    assert.strictEqual(manifest.standalone, true);
    assert.strictEqual(manifest.permissions.flags.execute, false);
    assert.ok(fs.existsSync(path.join(BOARD_DIR, 'icon.svg')));
  });

  test('source guard: no HTML injection or dynamic code in the board scripts', () => {
    for (const file of ['app.js', 'tasks-model.js']) {
      const source = fs.readFileSync(path.join(BOARD_DIR, file), 'utf8');
      for (const banned of ['innerHTML', 'insertAdjacentHTML', 'outerHTML', 'document.write', 'eval(', 'new Function']) {
        assert.ok(!source.includes(banned), `${file} contains ${banned}`);
      }
    }
  });

  test('colour guard: only --p-* colours, board-base.css linked, no external resources', () => {
    const html = fs.readFileSync(path.join(BOARD_DIR, 'index.html'), 'utf8');
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1];
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(style), 'style block has a hardcoded colour');
    assert.ok(!style.includes('--vscode-'), 'style block uses a --vscode-* variable');
    assert.ok(html.includes('<link rel="stylesheet" href="board-base.css">'), 'links board-base.css');
    assert.ok(fs.existsSync(path.join(BOARD_DIR, 'board-base.css')), 'board-base.css exists');
    assert.ok(!/(?:src|href)="https?:/i.test(html));
    // VS Code shows the icon as an image: theme variables and currentColor do not apply there (currentColor is black,
    // invisible on dark themes), so the icon uses a fixed mid-grey like media/board.svg.
    assert.ok(!/currentColor/i.test(fs.readFileSync(path.join(BOARD_DIR, 'icon.svg'), 'utf8')), 'icon.svg uses currentColor');
  });
});
