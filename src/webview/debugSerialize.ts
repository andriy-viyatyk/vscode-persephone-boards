// One job: turn console arguments and error values into bounded, safe text. DOM-free (duck-typed) so it compiles in
// both TypeScript projects and is unit-tested from `src/test/`. Never throws: a hostile value prints a placeholder.
import { MAX_STACK_CHARS, MAX_TEXT_CHARS, clampText } from '../debug/debugProtocol';

export interface FormatLimits {
  /** Cut for the whole formatted text. */
  maxText: number;
  /** Cut for a string nested inside an object or array. */
  maxNestedString: number;
  /** Items shown of an array, map, set or object. */
  maxItems: number;
  maxDepth: number;
  /** `cause` chain depth for errors. */
  maxCauseDepth: number;
}

export const DEFAULT_FORMAT_LIMITS: FormatLimits = {
  maxText: MAX_TEXT_CHARS,
  maxNestedString: 200,
  maxItems: 20,
  maxDepth: 3,
  maxCauseDepth: 2,
};

const UNSERIALIZABLE = '[Unserializable]';

// Captured when the bootstrap runs, so a board that replaces them cannot change what the agent reads.
const stringify = JSON.stringify;
const isArray = Array.isArray;

interface NodeLike {
  nodeType: number;
  tagName?: unknown;
  id?: unknown;
  className?: unknown;
}

function describeNode(node: NodeLike): string | undefined {
  switch (node.nodeType) {
    case 1: {
      if (typeof node.tagName !== 'string') {
        return '<element>';
      }
      const id = typeof node.id === 'string' && node.id !== '' ? ` id="${node.id}"` : '';
      const className = typeof node.className === 'string' && node.className !== '' ? ` class="${node.className}"` : '';
      return `<${node.tagName.toLowerCase()}${id}${className}>`;
    }
    case 3:
      return '#text';
    case 8:
      return '#comment';
    case 9:
      return '#document';
    case 11:
      return '#document-fragment';
    default:
      return undefined;
  }
}

function formatNumber(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

/** `''` for a plain object, `undefined` for a null prototype, else the class name. */
function constructorName(value: object): string | undefined {
  const proto = Object.getPrototypeOf(value) as { constructor?: { name?: unknown } } | null;
  if (proto === null) {
    return undefined;
  }
  if (proto === Object.prototype) {
    return '';
  }
  const name = proto.constructor?.name;
  return typeof name === 'string' ? name : '';
}

function errorHeader(error: Error): string {
  const name = typeof error.name === 'string' ? error.name : 'Error';
  const message = typeof error.message === 'string' ? error.message : '';
  return message === '' ? name : `${name}: ${message}`;
}

function formatError(error: Error, limits: FormatLimits, causeDepth: number): string {
  const header = errorHeader(error);
  const stack = typeof error.stack === 'string' ? error.stack : '';
  let text = stack === '' ? header : stack.includes(header) ? stack : `${header}\n${stack}`;
  if (causeDepth < limits.maxCauseDepth) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause !== undefined) {
      const causeText = cause instanceof Error ? formatError(cause, limits, causeDepth + 1) : formatValue(cause, limits, 0, new WeakSet(), false);
      text += `\nCaused by: ${causeText}`;
    }
  }
  return text;
}

function withMore(parts: string[], total: number, limits: FormatLimits): string[] {
  return total > limits.maxItems ? [...parts, `... +${total - limits.maxItems} more`] : parts;
}

