import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import type { FsRoot } from '../../fs/boardPaths';
import { PathGuard, type PathProbe } from '../../fs/pathGuard';
import { resolveRunPaths, type PathStat } from '../../execute/executePaths';
import { parseRunRequest, type RunRequest } from '../../execute/executeRequest';

/** A POSIX file system in memory: directories, files and links (path -> target). */
class FakeFs implements PathProbe {
  constructor(
    readonly dirs: string[],
    readonly files: string[],
    private readonly links: Record<string, string> = {},
  ) {}
  private all(): Set<string> {
    const set = new Set<string>(['/']);
    for (const entry of [...this.dirs, ...this.files]) {
      const parts = entry.split('/').filter(Boolean);
      for (let i = 1; i <= parts.length; i++) {
        set.add(`/${parts.slice(0, i).join('/')}`);
      }
    }
    return set;
  }
  private resolve(path: string): string {
    let current = '';
    for (const part of path.split('/').filter(Boolean)) {
      current = `${current}/${part}`;
      if (this.links[current] !== undefined) {
        current = this.resolve(this.links[current]);
      }
    }
    current ||= '/';
    if (!this.all().has(current)) {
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
    if (!this.all().has(path)) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return { isSymbolicLink: () => false };
  }
  async stat(path: string): Promise<PathStat> {
    const real = this.resolve(path);
    const isFile = this.files.includes(real);
    return { isFile: () => isFile, isDirectory: () => !isFile };
  }
}

const root = (name: string, fsPath: string): FsRoot => ({ name, uri: { scheme: 'file', authority: '', path: fsPath }, fsPath });
const board = root('board', '/boards/b');

function setup(fakeFs: FakeFs, workspace: FsRoot[]) {
  const roots = { boardRoot: () => board, workspaceRoots: () => workspace };
  const guard = new PathGuard(fakeFs, roots, 'linux');
  return (params: Record<string, unknown>) => {
    const request: RunRequest = parseRunRequest({ id: 'r1', kind: 'program', command: 'git', ...params }, { platform: 'linux' });
    return resolveRunPaths(request, { guard, roots, platform: 'linux', stat: (path) => fakeFs.stat(path) });
  };
}

async function rejects(promise: Promise<unknown>, code: string, pattern?: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof BridgeFailure && error.code === code && (!pattern || pattern.test(error.message)), `expected ${code}`);
}

