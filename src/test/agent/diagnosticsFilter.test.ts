import * as assert from 'assert';
import { filterDiagnostics, matchFile, parseQuery, summarizeDiagnostics, type FileProblems, type ProblemRecord } from '../../agent/diagnosticsFilter';

const problem = (severity: ProblemRecord['severity'], message: string, line = 0, extra: Partial<ProblemRecord> = {}): ProblemRecord => ({
  severity,
  message,
  range: [line, 0, line, 1],
  ...extra,
});

const FILES: FileProblems[] = [
  { file: 'src/b.ts', problems: [problem('warning', 'unused b', 5, { source: 'eslint', code: 'no-unused' }), problem('error', 'Type mismatch', 9, { source: 'typescript', code: 2322 })] },
  { file: 'src/a.ts', problems: [problem('error', 'Cannot find x', 3, { source: 'typescript', code: 2304 }), problem('error', 'Another', 1, { source: 'typescript' }), problem('hint', 'unused import', 0), problem('information', 'fyi', 2)] },
  { file: 'docs/readme.md', problems: [problem('warning', 'spelling', 4, { source: 'cspell' })] },
  { file: 'empty.ts', problems: [] },
];

suite('diagnosticsFilter', () => {
  test('default severity is error + warning, with omittedBySeverity; files by error count then path; problems by severity then line', () => {
    const result = filterDiagnostics(FILES, parseQuery(undefined));
    assert.deepStrictEqual(result.items.map((item) => item.file), ['src/a.ts', 'src/b.ts', 'docs/readme.md']);
    assert.deepStrictEqual(result.items[0].problems.map((item) => item.range[0]), [1, 3]);
    assert.deepStrictEqual(result.items[1].problems.map((item) => item.severity), ['error', 'warning']);
    assert.strictEqual(result.total, 5);
    assert.strictEqual(result.shown, 5);
    assert.strictEqual(result.omittedBySeverity, 2);
  });

  test('severity all, single, array; nothing omitted for all', () => {
    const all = filterDiagnostics(FILES, parseQuery({ severity: 'all' }));
    assert.strictEqual(all.total, 7);
    assert.strictEqual(all.omittedBySeverity, undefined);
    assert.strictEqual(filterDiagnostics(FILES, parseQuery({ severity: 'hint' })).total, 1);
    assert.strictEqual(filterDiagnostics(FILES, parseQuery({ severity: ['hint', 'information'] })).total, 2);
    assert.throws(() => parseQuery({ severity: 'fatal' }), /severity/);
    assert.throws(() => parseQuery({ severity: [] }), /empty/);
  });

  test('file substring and glob, source, code, text', () => {
    const files = (options: object) => filterDiagnostics(FILES, parseQuery({ severity: 'all', ...options })).items.map((item) => item.file);
    assert.deepStrictEqual(files({ file: 'readme' }), ['docs/readme.md']);
    assert.deepStrictEqual(files({ file: 'src/**/*.ts' }), ['src/a.ts', 'src/b.ts']);
    assert.deepStrictEqual(files({ file: '*.ts' }), []);
    assert.deepStrictEqual(files({ file: '**/*.MD' }), ['docs/readme.md']);
    assert.deepStrictEqual(files({ source: 'ESLINT' }), ['src/b.ts']);
    assert.deepStrictEqual(files({ code: 2304 }), ['src/a.ts']);
    assert.deepStrictEqual(files({ code: 'no-unused' }), ['src/b.ts']);
    assert.deepStrictEqual(files({ text: 'TYPE MISMATCH' }), ['src/b.ts']);
    assert.ok(matchFile('a/b/c.ts', '**/c.ts') && matchFile('c.ts', '**/c.ts') && !matchFile('a/b/c.ts', '*/c.ts') && matchFile('a/c.ts', '?/c.ts'));
  });

  test('limit: default 50, clamp 200, caps problems across files, unknown option errors', () => {
    const many: FileProblems[] = [{ file: 'big.ts', problems: Array.from({ length: 300 }, (_, i) => problem('error', `e${i}`, i)) }];
    assert.strictEqual(filterDiagnostics(many, parseQuery(undefined)).shown, 50);
    assert.strictEqual(filterDiagnostics(many, parseQuery({ limit: 1000 })).shown, 200);
    const limited = filterDiagnostics(FILES, parseQuery({ limit: 2 }));
    assert.strictEqual(limited.shown, 2);
    assert.strictEqual(limited.total, 5);
    assert.throws(() => parseQuery({ limit: 0 }), /limit/);
    assert.throws(() => parseQuery({ sever: 'error' }), /Unknown option "sever".*severity/);
    assert.throws(() => parseQuery('x'), /object/);
  });

  test('long messages are cut', () => {
    const result = filterDiagnostics([{ file: 'x.ts', problems: [problem('error', 'm'.repeat(900))] }], parseQuery(undefined));
    assert.ok(result.items[0].problems[0].message.length <= 400);
  });

  test('summary counts and top files', () => {
    const summary = summarizeDiagnostics(FILES);
    assert.deepStrictEqual(
      { e: summary.errors, w: summary.warnings, i: summary.information, h: summary.hints, files: summary.files, withErrors: summary.filesWithErrors },
      { e: 3, w: 2, i: 1, h: 1, files: 3, withErrors: 2 },
    );
    assert.deepStrictEqual(summary.topFiles.map((item) => item.file), ['src/a.ts', 'src/b.ts', 'docs/readme.md']);
    assert.strictEqual(summarizeDiagnostics(FILES, 1).topFiles.length, 1);
    assert.strictEqual(summarizeDiagnostics([]).files, 0);
  });
});
