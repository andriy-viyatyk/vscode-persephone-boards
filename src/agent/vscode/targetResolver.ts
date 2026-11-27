// One job: turn the agent's file argument (workspace path, absolute path or URI string) into a `vscode.Uri`,
// behind the boards' `PathGuard`. The only `vscode` file that builds a `Uri` from agent input.
import * as fsPromises from 'node:fs/promises';
import * as vscode from 'vscode';
import { BridgeFailure } from '../../bridge/protocol';
import type { FsRoot } from '../../fs/boardPaths';
import { PathGuard } from '../../fs/pathGuard';
import { documentBoardPath } from '../../fs/workspacePath';
import { createWorkspaceRootsProvider } from '../../fs/workspaceRoots';
import { classifyTarget, findResource, outsideReadMessage, toWorkspacePath, type ResourceId } from '../targetInput';

export interface ResolvedTarget {
  uri: vscode.Uri;
  /** Real file-system path (`file:` resources). */
  fsPath?: string;
  /** Workspace path when the resource is inside a workspace folder. */
  path?: string;
  /** Set when the target is an open document (its unsaved text is the truth). */
  document?: vscode.TextDocument;
}

const BOARD_STUB: FsRoot = { name: 'board', uri: { scheme: 'file', authority: '', path: '/' }, fsPath: undefined };
const rootsProvider = createWorkspaceRootsProvider();

/** The workspace path of a resource (folder name first when several folders are open), or undefined outside. */
export function workspacePathOf(uri: vscode.Uri): string | undefined {
  return documentBoardPath({ scheme: uri.scheme, authority: uri.authority, path: uri.path }, rootsProvider.workspaceRoots());
}

export function resourceIdOf(uri: vscode.Uri): ResourceId {
  const id: ResourceId = { uri: uri.toString() };
  if (uri.scheme === 'file') {
    id.fsPath = uri.fsPath;
  }
  const path = workspacePathOf(uri);
  if (path !== undefined) {
    id.path = path;
  }
  return id;
}

function guard(): PathGuard {
  return new PathGuard(
    { realpath: (path) => fsPromises.realpath(path), lstat: (path) => fsPromises.lstat(path) },
    { boardRoot: () => BOARD_STUB, workspaceRoots: () => rootsProvider.workspaceRoots() },
    process.platform,
  );
}

function openDocuments(): { id: ResourceId; document: vscode.TextDocument }[] {
  return vscode.workspace.textDocuments.map((document) => ({ id: resourceIdOf(document.uri), document }));
}

function targetOf(uri: vscode.Uri, fsPath?: string, document?: vscode.TextDocument): ResolvedTarget {
  const out: ResolvedTarget = { uri };
  if (fsPath !== undefined) {
    out.fsPath = fsPath;
  } else if (uri.scheme === 'file') {
    out.fsPath = uri.fsPath;
  }
  const path = workspacePathOf(uri);
  if (path !== undefined) {
    out.path = path;
  }
  if (document) {
    out.document = document;
  }
  return out;
}

function toPathInput(input: string): string {
  const target = classifyTarget(input);
  if (target.kind === 'uri') {
    const uri = vscode.Uri.parse(target.value);
    return uri.scheme === 'file' ? uri.fsPath.replace(/\\/g, '/') : target.value;
  }
  return target.value;
}

/** An open document named by a uri string, file path or workspace path (any scheme), or undefined. */
export function findOpenDocument(input: string): vscode.TextDocument | undefined {
  const entries = openDocuments().map((entry) => ({ ...entry.id, document: entry.document }));
  const direct = findResource(input, entries, process.platform);
  if (direct) {
    return direct.document;
  }
  const pathInput = toPathInput(input);
  if (classifyTarget(pathInput).kind === 'uri') {
    return undefined;
  }
  return findResource(toWorkspacePath(pathInput, rootsProvider.workspaceRoots(), process.platform), entries, process.platform)?.document;
}

/**
 * A read target: an open document (any scheme, matched by uri string, file path or workspace path), else a
 * file inside the workspace folders (symlink-safe). Anything else is refused with the "open it first" hint.
 */
export async function resolveForRead(input: string): Promise<ResolvedTarget> {
  const opened = findOpenDocument(input);
  if (opened) {
    return targetOf(opened.uri, undefined, opened);
  }
  const pathInput = toPathInput(input);
  if (classifyTarget(pathInput).kind === 'uri') {
    throw new Error(outsideReadMessage(input, 'it is not an open document'));
  }
  const inWorkspace = toWorkspacePath(pathInput, rootsProvider.workspaceRoots(), process.platform);
  try {
    const resolved = await guard().resolve(inWorkspace, { scope: 'workspace', mode: 'read' });
    return targetOf(vscode.Uri.file(resolved.candidatePath), resolved.fsPath);
  } catch (error) {
    if (error instanceof BridgeFailure) {
      throw new Error(outsideReadMessage(input, `it is not inside a workspace folder (${error.message})`), { cause: error });
    }
    throw error;
  }
}

/** An open target: a URI with a scheme, or any path (relative to the workspace, or absolute). */
export async function resolveForOpen(input: string): Promise<ResolvedTarget> {
  const classified = classifyTarget(input);
  if (classified.kind === 'uri') {
    const uri = vscode.Uri.parse(classified.value);
    if (uri.scheme !== 'file') {
      return targetOf(uri);
    }
  }
  try {
    const resolved = await guard().resolve(toPathInput(input), { scope: 'full', mode: 'read' });
    return targetOf(vscode.Uri.file(resolved.candidatePath), resolved.fsPath);
  } catch (error) {
    if (error instanceof BridgeFailure) {
      throw new Error(`Cannot open "${input}": ${error.message}. Use a workspace path, an absolute path or a URI string.`, { cause: error });
    }
    throw error;
  }
}

/** The path shown to the agent for a resource: workspace path, else undefined (the uri is shown instead). */
export function displayPath(uri: vscode.Uri): string | undefined {
  return workspacePathOf(uri);
}
