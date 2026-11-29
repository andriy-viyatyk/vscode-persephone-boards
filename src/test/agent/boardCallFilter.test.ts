import * as assert from 'assert';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import { blockedPathMessage, checkBoardPath, createBoardRoot, type BoardCallShape } from '../../agent/boardCallFilter';

const blocked: Array<[string, Omit<BoardCallShape, 'path'>, string]> = [
  // top-level nodes that drive another window, every syntax form
  ['testInstance', {}, 'testInstance'],
  ['testInstance.status', {}, 'testInstance'],
  ['testInstance.start()', {}, 'testInstance'],
  ['testInstance.$help', {}, 'testInstance'],
  ['testInstance.$describe', {}, 'testInstance'],
  ['screen', {}, 'screen'],
  ['screen.screenshot({"page":"p1"})', {}, 'screen'],
  ['screen.screenshot', { args: [{ page: 'p1' }] }, 'screen'],
  ['screen.$describe', {}, 'screen'],
  // boards: pages at any depth, create, associate, dissociate
  ['boards.pages', {}, 'boards.pages'],
  ['boards.pages.$help', {}, 'boards.pages'],
  ['boards.pages.$describe', {}, 'boards.pages'],
  ['boards.pages["p1"].console', {}, 'boards.pages'],
  ['boards["pages"]', {}, 'boards.pages'],
  ['boards["pa\\u0067es"]', {}, 'boards.pages'],
  ['boards["x"].pages', {}, 'boards[...].pages'],
  ['boards["x"].pages.$describe', {}, 'boards[...].pages'],
  ['boards["x"].pages["p1"].app.config', {}, 'boards[...].pages'],
  ['boards.pages["p1"].pressKey("Enter")', {}, 'boards.pages'],
  ['boards.pages["p1"].select', { args: ['#c', 'a'] }, 'boards.pages'],
  ['boards.pages["p1"].check("e3")', {}, 'boards.pages'],
  ['boards.pages["p1"].uncheck("e3")', {}, 'boards.pages'],
  ['boards["x"].pages["p1"].pressKey', { args: ['Tab'] }, 'boards[...].pages'],
  ['boards["x"].pages["p1"].select("#c", "a")', {}, 'boards[...].pages'],
  ['boards["x"].pages["p1"].check', { args: ['e3'] }, 'boards[...].pages'],
  ['boards["x"]["pages"]', {}, 'boards[...].pages'],
  ['boards.pages["p1"].screenshot()', {}, 'boards.pages'],
  ['boards.pages["p1"].screenshot', { args: [{ fullPage: true }] }, 'boards.pages'],
  ['boards["x"].pages["p1"].screenshot()', {}, 'boards[...].pages'],
  ['boards["x"].pages["p1"].screenshot', { args: [{ target: '#a' }] }, 'boards[...].pages'],
  ['boards["x"].pages.snapshot()', {}, 'boards[...].pages'],
  ['boards.create', {}, 'boards.create'],
  ['boards.create("n")', {}, 'boards.create'],
  ['boards.create.$help', {}, 'boards.create'],
  ['boards["create"]', {}, 'boards.create'],
  ['boards["x"].associate', { args: ['*.md'] }, 'boards[...].associate'],
  ['boards["x"].associate("*.md")', {}, 'boards[...].associate'],
  ['boards["x"].dissociate()', {}, 'boards[...].dissociate'],
  ['boards["x"].dissociate.$help', {}, 'boards[...].dissociate'],
  // settings that would let a board escalate itself: method form (inline or args) and assignment form
  ['settings.update("persephoneBoards.mcp.enabled", true)', {}, 'settings["persephoneBoards.*"]'],
  ['settings.update', { args: ['persephoneBoards.mcp.enabled', true] }, 'settings["persephoneBoards.*"]'],
  ['settings.reset("persephoneBoards.editorAssociations")', {}, 'settings["persephoneBoards.*"]'],
  ['settings.reset', { args: ['PersephoneBoards.x'] }, 'settings["persephoneBoards.*"]'],
  ['settings.update("security.workspace.trust.enabled", false)', {}, 'settings["security.workspace.trust.*"]'],
  ['settings.update', { args: ['security.workspace.trust.startupPrompt', 'never'] }, 'settings["security.workspace.trust.*"]'],
  ['settings.update("editor.fontSize", 14)', { args: ['persephoneBoards.x', 1] }, 'settings["persephoneBoards.*"]'],
  ['settings["persephoneBoards.mcp.enabled"]', { value: true }, 'settings["persephoneBoards.*"]'],
  ['settings["security.workspace.trust.enabled"]', { value: false }, 'settings["security.workspace.trust.*"]'],
  ['settings["Security.Workspace.Trust.enabled"]', { value: false }, 'settings["security.workspace.trust.*"]'],
  ['settings.persephoneBoards.mcp.enabled', { value: true }, 'settings["persephoneBoards.*"]'],
];

