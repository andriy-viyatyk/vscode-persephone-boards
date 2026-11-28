// One job: own the MCP server of this window. Reads `persephoneBoards.mcp.enabled`, starts and stops the server, keeps the
// registry file in step with the workspace folders, installs the bridge, and cleans up on dispose. The only `vscode` module
// of the window server; the decisions live in the modules it wires.
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as vscode from 'vscode';
import type { AppPageLookup } from '../agent/appResultMarker';
import type { IAiVisible } from '../agent/aiVisionLoader';
import { loadAiVision } from '../agent/aiVisionLoader';
import { createCallAdapter } from '../agent/callAdapter';
import { classifyCallDetailed } from '../agent/callClassifier';
import { SeenKindsSession } from '../agent/seenKindsSession';
import { bridgeInstallPath, bridgeSourcePath, installBridge } from './bridgeInstaller';
import { createVsCodeConfirm } from './confirmDialog';
import { createConfirmationGate } from './confirmationPolicy';
import { createGatedInvoker } from './gatedInvoker';
import { createMcpHandler } from './mcpProtocol';
import { McpStatusStore, STOPPED_STATUS, statusFromEntry, type McpServerStatus } from './mcpStatus';
import { startMcpHttpServer, type McpHttpServer } from './mcpHttpServer';
import { registryDir, type WindowEntry } from './windowEntry';
import { cleanStaleEntries, entryFilePath, removeWindowEntry, writeWindowEntry } from './windowRegistry';

export const MCP_ENABLED_SETTING = 'persephoneBoards.mcp.enabled';

export interface McpServerDeps {
  root: IAiVisible;
  isTrusted: () => boolean;
  pageLookup?: AppPageLookup;
  log: (message: string) => void;
  extensionVersion: string;
  extensionPath: string;
}

function workspaceFolderPaths(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === 'file').map((folder) => folder.uri.fsPath);
}

export interface McpServerHandle extends vscode.Disposable {
  status(): McpServerStatus;
  readonly onDidChangeStatus: vscode.Event<void>;
}

export function registerMcpServer(deps: McpServerDeps): McpServerHandle {
  const statusStore = new McpStatusStore();
  let running: { server: McpHttpServer; entry: WindowEntry; reset: () => void } | undefined;
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;

  const stop = async (): Promise<void> => {
    if (!running) {
      return;
    }
    const current = running;
    running = undefined;
    statusStore.set(STOPPED_STATUS);
    removeWindowEntry(registryDir(), current.entry.pid);
    current.reset();
    await current.server.close();
    deps.log('MCP server stopped');
  };

  const start = async (): Promise<void> => {
    if (running || disposed) {
      return;
    }
    statusStore.set({ state: 'starting', workspaceFolders: workspaceFolderPaths() });
    const { parsePath } = await loadAiVision();
    const adapter = createCallAdapter({ root: deps.root, isTrusted: deps.isTrusted, session: new SeenKindsSession(), pageLookup: deps.pageLookup });
    const gate = createConfirmationGate({
      classify: (input) => classifyCallDetailed(input, deps.root),
      isTrusted: deps.isTrusted,
      confirm: createVsCodeConfirm({ showWarning: (message, options, ...items) => vscode.window.showWarningMessage(message, options, ...items) }),
      parsePath,
    });
    const invoker = createGatedInvoker({ adapter, gate });
    const token = randomBytes(32).toString('hex');
    const server = await startMcpHttpServer({ handler: createMcpHandler({ serverVersion: deps.extensionVersion, invoke: (raw) => invoker.invoke(raw) }), token });
    if (disposed) {
      await server.close();
      statusStore.set(STOPPED_STATUS);
      return;
    }
    const entry: WindowEntry = { port: server.port, token, pid: process.pid, workspaceFolders: workspaceFolderPaths(), vscodeVersion: vscode.version };
    try {
      cleanStaleEntries(registryDir());
      writeWindowEntry(registryDir(), entry);
    } catch (error) {
      await server.close();
      const reason = error instanceof Error ? error.message : String(error);
      statusStore.set({ state: 'error', workspaceFolders: entry.workspaceFolders, error: `The registry file could not be written (${reason}).` });
      deps.log(`MCP server not started: the registry file could not be written (${reason})`);
      void vscode.window.showErrorMessage(`Persephone Boards: the MCP server could not start because its registry file could not be written (${reason}).`);
      return;
    }
    running = { server, entry, reset: () => gate.reset() };
    statusStore.set(statusFromEntry(entry));
    deps.log(`MCP server listening on 127.0.0.1:${server.port}`);
    try {
      const installed = installBridge({ sourcePath: bridgeSourcePath(deps.extensionPath), targetPath: bridgeInstallPath(), log: deps.log });
      if (installed.changed) {
        deps.log(`MCP bridge installed at ${installed.path}`);
      }
    } catch (error) {
      deps.log(`MCP bridge install failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const enqueue = (work: () => Promise<void>): void => {
    chain = chain.then(work).catch((error) => deps.log(`MCP server: ${error instanceof Error ? error.message : String(error)}`));
  };
  const isEnabled = (): boolean => vscode.workspace.getConfiguration().get<boolean>(MCP_ENABLED_SETTING, false) === true;
  const apply = (): void => enqueue(() => (isEnabled() ? start() : stop()));

  const rewriteFolders = (): void =>
    enqueue(async () => {
      if (!running) {
        return;
      }
      running.entry = { ...running.entry, workspaceFolders: workspaceFolderPaths() };
      writeWindowEntry(registryDir(), running.entry);
      statusStore.set(statusFromEntry(running.entry));
    });

  apply();
  const subscriptions = [
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(MCP_ENABLED_SETTING)) {
        apply();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(rewriteFolders),
  ];
  return {
    status: () => statusStore.get(),
    onDidChangeStatus: statusStore.onDidChange as vscode.Event<void>,
    dispose(): void {
      disposed = true;
      subscriptions.forEach((subscription) => subscription.dispose());
      const current = running;
      running = undefined;
      if (current) {
        // Synchronous, so a quitting window leaves no file behind.
        try {
          fs.unlinkSync(entryFilePath(registryDir(), current.entry.pid));
        } catch {
          // already gone
        }
        current.reset();
        void current.server.close();
      }
      statusStore.set(STOPPED_STATUS);
    },
  };
}
