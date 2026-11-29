import * as assert from 'assert';
import * as path from 'path';
import {
  ACTIVE_MANIFEST_NOT_INSTALLED_KEY,
  ADD_FOR_ALL_WORKSPACES,
  ADD_TO_THIS_WORKSPACE,
  AddBoardController,
  DONT_ASK_AGAIN,
  type AddBoardPorts,
  type ListChoice,
} from '../../boardInstall/addBoardController';
import { boardFolderKey } from '../../extensionSettings/boardFoldersSettings';
import type { ListedBoard } from '../../board/boardInstallState';

const HOME = path.resolve('/home/me');
const WS = path.resolve('/work/proj');
const NICE_KEY = boardFolderKey(path.join(WS, 'tools', 'nice'), HOME) ?? '';
const manifestText = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ schemaVersion: 1, name: 'Nice', author: 'me', minBridgeVersion: '1.30.0', permissions: {}, ...extra });

interface Fake {
  ports: AddBoardPorts;
  state: {
    active: { fsPath: string; text: string } | undefined;
    listed: ListedBoard[];
    workspaceFolder: string | undefined;
    boardFolders: string[];
    workspaceBoards: string[];
    suggest: boolean;
    answer: string | undefined;
    choice: ListChoice | undefined;
  };
  log: {
    notifications: { message: string; buttons: readonly string[] }[];
    picks: number;
    wrote: { target: string; value: string[] | undefined }[];
    info: string[];
    errors: string[];
    context: boolean[];
    refreshes: number;
    disabled: number;
    warnings: string[];
  };
}

