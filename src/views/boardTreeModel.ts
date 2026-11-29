// Pure model of the Boards tree: grouping, labels, descriptions and tooltip parts as plain data.
// Only `import type` from vscode (a Uri shape); no runtime vscode dependency.
import type * as vscode from 'vscode';
import type { BoardEntry, BoardSourceKind } from '../board/boardEntry';
import type { BoardOrigin } from '../boardInstall/boardOrigin';
import { isEditableMask } from '../board/fileMask';

export const GROUP_LABELS: Record<BoardSourceKind, string> = {
  workspace: 'Workspace',
  folders: 'All Workspaces',
  global: 'User',
};
const GROUP_ORDER: BoardSourceKind[] = ['workspace', 'folders', 'global'];

export type BoardTreeState = 'ok' | 'noEntry' | 'invalid' | 'incompatible';

export type BoardTreeIcon =
  | { kind: 'file'; uri: vscode.Uri }
  | { kind: 'codicon'; id: 'layout' | 'warning' | 'error'; color?: string };

export interface BoardTooltip {
  name: string;
  description?: string;
  folder: string;
  /** A one-line explanation for non-ok states. */
  note?: string;
  error?: string;
  issues: string[];
  /** Masks for which this board is the default editor. */
  defaultFor?: string[];
  /** The board's processes are kept while it reloads (`setBoardBusy`). */
  busy?: true;
  /** Granted / requested / denied / restricted permission lines (plain words). */
  permissions?: string[];
}

export interface BoardTreeGroup {
  kind: 'group';
  id: string;
  source: BoardSourceKind;
  label: string;
  /** The entry count. */
  description: string;
  contextValue: 'boardGroup';
}

/** Boards are apps opened from the panel; editors are boards with `fileMasks`, made to open files. */
export type BoardTreeSectionKind = 'boards' | 'editors';

export const SECTION_LABELS: Record<BoardTreeSectionKind, string> = {
  boards: 'Boards',
  editors: 'Editors',
};
const SECTION_ORDER: BoardTreeSectionKind[] = ['boards', 'editors'];

/** The second level under a group: "Boards" or "Editors" (only non-empty ones). */
export interface BoardTreeSection {
  kind: 'section';
  /** `section:<source>:<boards|editors>`: stable, so VS Code keeps its expanded state. */
  id: string;
  source: BoardSourceKind;
  section: BoardTreeSectionKind;
  label: string;
  /** The entry count. */
  description: string;
  contextValue: 'boardSection';
}

export interface BoardTreeItem {
  kind: 'board';
  /** Equals `entry.key`: stable across refreshes. */
  id: string;
  key: string;
  source: BoardSourceKind;
  state: BoardTreeState;
  label: string;
  description: string;
  icon: BoardTreeIcon;
  tooltip: BoardTooltip;
  /**
   * The state token (`board.ok`, `board.ok.editor`, `board.noEntry`, `board.invalid`, `board.incompatible`), then, for listable
   * boards given an origin, the space-separated tokens `ws.<origin>` and `all.<origin>` (see `boardOrigin.ts`). Menu rules in
   * `package.json` match the state token with an anchored regex, never `==`.
   */
  contextValue: string;
  /** The board is the default editor for at least one file mask (the row gets a "D" badge). */
  defaultEditor?: boolean;
  /** The board called `setBoardBusy(true)` (the row gets a blue label). */
  busy?: true;
}

export type BoardTreeNode = BoardTreeGroup | BoardTreeSection | BoardTreeItem;

export interface BoardTreeSectionBranch {
  section: BoardTreeSection;
  children: BoardTreeItem[];
}

export interface BoardTreeBranch {
  group: BoardTreeGroup;
  sections: BoardTreeSectionBranch[];
}

/** A board that declares file masks is an editor, whatever its state (an invalid manifest has none, so it is a board). */
export function sectionOf(entry: BoardEntry): BoardTreeSectionKind {
  return (entry.manifest?.manifest.fileMasks ?? []).length > 0 ? 'editors' : 'boards';
}

export interface PathShorteningOptions {
  home?: string;
  workspaceRoots?: readonly string[];
  caseInsensitive?: boolean;
}

const normalizeSeparators = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '');

/** Path relative to a workspace root (`/`-separated), else `~/...` under home, else the path unchanged. */
export function shortenPath(fsPath: string, source: BoardSourceKind, options: PathShorteningOptions = {}): string {
  const caseInsensitive = options.caseInsensitive ?? (process.platform === 'win32' || process.platform === 'darwin');
  const fold = (value: string): string => (caseInsensitive ? value.toLowerCase() : value);
  const target = normalizeSeparators(fsPath);
  const under = (base: string): string | undefined => {
    const normalizedBase = normalizeSeparators(base);
    if (!normalizedBase) {
      return undefined;
    }
    if (fold(target) === fold(normalizedBase)) {
      return '';
    }
    return fold(target).startsWith(`${fold(normalizedBase)}/`) ? target.slice(normalizedBase.length + 1) : undefined;
  };
  if (source === 'workspace') {
    for (const root of options.workspaceRoots ?? []) {
      const relative = under(root);
      if (relative) {
        return relative;
      }
    }
  }
  if (options.home) {
    const relative = under(options.home);
    if (relative !== undefined) {
      return relative ? `~/${relative}` : '~';
    }
  }
  return fsPath;
}

