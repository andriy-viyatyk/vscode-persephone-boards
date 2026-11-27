// Drift guard: the slot table and package.json declare the settings-page commands consistently.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SLOTS } from '../../slots/slotTable';
import { OPEN_BOARD_SETTINGS_COMMAND, settingsCommandOf } from '../../settingsPage/settingsPageCommands';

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
