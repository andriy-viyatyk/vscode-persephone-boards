// Step 0 of US-024: every built-in command id the editors/tabs ports run is registered in this VS Code version.
import * as assert from 'assert';
import * as vscode from 'vscode';

const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

export const REQUIRED_COMMAND_IDS: readonly string[] = [
  'vscode.open',
  'vscode.diff',
  'vscode.setEditorLayout',
  'vscode.getEditorLayout',
  'workbench.action.splitEditor',
  'workbench.action.splitEditorRight',
  'workbench.action.splitEditorDown',
  'workbench.action.splitEditorLeft',
  'workbench.action.splitEditorUp',
  'workbench.action.focusNextGroup',
  'workbench.action.focusPreviousGroup',
  ...ORDINALS.map((name) => `workbench.action.focus${name}EditorGroup`),
];

// `vscode.openWith` is a documented built-in that works through executeCommand (boardEditorProvider test) but is
// not listed by `getCommands` in 1.101 (measured), so it is not in this list; the port runs it without the registry check.
suite('editor command ids (extension host)', () => {
  test('every id used by the editors and tabs ports is registered', async () => {
    const registered = new Set(await vscode.commands.getCommands(false));
    const missing = REQUIRED_COMMAND_IDS.filter((id) => !registered.has(id));
    assert.deepStrictEqual(missing, []);
  });
});
