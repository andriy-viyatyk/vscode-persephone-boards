// The trust prompt wording. Board name and folder come from an untrusted manifest, so they are
// sanitised: no control or line-separator characters, bounded length. Pure: no `vscode` import.
import type { BoardEntry, BoardSourceKind } from '../board/boardEntry';
import { describeRequest, type PrivilegedRequest } from '../board/boardPermissions';

const SOURCE_LABELS: Record<BoardSourceKind, string> = { workspace: 'Workspace', folders: 'All Workspaces', global: 'User' };
const MAX_NAME = 80;
const MAX_FOLDER = 300;

/** Strips control characters, bidi marks and Unicode line separators, collapses whitespace, truncates. */
export function sanitizeForPrompt(text: string, maxLength: number): string {
  const cleaned = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3)}...` : cleaned;
}

export interface TrustPromptText {
  message: string;
  detail: string;
}

export function buildTrustPromptText(
  entry: Pick<BoardEntry, 'name' | 'source'>,
  request: PrivilegedRequest,
  folder: string,
): TrustPromptText {
  const name = sanitizeForPrompt(entry.name, MAX_NAME) || 'this board';
  const lines = [`Source: ${SOURCE_LABELS[entry.source]} -- ${sanitizeForPrompt(folder, MAX_FOLDER)}`];
  if (entry.source === 'workspace') {
    lines.push('This board comes from the workspace you opened.');
  }
  lines.push('This board asks to:');
  for (const line of describeRequest(request)) {
    lines.push(` - ${line}`);
  }
  lines.push('You can take this back with "Persephone Boards: Reset Board Permissions...".');
  return { message: `Allow "${name}" to use extra permissions?`, detail: lines.join('\n') };
}

export function toastMessage(entry: Pick<BoardEntry, 'name'>): string {
  return `"${sanitizeForPrompt(entry.name, MAX_NAME) || 'A board'}" asks for extra permissions.`;
}