const allowed: Array<[string, Omit<BoardCallShape, 'path'>]> = [
  ['', {}],
  ['$describe', {}],
  ['boards', {}],
  ['boards.list()', {}],
  ['boards.search("todo")', {}],
  ['boards.templates', {}],
  ['boards["x"]', {}],
  ['boards["x"].open()', {}],
  ['boards["x"].reload()', {}],
  ['boards["x"].files()', {}],
  ['extensions.search("is:user")', {}],
  ['extensions.activate("a.b")', {}],
  ['commands.execute', { args: ['workbench.action.toggleSidebarVisibility'] }],
  ['commands.$describe', {}],
  ['settings["editor.fontSize"]', {}],
  ['settings["persephoneBoards.mcp.enabled"]', {}], // reading is fine
  ['settings["security.workspace.trust.enabled"]', {}],
  ['settings.search("persephoneBoards")', {}],
  ['settings.update("editor.fontSize", 14)', {}],
  ['settings.update', { args: ['editor.fontSize', 14] }],
  ['settings.reset("editor.tabSize")', {}],
  ['settings["editor.fontSize"]', { value: 15 }],
  ['settings.update', { args: [42] }], // not a string key: the node rejects it
  ['guides["boards-api"]', {}],
];

suite('boardCallFilter: checkBoardPath', () => {
  for (const [path, rest, branch] of blocked) {
    test(`blocks ${path} ${JSON.stringify(rest)}`, async () => {
      assert.strictEqual(await checkBoardPath({ path, ...rest }), branch);
    });
  }
  for (const [path, rest] of allowed) {
    test(`allows ${path || '(root)'} ${JSON.stringify(rest)}`, async () => {
      assert.strictEqual(await checkBoardPath({ path, ...rest }), undefined);
    });
  }

  test('a path the resolver cannot parse is not judged here (the resolver reports it, and the root wrapper hides the nodes anyway)', async () => {
    assert.strictEqual(await checkBoardPath({ path: 'boards .. pages' }), undefined);
    assert.strictEqual(await checkBoardPath({ path: 'testInstance..' }), undefined);
    assert.strictEqual(await checkBoardPath({ path: '["testInstance"].status' }), undefined);
  });

  test('the blocked message names the branch', () => {
    assert.strictEqual(blockedPathMessage('boards.pages'), 'persephone.call() cannot reach "boards.pages" from a board.');
  });
});

suite('boardCallFilter: createBoardRoot', () => {
  const node = (kind: string): IAiVisible => ({ aiVision: { kind, summary: kind, members: [] } });
  const nodes: Record<string, IAiVisible> = { commands: node('Commands'), testInstance: node('TestInstance'), screen: node('Screen') };
  const root: IAiVisible = {
    aiVision: {
      kind: 'VsCode',
      summary: 'root',
      members: Object.keys(nodes).map((name) => ({ name, kind: 'property' as const, summary: name, node: true })),
      overview: ['Areas:', '- commands: Run.', '- testInstance: Window.', '- screen: See.', 'Every node answers $help.'].join('\n'),
      help: 'Areas:\n- screen: See.\n- commands: Run.',
      provide: (name) => (nodes[name] ? { value: nodes[name] } : undefined),
    },
  };

  test('members, provide, overview and help no longer name the window-driving nodes', () => {
    const boardRoot = createBoardRoot(root).aiVision;
    assert.deepStrictEqual(boardRoot.members.map((member) => member.name), ['commands']);
    assert.ok(boardRoot.provide?.('commands'));
    assert.strictEqual(boardRoot.provide?.('testInstance'), undefined);
    assert.strictEqual(boardRoot.provide?.('screen'), undefined);
    assert.strictEqual(boardRoot.overview, 'Areas:\n- commands: Run.\nEvery node answers $help.');
    assert.strictEqual(typeof boardRoot.help === 'string' ? boardRoot.help : '', 'Areas:\n- commands: Run.');
    assert.strictEqual(boardRoot.kind, 'VsCode');
  });
});
