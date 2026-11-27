import * as assert from 'assert';
import { classifyTarget, findResource, matchesResource, toWorkspacePath } from '../../agent/targetInput';

suite('targetInput', () => {
  test('classifyTarget: a drive path is a path, schemes are URIs, backslashes become slashes', () => {
    assert.deepStrictEqual(classifyTarget('C:\\x\\y.txt'), { kind: 'path', value: 'C:/x/y.txt' });
    assert.deepStrictEqual(classifyTarget('file:///c%3A/x'), { kind: 'uri', value: 'file:///c%3A/x' });
    assert.deepStrictEqual(classifyTarget('untitled:Untitled-1'), { kind: 'uri', value: 'untitled:Untitled-1' });
    assert.deepStrictEqual(classifyTarget('src\\a.ts'), { kind: 'path', value: 'src/a.ts' });
    assert.deepStrictEqual(classifyTarget('a.ts'), { kind: 'path', value: 'a.ts' });
  });

  test('toWorkspacePath converts an absolute path inside a folder, otherwise leaves it', () => {
    const one = [{ name: 'ws', fsPath: 'C:\\work\\ws' }];
    assert.strictEqual(toWorkspacePath('C:/work/ws/src/a.ts', one, 'win32'), 'src/a.ts');
    assert.strictEqual(toWorkspacePath('c:/WORK/ws/src/a.ts', one, 'win32'), 'src/a.ts');
    assert.strictEqual(toWorkspacePath('C:/work/other/a.ts', one, 'win32'), 'C:/work/other/a.ts');
    assert.strictEqual(toWorkspacePath('src/a.ts', one, 'win32'), 'src/a.ts');
    const two = [...one, { name: 'docs', fsPath: 'C:\\work\\docs' }];
    assert.strictEqual(toWorkspacePath('C:/work/docs/x.md', two, 'win32'), 'docs/x.md');
    assert.strictEqual(toWorkspacePath('/home/u/ws/a.ts', [{ name: 'ws', fsPath: '/home/u/ws' }], 'linux'), 'a.ts');
    assert.strictEqual(toWorkspacePath('/home/u/ws', [{ name: 'ws', fsPath: '/home/u/ws' }], 'linux'), '/home/u/ws');
  });

  test('matchesResource: uri string, fs path with either separator, workspace path', () => {
    const resource = { uri: 'file:///c%3A/work/ws/src/a.ts', fsPath: 'C:\\work\\ws\\src\\a.ts', path: 'src/a.ts' };
    assert.ok(matchesResource('file:///c%3A/work/ws/src/a.ts', resource, 'win32'));
    assert.ok(matchesResource('C:\\work\\ws\\src\\a.ts', resource, 'win32'));
    assert.ok(matchesResource('c:/work/ws/src/a.ts', resource, 'win32'));
    assert.ok(matchesResource('src/a.ts', resource, 'win32'));
    assert.ok(matchesResource('./src/a.ts', resource, 'win32'));
    assert.ok(!matchesResource('src/b.ts', resource, 'win32'));
    assert.ok(!matchesResource('SRC/a.ts', resource, 'linux'));
    assert.strictEqual(findResource('src/a.ts', [{ uri: 'x' }, resource], 'win32'), resource);
  });
});
