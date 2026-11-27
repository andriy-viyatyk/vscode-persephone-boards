import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  cdpPort,
  defaultWorkspace,
  extensionsDir,
  fallbackWorkspace,
  inspectPort,
  instanceDir,
  parseArgs,
  readyTimeoutMs,
  repoRoot,
  userDataDir,
} from './config.mjs';
import { waitReady } from './ready.mjs';
import { commandLine, isAlive, killTree, portInUse, portOwner, readState, writeState } from './state.mjs';
import { stopInstance } from './stop.mjs';
import { resolveVscodeExe } from './vscode-exe.mjs';

const seededSettings = {
  'workbench.startupEditor': 'none',
  'security.workspace.trust.enabled': false,
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.autoUpdate': false,
  'window.restoreWindows': 'none',
  'workbench.tips.enabled': false,
  // Keep the Chat/Copilot secondary side bar out of board screenshots.
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'chat.disableAIFeatures': true,
  // samples/workspace sits inside this repo; don't prompt to open the parent git repository.
  'git.openRepositoryInParentFolders': 'never',
};

/** Adds any missing seeded keys; keeps values already in the profile (it is ours, plain JSON). */
function seedSettings() {
  const file = path.join(userDataDir, 'User', 'settings.json');
  let current = {};
  if (fs.existsSync(file)) {
    try {
      current = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return; // hand-edited with comments: leave it alone
    }
  }
  const merged = { ...seededSettings, ...current };
  if (Object.keys(merged).length === Object.keys(current).length) {
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(merged, null, 2));
}

function resolveWorkspace(requested) {
  if (requested) {
    return path.resolve(requested);
  }
  if (fs.existsSync(defaultWorkspace)) {
    return defaultWorkspace;
  }
  fs.mkdirSync(fallbackWorkspace, { recursive: true });
  return fallbackWorkspace;
}

function printSummary(state, hostPid) {
  console.log(`running pid=${state.pid} extHostPid=${hostPid}`);
  console.log(`cdp=http://127.0.0.1:${state.cdpPort} inspect=${state.inspectPort}`);
  console.log(`workspace=${state.workspace}`);
  console.log(`userDataDir=${state.userDataDir}`);
  console.log(`logs=${path.join(state.userDataDir, 'logs')}`);
  console.log(`mcp: chrome-devtools --browserUrl http://127.0.0.1:${state.cdpPort}`);
}

export async function start(args) {
  const { flags } = parseArgs(args, ['workspace', 'timeout']);
  const timeoutMs = flags.timeout ? Number(flags.timeout) * 1000 : readyTimeoutMs;

  const existing = readState();
  if (existing && isAlive(existing.pid) && (await portInUse(existing.cdpPort))) {
    console.log('already running');
    const { hostPid } = await waitReady({ timeoutMs });
    printSummary(existing, hostPid);
    return;
  }

  for (const port of [cdpPort, inspectPort]) {
    if (await portInUse(port)) {
      const owner = portOwner(port);
      const cmd = owner ? commandLine(owner).slice(0, 200) : '';
      console.error(`port ${port} is already in use${owner ? ` by pid ${owner}: ${cmd}` : ''}`);
      process.exitCode = 1;
      return;
    }
  }

  if (flags.build) {
    const r = spawnSync('npm run compile', { cwd: repoRoot, shell: true, stdio: 'inherit' });
    if (r.status !== 0) {
      throw new Error('npm run compile failed');
    }
  }

  const exePath = resolveVscodeExe();
  if (flags.fresh) {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(extensionsDir, { recursive: true, force: true });
  }
  fs.mkdirSync(extensionsDir, { recursive: true });
  seedSettings();
  const workspace = resolveWorkspace(flags.workspace);

  const launchArgs = [
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${extensionsDir}`,
    `--remote-debugging-port=${cdpPort}`,
    `--inspect-extensions=${inspectPort}`,
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-workspace-trust',
    '--disable-telemetry',
    '--disable-updates',
    '--new-window',
  ];
  if (!flags['no-extension']) {
    launchArgs.push(`--extensionDevelopmentPath=${repoRoot}`);
  }
  launchArgs.push(workspace);

  const child = spawn(exePath, launchArgs, { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  const state = {
    pid: child.pid,
    startedAt: new Date().toISOString(),
    cdpPort,
    inspectPort,
    userDataDir,
    workspace,
    exePath,
  };
  fs.mkdirSync(instanceDir, { recursive: true });
  writeState(state);

  try {
    const { hostPid } = await waitReady({ timeoutMs });
    printSummary(state, hostPid);
  } catch (e) {
    console.error(`start failed: ${e.message}`);
    printLogTail();
    killTree(child.pid);
    await stopInstance().catch(() => undefined);
    process.exitCode = 1;
  }
}

function printLogTail() {
  try {
    const logsRoot = path.join(userDataDir, 'logs');
    const newest = fs
      .readdirSync(logsRoot)
      .map((d) => ({ d, t: fs.statSync(path.join(logsRoot, d)).mtimeMs }))
      .sort((a, b) => b.t - a.t)[0];
    if (newest) {
      const main = path.join(logsRoot, newest.d, 'main.log');
      const lines = fs.readFileSync(main, 'utf8').split(/\r?\n/).slice(-15);
      console.error(`--- tail of ${main}\n${lines.join('\n')}`);
    }
  } catch {
    // no logs yet
  }
}
