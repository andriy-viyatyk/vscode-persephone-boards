// One job: the elements that hold the board chrome while it is up, for the agent page tools. The chrome lives in a shadow root,
// which `document.querySelector` and the body walk of the page commands do not enter, so `pageDomEnv.ts` reads these roots too.
// Same bundle as the chrome host, so a plain import; empty whenever no bar is shown. DOM-free (structural nodes only).
import type { PageNode } from '../../pageDom';

let roots: readonly PageNode[] = [];

/** Replaces the registered roots (the toolbar and footer containers, plus an open menu popup lives inside the toolbar). */
export function setChromeRoots(next: readonly PageNode[]): void {
  roots = next;
}

export function getChromeRoots(): readonly PageNode[] {
  return roots;
}
