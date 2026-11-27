/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { FileProblems } from '../../agent/diagnosticsFilter';
import { createDiagnosticsNode, type DiagnosticsPort } from '../../agent/nodes/diagnosticsNode';

const FILES: FileProblems[] = [
  { file: 'src/a.ts', problems: [{ severity: 'error', message: 'bad', source: 'typescript', code: 1, range: [1, 2, 1, 5] }, { severity: 'hint', message: 'h', range: [0, 0, 0, 1], tags: ['unnecessary'] }] },
  { file: 'untitled-1', uri: 'untitled:Untitled-1', problems: [{ severity: 'warning', message: 'w', range: [0, 0, 0, 1] }] },
];

function fakePort(): DiagnosticsPort {
  return {
    all: () => FILES,
    forFile: (ref) => FILES.find((file) => file.file === ref || ref.endsWith(file.file)) ?? { file: ref, problems: [] },
  };
}

suite('diagnosticsNode', () => {
  const node = createDiagnosticsNode({ port: fakePort(), now: () => new Date('2026-01-01T00:00:00Z') });

  test('summary and query shapes', () => {
    const summary: any = node.summary;
    assert.strictEqual(summary.errors, 1);
    assert.strictEqual(summary.warnings, 1);
    assert.strictEqual(summary.hints, 1);
    assert.strictEqual(summary.generatedAt, '2026-01-01T00:00:00.000Z');
    assert.ok(summary.note.includes('not none exist'));
    const query: any = node.query({ severity: 'all' });
    assert.strictEqual(query.total, 3);
    assert.deepStrictEqual(query.items.map((item: any) => item.file), ['src/a.ts', 'untitled-1']);
    assert.strictEqual(query.items[1].uri, 'untitled:Untitled-1');
    assert.deepStrictEqual(query.items[0].problems[0].range, [1, 2, 1, 5]);
    assert.strictEqual((node.query() as any).omittedBySeverity, 1);
    assert.deepStrictEqual(node.aiVision.summarize!(), { errors: 1, warnings: 1, information: 0, hints: 1, files: 2, filesWithErrors: 1 });
  });

  test('index by relative path, absolute path and uri; an empty file is an empty list, not an error', async () => {
    const index = node.aiVision.index!;
    const relative: any = await index('src/a.ts');
    assert.strictEqual(relative.total, 2);
    assert.deepStrictEqual(relative.items.map((item: any) => item.severity), ['error', 'hint']);
    assert.strictEqual(((await index('C:/ws/src/a.ts')) as any).total, 2);
    const empty: any = await index('src/none.ts');
    assert.deepStrictEqual({ total: empty.total, items: empty.items }, { total: 0, items: [] });
    assert.ok(empty.note.includes('not none exist'));
    assert.strictEqual(await index(3), undefined);
  });

  test('member flags', () => {
    const readOnly = node.aiVision.members.filter((member: any) => member.readOnly).map((member) => member.name);
    assert.deepStrictEqual(readOnly, ['query']);
    assert.ok(String(node.aiVision.help).includes('0-based'));
    assert.throws(() => node.query({ nope: 1 }), /Unknown option/);
  });
});
