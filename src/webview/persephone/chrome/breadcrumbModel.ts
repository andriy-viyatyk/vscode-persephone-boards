// One job: the breadcrumb rules of Persephone's toolbar control, as pure functions: segment splitting
// (`renderer/core/utils/utils.ts:40-52` `splitWithSeparators`, with trim), the part list of `BreadcrumbView.ts:98-125`
// and the path a click on an ancestor emits (`BreadcrumbView.ts:132-148`). DOM-free.

export interface BreadcrumbPart {
  key: string;
  part: 'root' | 'separator' | 'segment';
  text: string;
  current: boolean;
  segmentIndex?: number;
}

/** Splits on ANY character of `separators`, trims, drops empty segments. */
export function splitWithSeparators(text: string, separators: string): string[] {
  const escaped = separators.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .split(new RegExp(`[${escaped}]`))
    .map((part) => part.trim())
    .filter((part) => part);
}

/** Root, then a separator glyph (`>`) and a segment per path segment; the last segment (or the root when empty) is current. */
export function breadcrumbParts(rootLabel: string, value: string, separators: string): BreadcrumbPart[] {
  const segments = value ? splitWithSeparators(value, separators) : [];
  const parts: BreadcrumbPart[] = [{ key: 'root', part: 'root', text: rootLabel, current: segments.length === 0 }];
  segments.forEach((segment, index) => {
    parts.push({ key: `separator:${index}`, part: 'separator', text: '>', current: false });
    parts.push({ key: `segment:${index}`, part: 'segment', text: segment, current: index === segments.length - 1, segmentIndex: index });
  });
  return parts;
}

/**
 * What a click on a part emits: `""` for a non-current root, the first segments joined with `separators[0]` for a non-current
 * ancestor, `undefined` (emit nothing) for the current part, a separator or an out-of-range index.
 */
export function breadcrumbClickValue(
  part: 'root' | 'separator' | 'segment',
  current: boolean,
  segmentIndex: number,
  value: string,
  separators: string,
): string | undefined {
  if (part === 'root') {
    return current ? undefined : '';
  }
  if (part !== 'segment' || current) {
    return undefined;
  }
  const segments = value ? splitWithSeparators(value, separators) : [];
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= segments.length - 1) {
    return undefined;
  }
  return segments.slice(0, segmentIndex + 1).join(separators[0]);
}
