// One job: build the snapshot outline text and issue refs for it (D5, D7). DOM-free (via env).
import {
  MAX_NODE_VISITS,
  MAX_REFS,
  PageCommandError,
  type ParsedSnapshotArgs,
  type SnapshotResult,
} from '../debug/pageCommandProtocol';
import type { PageEnv, PageNode } from './pageDom';
import { collapse, cut, isFormControl, isNamedByContent, nameOf, quote, roleOf, statesOf, wantsRef } from './pageNaming';
import type { RefTable } from './pageTargets';
import { hidesSelf, isHiddenPage, isSkippedTag, tagOf, walkVisibility } from './pageVisibility';

const TEXT_MAX = 120;
const HEADER_RESERVE = 140;

interface Sink {
  /** `compose(ref)` builds the line body (after `- `); a ref is only issued when the line is kept. */
  emit(depth: number, compose: (ref: string | undefined) => string, node: PageNode | undefined, wantsRef: boolean): void;
}

function directText(node: PageNode): string {
  let text = '';
  for (let index = 0; index < node.childNodes.length; index++) {
    const child = node.childNodes[index];
    if (child.nodeType === 3) {
      text += `${child.textContent ?? ''} `;
    }
  }
  return text;
}

export function takeSnapshot(args: ParsedSnapshotArgs, table: RefTable, env: PageEnv): SnapshotResult {
  let root: PageNode | null;
  if (args.selector !== undefined) {
    try {
      root = env.querySelector(args.selector);
    } catch (error) {
      throw new PageCommandError('invalid-selector', `invalid selector "${args.selector}": ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!root) {
      throw new PageCommandError('not-found', `no element matches "${args.selector}"`);
    }
  } else {
    root = env.documentBody();
    if (!root) {
      throw new PageCommandError('not-found', 'the page has no body yet');
    }
  }
  const unlaid = isHiddenPage(env);
  const checkSize = !unlaid;
  const number = table.begin();

  const lines: string[] = [];
  let used = HEADER_RESERVE;
  let omitted = 0;
  let closed = false;
  let firstRef = 0;
  let lastRef = 0;
  let refCount = 0;
  let refsCapped = false;
  let depthCut = false;
  let visits = 0;
  let stoppedByVisits = false;

  const sink: Sink = {
    emit: (depth, compose, node, wantsRefHere) => {
      if (closed) {
        omitted++;
        return;
      }
      const withRef = wantsRefHere && node !== undefined && refCount < MAX_REFS;
      if (wantsRefHere && !withRef) {
        refsCapped = true;
      }
      const next = table.peek();
      const line = `${'  '.repeat(depth)}- ${compose(withRef ? `e${next}` : undefined)}`;
      if (lines.length > 0 && used + line.length + 1 > args.maxLength) {
        closed = true;
        omitted++;
        return;
      }
      if (withRef && node) {
        table.issue(node);
        refCount++;
        firstRef = firstRef === 0 ? next : firstRef;
        lastRef = next;
      }
      used += line.length + 1;
      lines.push(line);
    },
  };

  const walkChildren = (node: PageNode, depth: number, suppressText: boolean, skipOwnText = false): void => {
    const children = node.childNodes;
    // Text takes the computed `visibility` of its parent element.
    const textHidden = hidesSelf(node, env);
    for (let index = 0; index < children.length; index++) {
      if (stoppedByVisits) {
        return;
      }
      const child = children[index];
      if (child.nodeType === 3) {
        if (!suppressText && !skipOwnText && !textHidden) {
          const text = collapse(child.textContent);
          if (text !== '') {
            sink.emit(depth, () => `text ${quote(cut(text, TEXT_MAX))}`, undefined, false);
          }
        }
      } else if (child.nodeType === 1) {
        walk(child, depth, suppressText);
      }
    }
  };

  const walk = (node: PageNode, depth: number, suppressText: boolean): void => {
    if (++visits > MAX_NODE_VISITS) {
      stoppedByVisits = true;
      return;
    }
    if (isSkippedTag(node)) {
      return;
    }
    const visibility = walkVisibility(node, env, checkSize);
    if (visibility === 'skip') {
      return;
    }
    if (visibility === 'transparent') {
      walkChildren(node, depth, suppressText);
      return;
    }
    const tag = tagOf(node);
    const ref = wantsRef(node, env);
    const role = roleOf(node);
    const byContent = isNamedByContent(node, ref);
    let name = nameOf(node, env, byContent);
    // A structural element with a role (listitem, cell, ...) is named by its own direct text, printed once.
    const ownTextName = name === '' && role !== undefined && !byContent && !isFormControl(node);
    if (ownTextName) {
      name = cut(collapse(directText(node)), 80);
    }
    const states = statesOf(node, name);
    const prints = role !== undefined || ref || states.length > 0;
    if (tag === 'body' || !prints) {
      walkChildren(node, depth, suppressText || tag === 'label');
      return;
    }
    if (depth >= args.maxDepth) {
      depthCut = true;
      return;
    }
    sink.emit(
      depth,
      (refText) => {
        const parts = [role ?? tag];
        if (name !== '') {
          parts.push(quote(name));
        }
        if (refText !== undefined) {
          parts.push(`[${refText}]`);
        }
        return [...parts, ...states].join(' ');
      },
      node,
      ref,
    );
    if (tag !== 'select') {
      walkChildren(node, depth + 1, byContent, ownTextName && name !== '');
    }
  };

  walk(root, 0, false);
  if (args.selector === undefined) {
    // The board chrome (toolbar and footer) is outside `<body>`: list it after the board so its controls get refs too.
    for (const chromeRoot of env.chromeRoots()) {
      walk(chromeRoot, 0, false);
    }
  }

  const title = collapse(env.title());
  const refsText = refCount === 0 ? '' : firstRef === lastRef ? `  e${firstRef}` : `  e${firstRef}-e${lastRef}`;
  const header = `snapshot #${number} ${quote(cut(title, 80))} ${refCount} refs${refsText}${unlaid ? ' (page not laid out, size check skipped)' : ''}`;
  const notes: string[] = [];
  if (omitted > 0) {
    notes.push(`... truncated: ${omitted} more lines (call snapshot with a selector or a smaller maxDepth)`);
  }
  if (depthCut) {
    notes.push(`... maxDepth ${args.maxDepth} reached; deeper elements are not shown`);
  }
  if (stoppedByVisits) {
    notes.push(`... stopped after ${MAX_NODE_VISITS} nodes`);
  }
  if (refsCapped) {
    notes.push(`... refs capped at ${MAX_REFS}`);
  }
  return {
    text: [header, ...lines, ...notes].join('\n'),
    refs: refCount,
    truncated: omitted > 0 || depthCut || stoppedByVisits,
    title,
  };
}
