// One job: the static HTML shell of the Board Settings page. It contains no board data (everything
// arrives by message and is written with textContent). Strict nonce CSP, no remote content, no inline
// style attributes, only `--vscode-*` colors. No `vscode` import.
import { randomBytes } from 'node:crypto';

export interface SettingsPageHtmlOptions {
  cspSource: string;
  nonce: string;
  scriptSrc: string;
}

export function newNonce(): string {
  return randomBytes(16).toString('base64url');
}

export function buildCsp(cspSource: string, nonce: string): string {
  return `default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
}

function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const STYLE = `
  body { margin: 0; padding: 0 20px 40px; color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  main { max-width: 760px; }
  h1 { font-size: 1.6em; font-weight: 600; margin: 20px 0 4px; overflow-wrap: anywhere; }
  h2 { font-size: 1.2em; font-weight: 600; margin: 0 0 10px; }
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

export function buildSettingsPageHtml(options: SettingsPageHtmlOptions): string {
  const { cspSource, nonce, scriptSrc } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(buildCsp(cspSource, nonce))}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Board Settings</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
  <h1 id="board-title" tabindex="-1">Board Settings</h1>
  <p id="page-message" role="alert" class="error" hidden></p>
  <p id="missing" hidden>This board is no longer available. It appears again if the folder comes back.</p>
  <div id="content" hidden>
    <section aria-labelledby="details-heading" id="details-section">
      <h2 id="details-heading" tabindex="-1">Details</h2>
      <dl id="details-list"></dl>
      <p id="details-error" class="error" hidden></p>
      <div id="details-issues" hidden><p class="muted">Manifest warnings</p><ul id="details-issue-list"></ul></div>
      <div class="actions">
        <button type="button" id="btn-reveal" class="secondary">Reveal folder</button>
        <button type="button" id="btn-manifest" class="secondary">Open manifest</button>
      </div>
    </section>
    <p id="invalid-note" class="muted" hidden>Fix the manifest to see settings and permissions.</p>
    <section aria-labelledby="settings-heading" id="settings-section">
      <h2 id="settings-heading" tabindex="-1">Settings</h2>
      <p id="settings-empty" class="muted" hidden>This board declares no settings.</p>
      <div id="settings-rows"></div>
      <div class="actions"><button type="button" id="btn-reset-all" class="secondary">Reset all settings</button></div>
    </section>
    <section aria-labelledby="permissions-heading" id="permissions-section">
      <h2 id="permissions-heading" tabindex="-1">Permissions</h2>
      <ul id="permissions-list"></ul>
      <p id="permissions-state"></p>
      <div class="actions">
        <button type="button" id="btn-revoke" class="secondary">Revoke</button>
        <button type="button" id="btn-ask-again">Ask again</button>
        <button type="button" id="btn-trust" class="secondary" hidden>Manage Workspace Trust</button>
      </div>
    </section>
  </div>
</main>
<script nonce="${nonce}" src="${escapeAttribute(scriptSrc)}"></script>
</body>
</html>
`;
}
