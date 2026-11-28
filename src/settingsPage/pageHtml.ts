// One job: the static HTML shell of the Board Settings page. It contains no board data (everything
// arrives by message and is written with textContent). Strict nonce CSP, no remote content, no inline
// style attributes, only `--vscode-*` colors. No `vscode` import.
import { escapeAttribute, buildCsp, PAGE_STYLE } from '../pageShell/pageShell';

export interface SettingsPageHtmlOptions {
  cspSource: string;
  nonce: string;
  scriptSrc: string;
}

export function buildSettingsPageHtml(options: SettingsPageHtmlOptions): string {
  const { cspSource, nonce, scriptSrc } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(buildCsp(cspSource, nonce))}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Board Settings</title>
<style nonce="${nonce}">${PAGE_STYLE}</style>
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