function fake(): Fake {
  const state: Fake['state'] = {
    active: { fsPath: path.join(WS, 'tools', 'nice', 'board-manifest.json'), text: manifestText() },
    listed: [],
    workspaceFolder: WS,
    boardFolders: [],
    workspaceBoards: [],
    suggest: true,
    answer: undefined,
    choice: undefined,
  };
  const log: Fake['log'] = { notifications: [], picks: 0, wrote: [], info: [], errors: [], context: [], refreshes: 0, disabled: 0, warnings: [] };
  const ports: AddBoardPorts = {
    activeManifest: () => state.active,
    listed: () => state.listed,
    workspaceFolderOf: () => state.workspaceFolder,
    readBoardFolders: () => [...state.boardFolders],
    writeBoardFolders: async (value) => {
      log.wrote.push({ target: 'user', value });
      state.boardFolders = value ?? [];
    },
    readWorkspaceBoards: () => [...state.workspaceBoards],
    writeWorkspaceBoards: async (folder, value) => {
      log.wrote.push({ target: `folder:${folder}`, value });
      state.workspaceBoards = value ?? [];
    },
    homeDir: () => HOME,
    suggest: () => state.suggest,
    disableSuggest: async () => {
      log.disabled += 1;
      state.suggest = false;
    },
    setContextKey: (key, value) => {
      assert.strictEqual(key, ACTIVE_MANIFEST_NOT_INSTALLED_KEY);
      log.context.push(value);
    },
    notify: async (message, buttons) => {
      log.notifications.push({ message, buttons });
      return state.answer;
    },
    pick: async () => {
      log.picks += 1;
      return state.choice;
    },
    info: (message) => void log.info.push(message),
    error: (message) => void log.errors.push(message),
    refreshRegistry: async () => {
      log.refreshes += 1;
    },
    log: { warn: (message) => void log.warnings.push(message) },
  };
  return { ports, state, log };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

suite('AddBoardController', () => {
  test('a not-installed valid manifest sets the context key and offers both lists plus Don\'t Ask Again', async () => {
    const { ports, log } = fake();
    await new AddBoardController(ports).evaluate();
    await flush();
    assert.deepStrictEqual(log.context, [true]);
    assert.strictEqual(log.notifications.length, 1);
    assert.strictEqual(log.notifications[0].message, '"Nice" is a Persephone board. Add it to VS Code?');
    assert.deepStrictEqual(log.notifications[0].buttons, [ADD_TO_THIS_WORKSPACE, ADD_FOR_ALL_WORKSPACES, DONT_ASK_AGAIN]);
  });

  test('Add to This Workspace is not offered for a manifest outside every workspace folder', async () => {
    const { ports, state, log } = fake();
    state.workspaceFolder = undefined;
    await new AddBoardController(ports).evaluate();
    await flush();
    assert.deepStrictEqual(log.notifications[0].buttons, [ADD_FOR_ALL_WORKSPACES, DONT_ASK_AGAIN]);
  });

  test('the notification is shown once per folder per session (dismissing does not nag)', async () => {
    const { ports, log } = fake();
    const controller = new AddBoardController(ports);
    await controller.evaluate();
    await controller.evaluate();
    await controller.evaluate();
    await flush();
    assert.strictEqual(log.notifications.length, 1);
    assert.deepStrictEqual(log.context, [true, true, true]);
    assert.strictEqual(log.wrote.length, 0);
  });

  test('a folder that was installed and then removed is offered again', async () => {
    const { ports, state, log } = fake();
    const controller = new AddBoardController(ports);
    await controller.evaluate();
    await flush();
    assert.strictEqual(log.notifications.length, 1);
    state.listed = [{ key: NICE_KEY, id: 'me/Nice', status: 'ok' }];
    await controller.evaluate();
    state.listed = [];
    await controller.evaluate();
    await flush();
    assert.strictEqual(log.notifications.length, 2);
  });

  test('known folder, identity match, invalid, incompatible and non-manifest files: key false, no notification', async () => {
    const cases: { name: string; setup: (state: Fake['state']) => void }[] = [
      { name: 'known folder', setup: (state) => void (state.listed = [{ key: NICE_KEY, id: 'x', status: 'ok' }]) },
      { name: 'identity match', setup: (state) => void (state.listed = [{ key: '/other', id: 'me/Nice', status: 'ok' }]) },
      { name: 'invalid JSON', setup: (state) => void (state.active = { fsPath: path.join(WS, 'a', 'board-manifest.json'), text: '{ nope' }) },
      { name: 'incompatible', setup: (state) => void (state.active = { fsPath: path.join(WS, 'a', 'board-manifest.json'), text: manifestText({ minBridgeVersion: '99.0.0' }) }) },
      { name: 'no active manifest', setup: (state) => void (state.active = undefined) },
    ];
    for (const item of cases) {
      const { ports, state, log } = fake();
      item.setup(state);
      await new AddBoardController(ports).evaluate();
      await flush();
      assert.deepStrictEqual(log.context, [false], item.name);
      assert.strictEqual(log.notifications.length, 0, item.name);
    }
  });

  test('suggestAddingBoards off: key is set but there is no notification', async () => {
    const { ports, state, log } = fake();
    state.suggest = false;
    await new AddBoardController(ports).evaluate();
    await flush();
    assert.deepStrictEqual(log.context, [true]);
    assert.strictEqual(log.notifications.length, 0);
  });

  test('Add to This Workspace writes the relative path to the workspace folder, refreshes and confirms', async () => {
    const { ports, state, log } = fake();
    state.answer = ADD_TO_THIS_WORKSPACE;
    await new AddBoardController(ports).evaluate();
    await flush();
    await flush();
    assert.deepStrictEqual(log.wrote, [{ target: `folder:${WS}`, value: ['tools/nice'] }]);
    assert.strictEqual(log.refreshes, 1);
    assert.deepStrictEqual(log.info, ['Added "Nice" to This Workspace.']);
  });

  test('Add for All Workspaces appends the absolute folder to the user list', async () => {
    const { ports, state, log } = fake();
    state.answer = ADD_FOR_ALL_WORKSPACES;
    state.boardFolders = ['~/existing'];
    await new AddBoardController(ports).evaluate();
    await flush();
    await flush();
    assert.deepStrictEqual(log.wrote, [{ target: 'user', value: ['~/existing', path.join(WS, 'tools', 'nice')] }]);
    assert.deepStrictEqual(log.info, ['Added "Nice" to All Workspaces.']);
  });

  test("Don't Ask Again turns the suggestion setting off and writes no list", async () => {
    const { ports, state, log } = fake();
    state.answer = DONT_ASK_AGAIN;
    await new AddBoardController(ports).evaluate();
    await flush();
    await flush();
    assert.strictEqual(log.disabled, 1);
    assert.strictEqual(log.wrote.length, 0);
  });

  test('adding an already listed board only informs', async () => {
    const { ports, state, log } = fake();
    const controller = new AddBoardController(ports);
    const target = { folder: path.join(WS, 'tools', 'nice'), name: 'Nice' };
    state.workspaceBoards = ['./tools/nice/'];
    state.boardFolders = [target.folder];
    await controller.addToThisWorkspace(target);
    await controller.addToAllWorkspaces(target);
    assert.strictEqual(log.wrote.length, 0);
    assert.deepStrictEqual(log.info, ['"Nice" is already in This Workspace.', '"Nice" is already in All Workspaces.']);
  });

  test('Remove writes only the matching exact entry; an emptied list is written as undefined', async () => {
    const { ports, state, log } = fake();
    const controller = new AddBoardController(ports);
    const target = { folder: path.join(WS, 'tools', 'nice'), name: 'Nice' };
    state.workspaceBoards = ['./tools/nice/', 'other'];
    await controller.removeFromThisWorkspace(target);
    assert.deepStrictEqual(log.wrote[0], { target: `folder:${WS}`, value: ['other'] });
    state.workspaceBoards = ['./tools/nice/'];
    await controller.removeFromThisWorkspace(target);
    assert.deepStrictEqual(log.wrote[1], { target: `folder:${WS}`, value: undefined });
    state.boardFolders = ['~/a', target.folder];
    await controller.removeFromAllWorkspaces(target);
    assert.deepStrictEqual(log.wrote[2], { target: 'user', value: ['~/a'] });
  });

  test('Remove of a board that is not listed informs and writes nothing', async () => {
    const { ports, log } = fake();
    const controller = new AddBoardController(ports);
    const target = { folder: path.join(WS, 'tools', 'nice'), name: 'Nice' };
    await controller.removeFromThisWorkspace(target);
    await controller.removeFromAllWorkspaces(target);
    assert.strictEqual(log.wrote.length, 0);
    assert.strictEqual(log.info.length, 2);
  });

  test('the command asks which list when both apply, and not when only All Workspaces does', async () => {
    const both = fake();
    both.state.choice = 'workspace';
    await new AddBoardController(both.ports).addActiveBoard();
    assert.strictEqual(both.log.picks, 1);
    assert.deepStrictEqual(both.log.wrote, [{ target: `folder:${WS}`, value: ['tools/nice'] }]);

    const cancelled = fake();
    await new AddBoardController(cancelled.ports).addActiveBoard();
    assert.strictEqual(cancelled.log.wrote.length, 0);

    const only = fake();
    only.state.workspaceFolder = undefined;
    await new AddBoardController(only.ports).addActiveBoard();
    assert.strictEqual(only.log.picks, 0);
    assert.deepStrictEqual(only.log.wrote, [{ target: 'user', value: [path.join(WS, 'tools', 'nice')] }]);
  });

  test('the command with no valid active manifest informs and writes nothing', async () => {
    const { ports, state, log } = fake();
    state.active = undefined;
    await new AddBoardController(ports).addActiveBoard();
    assert.strictEqual(log.wrote.length, 0);
    assert.strictEqual(log.info.length, 1);
  });

  test('a failed write is reported, not thrown, and nothing is confirmed', async () => {
    const { ports, log } = fake();
    ports.writeBoardFolders = () => Promise.reject(new Error('read-only'));
    await new AddBoardController(ports).addToAllWorkspaces({ folder: path.join(WS, 'x'), name: 'X' });
    assert.strictEqual(log.errors.length, 1);
    assert.ok(log.errors[0].includes('read-only'));
    assert.strictEqual(log.info.length, 0);
  });

  test('the context key clears after the board is added (re-evaluation sees it listed)', async () => {
    const { ports, state, log } = fake();
    const controller = new AddBoardController(ports);
    await controller.evaluate();
    ports.refreshRegistry = async () => {
      state.listed = [{ key: NICE_KEY, id: 'me/Nice', status: 'ok' }];
    };
    await controller.addToThisWorkspace({ folder: path.join(WS, 'tools', 'nice'), name: 'Nice' });
    assert.strictEqual(log.context[log.context.length - 1], false);
  });
});
