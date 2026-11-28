// Drift guard: the slot table and package.json declare the settings-page commands consistently.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SLOTS } from '../../slots/slotTable';
import { OPEN_BOARD_SETTINGS_COMMAND, settingsCommandOf } from '../../settingsPage/settingsPageCommands';
import { OPEN_EXTENSION_SETTINGS_COMMAND } from '../../extensionSettings/extensionSettingsCommands';

interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')) as {
  contributes: {
    commands: { command: string; title: string }[];
    menus: Record<string, MenuEntry[]>;
  };
};

suite('package.json settings page', () => {
  test('openBoardSettings is a command and in the tree menu for every board item, not groups', () => {
    assert.ok(manifest.contributes.commands.some((command) => command.command === OPEN_BOARD_SETTINGS_COMMAND));
    const entry = manifest.contributes.menus['view/item/context'].find((candidate) => candidate.command === OPEN_BOARD_SETTINGS_COMMAND);
    assert.ok(entry);
    assert.ok(entry.when?.includes('view == persephoneBoards.boards'));
    assert.ok(entry.when?.includes('viewItem =~ /^board\\./'));
    const regex = /^board\./;
    for (const state of ['board.ok', 'board.ok.editor', 'board.noEntry', 'board.invalid']) {
      assert.ok(regex.test(state));
    }
    assert.ok(!regex.test('boardGroup'));
  });

  test('every slot has a settings command, a title-menu entry and a palette hide', () => {
    const commands = new Set(manifest.contributes.commands.map((command) => command.command));
    for (const slot of SLOTS) {
      const command = settingsCommandOf(slot);
      assert.ok(commands.has(command), `${command} not contributed`);
      assert.ok(manifest.contributes.menus['view/title'].some((entry) => entry.command === command && entry.when === `view == ${slot.viewId}`));
      assert.ok(manifest.contributes.menus.commandPalette.some((entry) => entry.command === command && entry.when === 'false'));
    }
    assert.strictEqual(new Set(SLOTS.map(settingsCommandOf)).size, SLOTS.length);
  });
});

suite('package.json extension settings command', () => {
  const commands = manifest.contributes.commands as { command: string; title: string; category?: string; icon?: string }[];

  test('the gear command is contributed with its category and icon, and is not hidden in the palette', () => {
    const command = commands.find((candidate) => candidate.command === OPEN_EXTENSION_SETTINGS_COMMAND);
    assert.ok(command);
    assert.strictEqual(command.icon, '$(gear)');
    assert.strictEqual(command.category, 'Persephone Boards');
    const hidden = (manifest.contributes.menus.commandPalette ?? []).some((entry) => entry.command === OPEN_EXTENSION_SETTINGS_COMMAND && entry.when === 'false');
    assert.ok(!hidden);
  });

  test('it sits in the Boards view title after Refresh', () => {
    const titleMenu = manifest.contributes.menus['view/title'];
    const refresh = titleMenu.find((entry) => entry.command === 'persephoneBoards.refresh' && entry.when === 'view == persephoneBoards.boards');
    const gear = titleMenu.find((entry) => entry.command === OPEN_EXTENSION_SETTINGS_COMMAND);
    assert.ok(refresh && gear);
    assert.strictEqual(gear.when, 'view == persephoneBoards.boards');
    assert.strictEqual(refresh.group, 'navigation@1');
    assert.strictEqual(gear.group, 'navigation@2');
  });
});
