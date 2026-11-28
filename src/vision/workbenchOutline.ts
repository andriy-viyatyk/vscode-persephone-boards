// One job: an indented text outline of the workbench from the accessibility tree, with `w<N>` refs on clickable
// elements. `buildOutline` is pure (the tree is data); `takeOutline` fetches the tree over CDP. Webview content is
// never walked (a webview is one `Iframe` node) and editor text is not in the tree. No `vscode` import.
import type { SessionLike, Viewport } from './screenCdp';

export const DEFAULT_OUTLINE_LENGTH = 12_000;
export const MIN_OUTLINE_LENGTH = 1000;
export const MAX_OUTLINE_LENGTH = 30_000;
export const DEFAULT_OUTLINE_DEPTH = 12;
export const MAX_REFS = 400;
const NAME_LIMIT = 120;

export interface AxValue {
  value?: unknown;
}

export interface AxNode {
  nodeId: string;
  parentId?: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  properties?: { name: string; value?: AxValue }[];
  childIds?: string[];
  backendDOMNodeId?: number;
}

export interface RefEntry {
  backendNodeId: number;
  role: string;
  name: string;
}

export interface OutlineOptions {
  maxLength: number;
  maxDepth: number;
  title: string;
  viewport: Viewport;
}

export interface Outline {
  text: string;
  /** `w1`.. to the element; only the refs of lines that are in `text`. */
  refs: Map<string, RefEntry>;
  number: number;
  truncated: boolean;
}

const SKIPPED_ROLES: ReadonlySet<string> = new Set(['generic', 'none', 'InlineTextBox', 'LineBreak', 'presentation']);
const CLICKABLE_ROLES: ReadonlySet<string> = new Set([
  'button',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'link',
  'checkbox',
  'radio',
  'switch',
  'textbox',
  'searchbox',
  'combobox',
  'option',
  'slider',
  'spinbutton',
]);
const WEBVIEW_LINE = 'webview (board page or view: use screen.screenshot, or pages[...].snapshot)';

function tidy(value: unknown): string {
  // Private-use characters are icon-font glyphs (VS Code codicons): they render as icons and carry no text.
  const text = typeof value === 'string' ? value.replace(/[-]/g, '').replace(/\s+/g, ' ').trim() : '';
  return text.length > NAME_LIMIT ? `${text.slice(0, NAME_LIMIT)}...` : text;
}

function propertyValue(node: AxNode, name: string): unknown {
  return node.properties?.find((property) => property.name === name)?.value?.value;
}

function states(node: AxNode): string[] {
  const out: string[] = [];
  if (propertyValue(node, 'focused') === true) {
    out.push('focused');
  }
  if (propertyValue(node, 'selected') === true) {
    out.push('selected');
  }
  const checked = propertyValue(node, 'checked');
  if (checked === true || checked === 'true') {
    out.push('checked');
  } else if (checked === 'mixed') {
    out.push('mixed');
  }
  const expanded = propertyValue(node, 'expanded');
  if (expanded === true) {
    out.push('expanded');
  } else if (expanded === false) {
    out.push('collapsed');
  }
  if (propertyValue(node, 'disabled') === true) {
    out.push('disabled');
  }
  const level = propertyValue(node, 'level');
  if (typeof level === 'number') {
    out.push(`level ${level}`);
  }
  return out;
}

function wantsRef(node: AxNode, role: string): boolean {
  if (typeof node.backendDOMNodeId !== 'number' || propertyValue(node, 'disabled') === true) {
    return false;
  }
  return propertyValue(node, 'focusable') === true || CLICKABLE_ROLES.has(role);
}

interface Line {
  text: string;
  ref?: { number: number; entry: RefEntry };
}

export function buildOutline(nodes: readonly AxNode[], options: OutlineOptions, previousNumber: number): Outline {
  const number = previousNumber + 1;
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const root = nodes.find((node) => node.parentId === undefined) ?? nodes[0];
  const lines: Line[] = [];
  let refCount = 0;
  let refsCapped = false;
  let depthCut = false;

  const visit = (node: AxNode, depth: number, parentName: string): void => {
    const role = typeof node.role?.value === 'string' ? node.role.value : '';
    const name = tidy(node.name?.value);
    let emit = !node.ignored && role !== '' && !SKIPPED_ROLES.has(role);
    if (emit && role === 'StaticText' && (name === '' || name === parentName)) {
      emit = false;
    }
    if (role === 'Iframe' && !node.ignored) {
      lines.push({ text: `${'  '.repeat(depth)}- ${WEBVIEW_LINE}` });
      return;
    }
    let childDepth = depth;
    let childParentName = parentName;
    if (emit) {
      const parts = [`${'  '.repeat(depth)}- ${role}`];
      if (name !== '') {
        parts.push(JSON.stringify(name));
      }
      let ref: Line['ref'];
      if (wantsRef(node, role)) {
        if (refCount < MAX_REFS) {
          refCount++;
          ref = { number: refCount, entry: { backendNodeId: node.backendDOMNodeId as number, role, name } };
          parts.push(`[w${refCount}]`);
        } else {
          refsCapped = true;
        }
      }
      const flags = states(node);
      if (flags.length > 0) {
        parts.push(flags.join(' '));
      }
      lines.push({ text: parts.join(' '), ...(ref ? { ref } : {}) });
      childDepth = depth + 1;
      childParentName = name;
      if (depth >= options.maxDepth) {
        if ((node.childIds ?? []).length > 0) {
          depthCut = true;
        }
        return;
      }
    }
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId);
      if (child) {
        visit(child, childDepth, childParentName);
      }
    }
  };
  if (root) {
    visit(root, 0, '');
  }

  // Fit `maxLength`: lines are dropped from the end, with their refs.
  const kept: Line[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.text.length + 1 > options.maxLength) {
      break;
    }
    used += line.text.length + 1;
    kept.push(line);
  }
  const dropped = lines.length - kept.length;
  const refs = new Map<string, RefEntry>();
  for (const line of kept) {
    if (line.ref) {
      refs.set(`w${line.ref.number}`, line.ref.entry);
    }
  }
  const title = tidy(options.title);
  const refRange = refs.size > 0 ? `${refs.size} refs w1-w${refs.size}` : '0 refs';
  const header = `outline #${number} ${JSON.stringify(title)} ${refRange}, ${options.viewport.width}x${options.viewport.height} css px`;
  const footer: string[] = [];
  if (dropped > 0) {
    footer.push(`... truncated: ${dropped} more lines (raise maxLength or maxDepth)`);
  }
  if (depthCut) {
    footer.push(`... some nodes below depth ${options.maxDepth} are not shown (raise maxDepth)`);
  }
  if (refsCapped) {
    footer.push(`... refs capped at ${MAX_REFS}`);
  }
  return { text: [header, ...kept.map((line) => line.text), ...footer].join('\n'), refs, number, truncated: dropped > 0 || depthCut };
}

/** Fetches the accessibility tree of the workbench page and builds the outline. */
export async function takeOutline(
  session: SessionLike,
  options: { maxLength: number; maxDepth: number; viewport: Viewport },
  previousNumber: number,
): Promise<Outline> {
  await session.send('Accessibility.enable');
  try {
    const tree = (await session.send('Accessibility.getFullAXTree')) as { nodes?: AxNode[] } | undefined;
    const title = (await session.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })) as { result?: { value?: unknown } } | undefined;
    return buildOutline(tree?.nodes ?? [], { ...options, title: typeof title?.result?.value === 'string' ? title.result.value : '' }, previousNumber);
  } finally {
    await session.send('Accessibility.disable').catch(() => undefined);
  }
}