suite('execute paths', () => {
  const single = new FakeFs(['/ws/sub', '/boards/b/scripts', '/outside'], ['/ws/run.sh', '/ws/tool', '/boards/b/scripts/x.js', '/boards/b/scripts/b.sh', '/ws/sub/file.txt', '/outside/x.js'], {
    '/ws/escape': '/outside',
    '/ws/dangling': '/nowhere',
    '/ws/inside': '/ws/sub',
  });

  test('default cwd: board, single root; none and multi-root are errors', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    assert.strictEqual((await resolve({ root: 'board' })).cwd, '/boards/b');
    const inWorkspace = await resolve({});
    assert.strictEqual(inWorkspace.cwd, '/ws');
    assert.strictEqual(inWorkspace.cwdBoardPath, '');
    await rejects(setup(single, [])({}), 'not-found', /no workspace folder is open: use root: "board"/);
    assert.strictEqual((await setup(single, [])({ root: 'board' })).cwd, '/boards/b');
    await rejects(setup(single, [root('a', '/ws'), root('b', '/boards/b')])({}), 'invalid-params', /a, b/);
  });

  test('cwd below the root; multi-root needs the folder prefix', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    assert.strictEqual((await resolve({ cwd: 'sub' })).cwd, '/ws/sub');
    assert.strictEqual((await resolve({ cwd: 'inside' })).cwd, '/ws/sub');
    const multi = setup(single, [root('app', '/ws'), root('lib', '/boards/b')]);
    await rejects(multi({ cwd: 'sub' }), 'invalid-params', /folder name/);
    await rejects(multi({ cwd: '.' }), 'invalid-params');
    assert.strictEqual((await multi({ cwd: 'app/sub' })).cwd, '/ws/sub');
  });

  test('absolute cwd and script are refused; .. cannot escape; links out are refused', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    await rejects(resolve({ cwd: '/ws/sub' }), 'permission-denied');
    await rejects(resolve({ cwd: '/' }), 'permission-denied');
    await rejects(resolve({ cwd: '..' }), 'permission-denied');
    await rejects(resolve({ cwd: 'sub/../..' }), 'permission-denied');
    await rejects(resolve({ cwd: 'escape' }), 'permission-denied', /outside/);
    await rejects(resolve({ cwd: 'dangling' }), 'permission-denied');
    await rejects(resolve({ kind: 'node', command: undefined, script: '/outside/x.js' }), 'permission-denied');
    await rejects(resolve({ kind: 'node', command: undefined, script: '../outside/x.js' }), 'permission-denied');
    await rejects(resolve({ kind: 'node', command: undefined, script: 'escape/x.js' }), 'permission-denied');
    await rejects(resolve({ root: 'board', cwd: '../../ws' }), 'permission-denied');
  });

  test('cwd must be a folder that exists', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    await rejects(resolve({ cwd: 'sub/file.txt' }), 'wrong-type');
    await rejects(resolve({ cwd: 'nope' }), 'not-found');
  });

  test('a node script must be an existing file under root', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    const node = { kind: 'node', command: undefined };
    assert.strictEqual((await resolve({ ...node, script: 'scripts/x.js', root: 'board', cwd: '.' })).script, '/boards/b/scripts/x.js');
    assert.strictEqual((await resolve({ ...node, script: 'scripts/x.js', root: 'board' })).cwd, '/boards/b');
    await rejects(resolve({ ...node, script: 'scripts', root: 'board' }), 'wrong-type');
    await rejects(resolve({ ...node, script: 'scripts/none.js', root: 'board' }), 'not-found');
  });

  test('commands: bare and absolute untouched, relative resolved under root and must be a file', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    const bare = await resolve({ command: 'git' });
    assert.strictEqual(bare.program, 'git');
    assert.strictEqual(bare.bare, true);
    const absolute = await resolve({ command: '/usr/bin/git' });
    assert.strictEqual(absolute.program, '/usr/bin/git');
    assert.strictEqual(absolute.bare, false);
    assert.strictEqual((await resolve({ command: './tool' })).program, '/ws/tool');
    assert.strictEqual((await resolve({ command: 'scripts/b.sh', root: 'board' })).program, '/boards/b/scripts/b.sh');
    await rejects(resolve({ command: 'sub/missing' }), 'not-found');
    await rejects(resolve({ command: 'inside/' }), 'wrong-type');
    await rejects(resolve({ command: '../x' }), 'permission-denied');
  });

  test('win32: an absolute command is spelled with backslashes (cmd.exe misreads argv[0] with slashes)', async () => {
    const roots = { boardRoot: () => board, workspaceRoots: () => [root('ws', '/ws')] };
    const guard = new PathGuard(single, roots, 'linux');
    const request = parseRunRequest({ id: 'r1', kind: 'program', command: 'C:/Windows/System32/cmd.exe', root: 'board' }, { platform: 'win32' });
    const paths = await resolveRunPaths(request, { guard, roots, platform: 'win32', stat: (path) => single.stat(path) });
    assert.strictEqual(paths.program, 'C:\\Windows\\System32\\cmd.exe');
    const unc = parseRunRequest({ id: 'r1', kind: 'program', command: '//server/share/x.exe', root: 'board' }, { platform: 'win32' });
    assert.strictEqual((await resolveRunPaths(unc, { guard, roots, platform: 'win32', stat: (path) => single.stat(path) })).program, '\\\\server\\share\\x.exe');
  });

  test('a shell line goes through as written; only the cwd is checked', async () => {
    const resolve = setup(single, [root('ws', '/ws')]);
    const result = await resolve({ command: 'echo a && ls ../..', shell: true });
    assert.strictEqual(result.program, 'echo a && ls ../..');
    assert.strictEqual(result.cwd, '/ws');
    await rejects(resolve({ command: 'echo', shell: true, cwd: 'escape' }), 'permission-denied');
  });
});
