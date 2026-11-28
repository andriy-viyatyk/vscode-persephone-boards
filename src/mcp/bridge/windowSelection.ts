// One job: choose the VS Code window an agent talks to. Pure (the file system lookups are injected): path matching with
// containment, the deepest folder wins, ties go to the newest registry file, and the tiers (explicit, cwd, roots, single).
import * as path from 'path';
import { fileURLToPath } from 'url';
import type { WindowEntry } from '../windowEntry';

export interface LiveWindow extends WindowEntry {
  /** Registry file modification time, for ties. */
  mtimeMs: number;
}

export interface SelectionInput {
  windows: LiveWindow[];
  /** `--workspace` or `PERSEPHONE_VSCODE_WORKSPACE`. */
  explicit?: string;
  cwd?: string;
  /** Asked only when explicit and cwd found nothing. File URIs. */
  getRootUris?: () => Promise<string[]>;
  platform: NodeJS.Platform;
  /** Resolves symlinks and `subst` drives; absent means "compare the resolved paths as they are". */
  realpath?: (value: string) => string;
}

export type Selection =
  | { ok: true; window: LiveWindow; reason: string; warning?: string }
  | { ok: false; error: string };

function pathApi(platform: NodeJS.Platform): path.PlatformPath {
  return platform === 'win32' ? path.win32 : path.posix;
}

function normalize(value: string, input: Pick<SelectionInput, 'platform' | 'realpath'>): string {
  const api = pathApi(input.platform);
  let resolved = api.resolve(value);
  if (input.realpath) {
    try {
      resolved = api.resolve(input.realpath(resolved));
    } catch {
      // keep the resolved path
    }
  }
  return input.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function contains(folder: string, target: string, api: path.PlatformPath): boolean {
  const relative = api.relative(folder, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative));
}

interface Match {
  window: LiveWindow;
  folderLength: number;
}

/** The window with the deepest folder containing `target` (newest file on a tie), plus a warning naming the tied windows. */
export function matchWindow(windows: LiveWindow[], target: string, input: Pick<SelectionInput, 'platform' | 'realpath'>): { window: LiveWindow; warning?: string } | undefined {
  const api = pathApi(input.platform);
  const normalizedTarget = normalize(target, input);
  const matches: Match[] = [];
  for (const window of windows) {
    let deepest = -1;
    for (const folder of window.workspaceFolders) {
      const normalizedFolder = normalize(folder, input);
      if (contains(normalizedFolder, normalizedTarget, api)) {
        deepest = Math.max(deepest, normalizedFolder.length);
      }
    }
    if (deepest >= 0) {
      matches.push({ window, folderLength: deepest });
    }
  }
  if (matches.length === 0) {
    return undefined;
  }
  matches.sort((a, b) => b.folderLength - a.folderLength || b.window.mtimeMs - a.window.mtimeMs);
  const best = matches[0];
  const tied = matches.slice(1).filter((match) => match.folderLength === best.folderLength);
  const warning = tied.length > 0 ? `several windows contain ${target}; using pid ${best.window.pid}, not ${tied.map((match) => match.window.pid).join(', ')}` : undefined;
  return { window: best.window, ...(warning ? { warning } : {}) };
}

export function describeWindows(windows: LiveWindow[]): string {
  if (windows.length === 0) {
    return 'No VS Code window is running the MCP server.';
  }
  return windows
    .map((window) => `- pid ${window.pid}, folders: ${window.workspaceFolders.length > 0 ? window.workspaceFolders.join('; ') : '(none)'}${window.vscodeVersion ? `, VS Code ${window.vscodeVersion}` : ''}`)
    .join('\n');
}

const CHOOSE_HINT = 'Pass --workspace <folder> to the bridge or set PERSEPHONE_VSCODE_WORKSPACE to a folder open in the window you want.';
const ENABLE_HINT = 'Turn it on in VS Code with the command "Persephone Boards: Set up MCP for Agents" (setting persephoneBoards.mcp.enabled), keep a window open, and try again.';

export async function selectWindow(input: SelectionInput): Promise<Selection> {
  const { windows } = input;
  if (windows.length === 0) {
    return { ok: false, error: `No VS Code window with the persephone-vscode MCP server was found. ${ENABLE_HINT}` };
  }
  const found = (match: { window: LiveWindow; warning?: string }, reason: string): Selection => ({ ok: true, window: match.window, reason, ...(match.warning ? { warning: match.warning } : {}) });
  if (input.explicit) {
    const match = matchWindow(windows, input.explicit, input);
    if (!match) {
      return { ok: false, error: `No VS Code window has ${input.explicit} open (given by --workspace or PERSEPHONE_VSCODE_WORKSPACE). Windows:\n${describeWindows(windows)}` };
    }
    return found(match, 'selected by --workspace');
  }
  if (input.cwd) {
    const match = matchWindow(windows, input.cwd, input);
    if (match) {
      return found(match, 'selected by cwd');
    }
  }
  if (input.getRootUris) {
    for (const uri of await input.getRootUris()) {
      let folder: string;
      try {
        folder = fileURLToPath(uri, { windows: input.platform === 'win32' });
      } catch {
        continue;
      }
      const match = matchWindow(windows, folder, input);
      if (match) {
        return found(match, 'selected by MCP roots');
      }
    }
  }
  if (windows.length === 1) {
    return { ok: true, window: windows[0], reason: 'the only window' };
  }
  return { ok: false, error: `Several VS Code windows run the persephone-vscode MCP server and none contains the agent's folder. Windows:\n${describeWindows(windows)}\n${CHOOSE_HINT}` };
}
