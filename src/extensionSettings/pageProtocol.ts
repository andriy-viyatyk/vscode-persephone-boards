// The messages between the extension Settings page and the extension host, and their validation. The host treats
// every page message as untrusted; the page validates host messages too. Pure and DOM-free: compiled by the root program
// and by the webview program. No `vscode` import. Nothing here carries the MCP token.

/** Parser cap for a path or a mask; far above any real value. */
export const MAX_VALUE_LENGTH = 4096;

export type AssociationScope = 'user' | 'workspace';

export type PageCommand =
  | { type: 'ready' }
  | { type: 'setMcpEnabled'; enabled: boolean }
  | { type: 'setupClaudeCode' }
  | { type: 'copyClaudeCommand' }
  | { type: 'copyCodexConfig' }
  | { type: 'copyJson' }
  | { type: 'recheckClaude' }
  | { type: 'addBoardFolder' }
  | { type: 'removeBoardFolder'; value: string }
  | { type: 'addWorkspaceBoard'; folderId: string }
  | { type: 'removeWorkspaceBoard'; folderId: string; value: string }
  | { type: 'removeAssociation'; mask: string; target: AssociationScope }
  | { type: 'openVsCodeSettings' };

export interface McpSection {
  enabled: boolean;
  statusState: 'stopped' | 'starting' | 'running' | 'error';
  statusText: string;
  workspaceFolders: string[];
  bridgePath: string;
  bridgeInstalled: boolean;
  claudeState: 'registered' | 'notRegistered' | 'unknown';
  claudeText: string;
  /** The setup and copy buttons cannot work (a remote window). */
  setupDisabled: boolean;
  setupNote?: string;
  /** The server is switched off: a copied config cannot connect yet. */
  serverOff: boolean;
}

export interface AssociationRow {
  mask: string;
  boardId: string;
  boardName: string;
  target: AssociationScope;
  targetLabel: string;
}

export interface WorkspaceEntryRow {
  value: string;
  valid: boolean;
  reason?: string;
}

export interface WorkspaceFolderSection {
  /** The folder URI string; the host resolves it against its own folders. */
  id: string;
  name: string;
  path: string;
  /** Local `file` folders only. */
  canEdit: boolean;
  entries: WorkspaceEntryRow[];
}

export interface WorkspaceBoardsSection {
  trusted: boolean;
  folders: WorkspaceFolderSection[];
}

export interface ExtensionSettingsState {
  mcp: McpSection;
  workspaceBoards: WorkspaceBoardsSection;
  boardFolders: string[];
  associations: AssociationRow[];
}

export type HostMessage = { type: 'state'; state: ExtensionSettingsState } | { type: 'pageError'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_VALUE_LENGTH;
}

function isScope(value: unknown): value is AssociationScope {
  return value === 'user' || value === 'workspace';
}

/** Validates one page message; undefined when it is not exactly one of the known commands. */
export function parsePageCommand(raw: unknown): PageCommand | undefined {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    return undefined;
  }
  switch (raw.type) {
    case 'ready':
    case 'setupClaudeCode':
    case 'copyClaudeCommand':
    case 'copyCodexConfig':
    case 'copyJson':
    case 'recheckClaude':
    case 'addBoardFolder':
    case 'openVsCodeSettings':
      return { type: raw.type };
    case 'setMcpEnabled':
      return typeof raw.enabled === 'boolean' ? { type: 'setMcpEnabled', enabled: raw.enabled } : undefined;
    case 'removeBoardFolder':
      return boundedString(raw.value) ? { type: 'removeBoardFolder', value: raw.value } : undefined;
    case 'addWorkspaceBoard':
      return boundedString(raw.folderId) ? { type: 'addWorkspaceBoard', folderId: raw.folderId } : undefined;
    case 'removeWorkspaceBoard':
      return boundedString(raw.folderId) && boundedString(raw.value) ? { type: 'removeWorkspaceBoard', folderId: raw.folderId, value: raw.value } : undefined;
    case 'removeAssociation':
      return boundedString(raw.mask) && isScope(raw.target) ? { type: 'removeAssociation', mask: raw.mask, target: raw.target } : undefined;
    default:
      return undefined;
  }
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validMcp(value: unknown): value is McpSection {
  return (
    isRecord(value) &&
    typeof value.enabled === 'boolean' &&
    (value.statusState === 'stopped' || value.statusState === 'starting' || value.statusState === 'running' || value.statusState === 'error') &&
    typeof value.statusText === 'string' &&
    stringArray(value.workspaceFolders) &&
    typeof value.bridgePath === 'string' &&
    typeof value.bridgeInstalled === 'boolean' &&
    (value.claudeState === 'registered' || value.claudeState === 'notRegistered' || value.claudeState === 'unknown') &&
    typeof value.claudeText === 'string' &&
    typeof value.setupDisabled === 'boolean' &&
    (value.setupNote === undefined || typeof value.setupNote === 'string') &&
    typeof value.serverOff === 'boolean'
  );
}

function validAssociation(value: unknown): value is AssociationRow {
  return (
    isRecord(value) &&
    typeof value.mask === 'string' &&
    typeof value.boardId === 'string' &&
    typeof value.boardName === 'string' &&
    isScope(value.target) &&
    typeof value.targetLabel === 'string'
  );
}

function validWorkspaceEntry(value: unknown): value is WorkspaceEntryRow {
  return isRecord(value) && typeof value.value === 'string' && typeof value.valid === 'boolean' && (value.reason === undefined || typeof value.reason === 'string');
}

function validWorkspaceFolder(value: unknown): value is WorkspaceFolderSection {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.path === 'string' &&
    typeof value.canEdit === 'boolean' &&
    Array.isArray(value.entries) &&
    value.entries.every(validWorkspaceEntry)
  );
}

function validWorkspaceBoards(value: unknown): value is WorkspaceBoardsSection {
  return isRecord(value) && typeof value.trusted === 'boolean' && Array.isArray(value.folders) && value.folders.every(validWorkspaceFolder);
}

function validState(value: unknown): value is ExtensionSettingsState {
  return (
    isRecord(value) &&
    validMcp(value.mcp) &&
    validWorkspaceBoards(value.workspaceBoards) &&
    stringArray(value.boardFolders) &&
    Array.isArray(value.associations) &&
    value.associations.every(validAssociation)
  );
}

/** Page-side validation of a host message; undefined for anything malformed. */
export function parseHostMessage(raw: unknown): HostMessage | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  if (raw.type === 'state') {
    return validState(raw.state) ? { type: 'state', state: raw.state } : undefined;
  }
  if (raw.type === 'pageError') {
    return typeof raw.message === 'string' ? { type: 'pageError', message: raw.message } : undefined;
  }
  return undefined;
}
