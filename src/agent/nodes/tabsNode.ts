// One job: the `tabs` node: editor groups, tabs, layout, focus, split and closing. Logic over `TabsPort`; the
// `vscode` implementation is `vscode/tabsPort.ts`. No pin/move members (see `$help` for the command ids).
import { optionalBoolean, optionalEnum, optionalInteger, optionalLimit, optionalOptions, requireOptions } from '../argChecks';
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import type { EditorGroupLayout } from '../editorLayout';
import { layoutLeafCount, resolveLayout } from '../editorLayout';
import type { ResourceId } from '../targetInput';
import { matchesResource } from '../targetInput';
import { searchItems } from '../textSearch';
import { pendingNote, raceTimeout, UI_TIMEOUT_MS } from '../withTimeout';

export const DEFAULT_TAB_LIMIT = 50;
export const MAX_TAB_LIMIT = 100;
export const MAX_FOCUS_GROUP = 8;

export type TabKind = 'text' | 'diff' | 'custom' | 'webview' | 'notebook' | 'notebookDiff' | 'terminal' | 'other';
export const TAB_KINDS: readonly TabKind[] = ['text', 'diff', 'custom', 'webview', 'notebook', 'notebookDiff', 'terminal', 'other'];
export const SPLIT_DIRECTIONS = ['right', 'down', 'left', 'up'] as const;
export type SplitDirection = (typeof SPLIT_DIRECTIONS)[number];

export interface TabRecord {
  group: number;
  index: number;
  label: string;
  kind: TabKind;
  path?: string;
  uri?: string;
  viewType?: string;
  /** One of this extension's boards bound to a file. */
  board?: boolean;
  original?: string;
  modified?: string;
  notebookType?: string;
  active: boolean;
  dirty: boolean;
  pinned: boolean;
  preview: boolean;
  /** Every resource the tab shows (both sides of a diff); used to match a path, not shown to the agent. */
  resources: ResourceId[];
}

export interface GroupRecord {
  group: number;
  active: boolean;
  tabCount: number;
  activeTab?: string;
}

export interface TabsPort {
  groups(): GroupRecord[];
  tabs(): TabRecord[];
  getLayout(): Promise<unknown>;
  focus(group: number): Promise<void>;
  split(direction: SplitDirection): Promise<void>;
  setLayout(layout: EditorGroupLayout): Promise<void>;
  /** Closes the tabs at (group, index), resolved at call time; resolves `false` when VS Code cancelled. */
  closeTabs(tabs: readonly { group: number; index: number }[]): Promise<boolean>;
  closeGroup(group: number): Promise<boolean>;
}

export interface TabsNodeDeps {
  port: TabsPort;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
}

const HELP = [
  'Editor groups and tabs of this window. Positions elsewhere (editors) are 0-based; groups here are numbered like VS Code shows them: 1, 2, 3 (the group id is the view column; it can change after a group closes, so re-read tabs.groups).',
  '- tabs.groups: [{ group, active, tabCount, activeTab? }].',
  '- tabs.list(query?, limit = 50): read-only. Tabs of all groups: { group, index, label, kind, path?, uri?, viewType?, board?, active, dirty, pinned, preview }. Words match label, path, uri and kind; filters is:active, is:dirty, is:pinned, is:preview, kind:<kind>, group:<n>. Max 100.',
  '  kind is text | diff | custom | webview | notebook | notebookDiff | terminal | other. A board bound to a file is custom with board: true (viewType persephoneBoards.editor for content-host boards, persephoneBoards.binaryEditor for simple boards). Multi-file diffs and unknown tab types are "other" (label only).',
  '- tabs.getLayout(): read-only. The editor grid as { orientation, groups, groupCount }.',
  '- tabs.focus(group): focus a group (1 to 8). tabs.split(direction = "right" | "down" | "left" | "up"): split the active editor into a new group.',
  '- tabs.setLayout(layout): a preset ("single", "two-columns", "three-columns", "two-rows", "grid") or { orientation: 0 | 1, groups: [{ size?, groups? }] } (0 = side by side, 1 = stacked; at most 9 groups, 3 levels). A smaller layout merges the extra groups\' editors into the last kept group.',
  '- tabs.close(selector, { force? }): selector is a path or uri string (every tab showing it), { group, index } (one tab) or { group } (all its tabs). Dirty tabs are skipped and reported in skippedDirty unless force: true, in which case VS Code asks the user (a dialog; the call answers { pending: true } after 10 s and is not cancelled).',
  '- tabs.closeGroup(group, { force? }): close a group and its tabs; same dirty rule. VS Code always keeps one group.',
  'To activate a tab: editors.open(path, { column: <group> }). Not members here (use commands.execute): workbench.action.pinEditor, workbench.action.unpinEditor, workbench.action.moveEditorToNextGroup, workbench.action.joinAllGroups, workbench.action.closeAllEditors, workbench.action.closeOtherEditors.',
].join('\n');

