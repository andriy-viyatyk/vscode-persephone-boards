// One job: `TestInstancePort` over the launcher and `vscode.workspace` (folders, trust, remote) plus the extension paths.
import * as path from 'path';
import * as vscode from 'vscode';
import { createForwardClient } from '../../vision/forwardClient';
import { createInspectorEvaluator } from '../../vision/inspectorEvaluator';
import { createNodeLauncherDeps } from '../../vision/nodeLauncherDeps';
import { TEST_TOKEN_ENV, TestInstanceLauncher } from '../../vision/testInstanceLauncher';
import type { TestInstancePort } from '../nodes/testInstanceNode';

export interface VsCodeTestInstance {
  port: TestInstancePort;
  launcher: TestInstanceLauncher;
  dispose(): void;
}

let active: TestInstanceLauncher | undefined;

/** Called from `deactivate()` and from the subscription: kills the child synchronously; safe to call twice. */
export function disposeVsCodeTestInstancePort(): void {
  active?.dispose();
}

export function createVsCodeTestInstancePort(options: {
  extensionPath: string;
  storagePath: string;
  log: (message: string) => void;
}): VsCodeTestInstance {
  const launcher = new TestInstanceLauncher(
    createNodeLauncherDeps({
      execPath: process.execPath,
      extensionPath: options.extensionPath,
      profileRoot: path.join(options.storagePath, 'test-instance'),
      log: options.log,
    }),
  );
  active = launcher;
  const forward = createForwardClient({
    connection: () => {
      const connection = launcher.connection();
      return connection ? { inspectPort: connection.inspectPort, token: connection.token } : undefined;
    },
    state: () => launcher.snapshot().state,
    evaluator: createInspectorEvaluator(),
  });
  const port: TestInstancePort = {
    status: () => launcher.snapshot(),
    start: (request) => launcher.start(request),
    stop: () => launcher.stop(),
    folders: () =>
      (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === 'file')
        .map((folder) => ({ name: folder.name, path: folder.uri.fsPath })),
    isRemote: () => vscode.env.remoteName !== undefined,
    isTrusted: () => vscode.workspace.isTrusted,
    nested: () => Boolean(process.env[TEST_TOKEN_ENV]),
    forwardClassify: (request) => forward.classify(request),
    forwardInvoke: (request) => forward.invoke(request),
  };
  return {
    port,
    launcher,
    dispose: () => {
      launcher.dispose();
      if (active === launcher) {
        active = undefined;
      }
    },
  };
}
