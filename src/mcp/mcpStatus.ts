// One job: the read-only status of this window's MCP server and a tiny change-notifying store for it. The status
// deliberately has no token. No `vscode` import.
import type { WindowEntry } from './windowEntry';

export interface McpServerStatus {
  state: 'stopped' | 'starting' | 'running' | 'error';
  port?: number;
  workspaceFolders: string[];
  error?: string;
}

export const STOPPED_STATUS: McpServerStatus = { state: 'stopped', workspaceFolders: [] };

/** Only the port and the workspace folders of a registry entry; never the token. */
export function statusFromEntry(entry: Pick<WindowEntry, 'port' | 'workspaceFolders'>): McpServerStatus {
  return { state: 'running', port: entry.port, workspaceFolders: [...entry.workspaceFolders] };
}

function sameStatus(a: McpServerStatus, b: McpServerStatus): boolean {
  return (
    a.state === b.state &&
    a.port === b.port &&
    a.error === b.error &&
    a.workspaceFolders.length === b.workspaceFolders.length &&
    a.workspaceFolders.every((folder, index) => folder === b.workspaceFolders[index])
  );
}

export class McpStatusStore {
  private value: McpServerStatus = STOPPED_STATUS;
  private readonly listeners = new Set<() => void>();

  get(): McpServerStatus {
    return this.value;
  }

  /** Fires listeners only when the value changed. */
  set(next: McpServerStatus): void {
    if (sameStatus(this.value, next)) {
      return;
    }
    this.value = next;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  /** Same shape as `vscode.Event<void>`, without the import. */
  readonly onDidChange = (listener: () => void): { dispose(): void } => {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  };
}
