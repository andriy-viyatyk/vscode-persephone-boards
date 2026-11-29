import * as vscode from 'vscode';

export const REOPEN_AS_TEXT_COMMAND = 'persephoneBoards.reopenAsText';

function boardTabsIn(group: vscode.TabGroup, uri: vscode.Uri, viewTypes: readonly string[]): vscode.Tab[] {
  return group.tabs.filter(
    (tab) => tab.input instanceof vscode.TabInputCustom && viewTypes.includes(tab.input.viewType) && tab.input.uri.toString() === uri.toString(),
  );
}

/**
 * `persephoneBoards.reopenAsText <uri string>`: opens the file in VS Code's built-in text editor and closes the board
 * editor tab (text or binary editor) it replaces (in the active group, else the first group that has one), like "Reopen Editor With".
 */
export function registerReopenAsTextCommand(boardViewTypes: readonly string[]): vscode.Disposable {
  return vscode.commands.registerCommand(REOPEN_AS_TEXT_COMMAND, async (argument?: unknown) => {
    if (typeof argument !== 'string') {
      return;
    }
    const uri = vscode.Uri.parse(argument);
    const groups = vscode.window.tabGroups;
    const group =
      [groups.activeTabGroup, ...groups.all].find((candidate) => boardTabsIn(candidate, uri, boardViewTypes).length > 0) ??
      groups.activeTabGroup;
    await vscode.commands.executeCommand('vscode.openWith', uri, 'default', group.viewColumn);
    // Re-read the tabs: Tab objects from before the open may be stale.
    const replaced = groups.all.find((candidate) => candidate.viewColumn === group.viewColumn);
    const stale = replaced ? boardTabsIn(replaced, uri, boardViewTypes) : [];
    if (stale.length > 0) {
      await groups.close(stale);
    }
  });
}
