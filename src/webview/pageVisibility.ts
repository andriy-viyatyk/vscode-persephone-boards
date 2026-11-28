// One job: the "is this element visible" rules (D6). Computed style and rect come from the env.
import type { PageEnv, PageNode } from './pageDom';

const SKIPPED_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'template', 'noscript', 'head', 'meta', 'link', 'title', 'base']);

export function tagOf(node: PageNode): string {
  return typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';
}

export function isSkippedTag(node: PageNode): boolean {
  return SKIPPED_TAGS.has(tagOf(node));
}

/** True when the whole page has no layout (a hidden webview may report zero rects): the size rule is then off. */
export function isHiddenPage(env: PageEnv): boolean {
  const body = env.documentBody();
  if (!body) {
    return false;
  }
  const rect = env.getRect(body);
  return rect.width === 0 && rect.height === 0;
}

/** Rules that hide an element and its whole subtree. */
export function hidesSubtree(node: PageNode, env: PageEnv): boolean {
  if (isSkippedTag(node) || node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')) {
    return true;
  }
  if (tagOf(node) === 'input' && (node.getAttribute('type') ?? '').toLowerCase() === 'hidden') {
    return true;
  }
  return env.getStyle(node).display === 'none';
}

/** `visibility: hidden | collapse` hides only the element itself; a child may still be visible. */
export function hidesSelf(node: PageNode, env: PageEnv): boolean {
  const visibility = env.getStyle(node).visibility;
  return visibility === 'hidden' || visibility === 'collapse';
}

function hasZeroRect(node: PageNode, env: PageEnv): boolean {
  const rect = env.getRect(node);
  return rect.width === 0 && rect.height === 0;
}

/** A zero-size element is only "visible" through a descendant that is. */
function hasVisibleDescendant(node: PageNode, env: PageEnv, checkSize: boolean): boolean {
  const children = node.childNodes;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child.nodeType === 1 && ownVisible(child, env, checkSize)) {
      return true;
    }
  }
  return false;
}

function ownVisible(node: PageNode, env: PageEnv, checkSize: boolean): boolean {
  if (hidesSubtree(node, env) || hidesSelf(node, env)) {
    return false;
  }
  if (checkSize && hasZeroRect(node, env)) {
    return hasVisibleDescendant(node, env, checkSize);
  }
  return true;
}

/** Visible as an action target: no ancestor hides its subtree, and the element itself passes the own rules. */
export function isVisible(node: PageNode, env: PageEnv, checkSize: boolean = !isHiddenPage(env)): boolean {
  for (let ancestor = node.parentNode; ancestor && ancestor.nodeType === 1; ancestor = ancestor.parentNode) {
    if (hidesSubtree(ancestor, env)) {
      return false;
    }
  }
  return ownVisible(node, env, checkSize);
}

export type WalkVisibility = 'skip' | 'transparent' | 'visible';

/**
 * How the snapshot walker treats an element: `skip` (element and subtree), `transparent` (not shown itself, its
 * children are judged on their own: `visibility:hidden`, `display: contents`-like zero-size wrappers), `visible`.
 */
export function walkVisibility(node: PageNode, env: PageEnv, checkSize: boolean): WalkVisibility {
  if (hidesSubtree(node, env)) {
    return 'skip';
  }
  if (hidesSelf(node, env)) {
    return 'transparent';
  }
  if (checkSize && hasZeroRect(node, env)) {
    return hasVisibleDescendant(node, env, checkSize) ? 'transparent' : 'skip';
  }
  return 'visible';
}
