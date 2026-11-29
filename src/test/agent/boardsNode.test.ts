/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { AgentMember } from '../../agent/agentMember';
import { createBoardsNode, createUnavailableBoardsPort } from '../../agent/nodes/boardsNode';
import { createUnavailablePagesPort } from '../../agent/nodes/pagesNode';
import { boardRecord, FakeBoardsPort, FakePagesPort, pageRecord } from './fakeBoardPorts';
import { FakeTimers } from './fakeTimers';

function setup() {
  const port = new FakeBoardsPort();
  const pages = new FakePagesPort();
  const timers = new FakeTimers();
  port.records = [
    boardRecord('alpha', { description: 'Alpha tool', pageIds: ['p1'], issues: [{ level: 'warning', message: 'x' }] }),
    boardRecord('beta', { fileMasks: ['*.todo'], source: 'folders' }),
    boardRecord('gamma', { status: 'invalid', error: 'bad json', hasEntryHtml: false }),
    boardRecord('delta', { hasEntryHtml: false, source: 'user' }),
  ];
  pages.records = [pageRecord('p1', 'alpha')];
  const node = createBoardsNode({ port, pages, timers });
  const board = (reference: string): any => node.aiVision.index!(reference);
  return { port, pages, timers, node, board };
}

suite('boardsNode', () => {
  test('list rescans first and returns compact items with opensAs, status and page ids', async () => {
    const { port, node } = setup();
    const result: any = await node.list();
    assert.strictEqual(port.refreshed, 1);
    assert.strictEqual(result.total, 4);
    assert.strictEqual(result.shown, 4);
    assert.deepStrictEqual(result.items[0], { id: 'local/alpha', name: 'alpha', ref: 'alpha', source: 'workspace', status: 'ok', issues: 1, opensAs: ['tab', 'view'], pages: ['p1'] });
    assert.deepStrictEqual(result.items[1].opensAs, ['editor', 'tab', 'view']);
    assert.deepStrictEqual(result.items[1].fileMasks, ['*.todo']);
    assert.strictEqual(result.items[2].status, 'invalid');
    assert.strictEqual(result.items[2].error, 'bad json');
    assert.deepStrictEqual(result.items[2].opensAs, []);
    assert.strictEqual(result.items[3].status, 'noEntry');
    assert.strictEqual(result.items[3].source, 'user');
  });

  test('search: words, filters, the open word, limit and ordering', async () => {
    const { node, port } = setup();
    const names = async (query?: string, limit?: number) => ((await node.search(query, limit)) as any).items.map((item: any) => item.name);
    assert.deepStrictEqual(await names('alpha'), ['alpha']);
    assert.deepStrictEqual(await names('tool'), ['alpha']);
    assert.deepStrictEqual(await names('source:folders'), ['beta']);
    assert.deepStrictEqual(await names('source:user'), ['delta']);
    assert.deepStrictEqual(await names('status:invalid'), ['gamma']);
    assert.deepStrictEqual(await names('status:noentry'), ['delta']);
    assert.deepStrictEqual(await names('kind:editor'), ['beta']);
    assert.deepStrictEqual(await names('mask:todo'), ['beta']);
    assert.deepStrictEqual(await names('mask:.todo'), ['beta']);
    assert.deepStrictEqual(await names('open'), ['alpha']);
    assert.deepStrictEqual(await names(), ['alpha', 'beta', 'gamma', 'delta']);
    assert.deepStrictEqual(await names('', 2), ['alpha', 'beta']);
    port.records.reverse();
    assert.strictEqual((await names())[0], 'alpha', 'open boards come first');
    const none: any = await node.search('zzz');
    assert.strictEqual(none.total, 0);
    assert.ok(none.note.includes('boards.create'));
    await assert.rejects(async () => node.search(5 as any), /"query"/);
    await assert.rejects(async () => node.search('a', 0), /"limit" must be a positive integer/);
  });

  test('templates lists the three skeletons', () => {
    const { node } = setup();
    assert.deepStrictEqual((node.templates as any).items.map((item: any) => item.name), ['basic', 'editor', 'view']);
  });

  test('index resolves by id, folder name, display name and key; ambiguous and unknown give candidates', () => {
    const { port, board } = setup();
    port.records.push(boardRecord('alpha', { id: 'other/alpha', key: '/elsewhere/alpha', folder: '/elsewhere/alpha', source: 'user', name: 'alpha' }));
    assert.strictEqual(board('local/alpha').aiVision.summarize().id, 'local/alpha');
    assert.strictEqual(board('LOCAL/ALPHA').aiVision.summarize().id, 'local/alpha');
    assert.strictEqual(board('/elsewhere/alpha').aiVision.summarize().id, 'other/alpha');
    assert.strictEqual(board('beta').aiVision.summarize().id, 'local/beta');
    assert.throws(() => board('alpha'), /Board "alpha" is ambiguous\. Use one of the ids: "local\/alpha" \(workspace\), "other\/alpha" \(user\)\./);
    assert.throws(() => board('bet'), /Board "bet" not found\. Did you mean "beta"\? Run boards\.list\(\)\./);
    assert.throws(() => board('zzzz'), /Board "zzzz" not found\. Run boards\.list\(\)\./);
    port.records.push(boardRecord('same', { id: 'a/same', key: '/x/1', name: 'Shared' }), boardRecord('same2', { id: 'b/same2', key: '/x/2', name: 'Shared' }));
    assert.throws(() => board('shared'), /ambiguous/);
  });

  test('the board summary has permissions in words, notes by state, default editors and pages', () => {
    const { port, board, pages } = setup();
    port.records[1] = boardRecord('beta', {
      fileMasks: ['*.todo'],
      folderMasks: ['notes'],
      editorPriority: 5,
      editorName: 'Beta editor',
      settings: ['theme'],
      editorKind: 'content-host',
      editorSources: 'any',
      minBridgeVersion: '1.30.0',
      permissions: {
        state: 'ungranted',
        requested: ['Run programs and scripts on this computer.'],
        granted: [],
        requestedFlags: { fileSystem: false, execute: true, network: false, openExternal: false, appScripting: false },
        grantedFlags: { fileSystem: false, execute: false, network: false, openExternal: false, appScripting: false },
      },
      defaultEditorFor: [{ mask: '*.todo', target: 'workspace' }],
      slot: 'sidebar2',
      author: 'local',
      version: '0.1.0',
    });
    pages.records.push(pageRecord('p2', 'beta', { kind: 'view', slot: 'sidebar2', errorCount: 2 }));
    const summary = board('beta').aiVision.summarize();
    assert.deepStrictEqual(summary.manifest, {
      minBridgeVersion: '1.30.0',
      editorKind: 'content-host',
      editorSources: 'any',
      fileMasks: ['*.todo'],
      folderMasks: ['notes'],
      editorPriority: 5,
      editorName: 'Beta editor',
      settings: ['theme'],
    });
    assert.strictEqual(summary.permissions.state, 'ungranted');
    assert.match(summary.permissions.note, /agent cannot grant permissions/);
    assert.deepStrictEqual(summary.permissions.requested, ['Run programs and scripts on this computer.']);
    assert.deepStrictEqual(summary.permissions.requestedFlags, { fileSystem: false, execute: true, network: false, openExternal: false, appScripting: false });
    assert.deepStrictEqual(summary.permissions.grantedFlags, { fileSystem: false, execute: false, network: false, openExternal: false, appScripting: false });
    assert.deepStrictEqual(summary.defaultEditorFor, [{ mask: '*.todo', target: 'workspace' }]);
    assert.strictEqual(summary.slot, 'sidebar2');
    assert.strictEqual(summary.author, 'local');
    assert.deepStrictEqual(summary.opensAs, ['editor', 'tab', 'view']);
    assert.deepStrictEqual(summary.pages, [{ id: 'p2', kind: 'view', slot: 'sidebar2', visible: true, loaded: true, errors: 2 }]);
    for (const [state, text] of [['denied', /Denied for this session/], ['restricted', /not trusted/]] as const) {
      port.records[1].permissions.state = state;
      assert.match(board('beta').aiVision.summarize().permissions.note, text);
    }
    port.records[1].permissions.state = 'none';
    assert.strictEqual(board('beta').aiVision.summarize().permissions.note, '');
  });

  test('an incompatible board: status incompatible, listed with the flag, the reason in the summary, open refuses', async () => {
    const { node, board, port } = setup();
    const reason = 'Requires bridge 9.0.0 or newer (current 1.67.0).';
    port.records.push(
      boardRecord('omega', {
        minBridgeVersion: '9.0.0',
        incompatible: reason,
        issues: [{ level: 'error', field: 'minBridgeVersion', message: reason }],
      }),
    );
    const listed: any = await node.list();
    const item = listed.items.find((candidate: any) => candidate.ref === 'omega');
    assert.deepStrictEqual(item, { id: 'local/omega', name: 'omega', ref: 'omega', source: 'workspace', status: 'incompatible', incompatible: true, issues: 1, opensAs: [] });
    const found: any = await node.search('status:incompatible');
    assert.deepStrictEqual(found.items.map((candidate: any) => candidate.ref), ['omega']);
    const summary = board('omega').aiVision.summarize();
    assert.strictEqual(summary.status, 'incompatible');
    assert.strictEqual(summary.incompatible, reason);
    assert.deepStrictEqual(summary.issues, [{ level: 'error', field: 'minBridgeVersion', message: reason }]);
    assert.strictEqual(summary.manifest.minBridgeVersion, '9.0.0');
    await assert.rejects(board('omega').open(), /is incompatible and cannot be opened: Requires bridge 9\.0\.0 or newer/);
    assert.ok(!port.calls.some((call) => call.method === 'open'));
  });

  test('board.pages is this board only', () => {
    const { board, pages } = setup();
    pages.records.push(pageRecord('p2', 'beta'));
    const listing = board('alpha').pages.aiVision.summarize();
    assert.deepStrictEqual(listing.items.map((item: any) => item.id), ['p1']);
    assert.throws(() => board('alpha').pages.aiVision.index('p2'), /belongs to board "beta"/);
  });

  test('files: rejects ..  absolute and drive paths before the port, caps and passes options', async () => {
    const { board, port } = setup();
    for (const bad of ['..', '../x', 'a/../../x', '/etc', 'C:\\x', 'c:/x', '\\x']) {
      await assert.rejects(board('alpha').files(bad), /"path" must/, bad);
    }
    assert.strictEqual(port.calls.length, 0);
    const root = await board('alpha').files();
    assert.deepStrictEqual(port.calls[0], { method: 'files', args: ['/boards/alpha', '', false, 100] });
    assert.deepStrictEqual({ path: root.path, total: root.total, shown: root.shown, folder: root.folder }, { path: '.', total: 1, shown: 1, folder: '/boards/alpha' });
    await board('alpha').files('.\\sub//dir/', { recursive: true, limit: 9999 });
    assert.deepStrictEqual(port.calls[1].args, ['/boards/alpha', 'sub/dir', true, 300]);
    await assert.rejects(board('alpha').files('', { recurse: true }), /Did you mean recursive\?/);
  });

  test('create: validation errors', async () => {
    const { node, port } = setup();
    await assert.rejects(node.create('a/b'), /"name" must be 1-64 letters/);
    await assert.rejects(node.create('ok', { template: 'fancy' }), /"template" must be one of "basic", "editor", "view"/);
    await assert.rejects(node.create('ok', { location: 'cloud' }), /"location" must be one of/);
    await assert.rejects(node.create('ok', { fileMask: '*.x' }), /only for the editor template/);
    await assert.rejects(node.create('ok', { template: 'editor', fileMask: 'a/b' }), /"fileMask" must be a simple file name mask/);
    await assert.rejects(node.create('ok', { template: 'editor', fileMask: '{a,b}' }), /"fileMask" must be a simple file name mask/);
    await assert.rejects(node.create('ok', { tempate: 'basic' }), /Did you mean template\?/);
    assert.strictEqual(port.calls.length, 0);
    port.createResult = new Error('No workspace folder is open. Use { location: "user" } or open a folder.');
    await assert.rejects(node.create('ok'), /No workspace folder is open/);
    port.createResult = new Error('The folder /x already exists; pick another name or edit it in place.');
    await assert.rejects(node.create('ok'), /already exists/);
  });

  test('create: defaults and the result shape', async () => {
    const { node, port } = setup();
    const result: any = await node.create('my-board');
    assert.deepStrictEqual(port.calls[0], { method: 'create', args: ['my-board', { template: 'basic', location: 'workspace' }] });
    assert.deepStrictEqual(
      { created: result.created, registered: result.registered, id: result.id, ref: result.ref, template: result.template, status: result.status, files: result.files },
      { created: true, registered: true, id: 'local/my-board', ref: 'my-board', template: 'basic', status: 'ok', files: ['board-manifest.json', 'index.html', 'app.js'] },
    );
    assert.match(result.next, /boards\["my-board"\]\.open\(\)/);
    assert.strictEqual(result.note, undefined);
    const editor: any = await node.create('notes', { template: 'editor', fileMask: '.NOTE' });
    assert.deepStrictEqual(port.calls[1].args, ['notes', { template: 'editor', location: 'workspace', fileMask: '*.note' }]);
    assert.strictEqual(editor.fileMask, '*.note');
    assert.match(editor.next, /open\(\{ file:/);
    await node.create('ed2', { template: 'editor' });
    assert.strictEqual((port.calls[2].args[1] as any).fileMask, '*.example');
    const user: any = await node.create('u1', { location: 'user' });
    assert.match(user.note, /global storage/);
    port.createResult = { id: 'local/q', name: 'q', ref: 'q', folder: '/f', source: 'workspace', registered: false, status: 'ok', issues: [], files: [] };
    assert.match(((await node.create('q')) as any).note, /not registered yet/);
  });

  test('create: the note says which masks now open with the new board, or why not', async () => {
    const { node, port } = setup();
    port.createResult = { id: 'local/notes', name: 'notes', ref: 'notes', folder: '/f', source: 'workspace', registered: true, status: 'ok', issues: [], files: [], defaultEditorFor: ['*.note'] };
    const applied: any = await node.create('notes', { template: 'editor', fileMask: '*.note' });
    assert.match(applied.note, /\*\.note now opens with this board \(user settings\)/);
    assert.match(applied.note, /already open in the text editor stay open/);
    port.createResult = { id: 'local/notes2', name: 'notes2', ref: 'notes2', folder: '/f', source: 'workspace', registered: true, status: 'ok', issues: [], files: [] };
    const skipped: any = await node.create('notes2', { template: 'editor', fileMask: '*.note' });
    assert.match(skipped.note, /was not made the default editor/);
    assert.match(skipped.note, /autoDefaultEditor/);
  });

  test('open: defaults and refusals', async () => {
    const { board, port } = setup();
    await assert.rejects(board('beta').open(), /is a file editor \(\*\.todo\)\. Pass \{ file: "a\.<ext>" \}, or \{ as: "tab" \}/);
    await assert.rejects(board('gamma').open(), /is invalid and cannot be opened: bad json/);
    await assert.rejects(board('delta').open(), /has no index\.html/);
    await assert.rejects(board('alpha').open({ file: 'a.txt' }), /has no file masks/);
    await assert.rejects(board('beta').open({ as: 'tab', file: 'a.todo' }), /"file" needs \{ as: "editor" \}/);
    await assert.rejects(board('beta').open({ as: 'editor' }), /needs a file/);
    await assert.rejects(board('alpha').open({ as: 'floating' }), /"as" must be one of "tab", "sidebar", "panel", "editor"/);
    await assert.rejects(board('alpha').open({ tab: true }), /Unknown option "tab"/);
    assert.strictEqual(port.calls.length, 0);
    const tab: any = await board('alpha').open();
    assert.deepStrictEqual(port.calls[0], { method: 'open', args: ['/boards/alpha', { as: 'tab' }] });
    assert.deepStrictEqual({ opened: tab.opened, page: tab.page, loaded: tab.loaded, as: tab.as }, { opened: true, page: 'p1', loaded: true, as: 'tab' });
    assert.match(tab.note, /pages\["p1"\]\.errors/);
    await board('beta').open({ file: 'a.todo' });
    assert.deepStrictEqual(port.calls[1].args, ['/boards/beta', { as: 'editor', file: 'a.todo' }]);
    await board('beta').open({ as: 'tab' });
    assert.deepStrictEqual(port.calls[2].args[1], { as: 'tab' });
    port.openResult = Promise.resolve({ as: 'sidebar', alreadyOpen: true, pageId: 'p2', loaded: false });
    const side: any = await board('alpha').open({ as: 'sidebar' });
    assert.deepStrictEqual({ alreadyOpen: side.alreadyOpen, loaded: side.loaded }, { alreadyOpen: true, loaded: false });
    assert.match(side.note, /has not said hello yet/);
    port.openResult = Promise.reject(new Error('All sidebar slots are taken'));
    await assert.rejects(board('alpha').open({ as: 'sidebar' }), /All sidebar slots are taken/);
  });

  test('open: an unanswered permission prompt gives a pending result instead of hanging', async () => {
    const { board, port, pages, timers } = setup();
    port.records[0].permissions = {
      state: 'ungranted',
      requested: ['Run programs and scripts on this computer.'],
      granted: [],
      requestedFlags: { fileSystem: false, execute: true, network: false, openExternal: false, appScripting: false },
      grantedFlags: { fileSystem: false, execute: false, network: false, openExternal: false, appScripting: false },
    };
    let answer!: (outcome: { as: 'tab'; pageId: string; loaded: boolean }) => void;
    port.openResult = new Promise((resolve) => {
      answer = resolve;
    });
    pages.records.push(pageRecord('p4', 'alpha', { loaded: false }));
    const pending = board('alpha').open();
    await new Promise((resolve) => setImmediate(resolve));
    timers.fireAll();
    const result: any = await pending;
    assert.deepStrictEqual({ opened: result.opened, pending: result.pending, page: result.page }, { opened: false, pending: true, page: 'p4' });
    assert.strictEqual(result.permissions.state, 'ungranted');
    assert.match(result.note, /Waiting for the user to answer the permission prompt for: Run programs and scripts/);
    assert.match(result.note, /The call was not cancelled/);
    answer({ as: 'tab', pageId: 'p4', loaded: true });
  });

  test('reload: refused when not open, notes for reopened and manifestChanged', async () => {
    const { board, port } = setup();
    port.reloadResult = [];
    await assert.rejects(board('alpha').reload(), /is not open\. Use boards\["alpha"\]\.open\(\)/);
    port.reloadResult = [{ pageId: 'p1', loaded: true }];
    const plain: any = await board('alpha').reload();
    assert.deepStrictEqual(plain.pages, [{ id: 'p1', loaded: true }]);
    assert.match(plain.note, /call snapshot again/);
    port.reloadResult = [{ pageId: 'p9', loaded: true, reopened: true }, { pageId: 'p2', loaded: true, manifestChanged: true }];
    const changed: any = await board('alpha').reload();
    assert.deepStrictEqual(changed.pages, [{ id: 'p9', loaded: true, reopened: true }, { id: 'p2', loaded: true, manifestChanged: true }]);
    assert.match(changed.note, /tab was closed and opened again/);
    assert.match(changed.note, /close the view or editor and open\(\) the board again/);
  });

  test('associate: mask must be one of the board\'s masks; refusal passes through; notes', async () => {
    const { board, port } = setup();
    await assert.rejects(board('alpha').associate('*.todo'), /not an editable file mask of board "alpha"/);
    await assert.rejects(board('beta').associate('*.md'), /Its masks: \*\.todo/);
    await assert.rejects(board('beta').associate(), /"mask"/);
    await assert.rejects(board('beta').associate('*.todo', { target: 'machine' }), /"target" must be one of/);
    assert.strictEqual(port.calls.length, 0);
    const done: any = await board('beta').associate('.TODO', { target: 'user' });
    assert.deepStrictEqual(port.calls[0], { method: 'associate', args: ['/boards/beta', '*.todo', 'user', false] });
    assert.strictEqual(done.associated, true);
    assert.match(done.note, /Reopen open files/);
    assert.doesNotMatch(done.note, /no author/);
    port.records.push(boardRecord('noauth', { id: '/boards/noauth', fileMasks: ['*.x'] }));
    assert.match(((await board('noauth').associate('*.x')) as any).note, /has no author/);
    port.associateResult = { mask: '*.todo', target: 'workspace', replaced: 'vscode.markdown', otherTarget: 'user' };
    const replaced: any = await board('beta').associate('*.todo', { replace: true });
    assert.strictEqual(port.calls.at(-1)?.args[3], true);
    assert.match(replaced.note, /replaced the editor "vscode\.markdown"/);
    assert.match(replaced.note, /also bound in the user settings/);
    port.associateResult = new Error('The mask *.todo is already bound to "x" in the workspace settings. Pass { replace: true } to replace it.');
    await assert.rejects(board('beta').associate('*.todo'), /Pass \{ replace: true \}/);
  });

  test('dissociate passes the normalized mask or none', async () => {
    const { board, port } = setup();
    port.dissociateResult = { removed: [{ mask: '*.todo', target: 'workspace' }] };
    const all: any = await board('beta').dissociate();
    assert.deepStrictEqual(port.calls[0].args, ['/boards/beta', undefined]);
    assert.deepStrictEqual(all.removed, [{ mask: '*.todo', target: 'workspace' }]);
    await board('beta').dissociate('todo');
    assert.deepStrictEqual(port.calls[1].args, ['/boards/beta', '*.todo']);
    port.dissociateResult = { removed: [] };
    assert.match(((await board('beta').dissociate()) as any).note, /no matching binding/);
  });

  test('readOnly sets, cautions and summaries', () => {
    const { node, board } = setup();
    const own = node.aiVision.members as AgentMember[];
    assert.deepStrictEqual(own.filter((member) => member.readOnly).map((member) => member.name), ['list', 'search']);
    const boardMembers = board('alpha').aiVision.members as AgentMember[];
    assert.deepStrictEqual(boardMembers.filter((member) => member.readOnly).map((member) => member.name), ['files']);
    for (const member of [...own, ...boardMembers]) {
      assert.ok(member.summary.length > 0, member.name);
      if (member.kind === 'method' && !member.readOnly) {
        assert.ok(member.caution, `${member.name} needs a caution`);
      }
    }
    assert.deepStrictEqual(own.filter((member) => member.caution).map((member) => member.name), ['create']);
    assert.deepStrictEqual(boardMembers.filter((member) => member.caution).map((member) => member.name), ['open', 'reload', 'associate', 'dissociate']);
  });

  test('the unavailable ports answer empty lists and refuse actions', async () => {
    const tree = createBoardsNode({ port: createUnavailableBoardsPort(), pages: createUnavailablePagesPort() });
    assert.strictEqual(((await tree.list()) as any).total, 0);
    await assert.rejects(tree.create('x'), /Boards are not available here\./);
  });
});
