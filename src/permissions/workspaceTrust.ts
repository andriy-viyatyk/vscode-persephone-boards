// One job: adapt VS Code Workspace Trust to a tiny interface the permission service can fake.
import * as vscode from 'vscode';

export interface TrustState {
  isTrusted(): boolean;
  /** Fires when the user trusts the workspace. VS Code has no "trust revoked" event. */
  onDidGrantTrust: vscode.Event<void>;
}

export function createVsCodeTrustState(): TrustState {
  return {
    isTrusted: () => vscode.workspace.isTrusted,
    onDidGrantTrust: vscode.workspace.onDidGrantWorkspaceTrust,
  };
}
