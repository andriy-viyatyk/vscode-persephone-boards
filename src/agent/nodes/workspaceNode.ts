// One job: the `workspace` node: folders, trust, and finding files. Logic over `WorkspacePort`; the `vscode`
// implementation is `vscode/workspacePort.ts`. No create/rename/delete and no folder changes here.
import { optionalInteger, optionalOptions, optionalString, requireOptions, requireString } from '../argChecks';
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { compareOrdinal } from '../../fs/boardPaths';
import { FIND_TIMEOUT_MS, MAX_FIND_PATTERN_LENGTH } from '../../fs/fsLimits';

export const DEFAULT_FIND_LIMIT = 100;
export const MAX_FIND_LIMIT = 500;
export { FIND_TIMEOUT_MS };

export interface FolderInfo {
  index: number;
  name: string;
  /** File-system path for `file:` folders, else the uri string. */
  path: string;
  uri: string;
}

export interface WorkspaceData {
  name?: string;
  folders: FolderInfo[];
  workspaceFile?: { value: string; untitled: boolean };
  trusted: boolean;
  remote?: string;
}

export interface FindRequest {
  glob: string;
  folder?: string;
  /** `undefined` = no exclude argument is meaningful here; the node always sends a string or `null`. */
  exclude: string | null;
  /** Ask for this many results at most. */
  maxResults: number;
  timeoutMs: number;
}

export interface WorkspacePort {
  info(): WorkspaceData;
  /** Keys of `files.exclude` whose value is `true`. */
  filesExclude(): string[];
  /** Workspace paths of the matching files; rejects with an Error on timeout. */
  find(request: FindRequest): Promise<string[]>;
}

export interface WorkspaceNodeDeps {
  port: WorkspacePort;
  findTimeoutMs?: number;
}

const HELP = [
  'The workspace: folders, trust state and file search. Line numbers elsewhere (editors, tabs) are 0-based; the editor UI shows line + 1.',
  '- workspace.info: { kind: "none" | "folder" | "workspace" | "untitledWorkspace", name?, folders: [{ index, name, path, uri }], workspaceFile?, trusted, remote? }.',
  '- workspace.find("**/*.ts", { exclude?, folder?, limit? }): read-only, no confirmation. Files in the workspace folders matching a glob (100 by default, max 500), sorted, as workspace paths. Examples: "**/*.ts", "src/**/test*.ts".',
  '  exclude: omitted = the files.exclude settings plus **/node_modules/** and **/.git/**; a glob string = only that glob (it replaces the default); null = nothing excluded. folder: a workspace folder name to search in only that folder.',
  '  Without a workspace folder the result is empty with a note.',
  '- To read a found file: editors.read(path). To open it: editors.open(path).',
  'Not available: creating, renaming or deleting files and changing the workspace folders (use the agent\'s own file tools, or commands.execute).',
].join('\n');

/** The default exclude: files.exclude globs plus node_modules and .git, as one brace glob. */
export function buildDefaultExclude(filesExclude: readonly string[]): string {
  const globs = [...new Set([...filesExclude, '**/node_modules/**', '**/.git/**'])];
  return `{${globs.join(',')}}`;
}

export interface WorkspaceNode extends IAiVisible {
  readonly info: Record<string, unknown>;
  find(glob?: unknown, options?: unknown): Promise<Record<string, unknown>>;
}

function kindOf(data: WorkspaceData): 'none' | 'folder' | 'workspace' | 'untitledWorkspace' {
  if (data.workspaceFile) {
    return data.workspaceFile.untitled ? 'untitledWorkspace' : 'workspace';
  }
  return data.folders.length > 0 ? 'folder' : 'none';
}

export function createWorkspaceNode(deps: WorkspaceNodeDeps): WorkspaceNode {
  const { port } = deps;
  const findTimeoutMs = deps.findTimeoutMs ?? FIND_TIMEOUT_MS;

  const members: AgentMember[] = [
    { name: 'info', kind: 'property', summary: 'Folders, workspace file, name, trust, remote.' },
    {
      name: 'find',
      kind: 'method',
      readOnly: true,
      signature: 'find(glob: string, options?: { exclude?: string | null, folder?: string, limit?: number })',
      summary: 'Files in the workspace folders matching a glob (100 by default, max 500).',
    },
  ];

  function info(): Record<string, unknown> {
    const data = port.info();
    const out: Record<string, unknown> = { kind: kindOf(data) };
    if (data.name !== undefined) {
      out.name = data.name;
    }
    out.folders = data.folders.map((folder) => ({ index: folder.index, name: folder.name, path: folder.path, uri: folder.uri }));
    if (data.workspaceFile) {
      out.workspaceFile = data.workspaceFile.value;
    }
    out.trusted = data.trusted;
    if (data.remote !== undefined) {
      out.remote = data.remote;
    }
    return out;
  }

  return {
    aiVision: {
      kind: 'Workspace',
      summary: 'Workspace folders, trust and file search.',
      members,
      help: HELP,
      summarize: () => {
        const data = port.info();
        return { kind: kindOf(data), folders: data.folders.length, trusted: data.trusted };
      },
    },

    get info() {
      return info();
    },

    async find(glob?: unknown, options?: unknown) {
      const example = 'workspace.find("**/*.ts", { limit: 20 })';
      const pattern = requireString(glob, 'glob', example);
      if (pattern.length > MAX_FIND_PATTERN_LENGTH) {
        throw new Error(`"glob" is longer than ${MAX_FIND_PATTERN_LENGTH} characters. Example: ${example}`);
      }
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['exclude', 'folder', 'limit'], example);
      const limit = Math.min(optionalInteger(bag.limit, 'limit', example, { min: 1 }) ?? DEFAULT_FIND_LIMIT, MAX_FIND_LIMIT);
      const folder = optionalString(bag.folder, 'folder', 'workspace.find("**/*.md", { folder: "docs" })');
      let exclude: string | null;
      if (bag.exclude === null) {
        exclude = null;
      } else if (bag.exclude === undefined) {
        exclude = buildDefaultExclude(port.filesExclude());
      } else {
        exclude = requireString(bag.exclude, 'exclude', 'workspace.find("**/*.ts", { exclude: "**/test/**" })');
      }
      const data = port.info();
      if (data.folders.length === 0) {
        return { pattern, items: [], total: 0, truncated: false, note: 'no workspace folder is open' };
      }
      if (folder !== undefined && !data.folders.some((candidate) => candidate.name === folder)) {
        throw new Error(`No workspace folder named "${folder}". Folders: ${data.folders.map((candidate) => `"${candidate.name}"`).join(', ')}.`);
      }
      const request: FindRequest = { glob: pattern, exclude, maxResults: limit + 1, timeoutMs: findTimeoutMs };
      if (folder !== undefined) {
        request.folder = folder;
      }
      const found = await port.find(request);
      const truncated = found.length > limit;
      const items = found.slice(0, limit).sort(compareOrdinal);
      const out: Record<string, unknown> = { pattern };
      if (folder !== undefined) {
        out.folder = folder;
      }
      out.total = items.length;
      out.truncated = truncated;
      out.items = items;
      if (truncated) {
        out.note = `Showing ${limit} files; there are more. Narrow the glob (a folder, an extension) or raise "limit" (max ${MAX_FIND_LIMIT}).`;
      }
      return out;
    },
  };
}
