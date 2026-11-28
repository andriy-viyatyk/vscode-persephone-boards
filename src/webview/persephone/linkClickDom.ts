// The DOM half of the link routing: window `click` (and middle-button `auxclick`) on the nearest `a[href]` calls
// `openRawLink` with the resolved URL. Skipped when the board already called `preventDefault()`. Excluded from the root
// `tsc` (DOM types); the webview project checks it.
import { shouldRouteLink } from './linkRouting';

export function installLinkRouting(openRawLink: (href: string) => Promise<void>): void {
  const route = (event: MouseEvent): void => {
    if (event.defaultPrevented) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target ? target.closest('a[href]') : null;
    if (!(anchor instanceof HTMLAnchorElement)) {
      return;
    }
    if (!shouldRouteLink(anchor.href, document.baseURI)) {
      return;
    }
    event.preventDefault();
    void openRawLink(anchor.href);
  };
  window.addEventListener('click', route);
  window.addEventListener('auxclick', (event: MouseEvent) => {
    if (event.button === 1) {
      route(event);
    }
  });
}
