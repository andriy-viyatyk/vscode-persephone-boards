import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import type { FsRoot } from '../../fs/boardPaths';
import { PathGuard, type PathProbe } from '../../fs/pathGuard';

/** A POSIX file system in memory: `existing` entries (ancestors are added) and `links` (path -> target). */
class FakeProbe implements PathProbe {
  private readonly existing = new Set<string>(['/']);
  constructor(
    entries: string[],
    private readonly links: Record<string, string> = {},
  ) {
    for (const entry of entries) {
      this.add(entry);
    }
  }
  private add(path: string): void {
    const parts = path.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      this.existing.add(`/${parts.slice(0, i).join('/')}`);
    }
  }
  private resolve(path: string, depth = 0): string {
    if (depth > 10) {
      throw Object.assign(new Error('ELOOP'), { code: 'ELOOP' });
    }
    let current = '';
    for (const part of path.split('/').filter(Boolean)) {
      current = `${current}/${part}`;
      const target = this.links[current];
      if (target !== undefined) {
        current = this.resolve(target, depth + 1);
      }
    }
    current ||= '/';
    if (!this.existing.has(current)) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return current;
  }
  async realpath(path: string): Promise<string> {
    return this.resolve(path);
  }
  async lstat(path: string): Promise<{ isSymbolicLink(): boolean }> {
    if (this.links[path] !== undefined) {
      return { isSymbolicLink: () => true };
    }
    if (!this.existing.has(path)) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return { isSymbolicLink: () => false };
  }
}

const root = (name: string, fsPath: string | undefined): FsRoot => ({
  name,
  uri: { scheme: fsPath === undefined ? 'vscode-vfs' : 'file', authority: '', path: fsPath ?? `/${name}` },
  fsPath,
});

function guard(probe: PathProbe, roots: { board?: FsRoot; workspace?: FsRoot[] } = {}): PathGuard {
  return new PathGuard(
    probe,
    { boardRoot: () => roots.board ?? root('board', '/boards/b'), workspaceRoots: () => roots.workspace ?? [root('ws', '/ws')] },
    'linux',
  );
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof BridgeFailure, String(error));
    return error.code;
  }
  return 'ok';
}

const read = { scope: 'workspace' as const, mode: 'read' as const };
const write = { scope: 'workspace' as const, mode: 'write' as const };