/** Escape text for inclusion in markdown (tooltips). */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-!|<>~]/g, '\\$&');
}

const isListableIcon = (uri: vscode.Uri): boolean => /\.(svg|png)$/i.test(uri.path);

function describeOk(entry: BoardEntry, options: PathShorteningOptions): string {
  const version = entry.manifest?.manifest.version?.trim();
  return version ? `v${version}` : shortenPath(entry.folder.fsPath, entry.source, options);
}

export function buildBoardItem(
  entry: BoardEntry,
  options: PathShorteningOptions = {},
  /** Board id -> masks it is the default editor for (`defaultMasksByBoard`). */
  defaultMasks: ReadonlyMap<string, string[]> = new Map(),
  permissionLines: readonly string[] = [],
  origin?: BoardOrigin,
  busy = false,
): BoardTreeItem {
  const originTokens = origin ? ` ws.${origin.workspace} all.${origin.all}` : '';
  const folder = entry.folder.fsPath;
  const issues = entry.issues.map((issue) => {
    const text = issue.field ? `${issue.field}: ${issue.message}` : issue.message;
    return issue.level === 'error' ? `Error: ${text}` : text;
  });
  const base = { kind: 'board' as const, id: entry.key, key: entry.key, source: entry.source, label: entry.name };

  if (entry.status === 'invalid') {
    return {
      ...base,
      state: 'invalid',
      description: 'invalid',
      icon: { kind: 'codicon', id: 'error', color: 'list.errorForeground' },
      tooltip: { name: entry.name, folder, error: entry.error ?? 'Invalid board', issues },
      contextValue: 'board.invalid',
    };
  }
  const description = entry.manifest?.manifest.description?.trim() || undefined;
  if (entry.incompatible) {
    const min = entry.manifest?.manifest.minBridgeVersion;
    return {
      ...base,
      state: 'incompatible',
      description: min && entry.incompatible.startsWith('Requires bridge') ? `needs bridge ${min}` : 'incompatible',
      icon: { kind: 'codicon', id: 'error', color: 'list.errorForeground' },
      tooltip: { name: entry.name, description, folder, error: entry.incompatible, issues },
      contextValue: 'board.incompatible',
    };
  }
  if (!entry.hasEntryHtml) {
    return {
      ...base,
      state: 'noEntry',
      description: 'no index.html',
      icon: { kind: 'codicon', id: 'warning', color: 'list.warningForeground' },
      tooltip: { name: entry.name, description, folder, note: 'This board has no index.html', issues },
      contextValue: `board.noEntry${originTokens}`,
    };
  }
  const masks = (entry.manifest?.manifest.fileMasks ?? []).filter(isEditableMask);
  const defaultFor = defaultMasks.get(entry.id) ?? [];
  return {
    ...base,
    state: 'ok',
    // A visible marker when the board is the default editor for some file type (the masks are in the tooltip).
    description: `${busy ? 'busy · ' : ''}${defaultFor.length > 0 ? 'default editor · ' : ''}${describeOk(entry, options)}`,
    icon: entry.iconUri && isListableIcon(entry.iconUri) ? { kind: 'file', uri: entry.iconUri } : { kind: 'codicon', id: 'layout' },
    tooltip: {
      name: entry.name,
      description,
      folder,
      issues,
      ...(defaultFor.length > 0 ? { defaultFor } : {}),
      ...(busy ? { busy: true as const } : {}),
      ...(permissionLines.length > 0 ? { permissions: [...permissionLines] } : {}),
    },
    contextValue: `${masks.length > 0 ? 'board.ok.editor' : 'board.ok'}${originTokens}`,
    ...(defaultFor.length > 0 ? { defaultEditor: true } : {}),
    ...(busy ? { busy: true as const } : {}),
  };
}

/** Groups by source, then sections Boards / Editors (only non-empty, fixed order); children keep the registry's order. */
export function buildBoardTree(
  entries: readonly BoardEntry[],
  options: PathShorteningOptions = {},
  defaultMasks: ReadonlyMap<string, string[]> = new Map(),
  describePermissions: (entry: BoardEntry) => readonly string[] = () => [],
  describeOrigin?: (entry: BoardEntry) => BoardOrigin,
  isBusy: (entry: BoardEntry) => boolean = () => false,
): BoardTreeBranch[] {
  const branches: BoardTreeBranch[] = [];
  for (const source of GROUP_ORDER) {
    const inSource = entries.filter((entry) => entry.source === source);
    if (inSource.length === 0) {
      continue;
    }
    const sections: BoardTreeSectionBranch[] = [];
    for (const section of SECTION_ORDER) {
      const children = inSource
        .filter((entry) => sectionOf(entry) === section)
        .map((entry) => buildBoardItem(entry, options, defaultMasks, describePermissions(entry), describeOrigin?.(entry), isBusy(entry)));
      if (children.length > 0) {
        sections.push({
          section: {
            kind: 'section',
            id: `section:${source}:${section}`,
            source,
            section,
            label: SECTION_LABELS[section],
            description: String(children.length),
            contextValue: 'boardSection',
          },
          children,
        });
      }
    }
    branches.push({
      group: {
        kind: 'group',
        id: `group:${source}`,
        source,
        label: GROUP_LABELS[source],
        description: String(inSource.length),
        contextValue: 'boardGroup',
      },
      sections,
    });
  }
  return branches;
}
