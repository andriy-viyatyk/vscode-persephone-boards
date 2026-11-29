// One job: what every extension webview page shares: the strict nonce CSP, the nonce, attribute escaping and the base
// stylesheet (only `--vscode-*` variables, no hardcoded colors). No `vscode` import.
import { randomBytes } from 'node:crypto';

export function newNonce(): string {
  return randomBytes(16).toString('base64url');
}

export function buildCsp(cspSource: string, nonce: string): string {
  return `default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
}

export function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export const PAGE_STYLE = `
  body { margin: 0; padding: 0 20px 40px; color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  main { max-width: 760px; }
  h1 { font-size: 1.6em; font-weight: 600; margin: 20px 0 4px; overflow-wrap: anywhere; }
  h2 { font-size: 1.2em; font-weight: 600; margin: 0 0 10px; }
  h3 { font-size: 1.05em; font-weight: 600; margin: 16px 0 2px; overflow-wrap: anywhere; }
  li.invalid { color: var(--vscode-disabledForeground); }
  h1:focus, h2:focus { outline: 1px solid var(--vscode-focusBorder); }
  section { margin-top: 28px; padding-top: 12px; border-top: 1px solid var(--vscode-input-border, var(--vscode-focusBorder)); }
  [hidden] { display: none !important; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0 0 12px; }
  dt { color: var(--vscode-descriptionForeground); }
  dd { margin: 0; overflow-wrap: anywhere; }
  ul { margin: 4px 0 12px; padding-left: 20px; }
  .muted { color: var(--vscode-descriptionForeground); }
  .error { color: var(--vscode-errorForeground); }
  .row { padding: 10px 0; border-bottom: 1px solid var(--vscode-input-border, transparent); }
  .row-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .row-label { font-weight: 600; }
  .row-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 6px; }
  .row-desc, .row-hint { margin: 4px 0 0; color: var(--vscode-descriptionForeground); }
  .row-error { margin: 4px 0 0; color: var(--vscode-errorForeground); }
  .row-error:not(:empty) { border-left: 3px solid var(--vscode-inputValidation-errorBorder); padding-left: 6px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
  input[type="text"], input[type="number"], select, textarea { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 4px 6px; font-family: inherit; font-size: inherit; min-width: 200px; }
  textarea { min-width: 320px; resize: vertical; }
  fieldset.row-multiselect { margin: 0; padding: 0; border: 0; }
  fieldset.row-multiselect legend { padding: 0; margin-bottom: 4px; }
  .row-option { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
  input:focus, select:focus, textarea:focus, button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  button { color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 1px solid var(--vscode-button-border, transparent); padding: 4px 12px; font-family: inherit; font-size: inherit; cursor: pointer; }
  button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
  button:disabled { opacity: 0.5; cursor: default; }
  a { color: var(--vscode-textLink-foreground); }
`;
