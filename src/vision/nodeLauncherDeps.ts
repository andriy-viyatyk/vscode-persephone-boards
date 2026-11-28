// One job: the real (Node) dependencies of the launcher. No `vscode` import: the paths come from the caller.
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import { CdpClient } from './cdpClient';
import type { FetchFn } from './cdpTargets';
import { probeForwardHook } from './forwardClient';
import { createInspectorEvaluator } from './inspectorEvaluator';
import { pickFreePort } from './localPort';
import { isProcessAlive, killTree, killTreeSync } from './processControl';
import type { LauncherDeps } from './testInstanceLauncher';

export interface NodeLauncherPaths {
  execPath: string;
  extensionPath: string;
  profileRoot: string;
  log: (message: string) => void;
}

export function createNodeLauncherDeps(paths: NodeLauncherPaths): LauncherDeps {
  return {
    execPath: paths.execPath,
    extensionPath: paths.extensionPath,
    profileRoot: paths.profileRoot,
    spawn: (command, args, options) => {
      // Visible window on purpose; detached so the process group can be killed on POSIX.
      const child = spawn(command, args, { detached: true, stdio: 'ignore', env: options.env, windowsHide: false });
      return {
        pid: child.pid,
        onExit: (callback) => child.on('exit', callback),
        onError: (callback) => child.on('error', callback),
        unref: () => child.unref(),
      };
    },
    fs,
    fetch: fetch as unknown as FetchFn,
    connectCdp: (url) => CdpClient.connect(url),
    probeHook: (connection) => probeForwardHook(createInspectorEvaluator(), connection),
    pickFreePort,
    randomToken: () => randomBytes(32).toString('hex'),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    isAlive: isProcessAlive,
    killTree: (pid) => killTree(pid),
    killTreeSync: (pid) => killTreeSync(pid),
    ownEnv: process.env,
    log: paths.log,
  };
}
