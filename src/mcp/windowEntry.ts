// One job: the registry entry a window publishes, its validator and the registry folder. Read-only and shared with the
// bridge (which bundles it), so no `vscode` import and no writer here.
import * as os from 'os';
import * as path from 'path';

export interface WindowEntry {
  port: number;
  token: string;
  pid: number;
  workspaceFolders: string[];
  vscodeVersion?: string;
}

/** `~/.persephone-vscode`. */
export function persephoneHomeDir(): string {
  return path.join(os.homedir(), '.persephone-vscode');
}

/** `~/.persephone-vscode/windows`. */
export function registryDir(): string {
  return path.join(persephoneHomeDir(), 'windows');
}

/** The entry, or `undefined` when a field is missing or has the wrong type. */
export function parseWindowEntry(json: unknown): WindowEntry | undefined {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return undefined;
  }
  const record = json as Record<string, unknown>;
  const { port, token, pid, workspaceFolders, vscodeVersion } = record;
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return undefined;
  }
  if (typeof token !== 'string' || token === '') {
    return undefined;
  }
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    return undefined;
  }
  if (!Array.isArray(workspaceFolders) || workspaceFolders.some((folder) => typeof folder !== 'string')) {
    return undefined;
  }
  if (vscodeVersion !== undefined && typeof vscodeVersion !== 'string') {
    return undefined;
  }
  return { port, token, pid, workspaceFolders: workspaceFolders as string[], ...(vscodeVersion !== undefined ? { vscodeVersion } : {}) };
}
