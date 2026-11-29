// Drift guard: the Add / Remove menus in package.json show for exactly the origins the task lists.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import type { BoardOrigin } from '../../boardInstall/boardOrigin';
import { buildBoardItem } from '../../views/boardTreeModel';

interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}
interface PackageJson {
  contributes: {
    commands: { command: string; title: string }[];
    menus: Record<string, MenuEntry[]>;
    configuration: { properties: Record<string, { scope?: string; default?: unknown }> };
  };
}
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')) as PackageJson;

const BOARDS_VIEW = 'view == persephoneBoards.boards';
type State = 'ok' | 'noEntry' | 'invalid' | 'incompatible';

/** The `viewItem =~ /.../` patterns of a `when`, as RegExps. */
function viewItemPatterns(when: string): RegExp[] {
  return [...when.matchAll(/viewItem =~ \/(.+?)\/(?= &&|$)/g)].map((match) => new RegExp(match[1]));
}

function menuShows(command: string, contextValue: string): boolean {
  const entry = pkg.contributes.menus['view/item/context'].find((candidate) => candidate.command === command);
  assert.ok(entry, `${command} has no tree menu`);
  assert.ok(entry.when?.startsWith(BOARDS_VIEW));
  return viewItemPatterns(entry.when ?? '').every((pattern) => pattern.test(contextValue));
}

function contextValueOf(origin: BoardOrigin, state: State): string {
  const folder = { fsPath: '/boards/a', path: '/boards/a' } as vscode.Uri;
  const entry: BoardEntry = {
    key: '/boards/a',
    id: 't/a',
    folder,
    source: 'workspace',
    status: state === 'invalid' ? 'invalid' : 'ok',
    name: 'a',
    manifest: state === 'invalid' ? undefined : parseBoardManifest({ schemaVersion: 1, name: 'a', permissions: {} }),
    issues: [],
    hasEntryHtml: state !== 'noEntry',
    ...(state === 'incompatible' ? { incompatible: 'Requires bridge 9.0.0 or newer.' } : {}),
    ...(state === 'invalid' ? { error: 'bad' } : {}),
  };
  return buildBoardItem(entry, {}, new Map(), [], origin).contextValue;
}

const COMMANDS = {
  addWs: 'persephoneBoards.addToThisWorkspace',
  removeWs: 'persephoneBoards.removeFromThisWorkspace',
  addAll: 'persephoneBoards.addToAllWorkspaces',
  removeAll: 'persephoneBoards.removeFromAllWorkspaces',
};

function shown(origin: BoardOrigin, state: State = 'ok'): string[] {
  const contextValue = contextValueOf(origin, state);
  return Object.entries(COMMANDS)
    .filter(([, command]) => menuShows(command, contextValue))
    .map(([name]) => name);
}

suite('package.json: Add Board contributions', () => {
  test('a board inside the workspace that is in no list offers both Add items', () => {
    assert.deepStrictEqual(shown({ workspace: 'none', all: 'none' }), ['addWs', 'addAll']);
  });

  test('a .boards board offers only Add to All Workspaces', () => {
    assert.deepStrictEqual(shown({ workspace: 'dotBoards', all: 'none' }), ['addAll']);
  });

  test('listed boards offer the matching Remove; container-derived and global boards offer none', () => {
    assert.deepStrictEqual(shown({ workspace: 'listed', all: 'listed' }), ['removeWs', 'removeAll']);
    assert.deepStrictEqual(shown({ workspace: 'container', all: 'container' }), []);
    assert.deepStrictEqual(shown({ workspace: 'outside', all: 'none' }), ['addAll']);
    assert.deepStrictEqual(shown({ workspace: 'outside', all: 'listed' }), ['removeAll']);
  });

  test('noEntry boards get the items; invalid and incompatible boards get none', () => {
    assert.deepStrictEqual(shown({ workspace: 'none', all: 'none' }, 'noEntry'), ['addWs', 'addAll']);
    assert.deepStrictEqual(shown({ workspace: 'none', all: 'none' }, 'invalid'), []);
    assert.deepStrictEqual(shown({ workspace: 'none', all: 'none' }, 'incompatible'), []);
  });

  test('the default-editor items still match board.ok.editor with and without origin tokens', () => {
    for (const command of ['persephoneBoards.useAsDefaultEditor', 'persephoneBoards.stopUsingAsDefaultEditor']) {
      const entry = pkg.contributes.menus['view/item/context'].find((candidate) => candidate.command === command);
      const patterns = viewItemPatterns(entry?.when ?? '');
      assert.strictEqual(patterns.length, 1);
      assert.ok(patterns[0].test('board.ok.editor'));
      assert.ok(patterns[0].test('board.ok.editor ws.none all.none'));
      assert.ok(!patterns[0].test('board.ok ws.none all.none'));
    }
  });

  test('the tree commands are hidden from the palette; Add Board shows only for a not-installed manifest', () => {
    for (const command of Object.values(COMMANDS)) {
      assert.ok(pkg.contributes.menus.commandPalette.some((entry) => entry.command === command && entry.when === 'false'), command);
    }
    const when = 'resourceFilename == board-manifest.json && persephoneBoards.activeManifestNotInstalled';
    assert.ok(pkg.contributes.menus.commandPalette.some((entry) => entry.command === 'persephoneBoards.addBoard' && entry.when === when));
    assert.ok(pkg.contributes.menus['editor/title'].some((entry) => entry.command === 'persephoneBoards.addBoard' && entry.when === when));
    assert.strictEqual(pkg.contributes.commands.find((command) => command.command === 'persephoneBoards.addBoard')?.title, 'Add Board');
  });

  test('settings: workspaceBoards is resource-scoped, suggestAddingBoards defaults to true', () => {
    const properties = pkg.contributes.configuration.properties;
    assert.strictEqual(properties['persephoneBoards.workspaceBoards'].scope, 'resource');
    assert.deepStrictEqual(properties['persephoneBoards.workspaceBoards'].default, []);
    assert.strictEqual(properties['persephoneBoards.suggestAddingBoards'].default, true);
  });
});
