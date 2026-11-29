// One job: the checks every synthetic action makes before it acts: the target is connected, visible and enabled, and a link
// that would leave the board is not followed.
import { PageCommandError } from '../debug/pageCommandProtocol';
import type { PageEnv, PageNode } from './pageDom';
import { isDisabled, quote } from './pageNaming';
import { isVisible, tagOf } from './pageVisibility';

/** `force` skips the visible and enabled checks; a node that left the page is never actionable. */
export function requireActionable(node: PageNode, env: PageEnv, target: string, force = false): void {
  if (node.isConnected === false) {
    throw new PageCommandError('stale-ref', `${target} is no longer in the page; call snapshot again`);
  }
  if (force) {
    return;
  }
  if (!isVisible(node, env)) {
    throw new PageCommandError('not-visible', `${target} is not visible; scroll to it or open the section that contains it`);
  }
  if (isDisabled(node)) {
    throw new PageCommandError('disabled', `${target} is disabled`);
  }
}

/** The `<a href>` the node is, or sits inside. */
export function enclosingAnchor(node: PageNode): PageNode | undefined {
  for (let current: PageNode | null = node; current && current.nodeType === 1; current = current.parentNode) {
    if (tagOf(current) === 'a' && current.hasAttribute('href')) {
      return current;
    }
  }
  return undefined;
}

/** True when following the href would leave the page: any scheme, `//host`, a root-relative or `..` path. */
export function isExternalHref(href: string): boolean {
  const value = href.trim();
  if (value === '' || value.startsWith('#')) {
    return false;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//') || value.startsWith('/') || value.startsWith('\\')) {
    return true;
  }
  return value.split(/[?#]/)[0].split('/').includes('..');
}

/** Throws `external-link` when the node is, or sits inside, a link that leaves the board. */
export function refuseExternalLink(node: PageNode, described: string): void {
  const anchor = enclosingAnchor(node);
  const href = anchor?.getAttribute('href');
  if (anchor && href !== null && href !== undefined && isExternalHref(href)) {
    throw new PageCommandError(
      'external-link',
      `${described} links to ${quote(href)}, which leaves the board; not clicked (the href is shown in the snapshot)`,
    );
  }
}
