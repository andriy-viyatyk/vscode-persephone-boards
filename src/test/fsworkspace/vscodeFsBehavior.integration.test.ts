// VS Code behaviour the fs bridge relies on (US-013 spike A, kept as assertions). Runs in a window with one workspace folder.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

suite('VS Code behaviour the fs bridge builds on', () => {
  let outside: string;

  suiteSetup(() => {
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-spike-')));
    fs.mkdirSync(path.join(outside, 'sub'));
    fs.writeFileSync(path.join(outside, 'a.md'), 'a');
    fs.writeFileSync(path.join(outside, 'b.txt'), 'b');
    fs.writeFileSync(path.join(outside, 'sub', 'c.md'), 'c');
  });

  suiteTeardown(() => fs.rmSync(outside, { recursive: true, force: true }));

  const names = (uris: vscode.Uri[]) => uris.map((uri) => path.relative(outside, uri.fsPath).split(path.sep).join('/')).sort();

  test('a workspace folder is open', () => {
    assert.strictEqual(vscode.workspace.workspaceFolders?.length, 1);
  });

  test('findFiles with a RelativePattern base outside every workspace folder works and honours exclude', async () => {
    const base = vscode.Uri.file(outside);
    assert.deepStrictEqual(names(await vscode.workspace.findFiles(new vscode.RelativePattern(base, '**/*.md'))), ['a.md', 'sub/c.md']);
    assert.deepStrictEqual(
      names(await vscode.workspace.findFiles(new vscode.RelativePattern(base, '**/*.md'), new vscode.RelativePattern(base, 'sub/**'))),
      ['a.md'],
    );
    assert.deepStrictEqual(names(await vscode.workspace.findFiles(new vscode.RelativePattern(base, '**/*.md'), null)), ['a.md', 'sub/c.md']);
  });

  test('asRelativePath and getWorkspaceFolder are case-aware (Windows)', function () {
    if (process.platform !== 'win32') {
      this.skip();
    }
    const folder = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const upper = vscode.Uri.file(path.join(folder.toUpperCase(), 'readme.md'));
    assert.strictEqual(vscode.workspace.getWorkspaceFolder(upper)?.name, 'ws-open');
    assert.strictEqual(vscode.workspace.asRelativePath(upper, false), 'readme.md');
  });

  test('SymbolicLink bit in stat and readDirectory', async function () {
    fs.symlinkSync(path.join(outside, 'sub'), path.join(outside, 'dirlink'), 'junction');
    const stat = await vscode.workspace.fs.stat(vscode.Uri.file(path.join(outside, 'dirlink')));
    const entries = await vscode.workspace.fs.readDirectory(vscode.Uri.file(outside));
    assert.strictEqual(stat.type & vscode.FileType.Directory, vscode.FileType.Directory);
    assert.strictEqual(stat.type & vscode.FileType.SymbolicLink, vscode.FileType.SymbolicLink);
    assert.strictEqual(entries.find(([name]) => name === 'dirlink')?.[1], stat.type);
    try {
      fs.symlinkSync(path.join(outside, 'a.md'), path.join(outside, 'filelink.md'), 'file');
    } catch {
      this.skip(); // creating a file symlink needs Developer Mode or elevation on Windows
    }
    const fileStat = await vscode.workspace.fs.stat(vscode.Uri.file(path.join(outside, 'filelink.md')));
    const all = await vscode.workspace.fs.readDirectory(vscode.Uri.file(outside));
    assert.strictEqual(fileStat.type & vscode.FileType.SymbolicLink, vscode.FileType.SymbolicLink);
    assert.strictEqual(all.find(([name]) => name === 'filelink.md')?.[1], fileStat.type);
  });
});
