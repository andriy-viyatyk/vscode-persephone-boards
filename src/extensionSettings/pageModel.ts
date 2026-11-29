// One job: build the state the extension Settings page renders from plain facts. Pure; no `vscode` import. The state
// never carries the MCP token (the status type has none).
import type { OwnedAssociation } from '../associations/editorAssociationsSettings';
import type { ClaudeRegistration } from '../mcp/setup/claudeRegistration';
import type { McpServerStatus } from '../mcp/mcpStatus';
import type { ExtensionSettingsState } from './pageProtocol';
import { describeWorkspaceEntries } from './workspaceBoardsView';

export interface ExtensionSettingsFacts {
  mcpEnabled: boolean;
  status: McpServerStatus;
  bridge: { path: string; installed: boolean };
  claude: ClaudeRegistration;
  /** `vscode.env.remoteName`. */
  remote: string | undefined;
  folders: readonly string[];
  workspaceFolders: readonly { id: string; name: string; path: string; canEdit: boolean; entries: readonly string[] }[];
  workspaceTrusted: boolean;
  associations: readonly OwnedAssociation[];
  boardNameOf: (boardId: string) => string | undefined;
}

export function statusText(status: McpServerStatus): string {
  switch (status.state) {
    case 'running':
      return `Running on 127.0.0.1:${status.port ?? '?'}`;
    case 'starting':
      return 'Starting';
    case 'error':
      return `Error: ${status.error ?? 'the server could not start'}`;
    case 'stopped':
      return 'Stopped';
  }
}

export function claudeText(claude: ClaudeRegistration): string {
  switch (claude.state) {
    case 'registered':
      return 'Registered in Claude Code (user scope)';
    case 'notRegistered':
      return 'Not found in your Claude Code user settings';
    case 'unknown':
      return claude.reason ? `Unknown: ${claude.reason}` : 'Unknown';
  }
}

export function buildExtensionSettingsState(facts: ExtensionSettingsFacts): ExtensionSettingsState {
  const remote = facts.remote !== undefined;
  return {
    mcp: {
      enabled: facts.mcpEnabled,
      statusState: facts.status.state,
      statusText: statusText(facts.status),
      workspaceFolders: [...facts.status.workspaceFolders],
      bridgePath: facts.bridge.path,
      bridgeInstalled: facts.bridge.installed,
      claudeState: facts.claude.state,
      claudeText: claudeText(facts.claude),
      setupDisabled: remote,
      setupNote: remote ? 'MCP setup works for local windows only: agents on your machine cannot reach a remote window.' : undefined,
      serverOff: !facts.mcpEnabled,
    },
    workspaceBoards: {
      trusted: facts.workspaceTrusted,
      folders: facts.workspaceFolders.map((folder) => ({
        id: folder.id,
        name: folder.name,
        path: folder.path,
        canEdit: folder.canEdit,
        entries: describeWorkspaceEntries(folder.entries),
      })),
    },
    boardFolders: [...facts.folders],
    associations: facts.associations.map((association) => ({
      mask: association.mask,
      boardId: association.boardId,
      boardName: facts.boardNameOf(association.boardId) ?? 'unknown board',
      target: association.target,
      targetLabel: association.target === 'user' ? 'User' : 'Workspace',
    })),
  };
}
