/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { FindRequest, WorkspaceData, WorkspacePort } from '../../agent/nodes/workspaceNode';
import { buildDefaultExclude, createWorkspaceNode } from '../../agent/nodes/workspaceNode';

const FOLDER = { index: 0, name: 'ws', path: 'C:\\ws', uri: 'file:///c%3A/ws' };

function fakePort(data: Partial<WorkspaceData>, files: string[] = [], filesExclude: string[] = ['**/.DS_Store']) {
  const requests: FindRequest[] = [];
  const port: WorkspacePort = {
    info: () => ({ folders: [FOLDER], trusted: true, ...data }),
    filesExclude: () => filesExclude,
    find: async (request) => {
      requests.push(request);
      return files.slice(0, request.maxResults);
    },
  };
  return { port, requests };
}

suite('workspaceNode', () => {
  test('info for none, folder, multi-root, workspace file and untitled workspace', () => {
    const kind = (data: Partial<WorkspaceData>) => (createWorkspaceNode({ port: fakePort(data).port }).info as any).kind;
    assert.strictEqual(kind({ folders: [] }), 'none');
    assert.strictEqual(kind({}), 'folder');
    assert.strictEqual(kind({ folders: [FOLDER, { ...FOLDER, index: 1, name: 'b' }] }), 'folder');
    assert.strictEqual(kind({ workspaceFile: { value: 'C:\\w.code-workspace', untitled: false } }), 'workspace');
    assert.strictEqual(kind({ workspaceFile: { value: 'untitled:1', untitled: true } }), 'untitledWorkspace');
    const info: any = createWorkspaceNode({ port: fakePort({ name: 'ws', remote: 'ssh-remote', trusted: false }).port }).info;
    assert.deepStrictEqual(info, { kind: 'folder', name: 'ws', folders: [FOLDER], trusted: false, remote: 'ssh-remote' });
    const summary: any = createWorkspaceNode({ port: fakePort({}).port }).aiVision.summarize!();
    assert.deepStrictEqual(summary, { kind: 'folder', folders: 1, trusted: true });
  });

  test('buildDefaultExclude joins files.exclude with node_modules and .git', () => {
    assert.strictEqual(buildDefaultExclude(['**/.DS_Store']), '{**/.DS_Store,**/node_modules/**,**/.git/**}');
    assert.strictEqual(buildDefaultExclude([]), '{**/node_modules/**,**/.git/**}');
    assert.strictEqual(buildDefaultExclude(['**/.git/**']), '{**/.git/**,**/node_modules/**}');
  });

  test('find: default exclude, string exclude replaces it, null removes it, sorted ordinal output', async () => {
    const { port, requests } = fakePort({}, ['b.md', 'B.md', 'a/z.md', 'a.md']);
    const node = createWorkspaceNode({ port });
    const out: any = await node.find('**/*.md');
    assert.deepStrictEqual(out.items, ['B.md', 'a.md', 'a/z.md', 'b.md']);
    assert.strictEqual(out.truncated, false);
    assert.strictEqual(out.total, 4);
    assert.strictEqual(requests[0].exclude, '{**/.DS_Store,**/node_modules/**,**/.git/**}');
    await node.find('**/*.md', { exclude: 'sub/**' });
    assert.strictEqual(requests[1].exclude, 'sub/**');
    await node.find('**/*.md', { exclude: null });
    assert.strictEqual(requests[2].exclude, null);
  });

  test('find: limit clamp, truncated and note, the extra item is requested', async () => {
    const files = Array.from({ length: 10 }, (_, i) => `f${i}.md`);
    const { port, requests } = fakePort({}, files);
    const node = createWorkspaceNode({ port });
    const out: any = await node.find('*.md', { limit: 3 });
    assert.strictEqual(out.items.length, 3);
    assert.strictEqual(out.truncated, true);
    assert.ok(out.note.includes('Narrow'));
    assert.strictEqual(requests[0].maxResults, 4);
    await node.find('*.md', { limit: 100000 });
    assert.strictEqual(requests[1].maxResults, 501);
    await assert.rejects(async () => node.find('*.md', { limit: 0 }), /integer/);
  });

  test('find: folder option, unknown folder, empty workspace, pattern length, bad arguments', async () => {
    const { port, requests } = fakePort({ folders: [FOLDER, { ...FOLDER, index: 1, name: 'docs' }] }, ['a.md']);
    const node = createWorkspaceNode({ port });
    const out: any = await node.find('*.md', { folder: 'docs' });
    assert.strictEqual(out.folder, 'docs');
    assert.strictEqual(requests[0].folder, 'docs');
    await assert.rejects(async () => node.find('*.md', { folder: 'nope' }), /No workspace folder named "nope".*"ws", "docs"/);
    const empty: any = await createWorkspaceNode({ port: fakePort({ folders: [] }).port }).find('*');
    assert.deepStrictEqual(empty, { pattern: '*', items: [], total: 0, truncated: false, note: 'no workspace folder is open' });
    await assert.rejects(async () => node.find('x'.repeat(513)), /512/);
    await assert.rejects(async () => node.find(''), /glob/);
    await assert.rejects(async () => node.find('*', 'x'), /options/);
    await assert.rejects(async () => node.find('*', { exclude: 5 }), /exclude/);
  });

  test('find: a port timeout error propagates', async () => {
    const port: WorkspacePort = { ...fakePort({}).port, find: async () => Promise.reject(new Error('search timed out, narrow the glob')) };
    await assert.rejects(async () => createWorkspaceNode({ port }).find('**'), /timed out/);
  });

  test('find rejects unknown option keys', async () => {
    const node = createWorkspaceNode({ port: fakePort({}, ['a.md']).port });
    await assert.rejects(async () => node.find('*.md', { max: 5 }), /Unknown option "max".*Valid options: exclude, folder, limit/);
  });
});
