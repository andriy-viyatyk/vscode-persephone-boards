// One job: parse the four-integer range argument `[startLine, startCharacter, endLine, endCharacter]`
// (0-based, the same numbers as `{ "$range": [...] }`). Pure: no `vscode` import.

export type Range4 = [number, number, number, number];

export const MAX_RANGES = 20;
const EXAMPLE = '[0, 0, 0, 10]';

/** `{ "$range": [...] }` (the form `commands.execute` revives) is the same as the plain array. */
function unwrap(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === '$range') {
      return (value as { $range: unknown }).$range;
    }
  }
  return value;
}

function isRange(value: unknown): boolean {
  return Array.isArray(value) && value.length === 4 && value.every((item) => typeof item === 'number');
}

export function parseRange(raw: unknown, name: string): Range4 {
  const value = unwrap(raw);
  if (!Array.isArray(value) || value.length !== 4 || !value.every((item) => typeof item === 'number' && Number.isInteger(item) && item >= 0)) {
    throw new Error(`"${name}" must be [startLine, startCharacter, endLine, endCharacter], four non-negative integers (0-based), got ${JSON.stringify(raw)}. Also accepted: { "$range": ${EXAMPLE} }. Example: ${EXAMPLE}`);
  }
  return value as Range4;
}

/** One range, or a non-empty array of ranges (at most 20). */
export function parseRanges(raw: unknown, name: string): Range4[] {
  const value = unwrap(raw);
  if (isRange(value)) {
    return [parseRange(value, name)];
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_RANGES) {
    throw new Error(`"${name}" must be a range or an array of 1 to ${MAX_RANGES} ranges, got ${JSON.stringify(value)}. Example: ${EXAMPLE} or [${EXAMPLE}, [2, 0, 2, 5]]`);
  }
  return value.map((item, index) => parseRange(item, `${name}[${index}]`));
}
