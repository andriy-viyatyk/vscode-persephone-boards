// Pure: no `vscode` import. Decides which board handles a file.
import type { BoardEntry } from './boardEntry';
import { matchesBoardMaskParts, matchesFileMask, normalizeFileMasks } from './fileMask';

/** mask -> board id. */
export type EditorAssociations = Readonly<Record<string, string>>;

export interface ResolveInput {
  /** Basename. */
  fileName: string;
  /** Parent folder path; undefined skips the folderMasks gate. */
  folder?: string;
  entries: readonly BoardEntry[];
  associations?: EditorAssociations;
}

export type BoardResolution =
  | { kind: 'board'; entry: BoardEntry; via: 'association' | 'match' }
  | { kind: 'choose'; candidates: BoardEntry[] }
  | { kind: 'none' };

function isUsable(entry: BoardEntry): boolean {
  return entry.status === 'ok' && entry.hasEntryHtml && entry.manifest !== undefined;
}

function fromAssociation(input: ResolveInput, usable: readonly BoardEntry[]): BoardEntry | undefined {
  const matches: { mask: string; entry: BoardEntry }[] = [];
  for (const [rawMask, boardId] of Object.entries(input.associations ?? {})) {
    const entry = usable.find((candidate) => candidate.id === boardId);
    if (!entry) {
      continue;
    }
    for (const mask of normalizeFileMasks([rawMask])) {
      if (matchesFileMask(input.fileName, mask)) {
        matches.push({ mask, entry });
      }
    }
  }
  matches.sort((a, b) => b.mask.length - a.mask.length || (a.mask < b.mask ? -1 : a.mask > b.mask ? 1 : 0));
  return matches[0]?.entry;
}

export function resolveBoardForFile(input: ResolveInput): BoardResolution {
  const usable = input.entries.filter(isUsable);
  const associated = fromAssociation(input, usable);
  if (associated) {
    return { kind: 'board', entry: associated, via: 'association' };
  }
  const candidates = usable.filter((entry) => {
    const manifest = entry.manifest!.manifest;
    return matchesBoardMaskParts(input.fileName, input.folder, manifest.fileMasks, manifest.folderMasks);
  });
  if (candidates.length === 0) {
    return { kind: 'none' };
  }
  const priority = (entry: BoardEntry): number => entry.manifest!.manifest.editorPriority;
  const top = Math.max(...candidates.map(priority));
  const tied = candidates.filter((entry) => priority(entry) === top);
  if (tied.length === 1) {
    return { kind: 'board', entry: tied[0], via: 'match' };
  }
  return { kind: 'choose', candidates: tied };
}
