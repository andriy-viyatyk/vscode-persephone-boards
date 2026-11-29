// The extension Settings page script (DOM only). The HTML shell is static; everything here arrives by message and is written
// with textContent. Messages from the host are validated.
import { parseHostMessage, type ExtensionSettingsState, type PageCommand } from '../extensionSettings/pageProtocol';

interface VsCodeApi {
  postMessage(message: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi = acquireVsCodeApi();

function send(command: PageCommand): void {
  vscodeApi.postMessage(command);
}

function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`settings page shell is missing #${id}`);
  }
  return found as T;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function removeButton(label: string, command: PageCommand): HTMLButtonElement {
  const button = make('button', 'secondary', 'Remove');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.addEventListener('click', () => send(command));
  return button;
}

function renderMcp(mcp: ExtensionSettingsState['mcp']): void {
  const checkbox = byId<HTMLInputElement>('mcp-enabled');
  checkbox.checked = mcp.enabled;
  const details = byId('mcp-details');
  details.replaceChildren();
  const add = (term: string, value: string, className?: string): void => {
    details.append(make('dt', undefined, term), make('dd', className, value));
  };
  add('Status (this window)', mcp.statusText, mcp.statusState === 'error' ? 'error' : undefined);
  add('Bridge', `${mcp.bridgePath} (${mcp.bridgeInstalled ? 'installed' : 'not installed yet'})`);
  add('Claude Code (user scope)', mcp.claudeText);
  const folders = byId('mcp-folders');
  folders.replaceChildren(...mcp.workspaceFolders.map((folder) => make('li', undefined, folder)));
  byId('mcp-folders-block').hidden = mcp.workspaceFolders.length === 0;
  const note = byId('mcp-setup-note');
  note.hidden = mcp.setupNote === undefined;
  note.textContent = mcp.setupNote ?? '';
  byId('mcp-off-note').hidden = !mcp.serverOff || mcp.setupDisabled;
  for (const id of ['btn-setup-claude', 'btn-copy-claude', 'btn-copy-codex', 'btn-copy-json']) {
    byId<HTMLButtonElement>(id).disabled = mcp.setupDisabled;
  }
}

function renderFolders(folders: string[]): void {
  byId('folders-empty').hidden = folders.length !== 0;
  byId('folders-list').replaceChildren(
    ...folders.map((folder) => {
      const item = make('li');
      const head = make('div', 'row-head');
      head.append(make('span', undefined, folder), removeButton(`Remove board folder ${folder}`, { type: 'removeBoardFolder', value: folder }));
      item.append(head);
      return item;
    }),
  );
}

function renderWorkspaceBoards(section: ExtensionSettingsState['workspaceBoards']): void {
  byId('workspace-boards-note').hidden = section.trusted;
  byId('workspace-boards-none').hidden = section.folders.length !== 0;
  byId('workspace-boards-folders').replaceChildren(
    ...section.folders.map((folder) => {
      const block = make('div', 'workspace-folder');
      block.append(make('h3', undefined, folder.name), make('p', 'muted', folder.path));
      if (!folder.canEdit) {
        block.append(make('p', 'muted', 'Editing is available for local folders only.'));
      }
      if (folder.entries.length === 0) {
        block.append(make('p', 'muted', 'No boards listed for this folder.'));
      }
      const list = make('ul');
      for (const entry of folder.entries) {
        const item = make('li', entry.valid ? undefined : 'invalid');
        const head = make('div', 'row-head');
        head.append(make('span', undefined, entry.value));
        if (folder.canEdit) {
          head.append(removeButton(`Remove ${entry.value} from ${folder.name}`, { type: 'removeWorkspaceBoard', folderId: folder.id, value: entry.value }));
        }
        item.append(head);
        if (!entry.valid && entry.reason) {
          item.append(make('p', 'row-hint', entry.reason));
        }
        list.append(item);
      }
      block.append(list);
      if (folder.canEdit) {
        const add = make('button', 'secondary', 'Add folder');
        add.type = 'button';
        add.addEventListener('click', () => send({ type: 'addWorkspaceBoard', folderId: folder.id }));
        const actions = make('div', 'actions');
        actions.append(add);
        block.append(actions);
      }
      return block;
    }),
  );
}

function renderAssociations(associations: ExtensionSettingsState['associations']): void {
  byId('associations-empty').hidden = associations.length !== 0;
  byId('associations-list').replaceChildren(
    ...associations.map((association) => {
      const item = make('li');
      const head = make('div', 'row-head');
      head.append(
        make('span', 'row-label', association.mask),
        make('span', undefined, `${association.boardName} (${association.targetLabel})`),
        removeButton(`Remove ${association.mask} association`, { type: 'removeAssociation', mask: association.mask, target: association.target }),
      );
      item.append(head);
      return item;
    }),
  );
}

function renderState(state: ExtensionSettingsState): void {
  renderMcp(state.mcp);
  renderWorkspaceBoards(state.workspaceBoards);
  renderFolders(state.boardFolders);
  renderAssociations(state.associations);
  byId('content').hidden = false;
}

function showPageMessage(message: string | undefined): void {
  const element = byId('page-message');
  element.hidden = message === undefined;
  element.textContent = message ?? '';
}

byId<HTMLInputElement>('mcp-enabled').addEventListener('change', (event) => {
  send({ type: 'setMcpEnabled', enabled: (event.target as HTMLInputElement).checked });
});
const buttons: [string, PageCommand][] = [
  ['btn-setup-claude', { type: 'setupClaudeCode' }],
  ['btn-copy-claude', { type: 'copyClaudeCommand' }],
  ['btn-copy-codex', { type: 'copyCodexConfig' }],
  ['btn-copy-json', { type: 'copyJson' }],
  ['btn-recheck', { type: 'recheckClaude' }],
  ['btn-add-folder', { type: 'addBoardFolder' }],
];
for (const [id, command] of buttons) {
  byId(id).addEventListener('click', () => send(command));
}
byId('link-vscode-settings').addEventListener('click', (event) => {
  event.preventDefault();
  send({ type: 'openVsCodeSettings' });
});

window.addEventListener('message', (event) => {
  const message = parseHostMessage(event.data);
  if (!message) {
    return;
  }
  if (message.type === 'state') {
    showPageMessage(undefined);
    renderState(message.state);
  } else {
    showPageMessage(message.message);
  }
});

// The tab is not retained while hidden: ask for the state on load and on every show.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    send({ type: 'ready' });
  }
});
send({ type: 'ready' });