export function tabOutput(tab: TabRecord): Record<string, unknown> {
  const { resources: _resources, ...rest } = tab;
  void _resources;
  return rest;
}

export interface TabsNode extends IAiVisible {
  readonly groups: GroupRecord[];
  list(query?: unknown, limit?: unknown): Record<string, unknown>;
  getLayout(): Promise<Record<string, unknown>>;
  focus(group?: unknown): Promise<Record<string, unknown>>;
  split(direction?: unknown): Promise<Record<string, unknown>>;
  setLayout(layout?: unknown): Promise<Record<string, unknown>>;
  close(selector?: unknown, options?: unknown): Promise<Record<string, unknown>>;
  closeGroup(group?: unknown, options?: unknown): Promise<Record<string, unknown>>;
}

function shapeLayout(layout: unknown): Record<string, unknown> {
  if (typeof layout === 'object' && layout !== null && Array.isArray((layout as { groups?: unknown }).groups)) {
    const typed = layout as EditorGroupLayout;
    return { ...typed, groupCount: layoutLeafCount(typed.groups) };
  }
  return { layout };
}

export function createTabsNode(deps: TabsNodeDeps): TabsNode {
  const { port } = deps;
  const timeoutMs = deps.timeoutMs ?? UI_TIMEOUT_MS;
  const platform = deps.platform ?? process.platform;

  const members: AgentMember[] = [
    { name: 'groups', kind: 'property', summary: 'Editor groups: [{ group, active, tabCount, activeTab? }].' },
    {
      name: 'list',
      kind: 'method',
      readOnly: true,
      signature: 'list(query?: string, limit = 50)',
      summary: 'Tabs of all groups; filters is:active|dirty|pinned|preview, kind:<kind>, group:<n> (max 100).',
    },
    { name: 'getLayout', kind: 'method', readOnly: true, signature: 'getLayout()', summary: 'The editor grid as { orientation, groups, groupCount }.' },
    { name: 'focus', kind: 'method', signature: 'focus(group: number)', summary: 'Move focus to editor group 1 to 8.' },
    {
      name: 'split',
      kind: 'method',
      signature: 'split(direction = "right")',
      summary: 'Split the active editor into a new group (right, down, left, up).',
    },
    {
      name: 'setLayout',
      kind: 'method',
      signature: 'setLayout(layout: preset | { orientation, groups })',
      summary: 'Set the editor grid: single, two-columns, three-columns, two-rows, grid or a custom layout.',
    },
    {
      name: 'close',
      kind: 'method',
      signature: 'close(selector: string | { group, index? }, options?: { force?: boolean })',
      summary: 'Close tabs by path or uri, one tab, or a whole group\'s tabs. Dirty tabs are skipped unless force.',
      caution: 'Closing a view loses its state; with force VS Code asks the user about unsaved changes.',
    },
    {
      name: 'closeGroup',
      kind: 'method',
      signature: 'closeGroup(group: number, options?: { force?: boolean })',
      summary: 'Close an editor group and its tabs. Dirty tabs refuse unless force.',
      caution: 'Closing a group closes all its tabs; with force VS Code asks the user about unsaved changes.',
    },
  ];

  function groupCounts() {
    const tabs = port.tabs();
    return { groups: port.groups().length, tabs: tabs.length, dirty: tabs.filter((tab) => tab.dirty).length };
  }

  function requireGroup(value: unknown, example: string): number {
    const group = optionalInteger(value, 'group', example, { min: 1 });
    if (group === undefined) {
      throw new Error(`"group" is required (a number from tabs.groups). Example: ${example}`);
    }
    if (!port.groups().some((candidate) => candidate.group === group)) {
      throw new Error(`No editor group ${group}. Groups: ${port.groups().map((candidate) => candidate.group).join(', ') || 'none'} (tabs.groups).`);
    }
    return group;
  }

  async function awaited<T>(work: Promise<T>): Promise<{ done: true; value: T } | { done: false }> {
    return raceTimeout(work, timeoutMs);
  }

  return {
    aiVision: {
      kind: 'Tabs',
      summary: 'Editor groups and tabs.',
      members,
      help: HELP,
      summarize: () => {
        const groups = port.groups();
        return { ...groupCounts(), activeGroup: groups.find((group) => group.active)?.group ?? null };
      },
    },

    get groups() {
      return port.groups();
    },

    list(query?: unknown, limit?: unknown) {
      const example = 'tabs.list("is:dirty kind:text", 20)';
      if (query !== undefined && query !== null && typeof query !== 'string') {
        throw new Error(`"query" must be a string, got ${typeof query}. Example: ${example}`);
      }
      const max = optionalLimit(limit, DEFAULT_TAB_LIMIT, example, MAX_TAB_LIMIT);
      const { total, items } = searchItems(port.tabs(), query ?? '', {
        text: (tab) => `${tab.label} ${tab.path ?? ''} ${tab.uri ?? ''} ${tab.kind}`,
        filters: {
          is: (tab, value) =>
            (value === 'active' && tab.active) || (value === 'dirty' && tab.dirty) || (value === 'pinned' && tab.pinned) || (value === 'preview' && tab.preview),
          kind: (tab, value) => tab.kind.toLowerCase() === value,
          group: (tab, value) => String(tab.group) === value,
        },
        limit: max,
      });
      const out: Record<string, unknown> = { total, shown: items.length, items: items.map(tabOutput) };
      if (total > items.length) {
        out.note = `Showing ${items.length} of ${total}; narrow the query (is:..., kind:..., group:<n>) or raise the limit (max ${MAX_TAB_LIMIT}).`;
      }
      return out;
    },

    async getLayout() {
      return shapeLayout(await port.getLayout());
    },

    async focus(group?: unknown) {
      const example = 'tabs.focus(2)';
      const number = optionalInteger(group, 'group', example, { min: 1 });
      if (number === undefined) {
        throw new Error(`"group" is required (a number from tabs.groups). Example: ${example}`);
      }
      if (number > MAX_FOCUS_GROUP) {
        throw new Error(`Only groups 1 to ${MAX_FOCUS_GROUP} can be focused here. Use commands.execute("workbench.action.focusNextGroup") to step through more groups.`);
      }
      requireGroup(number, example);
      const outcome = await awaited(port.focus(number));
      if (!outcome.done) {
        return { pending: true, note: pendingNote(timeoutMs) };
      }
      return { focused: number };
    },

    async split(direction?: unknown) {
      const chosen = optionalEnum(direction, 'direction', SPLIT_DIRECTIONS, 'tabs.split("right")') ?? 'right';
      if (!port.groups().some((group) => group.active && group.activeTab !== undefined)) {
        throw new Error('There is no active editor to split. Open a file first: editors.open("path").');
      }
      const outcome = await awaited(port.split(chosen));
      if (!outcome.done) {
        return { pending: true, note: pendingNote(timeoutMs) };
      }
      return { split: chosen, groups: port.groups() };
    },

    async setLayout(layout?: unknown) {
      if (layout === undefined || layout === null) {
        throw new Error('"layout" is required. Example: tabs.setLayout("two-columns")');
      }
      const resolved = resolveLayout(layout);
      const outcome = await awaited(port.setLayout(resolved));
      if (!outcome.done) {
        return { pending: true, note: pendingNote(timeoutMs) };
      }
      return { layout: shapeLayout(await port.getLayout()), groups: port.groups() };
    },

    async close(selector?: unknown, options?: unknown) {
      const example = 'tabs.close("src/extension.ts") or tabs.close({ group: 2, index: 0 })';
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['force'], 'tabs.close("a.txt", { force: true })');
      const force = optionalBoolean(bag.force, 'force', 'tabs.close("a.txt", { force: true })') ?? false;
      const all = port.tabs();
      let matched: TabRecord[];
      if (typeof selector === 'string' && selector.trim() !== '') {
        matched = all.filter((tab) => tab.resources.some((resource) => matchesResource(selector, resource, platform)));
      } else if (typeof selector === 'object' && selector !== null && !Array.isArray(selector)) {
        const group = requireGroup((selector as { group?: unknown }).group, example);
        const index = optionalInteger((selector as { index?: unknown }).index, 'index', example, { min: 0 });
        matched = all.filter((tab) => tab.group === group && (index === undefined || tab.index === index));
        if (index !== undefined && matched.length === 0) {
          throw new Error(`Group ${group} has no tab at index ${index}. Run tabs.list("group:${group}") to see the tabs.`);
        }
      } else {
        throw new Error(`"selector" must be a path or uri string, { group, index } or { group }. Example: ${example}`);
      }
      if (matched.length === 0) {
        throw new Error('No tab matches. Run tabs.list() to see the open tabs.');
      }
      const dirty = matched.filter((tab) => tab.dirty);
      const toClose = force ? matched : matched.filter((tab) => !tab.dirty);
      const out: Record<string, unknown> = { closed: 0, tabs: [] };
      if (!force && dirty.length > 0) {
        out.skippedDirty = dirty.map((tab) => tab.label);
        out.note = 'Dirty tabs were not closed (unsaved changes). Save them (editors.save(path)) or pass { force: true } to let VS Code ask the user.';
      }
      if (toClose.length === 0) {
        return out;
      }
      const outcome = await awaited(port.closeTabs(toClose.map((tab) => ({ group: tab.group, index: tab.index }))));
      if (!outcome.done) {
        return { ...out, pending: true, note: pendingNote(timeoutMs) };
      }
      if (!outcome.value) {
        return { ...out, cancelled: true };
      }
      out.closed = toClose.length;
      out.tabs = toClose.map((tab) => tab.label);
      return out;
    },

    async closeGroup(group?: unknown, options?: unknown) {
      const example = 'tabs.closeGroup(2)';
      const number = requireGroup(group, example);
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['force'], 'tabs.closeGroup(2, { force: true })');
      const force = optionalBoolean(bag.force, 'force', 'tabs.closeGroup(2, { force: true })') ?? false;
      const inGroup = port.tabs().filter((tab) => tab.group === number);
      const dirty = inGroup.filter((tab) => tab.dirty);
      if (!force && dirty.length > 0) {
        return {
          closed: false,
          group: number,
          skippedDirty: dirty.map((tab) => tab.label),
          note: 'The group has unsaved tabs and was not closed. Save them or pass { force: true } to let VS Code ask the user.',
        };
      }
      const last = port.groups().length === 1;
      const outcome = await awaited(port.closeGroup(number));
      if (!outcome.done) {
        return { group: number, pending: true, note: pendingNote(timeoutMs) };
      }
      if (!outcome.value) {
        return { closed: false, group: number, cancelled: true };
      }
      const out: Record<string, unknown> = { closed: true, group: number, tabsClosed: inGroup.length };
      if (last) {
        out.note = 'This was the last group: VS Code keeps one empty group, so its tabs were closed and the group remains.';
      }
      return out;
    },
  };
}
