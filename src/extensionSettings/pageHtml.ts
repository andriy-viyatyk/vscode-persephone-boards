// One job: the static HTML shell of the extension Settings page. It contains no data (everything arrives by message and is
// written with textContent). Strict nonce CSP, no remote content, no inline style attributes, only `--vscode-*` colors.
// The CSP, nonce and base stylesheet come from `src/pageShell/`. No `vscode` import.
import { buildCsp, escapeAttribute, PAGE_STYLE } from '../pageShell/pageShell';

export interface ExtensionSettingsHtmlOptions {
  cspSource: string;
  nonce: string;
  scriptSrc: string;
}

export function buildExtensionSettingsHtml(options: ExtensionSettingsHtmlOptions): string {
  const { cspSource, nonce, scriptSrc } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(buildCsp(cspSource, nonce))}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Persephone Boards Settings</title>
<style nonce="${nonce}">${PAGE_STYLE}</style>
</head>
<body>
<main>
  <h1 id="page-title" tabindex="-1">Persephone Boards Settings</h1>
  <p id="page-message" role="alert" class="error" hidden></p>
  <div id="content" hidden>
    <section aria-labelledby="mcp-heading" id="mcp-section">
      <h2 id="mcp-heading" tabindex="-1">MCP server</h2>
      <p class="muted">Lets agents outside VS Code chat, such as Claude Code and Codex, create and debug boards and control this window. The server listens on localhost only and is protected by a random token. Agents connected to this server can run commands, terminals and settings changes in this VS Code window with your rights, without asking each time. Enable it only for agents you trust.</p>
      <div class="row-option">
        <input type="checkbox" id="mcp-enabled">
        <label for="mcp-enabled">Run the MCP server (every VS Code window)</label>
      </div>
      <dl id="mcp-details"></dl>
      <div id="mcp-folders-block" hidden><p class="muted">Workspace folders of this window</p><ul id="mcp-folders"></ul></div>
      <p id="mcp-setup-note" class="muted" hidden></p>
      <p id="mcp-off-note" class="muted" hidden>The server is off, so a copied config cannot connect yet. Turn it on above, or use Set up for Claude Code, which turns it on.</p>
      <div class="actions">
        <button type="button" id="btn-setup-claude">Set up for Claude Code</button>
        <button type="button" id="btn-copy-claude" class="secondary">Copy Claude Code command</button>
        <button type="button" id="btn-copy-codex" class="secondary">Copy Codex config</button>
        <button type="button" id="btn-copy-json" class="secondary">Copy JSON</button>
        <button type="button" id="btn-recheck" class="secondary">Recheck Claude Code</button>
      </div>
    </section>
    <section aria-labelledby="workspace-boards-heading" id="workspace-boards-section">
      <h2 id="workspace-boards-heading" tabindex="-1">This Workspace</h2>
      <p class="muted">Board folders for this workspace, stored in .vscode/settings.json and shared with the repo. Paths are relative to the workspace folder and stay inside it.</p>
      <p id="workspace-boards-note" class="muted" hidden>This workspace is not trusted. Boards from this list stay limited until you trust the workspace.</p>
      <p id="workspace-boards-none" class="muted" hidden>Open a folder to keep a board list in the workspace.</p>
      <div id="workspace-boards-folders"></div>
    </section>
    <section aria-labelledby="folders-heading" id="folders-section">
      <h2 id="folders-heading" tabindex="-1">All Workspaces</h2>
      <p class="muted">Board folders for every VS Code window, stored in your user settings. Use absolute paths.</p>
      <p id="folders-empty" class="muted" hidden>No extra board folders. Boards are found in the workspace folders and the default locations.</p>
      <ul id="folders-list"></ul>
      <div class="actions"><button type="button" id="btn-add-folder" class="secondary">Add folder</button></div>
    </section>
    <section aria-labelledby="associations-heading" id="associations-section">
      <h2 id="associations-heading" tabindex="-1">Editor associations</h2>
      <p id="associations-empty" class="muted" hidden>No file type opens with a board by default.</p>
      <ul id="associations-list"></ul>
    </section>
    <section aria-labelledby="more-heading" id="more-section">
      <h2 id="more-heading" tabindex="-1">More</h2>
      <p><a href="#" id="link-vscode-settings">Open in VS Code Settings</a></p>
    </section>
  </div>
</main>
<script nonce="${nonce}" src="${escapeAttribute(scriptSrc)}"></script>
</body>
</html>
`;
}
