// The manifest `languages` declaration (`{ folder, default }`), normalised like Persephone's `normalizeBoardLanguages`
// (`shared/i18n/board-pack.ts:15-30`). Manifest rules live in `src/board/`; the manifest itself carries the raw value.
// Pure: no `vscode` import.

export interface BoardLanguages {
  /** Board-relative folder holding `<code>.json` packs (default `lang`). */
  folder: string;
  /** Canonical code of the default pack (default `en`). */
  default: string;
}

/** A board-relative path without drive, leading slash, `.` or `..` segments; `null` when unusable (`shared/guides/mounted-source.ts:38-48`). */
export function normalizeBoardRelativePath(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (/^[A-Za-z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    return null;
  }
  const unified = trimmed.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!unified) {
    return null;
  }
  const segments = unified.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return null;
  }
  return segments.join('/');
}

/** `undefined` when the declaration is absent or malformed (the board then has no message tables). */
export function normalizeBoardLanguages(raw: unknown): BoardLanguages | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const candidate = raw as Record<string, unknown>;
  const folder = candidate.folder === undefined ? 'lang' : normalizeBoardRelativePath(candidate.folder);
  const defaultCode = candidate.default === undefined ? 'en' : candidate.default;
  if (!folder || typeof defaultCode !== 'string' || !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(defaultCode)) {
    return undefined;
  }
  try {
    const canonical = Intl.getCanonicalLocales(defaultCode)[0];
    return canonical ? { folder, default: canonical } : undefined;
  } catch {
    return undefined;
  }
}
