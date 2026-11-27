// Pure: no `vscode` import. Builds the document a board panel renders (CSP, <base>, bootstrap).

export type NetworkAccess = false | 'internet' | 'full';

/**
 * The CSP applied to every board document. See US-005 Finding 2: no nonce (it would disable 'unsafe-inline').
 * `network` (the granted mode): `"internet"` widens only display loads (img, media, font) to `https:`; page fetch / XHR /
 * WebSocket stay blocked because CSP cannot filter by address (data goes through the address-checked host `network.fetch`).
 * `"full"` also widens `connect-src`. Script and style sources never widen.
 */
export function buildBoardCsp(cspSource: string, network: NetworkAccess = false): string {
  const display = network === 'full' ? ' https: http:' : network === 'internet' ? ' https:' : '';
  const connect = network === 'full' ? ' https: http: wss: ws:' : '';
  return [
    `default-src 'none'`,
    `script-src ${cspSource} 'unsafe-inline' 'wasm-unsafe-eval'`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `img-src ${cspSource} data: blob:${display}`,
    `font-src ${cspSource} data:${display}`,
    `media-src ${cspSource} blob:${display}`,
    `connect-src ${cspSource}${connect}`,
    `worker-src blob:`,
  ].join('; ');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Insert `fragment` after `<head ...>`, else after `<html ...>`, else prepend. */
export function injectHead(html: string, fragment: string): string {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + fragment + html.slice(at);
  }
  const root = /<html(?:\s[^>]*)?>/i.exec(html);
  if (root) {
    const at = root.index + root[0].length;
    return html.slice(0, at) + `<head>${fragment}</head>` + html.slice(at);
  }
  return fragment + html;
}

export interface BoardDocumentOptions {
  html: string;
  cspSource: string;
  /** Webview URI of the board folder; a trailing `/` is added when missing. */
  baseHref: string;
  bootstrapSrc: string;
  /** Extra <head> markup placed after CSP + base and before the bootstrap script. */
  extra?: readonly string[];
  /** The granted network mode (default none): widens the CSP. */
  network?: NetworkAccess;
}

/** CSP `<meta>` first, `<base>`, extra fragments, then the classic synchronous bootstrap script. */
export function buildBoardDocument(options: BoardDocumentOptions): string {
  const html = options.html.charCodeAt(0) === 0xfeff ? options.html.slice(1) : options.html;
  const base = options.baseHref.endsWith('/') ? options.baseHref : `${options.baseHref}/`;
  const fragment = [
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(buildBoardCsp(options.cspSource, options.network))}">`,
    `<base href="${escapeHtml(base)}">`,
    ...(options.extra ?? []),
    `<script src="${escapeHtml(options.bootstrapSrc)}"></script>`,
  ].join('');
  return injectHead(html, fragment);
}

export interface ErrorPageAction {
  label: string;
  href: string;
}

/** A small themed page for panels that cannot show a board. Uses only `--vscode-*` colors. */
export function errorPage(title: string, message: string, actions?: readonly ErrorPageAction[]): string {
  const links = (actions ?? [])
    .map((action) => `<p><a href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a></p>`)
    .join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background);padding:16px 24px}h2{font-weight:600}p{color:var(--vscode-descriptionForeground)}a{color:var(--vscode-textLink-foreground)}</style>
</head><body><h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p>${links}</body></html>`;
}

/**
 * Shown while a tab panel waits for `beforeLoad` (the trust prompt). It persists the webview state a
 * restore needs (`boardKey`, `boardId`): the board page normally does that, but it is not loaded yet.
 * Strict CSP: no network, no styles beyond inline, and one script allowed by nonce only.
 */
export function waitingPage(state: { boardKey: string; boardId: string }, nonce: string): string {
  const json = JSON.stringify(state).replace(/</g, '\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${escapeHtml(nonce)}'">
<style>body{font-family:var(--vscode-font-family);color:var(--vscode-descriptionForeground);background:var(--vscode-editor-background);padding:16px 24px}</style>
</head><body><p>Waiting for your answer to the permission prompt...</p>
<script nonce="${escapeHtml(nonce)}">acquireVsCodeApi().setState(${json});</script></body></html>`;
}