function formatObject(value: object, limits: FormatLimits, depth: number, path: WeakSet<object>): string {
  if (path.has(value)) {
    return '[Circular]';
  }
  if (value instanceof Error) {
    return formatError(value, limits, 0);
  }
  const node = value as Partial<NodeLike>;
  if (typeof node.nodeType === 'number') {
    const described = describeNode(node as NodeLike);
    if (described !== undefined) {
      return described;
    }
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }
  if (value instanceof RegExp) {
    return String(value);
  }
  const isArrayValue = isArray(value);
  if (depth >= limits.maxDepth) {
    return isArrayValue ? '[Array]' : '[Object]';
  }
  path.add(value);
  try {
    if (isArrayValue) {
      const parts: string[] = [];
      for (let index = 0; index < Math.min(value.length, limits.maxItems); index++) {
        parts.push(formatProperty(value, String(index), limits, depth, path));
      }
      return `[${withMore(parts, value.length, limits).join(', ')}]`;
    }
    if (value instanceof Map) {
      const parts: string[] = [];
      for (const [key, item] of value) {
        if (parts.length >= limits.maxItems) {
          break;
        }
        parts.push(`${formatValue(key, limits, depth + 1, path, true)} => ${formatValue(item, limits, depth + 1, path, true)}`);
      }
      return `Map(${value.size}) {${withMore(parts, value.size, limits).join(', ')}}`;
    }
    if (value instanceof Set) {
      const parts: string[] = [];
      for (const item of value) {
        if (parts.length >= limits.maxItems) {
          break;
        }
        parts.push(formatValue(item, limits, depth + 1, path, true));
      }
      return `Set(${value.size}) {${withMore(parts, value.size, limits).join(', ')}}`;
    }
    const keys = Object.keys(value);
    const parts = keys.slice(0, limits.maxItems).map((key) => `${key}: ${formatProperty(value, key, limits, depth, path)}`);
    const name = constructorName(value);
    const prefix = name === undefined ? '[Object: null prototype] ' : name === '' ? '' : `${name} `;
    const body = withMore(parts, keys.length, limits).join(', ');
    return body === '' ? `${prefix}{}` : `${prefix}{ ${body} }`;
  } finally {
    path.delete(value);
  }
}

/** One property or element; getters are never invoked and a throwing access prints a placeholder. */
function formatProperty(owner: object, key: string, limits: FormatLimits, depth: number, path: WeakSet<object>): string {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (descriptor && (descriptor.get || descriptor.set)) {
      return '[Getter]';
    }
    return formatValue(descriptor?.value, limits, depth + 1, path, true);
  } catch {
    return UNSERIALIZABLE;
  }
}

function formatValue(value: unknown, limits: FormatLimits, depth: number, path: WeakSet<object>, nested: boolean): string {
  try {
    switch (typeof value) {
      case 'string':
        return nested ? stringify(clampText(value, limits.maxNestedString)) : value;
      case 'number':
        return formatNumber(value);
      case 'bigint':
        return `${value}n`;
      case 'boolean':
        return String(value);
      case 'symbol':
        return String(value);
      case 'undefined':
        return 'undefined';
      case 'function':
        return `[Function ${value.name !== '' ? value.name : '(anonymous)'}]`;
      default:
        return value === null ? 'null' : formatObject(value as object, limits, depth, path);
    }
  } catch {
    return UNSERIALIZABLE;
  }
}

/** Console arguments as one line of text: top-level strings raw, everything else structured, joined by a space. */
export function formatArgs(args: readonly unknown[], limits: FormatLimits = DEFAULT_FORMAT_LIMITS): string {
  const parts = args.map((arg) => formatValue(arg, limits, 0, new WeakSet(), false));
  return clampText(parts.join(' '), limits.maxText);
}

/** A thrown or rejected value: a short `text` and, for errors, the `stack`. */
export function describeError(error: unknown, limits: FormatLimits = DEFAULT_FORMAT_LIMITS): { text: string; stack?: string } {
  try {
    if (error instanceof Error) {
      const stack = typeof error.stack === 'string' && error.stack !== '' ? clampText(error.stack, MAX_STACK_CHARS) : undefined;
      return { text: clampText(errorHeader(error), limits.maxText), stack };
    }
  } catch {
    return { text: UNSERIALIZABLE };
  }
  return { text: formatArgs([error], limits) };
}
