// One job: build the root of the agent tree from an explicit list of node entries.
// Adding a node = a new `nodes/<name>Node.ts` plus one entry in NODE_ENTRIES below.
//
// RULE (binding for every node): calls run with no per-call confirmation, so a property getter or
// `children()` must never do real work or have side effects. Only methods and assignments may.
import type { IAiMember, IAiVisible } from './aiVisionLoader';
import { createBoardsNode, createUnavailableBoardsPort, type BoardsPort } from './nodes/boardsNode';
import { createCommandsNode } from './nodes/commandsNode';
import { createDiagnosticsNode } from './nodes/diagnosticsNode';
import { createExtensionsNode } from './nodes/extensionsNode';
import { createEditorsNode } from './nodes/editorsNode';
import { createGuidesNode } from './nodes/guidesNode';
import { createUnavailablePagesPort, type PagesPort } from './nodes/pagesNode';
import { createScreenNode, createUnavailableScreenPort, type ScreenPort } from './nodes/screenNode';
import { createSettingsNode } from './nodes/settingsNode';
import { createTabsNode } from './nodes/tabsNode';
import { createTasksNode } from './nodes/tasksNode';
import { createTestInstanceNode, createUnavailableTestInstancePort, type TestInstancePort } from './nodes/testInstanceNode';
import { createTerminalsNode } from './nodes/terminalsNode';
import { createWorkspaceNode } from './nodes/workspaceNode';
import { createVsCodeDiagnosticsPort } from './vscode/diagnosticsPort';
import { createVsCodeEditorsPort } from './vscode/editorsPort';
import { createVsCodeCommandsPort } from './vscode/commandsPort';
import { createVsCodeExtensionsPort } from './vscode/extensionsPort';
import { createVsCodeSettingsPort } from './vscode/settingsPort';
import { createVsCodeTabsPort } from './vscode/tabsPort';
import { createVsCodeTasksPort } from './vscode/tasksPort';
import { createVsCodeTerminalsPort } from './vscode/terminalsPort';
import { createVsCodeWorkspacePort } from './vscode/workspacePort';

/** Services some nodes need beyond the VS Code API; absent in tests and the guides check (the node then answers "not available"). */
export interface AgentTreeDeps {
  boards?: BoardsPort;
  pages?: PagesPort;
  testInstance?: TestInstancePort;
  screen?: ScreenPort;
}

export interface AgentNodeEntry {
  name: string;
  summary: string;
  /** An example path shown in the overview. */
  example?: string;
  create: (deps?: AgentTreeDeps) => IAiVisible;
}

export const NODE_ENTRIES: readonly AgentNodeEntry[] = [
  { name: 'guides', summary: 'Short guides on using this tool.', example: 'guides["overview"]', create: () => createGuidesNode() },
  {
    name: 'commands',
    summary: 'Find and run VS Code commands.',
    example: 'commands.search("split editor")',
    create: () => createCommandsNode({ port: createVsCodeCommandsPort() }),
  },
  {
    name: 'settings',
    summary: 'Read, search and change settings.',
    example: 'settings["editor.fontSize"]',
    create: () => createSettingsNode({ port: createVsCodeSettingsPort() }),
  },
  {
    name: 'extensions',
    summary: 'Installed extensions.',
    example: 'extensions.search("is:user")',
    create: () => createExtensionsNode({ port: createVsCodeExtensionsPort() }),
  },
  {
    name: 'editors',
    summary: 'The focused/visible editors, read, open, split.',
    example: 'editors.active',
    create: () => createEditorsNode({ port: createVsCodeEditorsPort() }),
  },
  {
    name: 'tabs',
    summary: 'Editor groups and tabs, close, layout.',
    example: 'tabs.list()',
    create: () => createTabsNode({ port: createVsCodeTabsPort() }),
  },
  {
    name: 'workspace',
    summary: 'Folders, trust, find files.',
    example: 'workspace.info',
    create: () => createWorkspaceNode({ port: createVsCodeWorkspacePort() }),
  },
  {
    name: 'terminals',
    summary: 'List terminals, run a command and read its output.',
    example: 'terminals.list (then terminals.run("npm test"))',
    create: () => createTerminalsNode({ port: createVsCodeTerminalsPort() }),
  },
  {
    name: 'tasks',
    summary: 'List and run VS Code tasks.',
    example: 'tasks.search("build")',
    create: () => createTasksNode({ port: createVsCodeTasksPort() }),
  },
  {
    name: 'diagnostics',
    summary: 'Errors and warnings (the Problems panel).',
    example: 'diagnostics.summary',
    create: () => createDiagnosticsNode({ port: createVsCodeDiagnosticsPort() }),
  },
  {
    name: 'boards',
    summary: 'Boards: list, create, open, reload; see (screenshot), drive and debug the live pages of boards open in this window.',
    example: 'boards.list()',
    create: (deps) => createBoardsNode({ port: deps?.boards ?? createUnavailableBoardsPort(), pages: deps?.pages ?? createUnavailablePagesPort() }),
  },
  {
    name: 'testInstance',
    summary: 'An isolated second VS Code window: start, stop, status, and call paths in it.',
    example: 'testInstance.status',
    create: (deps) => createTestInstanceNode({ port: deps?.testInstance ?? createUnavailableTestInstancePort() }),
  },
  {
    name: 'screen',
    summary: 'See and drive the isolated test window only (testInstance): screenshot, outline, click, type, keys. For a board open in this window use boards.pages["p1"].screenshot().',
    example: 'screen.screenshot()',
    create: (deps) => createScreenNode({ port: deps?.screen ?? createUnavailableScreenPort() }),
  },
];

export function createAgentTree(entries: readonly AgentNodeEntry[] = NODE_ENTRIES, deps: AgentTreeDeps = {}): IAiVisible {
  const nodes = new Map(entries.map((entry) => [entry.name, entry.create(deps)]));
  const members: IAiMember[] = entries.map((entry) => ({
    name: entry.name,
    kind: 'property',
    summary: entry.summary,
    node: true,
  }));
  const areas = entries.map((entry) => `- ${entry.name}: ${entry.summary}${entry.example ? ` Example path: ${entry.example}` : ''}`);
  const overview = [
    'The live VS Code window this agent is in. Areas:',
    ...areas,
    'Every node answers `<path>.$help`. Reads and read-only methods (search, read, list, query, output, and for boards console, errors, snapshot, waitFor, files) run at once; other method calls and assignments run without a per-call confirmation and are refused in Restricted Mode. Guides: guides["recipes"].',
  ].join('\n');
  return {
    aiVision: {
      kind: 'VsCode',
      summary: 'The live VS Code window this agent is in',
      members,
      overview,
      help: overview,
      provide: (name) => (nodes.has(name) ? { value: nodes.get(name) } : undefined),
    },
  };
}
