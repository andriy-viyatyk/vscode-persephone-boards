import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseWindowEntry, type WindowEntry } from '../../mcp/windowEntry';
import { cleanStaleEntries, entryFilePath, removeWindowEntry, writeWindowEntry } from '../../mcp/windowRegistry';

function tempDir(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-registry-')), 'windows');
}

const entry = (pid: number, extra: Partial<WindowEntry> = {}): WindowEntry => ({ port: 51234, token: 'abc', pid, workspaceFolders: ['/proj'], vscodeVersion: '1.106.3', ...extra });

suite('windowRegistry', () => {
  test('write creates the folder and the file; rewrite keeps port and token; remove deletes it', () => {
    const dir = tempDir();
    writeWindowEntry(dir, entry(process.pid));
    const file = entryFilePath(dir, process.pid);
    assert.deepStrictEqual(parseWindowEntry(JSON.parse(fs.readFileSync(file, 'utf8'))), entry(process.pid));
    writeWindowEntry(dir, { ...entry(process.pid), workspaceFolders: ['/a', '/b'] });
    const again = parseWindowEntry(JSON.parse(fs.readFileSync(file, 'utf8')));
    assert.deepStrictEqual(again?.workspaceFolders, ['/a', '/b']);
    assert.strictEqual(again?.port, 51234);
    assert.strictEqual(again?.token, 'abc');
    assert.deepStrictEqual(fs.readdirSync(dir), [`${process.pid}.json`], 'no temp file is left behind');
    removeWindowEntry(dir, process.pid);
    assert.ok(!fs.existsSync(file));
    removeWindowEntry(dir, process.pid); // idempotent
  });

  test('stale cleanup removes a dead pid and unreadable files and keeps a live one', () => {
    const dir = tempDir();
    writeWindowEntry(dir, entry(process.pid));
    writeWindowEntry(dir, entry(2_147_000_001));
    fs.writeFileSync(path.join(dir, '5.json'), 'not json');
    const removed = cleanStaleEntries(dir).sort();
    assert.deepStrictEqual(removed, ['2147000001.json', '5.json']);
    assert.deepStrictEqual(fs.readdirSync(dir), [`${process.pid}.json`]);
  });

  test('parseWindowEntry rejects missing or wrongly typed fields', () => {
    const good = { port: 1, token: 't', pid: 2, workspaceFolders: [] };
    assert.ok(parseWindowEntry(good));
    for (const bad of [
      null,
      [],
      { ...good, port: '1' },
      { ...good, port: 0 },
      { ...good, token: '' },
      { ...good, pid: 1.5 },
      { ...good, workspaceFolders: 'x' },
      { ...good, workspaceFolders: [1] },
      { ...good, vscodeVersion: 3 },
      { token: 't', pid: 2, workspaceFolders: [] },
    ]) {
      assert.strictEqual(parseWindowEntry(bad), undefined, JSON.stringify(bad));
    }
  });
});
