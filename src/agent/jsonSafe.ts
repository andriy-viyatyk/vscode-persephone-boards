// One job: turn any value into plain JSON for the agent. Duck-typed (Uri, Position, Range, Location),
// no `vscode` import. See US-023 "toJsonSafe rules".

export interface JsonSafeLimits {
  depth: number;
  items: number;
  stringChars: number;
}

export const DEFAULT_JSON_SAFE_LIMITS: JsonSafeLimits = { depth: 6, items: 100, stringChars: 2000 };

type Rec = Record<string, unknown>;

function isUriLike(value: Rec): boolean {
  return typeof value.scheme === 'string' && typeof value.fsPath === 'string' && typeof value.toString === 'function' && value.toString !== Object.prototype.toString;
}

function isPositionLike(value: Rec): boolean {
  return typeof value.line === 'number' && typeof value.character === 'number';
}

function isRangeLike(value: Rec): boolean {
  const { start, end } = value;
  return typeof start === 'object' && start !== null && typeof end === 'object' && end !== null && isPositionLike(start as Rec) && isPositionLike(end as Rec);
}

function convert(value: unknown, limits: JsonSafeLimits, depth: number, ancestors: Set<object>, inArray: boolean): unknown {
  switch (typeof value) {
    case 'string':
      return value.length > limits.stringChars ? `${value.slice(0, limits.stringChars)}…[${value.length} chars total]` : value;
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'boolean':
      return value;
    case 'bigint':
    case 'symbol':
      return String(value);
    case 'undefined':
      return inArray ? null : undefined;
    case 'function':
      return inArray ? '[function]' : undefined;
    default:
      break;
  }
  if (value === null) {
    return null;
  }
  const object = value as object;
  if (ancestors.has(object)) {
    return '[circular]';
  }
  const rec = object as Rec;
  if (object instanceof Date) {
    return Number.isNaN(object.getTime()) ? String(object) : object.toISOString();
  }
  if (object instanceof Error) {
    return { $error: object.message };
  }
  if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) {
    return { $bytes: object.byteLength };
  }
  if (isUriLike(rec)) {
    const uri: Rec = { $uri: (rec.toString as () => string).call(rec) };
    if (rec.scheme === 'file') {
      uri.fsPath = rec.fsPath;
    }
    return uri;
  }
  if (isPositionLike(rec)) {
    return { line: rec.line, character: rec.character };
  }
  if (depth >= limits.depth) {
    return { $truncated: 'depth' };
  }
  ancestors.add(object);
  try {
    const child = (item: unknown, inArr = false) => convert(item, limits, depth + 1, ancestors, inArr);
    if (isRangeLike(rec)) {
      return { start: child(rec.start), end: child(rec.end) };
    }
    if (rec.uri && rec.range && typeof rec.uri === 'object' && isUriLike(rec.uri as Rec) && isRangeLike(rec.range as Rec)) {
      return { uri: child(rec.uri), range: child(rec.range) };
    }
    if (Array.isArray(object) || object instanceof Set) {
      const all = Array.isArray(object) ? object : [...object];
      const out = all.slice(0, limits.items).map((item) => child(item, true));
      if (all.length > limits.items) {
        out.push(`[+${all.length - limits.items} more items]`);
      }
      return out;
    }
    const entries: [string, unknown][] =
      object instanceof Map
        ? [...object.entries()].map(([key, item]) => [String(key), item])
        : Object.keys(object)
            .filter((key) => !key.startsWith('_'))
            .map((key) => [key, rec[key]]);
    const out: Rec = {};
    const proto = Object.getPrototypeOf(object) as { constructor?: { name?: string } } | null;
    const isPlain = proto === null || proto === Object.prototype || object instanceof Map;
    if (!isPlain) {
      out.$type = proto?.constructor?.name ?? 'object';
    }
    let kept = 0;
    for (const [key, item] of entries) {
      if (kept >= limits.items) {
        out.$truncated = `+${entries.length - kept} more keys`;
        break;
      }
      const converted = child(item);
      if (converted !== undefined) {
        out[key] = converted;
        kept++;
      }
    }
    return out;
  } finally {
    ancestors.delete(object);
  }
}

export function toJsonSafe(value: unknown, limits: Partial<JsonSafeLimits> = {}): unknown {
  return convert(value, { ...DEFAULT_JSON_SAFE_LIMITS, ...limits }, 0, new Set(), false);
}
