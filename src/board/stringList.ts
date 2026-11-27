// Adapted from persephone `src/shared/board/normalize-string-list.ts` @ 7a20ab7d; may diverge.
// Pure: no `vscode` import.

export interface StringListOptions {
  map: (entry: string) => string;
  max?: number;
  accept?: (value: string, acceptedSoFar: readonly string[]) => boolean;
}

/** Map, de-duplicate and filter the string entries of a raw array. Never throws. */
export function normalizeStringList(raw: unknown, options: StringListOptions): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const values: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      continue;
    }
    const value = options.map(entry);
    if (!value || values.includes(value)) {
      continue;
    }
    if (options.accept && !options.accept(value, values)) {
      continue;
    }
    values.push(value);
    if (options.max !== undefined && values.length >= options.max) {
      break;
    }
  }
  return values;
}
