// Adapted from persephone `src/shared/board/board-masks.ts` @ 7a20ab7d; may diverge.
// Divergence: only fileMasks / folderMasks / contentMasks and the claim rule are ported (no
// folderEditorMasks, browserUrlMasks, untitled-name helper).
// Pure: no `vscode` import.
import { normalizeStringList } from './stringList';

/** Longest accepted `contentMasks` entry. */
const MAX_CONTENT_MASK_CHARS = 500;
/** How much of a document a content mask is tested against. */
const CONTENT_MATCH_LIMIT = 64 * 1024;

/**
 * Trim + lowercase + dedupe. A mask without wildcards: leading `.` becomes `*.ext`, no dot becomes
 * `*.name`, a mask with a dot stays exact. Quirk kept from Persephone: an extensionless file name
 * such as `Makefile` is coerced to `*.makefile`.
 */
export function normalizeFileMasks(raw: unknown): string[] {
  return normalizeStringList(raw, {
    map: (entry) => {
      let mask = entry.trim().toLowerCase();
      if (!mask) {
        return '';
      }
      if (!mask.includes('*') && !mask.includes('?')) {
        if (mask.startsWith('.')) {
          mask = '*' + mask;
        } else if (!mask.includes('.')) {
          mask = '*.' + mask;
        }
      }
      return mask;
    },
  });
}

function maskToRegExp(mask: string): RegExp {
  const escaped = mask.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const body = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 'i');
}

/** True iff `fileName` (a basename) matches the already-normalized glob `mask`. */
export function matchesFileMask(fileName: string, mask: string): boolean {
  return maskToRegExp(mask).test(fileName);
}

/**
 * Lowercase, trimmed, deduped folder globs with `/` separators, no leading `./` or slashes and no
 * trailing slash. No bare-name coercion.
 */
export function normalizeFolderMasks(raw: unknown): string[] {
  return normalizeStringList(raw, {
    map: (entry) =>
      entry
        .trim()
        .toLowerCase()
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .replace(/\/+$/, ''),
  });
}

/** Stands in for `**` while the single-`*` pass runs (NUL cannot occur in a path). */
const GLOB_SENTINEL = '\u0000';

/** Folder glob compiled into a case-insensitive RegExp anchored at the END of the path. */
function folderMaskToRegExp(mask: string): RegExp {
  const escaped = mask.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const body = escaped
    .replace(/\*\*/g, GLOB_SENTINEL)
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(new RegExp(GLOB_SENTINEL, 'g'), '.*');
  return new RegExp(`(?:^|/)${body}$`, 'i');
}

/** True iff `folderPath` (a file's parent folder) matches the normalized folder glob `mask`. */
export function matchesFolderMask(folderPath: string, mask: string): boolean {
  const normalized = folderPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) {
    return false;
  }
  return folderMaskToRegExp(mask).test(normalized);
}

const contentMaskCache = new Map<string, RegExp | null>();

function compileContentMask(mask: string): RegExp | null {
  const cached = contentMaskCache.get(mask);
  if (cached !== undefined) {
    return cached;
  }
  let compiled: RegExp | null;
  try {
    compiled = new RegExp(mask, 'i');
  } catch {
    compiled = null;
  }
  contentMaskCache.set(mask, compiled);
  return compiled;
}

/** Regex sources: trimmed, non-empty, deduped, <= 500 chars and compilable. Never throws. */
export function normalizeContentMasks(raw: unknown): string[] {
  return normalizeStringList(raw, {
    map: (entry) => entry.trim(),
    accept: (value) => value.length <= MAX_CONTENT_MASK_CHARS && compileContentMask(value) !== null,
  });
}

/** True iff any mask matches the leading 64 KiB of `content`. */
export function matchesContentMasks(content: string, masks: readonly string[]): boolean {
  if (!content || masks.length === 0) {
    return false;
  }
  const head = content.length > CONTENT_MATCH_LIMIT ? content.slice(0, CONTENT_MATCH_LIMIT) : content;
  return masks.some((mask) => compileContentMask(mask)?.test(head) ?? false);
}

/**
 * Claim rule: the board claims a file iff some file mask matches the BASENAME and (no folder masks,
 * or the folder is unknown, or some folder mask matches). An unknown folder skips the gate.
 */
export function matchesBoardMaskParts(
  fileName: string,
  folder: string | undefined,
  fileMasks: readonly string[],
  folderMasks: readonly string[],
): boolean {
  if (!fileMasks.some((mask) => matchesFileMask(fileName, mask))) {
    return false;
  }
  if (folderMasks.length === 0 || folder === undefined) {
    return true;
  }
  return folderMasks.some((mask) => matchesFolderMask(folder, mask));
}

/**
 * True when a file mask means the same to our matcher and to VS Code's glob (used by
 * `workbench.editorAssociations`): only `*` and `?` wildcards over the basename. Masks with path
 * separators or other glob syntax are literal text for us but syntax for VS Code, so they are rejected.
 */
export function isEditableMask(mask: string): boolean {
  if (!mask || mask.includes('**')) {
    return false;
  }
  return !/[/{}[\]()|+^$\\!]/.test(mask);
}