suite('PathGuard', () => {
  test('a plain path resolves to its real path and spells the board path', async () => {
    const resolved = await guard(new FakeProbe(['/ws/doc/a.md'])).resolve('doc/./a.md', read);
    assert.strictEqual(resolved.fsPath, '/ws/doc/a.md');
    assert.strictEqual(resolved.boardPath, 'doc/a.md');
  });

  test('a link out of scope is refused, a link inside the scope is allowed', async () => {
    const probe = new FakeProbe(['/ws/real/a.md', '/outside/secret.txt'], { '/ws/out': '/outside', '/ws/in': '/ws/real' });
    const g = guard(probe);
    assert.strictEqual(await code(g.resolve('out/secret.txt', read)), 'permission-denied');
    assert.strictEqual(await code(g.resolve('out', read)), 'permission-denied');
    assert.strictEqual((await g.resolve('in/a.md', read)).fsPath, '/ws/real/a.md');
  });

  test('the board scope also refuses a link inside the board folder that points out', async () => {
    const probe = new FakeProbe(['/boards/b/data/x.json', '/elsewhere/y.json'], { '/boards/b/leak': '/elsewhere' });
    const g = guard(probe);
    const scope = { scope: 'board' as const, mode: 'read' as const };
    assert.strictEqual((await g.resolve('data/x.json', scope)).fsPath, '/boards/b/data/x.json');
    assert.strictEqual(await code(g.resolve('leak/y.json', scope)), 'permission-denied');
    // the workspace is not reachable from scope board
    assert.strictEqual(await code(g.resolve('/ws/x', scope)), 'permission-denied');
  });

  test('a dangling link is refused for read and write', async () => {
    const probe = new FakeProbe(['/ws/a'], { '/ws/dangling': '/nowhere/file.txt' });
    const g = guard(probe);
    assert.strictEqual(await code(g.resolve('dangling', read)), 'permission-denied');
    assert.strictEqual(await code(g.resolve('dangling', write)), 'permission-denied');
  });

  test('a missing tail is appended to the real ancestor', async () => {
    const probe = new FakeProbe(['/ws/real'], { '/ws/in': '/ws/real' });
    const resolved = await guard(probe).resolve('in/new/deeper/file.txt', write);
    assert.strictEqual(resolved.fsPath, '/ws/real/new/deeper/file.txt');
    assert.strictEqual(resolved.boardPath, 'in/new/deeper/file.txt');
  });

  test('a missing tail below an out-of-scope link is still refused', async () => {
    const probe = new FakeProbe(['/outside'], { '/ws/out': '/outside' });
    assert.strictEqual(await code(guard(probe).resolve('out/new.txt', write)), 'permission-denied');
  });

  test('scope full skips containment and accepts absolute paths', async () => {
    const probe = new FakeProbe(['/outside/secret.txt'], { '/ws/out': '/outside' });
    const g = guard(probe);
    assert.strictEqual((await g.resolve('/outside/secret.txt', { scope: 'full', mode: 'read' })).fsPath, '/outside/secret.txt');
    assert.strictEqual(await code(g.resolve('/outside/secret.txt', read)), 'permission-denied');
  });

  test('workspace scope accepts a link from one workspace folder into another', async () => {
    const probe = new FakeProbe(['/a/x.txt', '/b/y.txt'], { '/a/to-b': '/b' });
    const g = guard(probe, { workspace: [root('a', '/a'), root('b', '/b')] });
    assert.strictEqual((await g.resolve('a/to-b/y.txt', read)).fsPath, '/b/y.txt');
  });

  test('a non-file: root is refused, also inside a mixed multi-root', async () => {
    const probe = new FakeProbe(['/a/x.txt']);
    const g = guard(probe, { workspace: [root('a', '/a'), root('virtual', undefined)] });
    assert.strictEqual((await g.resolve('a/x.txt', read)).fsPath, '/a/x.txt');
    assert.strictEqual(await code(g.resolve('virtual/x.txt', read)), 'permission-denied');
    const boardVirtual = guard(probe, { board: root('board', undefined) });
    assert.strictEqual(await code(boardVirtual.resolve('x', { scope: 'board', mode: 'read' })), 'permission-denied');
  });

  test('protected write paths: lexical, and on the resolved path (link docs -> .git/hooks)', async () => {
    const probe = new FakeProbe(['/ws/.git/hooks', '/ws/ok'], { '/ws/docs': '/ws/.git/hooks' });
    const g = guard(probe);
    assert.strictEqual(await code(g.resolve('.git/config', write)), 'permission-denied');
    assert.strictEqual(await code(g.resolve('a/.git/x', write)), 'permission-denied');
    // only `.git` is protected now (decision 6)
    assert.strictEqual(await code(g.resolve('a/.vscode/x', write)), 'ok');
    assert.strictEqual(await code(g.resolve('board-manifest.json', write)), 'ok');
    assert.strictEqual(await code(g.resolve('docs/pre-commit', write)), 'permission-denied');
    assert.strictEqual(await code(g.resolve('docs/pre-commit', read)), 'ok');
    assert.strictEqual(await code(g.resolve('ok/file.txt', write)), 'ok');
  });

  test('contains: scope membership for real paths (the find post-filter)', async () => {
    const g = guard(new FakeProbe(['/ws/a', '/boards/b/x']));
    assert.ok(await g.contains('workspace', '/ws/a'));
    assert.ok(!(await g.contains('workspace', '/boards/b/x')));
    assert.ok(await g.contains('board', '/boards/b/x'));
    assert.ok(await g.contains('full', '/anywhere'));
  });

  test('an inaccessible anchor root is an io-error', async () => {
    const g = guard(new FakeProbe([]), { workspace: [root('gone', '/gone')] });
    assert.strictEqual(await code(g.resolve('x', read)), 'io-error');
  });
});
