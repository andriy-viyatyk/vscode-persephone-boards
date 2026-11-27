// Where a run starts: the working folder, a Node script or a relative command, all board paths under `root`,
// checked by the same `PathGuard` that guards `fs`. Pure: no `vscode` import (the guard is a parameter).
import { BridgeFailure } from '../bridge/protocol';
import { mapFsError } from '../fs/fsErrors';
import type { GuardRoots, PathGuard } from '../fs/pathGuard';
import { classifyCommand, type RunRequest } from './executeRequest';

export interface RunPaths {
  /** The checked real path of the working folder. */
  cwd: string;
  /** Board path of the working folder (for the log). */
  cwdBoardPath: string;
  /** `kind: 'program'`: what to spawn (a bare name or absolute path as given, a relative one as its real path); a shell line as given. */
  program?: string;
  /** `kind: 'node'`: the real path of the script. */
  script?: string;
  /** The command is a bare name. */
  bare: boolean;
}

export interface PathStat {
  isDirectory(): boolean;
  isFile(): boolean;
}

export interface RunPathDeps {
  guard: Pick<PathGuard, 'resolve'>;
  roots: Pick<GuardRoots, 'workspaceRoots'>;
  platform: NodeJS.Platform;
  stat(path: string): Promise<PathStat>;
  warn?: (message: string) => void;
}

function defaultCwd(request: RunRequest, roots: RunPathDeps['roots']): string {
  if (request.root === 'board') {
    return '.';
  }
  const folders = roots.workspaceRoots();
  if (folders.length === 0) {
    throw new BridgeFailure('not-found', 'no workspace folder is open: use root: "board"');
  }
  if (folders.length > 1) {
    throw new BridgeFailure(
      'invalid-params',
      `several workspace folders are open: pass a cwd that starts with a folder name (${folders.map((folder) => folder.name).join(', ')})`,
    );
  }
  return '.';
}

async function checkedEntry(deps: RunPathDeps, request: RunRequest, input: string, expect: 'directory' | 'file'): Promise<{ fsPath: string; boardPath: string }> {
  const resolved = await deps.guard.resolve(input, { scope: request.root, mode: 'read' });
  let stat: PathStat;
  try {
    stat = await deps.stat(resolved.fsPath);
  } catch (error) {
    throw mapFsError(error, resolved.boardPath, deps.warn);
  }
  const matches = expect === 'directory' ? stat.isDirectory() : stat.isFile();
  if (!matches) {
    throw new BridgeFailure('wrong-type', `"${resolved.boardPath}" is not ${expect === 'directory' ? 'a folder' : 'a file'}`);
  }
  return { fsPath: resolved.fsPath, boardPath: resolved.boardPath };
}

export async function resolveRunPaths(request: RunRequest, deps: RunPathDeps): Promise<RunPaths> {
  const cwdInput = request.cwd ?? defaultCwd(request, deps.roots);
  const cwd = await checkedEntry(deps, request, cwdInput, 'directory');
  const paths: RunPaths = { cwd: cwd.fsPath, cwdBoardPath: cwd.boardPath, bare: false };
  if (request.kind === 'node') {
    paths.script = (await checkedEntry(deps, request, request.script ?? '', 'file')).fsPath;
    return paths;
  }
  const command = request.command ?? '';
  if (request.shell) {
    paths.program = command;
    return paths;
  }
  const form = classifyCommand(command, { platform: deps.platform });
  paths.bare = form === 'bare';
  if (form === 'relative') {
    paths.program = (await checkedEntry(deps, request, command, 'file')).fsPath;
  } else {
    // Boards spell paths with '/'; Windows programs (cmd.exe among them) misread argv[0] spelled that way.
    paths.program = form === 'absolute' && deps.platform === 'win32' ? command.split('/').join('\\') : command;
  }
  return paths;
}
