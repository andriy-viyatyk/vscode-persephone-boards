/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// Real `languages.getDiagnostics` through the real port: a test DiagnosticCollection (global state, disposed in teardown).
import * as assert from 'assert';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createDiagnosticsNode } from '../../agent/nodes/diagnosticsNode';
import { createVsCodeDiagnosticsPort } from '../../agent/vscode/diagnosticsPort';

const node = () => createDiagnosticsNode({ port: createVsCodeDiagnosticsPort() });
const range = (line: number) => new vscode.Range(line, 1, line, 4);

suite('diagnostics node (extension host)', () => {
  let collection: vscode.DiagnosticCollection;
  const file = path.join(os.tmpdir(), 'persephone-diag-test', 'sample.ts');
  const other = path.join(os.tmpdir(), 'persephone-diag-test', 'other.ts');
  // VS Code normalises the drive letter of a file path, so compare against the Uri's own fsPath.
  const shown = (fsPath: string) => vscode.Uri.file(fsPath).fsPath;

  setup(() => {
    collection = vscode.languages.createDiagnosticCollection('persephone-test');
    const error = new vscode.Diagnostic(range(3), 'Type "x" is not assignable', vscode.DiagnosticSeverity.Error);
    error.source = 'testsource';
    error.code = { value: 'TS2322', target: vscode.Uri.parse('https://example.com/TS2322') };
    error.relatedInformation = [new vscode.DiagnosticRelatedInformation(new vscode.Location(vscode.Uri.file(other), range(0)), 'declared here')];
    const warning = new vscode.Diagnostic(range(1), 'Unused variable', vscode.DiagnosticSeverity.Warning);
    warning.code = 6133;
    warning.tags = [vscode.DiagnosticTag.Unnecessary];
    const info = new vscode.Diagnostic(range(5), 'Consider renaming', vscode.DiagnosticSeverity.Information);
    const hint = new vscode.Diagnostic(range(7), 'Could be const', vscode.DiagnosticSeverity.Hint);
    collection.set(vscode.Uri.file(file), [error, warning, info, hint]);
  });

  teardown(() => {
    collection.dispose();
  });

  test('summary counts the four severities', () => {
    const summary: any = node().summary;
    assert.ok(summary.errors >= 1 && summary.warnings >= 1 && summary.information >= 1 && summary.hints >= 1, JSON.stringify(summary));
    assert.ok(summary.topFiles.some((item: any) => item.file === shown(file)), JSON.stringify(summary.topFiles));
  });

  test('query: default error+warning, filters, shapes', () => {
    const result: any = node().query({ file: 'persephone-diag-test' });
    assert.strictEqual(result.total, 2);
    assert.strictEqual(result.omittedBySeverity, 2);
    const problems = result.items[0].problems;
    assert.deepStrictEqual(problems.map((item: any) => item.severity), ['error', 'warning']);
    assert.deepStrictEqual(problems[0].range, [3, 1, 3, 4]);
    assert.strictEqual(problems[0].code, 'TS2322');
    assert.strictEqual(problems[0].source, 'testsource');
    assert.strictEqual(problems[0].related[0].message, 'declared here');
    assert.strictEqual(problems[0].related[0].file, shown(other));
    assert.deepStrictEqual(problems[1].tags, ['unnecessary']);
    assert.strictEqual(problems[1].code, 6133);
    assert.strictEqual(((node().query({ file: 'sample.ts', severity: 'all' }) as any).total), 4);
    assert.strictEqual(((node().query({ file: 'sample.ts', severity: 'hint' }) as any).total), 1);
    assert.strictEqual(((node().query({ file: 'sample.ts', source: 'testsource', severity: 'all' }) as any).total), 1);
    assert.strictEqual(((node().query({ file: 'sample.ts', code: 6133 }) as any).total), 1);
    assert.strictEqual(((node().query({ file: 'sample.ts', text: 'UNUSED', severity: 'all' }) as any).total), 1);
    assert.strictEqual(((node().query({ file: 'sample.ts', severity: 'all', limit: 2 }) as any).shown), 2);
  });

  test('index by absolute path and by uri string; a file without problems is an empty list', async () => {
    const index = node().aiVision.index!;
    const byPath: any = await index(file);
    assert.strictEqual(byPath.total, 4);
    assert.deepStrictEqual(byPath.items.map((item: any) => item.severity), ['error', 'warning', 'information', 'hint']);
    const byUri: any = await index(vscode.Uri.file(file).toString());
    assert.strictEqual(byUri.total, 4);
    const empty: any = await index(path.join(os.tmpdir(), 'persephone-diag-test', 'clean.ts'));
    assert.strictEqual(empty.total, 0);
    assert.deepStrictEqual(empty.items, []);
  });

  test('clearing the collection removes the problems', () => {
    collection.clear();
    const result: any = node().query({ file: 'persephone-diag-test', severity: 'all' });
    assert.strictEqual(result.total, 0);
  });
});
