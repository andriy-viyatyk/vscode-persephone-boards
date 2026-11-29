// Pure: no `vscode` import. Builds the document a board panel renders (CSP, <base>, theme style, bootstrap).
import type { ThemeKind } from '../bridge/protocol';
import { buildPThemeStyle } from '../theme/pThemeStyle';

/**
 * The CSP applied to every board document: fixed, it never widens by the granted network mode (page
 * fetch / XHR / WebSocket stay blocked because CSP cannot filter by address; data goes through the
 * address-checked host `network.fetch`). See US-005 Finding 2: no nonce (it would disable 'unsafe-inline').
 * Our CSP may be no looser than Persephone's (`main/board-protocol-service.ts:66-85`) except `worker-src blob:`.
 */
export function buildBoardCsp(cspSource: string): string {
  return [
    `default-src 'none'`,
    `script-src ${cspSource} 'unsafe-inline' 'wasm-unsafe-eval'`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `img-src ${cspSource} data: blob:`,
    `font-src ${cspSource} data:`,
    `media-src ${cspSource} blob:`,
    `connect-src ${cspSource}`,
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
  /** Theme kind known at build time; selects the kind-dependent `--p-*` values of the parse-time style (default `dark`). */
  themeKind?: ThemeKind;
  /** Extra <head> markup placed after CSP + base + theme style and before the bootstrap script. */
  extra?: readonly string[];
}

/**
 * VS Code puts `body { padding: 0 20px }` in its default webview styles (`@layer vscode-default`); a board in Persephone
 * has no body padding. A later rule in the same layer cancels it, and any board rule (unlayered) still wins.
 */
export const HOST_RESET_STYLE = '<style id="persephone-host-reset">@layer vscode-default{body{padding:0}}</style>';

/**
 * CSP `<meta>` first, `<base>`, the `--p-*` theme style (always: the first paint is themed and no board script
 * can run before it), the host reset, extra fragments, then the classic synchronous bootstrap script.
 */
export function buildBoardDocument(options: BoardDocumentOptions): string {
  const html = options.html.charCodeAt(0) === 0xfeff ? options.html.slice(1) : options.html;
  const base = options.baseHref.endsWith('/') ? options.baseHref : `${options.baseHref}/`;
  const fragment = [
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(buildBoardCsp(options.cspSource))}">`,
    `<base href="${escapeHtml(base)}">`,
    buildPThemeStyle(options.themeKind ?? 'dark'),
    HOST_RESET_STYLE,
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
 * restore needs (`boardKey`, `boardId`): the board page normally does that, but it is not loaded yet. It merges into the
 * existing state: a replace would wipe the `pageState` a reload must keep.
 * Strict CSP: no network, no styles beyond inline, and one script allowed by nonce only.
 */
export function waitingPage(state: { boardKey: string; boardId: string }, nonce: string): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${escapeHtml(nonce)}'">
<style>body{font-family:var(--vscode-font-family);color:var(--vscode-descriptionForeground);background:var(--vscode-editor-background);padding:16px 24px}</style>
</head><body><p>Waiting for your answer to the permission prompt...</p>
<script nonce="${escapeHtml(nonce)}">const vscode=acquireVsCodeApi();vscode.setState(Object.assign({},vscode.getState(),${json}));</script></body></html>`;
}
