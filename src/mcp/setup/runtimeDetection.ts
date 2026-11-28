// One job: decide which runtime runs the bridge: `node` from PATH (version 18 or newer), else VS Code's own binary with
// ELECTRON_RUN_AS_NODE=1. The command runner is injected. No `vscode` import.
import { raceTimeout } from '../../agent/withTimeout';

export const MIN_NODE_MAJOR = 18;
export const NODE_DETECT_TIMEOUT_MS = 5000;

export type Runtime = { kind: 'node'; version: string } | { kind: 'electron'; execPath: string };

export type RunCommand = (file: string, args: string[]) => Promise<{ stdout: string }>;

export async function detectRuntime(options: { run: RunCommand; execPath: string; timeoutMs?: number }): Promise<Runtime> {
  const fallback: Runtime = { kind: 'electron', execPath: options.execPath };
  try {
    const raced = await raceTimeout(options.run('node', ['--version']), options.timeoutMs ?? NODE_DETECT_TIMEOUT_MS);
    if (!raced.done) {
      return fallback;
    }
    const match = /^v?(\d+)\.\d+\.\d+/.exec(raced.value.stdout.trim());
    if (match && Number(match[1]) >= MIN_NODE_MAJOR) {
      return { kind: 'node', version: raced.value.stdout.trim().replace(/^v/, '') };
    }
  } catch {
    // node is not on PATH
  }
  return fallback;
}

export function describeRuntime(runtime: Runtime): string {
  return runtime.kind === 'node' ? `Runs with node on PATH (v${runtime.version})` : "Runs with VS Code's own runtime (node was not found on PATH)";
}
