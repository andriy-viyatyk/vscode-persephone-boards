// Which `<a href>` clicks the shim routes to `openRawLink` (Persephone's `frame-behaviours.ts:33-46`, plus ours: links that
// stay inside the board page are not external). DOM-free: the DOM listener is `linkClickDom.ts`.

function originOf(href: string): string | undefined {
  try {
    const url = new URL(href);
    return `${url.protocol}//${url.host}`;
  } catch {
    return undefined;
  }
}

/** `href` is the resolved absolute URL (`anchor.href`); `baseUri` is `document.baseURI`. */
export function shouldRouteLink(href: string, baseUri: string): boolean {
  if (!href) {
    return false;
  }
  const lower = href.toLowerCase();
  if (lower.startsWith('board://') || lower.startsWith('javascript:')) {
    return false;
  }
  const origin = originOf(href);
  if (origin !== undefined && origin === originOf(baseUri)) {
    return false; // in-board navigation (the analogue of `board://`) and in-page `#x` anchors
  }
  return true;
}
