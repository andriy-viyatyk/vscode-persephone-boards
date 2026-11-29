// One job: classify the stored `workspaceBoards` strings for the Settings page (valid row, or invalid with a reason).
// Pure and lexical: no file system work and no `vscode` import. The validity rule is `normalizeWorkspaceEntry`.
import { normalizeWorkspaceEntry } from './workspaceBoardsSettings';

export interface WorkspaceEntryDescription {
  /** The stored string, unchanged (Remove matches it exactly). */
  value: string;
  valid: boolean;
  reason?: string;
}

const DRIVE_OR_UNC = /^([A-Za-z]:|[\\/]{2})/;

function invalidReason(raw: string): string {
  const value = raw.trim();
  if (!value) {
    return 'Empty entry.';
  }
  if (value.startsWith('~') || value.includes('${') || value.startsWith('/') || value.startsWith('\\') || DRIVE_OR_UNC.test(value)) {
    return 'Absolute paths are not allowed here. Use a path relative to the workspace folder.';
  }
  let depth = 0;
  for (const segment of value.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      depth--;
      if (depth < 0) {
        return 'The path leaves the workspace folder.';
      }
    } else {
      depth++;
    }
  }
  return 'Not a valid relative path.';
}

/** One description per stored entry, in order. */
export function describeWorkspaceEntries(list: readonly string[]): WorkspaceEntryDescription[] {
  return list.map((value) => (normalizeWorkspaceEntry(value) === undefined ? { value, valid: false, reason: invalidReason(value) } : { value, valid: true }));
}
