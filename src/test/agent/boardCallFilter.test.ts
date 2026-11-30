import * as assert from 'assert';
import { blockedPathMessage, checkBoardPath, type BoardCallShape } from '../../agent/boardCallFilter';

const blocked: Array<[string, Omit<BoardCallShape, 'path'>, string]> = [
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
  // US-073: the whole tree, as in Persephone (US-054 blocked these)
  ['testInstance', {}],
  ['testInstance.status', {}],
  ['testInstance.start()', {}],
  ['testInstance.$help', {}],
  ['testInstance.$describe', {}],
  ['screen', {}],
  ['screen.screenshot({"page":"p1"})', {}],
  ['screen.screenshot', { args: [{ page: 'p1' }] }],
  ['screen.$describe', {}],
  ['boards.pages', {}],
  ['boards.pages.$help', {}],
  ['boards.pages.$describe', {}],
  ['boards.pages["p1"].console', {}],
  ['boards["pages"]', {}],
  ['boards["pa\\u0067es"]', {}],
  ['boards["x"].pages', {}],
  ['boards["x"].pages.$describe', {}],
  ['boards["x"].pages["p1"].app.config', {}],
  ['boards.pages["p1"].pressKey("Enter")', {}],
  ['boards.pages["p1"].select', { args: ['#c', 'a'] }],
  ['boards.pages["p1"].check("e3")', {}],
  ['boards.pages["p1"].uncheck("e3")', {}],
  ['boards["x"].pages["p1"].pressKey', { args: ['Tab'] }],
  ['boards["x"].pages["p1"].select("#c", "a")', {}],
  ['boards["x"].pages["p1"].check', { args: ['e3'] }],
  ['boards["x"]["pages"]', {}],
  ['boards.pages["p1"].screenshot()', {}],
  ['boards.pages["p1"].screenshot', { args: [{ fullPage: true }] }],
  ['boards["x"].pages["p1"].screenshot()', {}],
  ['boards["x"].pages["p1"].screenshot', { args: [{ target: '#a' }] }],
  ['boards["x"].pages.snapshot()', {}],
  ['boards.create', {}],
  ['boards.create("n")', {}],
  ['boards.create.$help', {}],
  ['boards["create"]', {}],
  ['boards["x"].associate', { args: ['*.md'] }],
  ['boards["x"].associate("*.md")', {}],
  ['boards["x"].dissociate()', {}],
  ['boards["x"].dissociate.$help', {}],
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

  test('a path the resolver cannot parse is not judged here (the resolver reports it)', async () => {
    assert.strictEqual(await checkBoardPath({ path: 'settings .. update' }), undefined);
  });

  test('the blocked message names the branch', () => {
    assert.strictEqual(blockedPathMessage('settings["persephoneBoards.*"]'), 'persephone.call() cannot reach "settings["persephoneBoards.*"]" from a board.');
  });
});
