// Drift guard: the slot table and package.json declare the same ids.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SLOTS, removeCommandOf } from '../../slots/slotTable';

interface MenuEntry {
  command: string;
  when?: string;
}
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')) as {
  activationEvents: string[];
  contributes: {
    commands: { command: string; title: string }[];
    views: Record<string, { id: string; type?: string; when?: string }[]>;
    viewsContainers: { activitybar: { id: string }[]; panel: { id: string }[] };
    menus: Record<string, MenuEntry[]>;
  };
};

suite('package.json slots', () => {
  test('every slot has a webview view in its container, hidden by its context key', () => {
    for (const slot of SLOTS) {
      const container = slot.area === 'sidebar' ? 'persephoneBoards' : 'persephoneBoardsPanel';
      const view = manifest.contributes.views[container]?.find((candidate) => candidate.id === slot.viewId);
      assert.ok(view, `${slot.viewId} missing in ${container}`);
      assert.strictEqual(view.type, 'webview');
      assert.strictEqual(view.when, slot.contextKey);
    }
    assert.ok(manifest.contributes.viewsContainers.activitybar.some((container) => container.id === 'persephoneBoards'));
    assert.ok(manifest.contributes.viewsContainers.panel.some((container) => container.id === 'persephoneBoardsPanel'));
  });

  test('every slot has a remove command, a title-menu entry and no palette entry', () => {
    const commands = new Set(manifest.contributes.commands.map((command) => command.command));
    for (const slot of SLOTS) {
      const command = removeCommandOf(slot);
      assert.ok(commands.has(command), `${command} not contributed`);
      assert.ok(manifest.contributes.menus['view/title'].some((entry) => entry.command === command && entry.when === `view == ${slot.viewId}`));
      assert.ok(manifest.contributes.menus.commandPalette.some((entry) => entry.command === command && entry.when === 'false'));
    }
    for (const command of ['persephoneBoards.showBoardInSidebar', 'persephoneBoards.showBoardInPanel', 'persephoneBoards.removeBoardFromView']) {
      assert.ok(commands.has(command), `${command} not contributed`);
    }
  });

  test('show commands are in the tree context menu for ok boards; startup activation exists', () => {
    for (const command of ['persephoneBoards.showBoardInSidebar', 'persephoneBoards.showBoardInPanel']) {
      const entry = manifest.contributes.menus['view/item/context'].find((candidate) => candidate.command === command);
      assert.ok(entry, `${command} not in the tree menu`);
      assert.ok(entry.when?.includes('view == persephoneBoards.boards') && entry.when.includes('board\\.ok'));
    }
    assert.ok(manifest.activationEvents.includes('onStartupFinished'));
  });
});
