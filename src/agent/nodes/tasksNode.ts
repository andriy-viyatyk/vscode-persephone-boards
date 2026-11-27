// One job: the `tasks` node: list, run and stop VS Code tasks (tasks.json and task providers). Logic over `TasksPort`;
// the `vscode` implementation is `vscode/tasksPort.ts`. VS Code gives no task output, only an exit code.
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { optionalInteger, optionalLimit, optionalOptions, requireOptions, requireString } from '../argChecks';
import { toJsonSafe } from '../jsonSafe';
import type { TaskEndInfo } from '../taskRunTracker';
import { searchItems, suggestSimilar, truncateText } from '../textSearch';
import { REAL_TIMERS, waitWithTimeout, type Timers } from '../waitFor';

export const DEFAULT_TASK_LIMIT = 25;
export const MAX_TASK_LIMIT = 200;
export const DEFAULT_RUN_WAIT_MS = 60_000;
export const MAX_RUN_WAIT_MS = 120_000;

export interface TaskRecord {
  key: string;
  name: string;
  source: string;
  type: string;
  detail?: string;
  group?: string;
  isDefaultOfGroup?: boolean;
  isBackground: boolean;
  /** Workspace folder name for folder-scoped tasks. */
  folder?: string;
  scope: string | null;
  definition: unknown;
  problemMatchers: string[];
  execution: Record<string, unknown>;
}

export interface RunningTask {
  key: string;
  isBackground: boolean;
  startedAtMs?: number;
}

export interface TaskRunHandle {
  /** Resolves when the task run ended (process exit plus a short grace for the end event). */
  ended: Promise<TaskEndInfo>;
}

export interface TasksPort {
  /** Every task from tasks.json and the task providers, as plain records. */
  fetch(): Promise<TaskRecord[]>;
  running(): RunningTask[];
  /** Starts the task (events subscribed before it starts). Rejects when VS Code cannot run it. */
  start(key: string): Promise<TaskRunHandle>;
  /** Terminates a running task; `false` when it is not running. */
  terminate(key: string): boolean;
}

export interface TasksNodeDeps {
  port: TasksPort;
  timers?: Timers;
  now?: () => number;
}

const HELP = [
  'VS Code tasks (.vscode/tasks.json and task providers such as npm). Coordinates elsewhere are 0-based; editors display line + 1.',
  '- tasks.search(query?, limit = 25): read-only, no confirmation. Words match the task key ("<source>: <name>"), detail, type and group. Filters: source:<x>, group:build|test|clean|rebuild, type:<x>, background. No query lists all. Max 200. Result: { total, shown, items: [{ key, name, source, type, group?, isDefaultOfGroup?, isBackground, folder?, detail? }], note }.',
  '- tasks.running: the running executions { total, items: [{ key, isBackground, startedAtMs? }] }.',
  '- tasks["<key or name>"]: one task in detail (definition, scope, execution, problem matchers, running). A name shared by several tasks answers { ambiguous: true, matches }.',
  '- tasks.run(task, { waitMs? }): CONFIRMED. Starts a task and waits for it to end (waitMs 60000 by default, max 120000, 0 = start only). Result { state: "finished" | "terminated" | "running" | "started" | "alreadyRunning", key, exitCode, succeeded, durationMs, outputAvailable: false, note }. A background (watch) task never ends: it answers state "running" with timedOut after waitMs. The wait cannot be cancelled by the chat Stop button.',
  '- tasks.stop(task): CONFIRMED. Terminates a running task; { stopped, key?, note? }.',
  'A task argument is the key ("Workspace: build") or a bare name when unique, case-insensitive; an unknown or ambiguous name is an error that lists candidates.',
  'Limits: VS Code gives NO task output (only the exit code and the task terminal in the panel); the problems a task\'s problem matcher finds appear in `diagnostics` (call diagnostics.query after the run). Tasks are only run, not authored (edit tasks.json with the editors/workspace tools). Running tasks is refused in Restricted Mode.',
  'Examples: tasks.search("build"); tasks.run("build"); tasks.stop("watch").',
].join('\n');

const RUN_NOTE = 'VS Code gives no task output. The problems a problem matcher found are in diagnostics (call diagnostics.query); the task terminal is visible in the panel.';

export function taskKey(source: string, name: string, folder?: string): string {
  return `${source}: ${name}${folder === undefined ? '' : ` (${folder})`}`;
}

export interface TasksNode extends IAiVisible {
  readonly running: Record<string, unknown>;
  search(query?: unknown, limit?: unknown): Promise<Record<string, unknown>>;
  run(task?: unknown, options?: unknown): Promise<Record<string, unknown>>;
  stop(task?: unknown): Promise<Record<string, unknown>>;
}

type Resolved<T extends { key: string; name: string }> = { found: T } | { ambiguous: T[] } | { missing: string[] };

function resolveByRef<T extends { key: string; name: string }>(records: readonly T[], ref: string): Resolved<T> {
  const wanted = ref.trim().toLowerCase();
  const exact = records.filter((record) => record.key.toLowerCase() === wanted);
  if (exact.length === 1) {
    return { found: exact[0] };
  }
  const named = exact.length > 1 ? exact : records.filter((record) => record.name.toLowerCase() === wanted);
  if (named.length === 1) {
    return { found: named[0] };
  }
  if (named.length > 1) {
    return { ambiguous: named };
  }
  const names = suggestSimilar(records.map((record) => record.name), ref);
  return { missing: records.filter((record) => names.includes(record.name)).map((record) => record.key) };
}

function candidates(keys: readonly string[]): string {
  return keys.map((key) => `"${key}"`).join(', ');
}

function summaryOf(record: TaskRecord): Record<string, unknown> {
  const item: Record<string, unknown> = { key: record.key, name: record.name, source: record.source, type: record.type };
  if (record.group !== undefined) {
    item.group = record.group;
  }
  if (record.isDefaultOfGroup) {
    item.isDefaultOfGroup = true;
  }
  item.isBackground = record.isBackground;
  if (record.folder !== undefined) {
    item.folder = record.folder;
  }
  if (record.detail !== undefined) {
    item.detail = truncateText(record.detail, 120);
  }
  return item;
}

export function createTasksNode(deps: TasksNodeDeps): TasksNode {
  const { port } = deps;
  const timers = deps.timers ?? REAL_TIMERS;
  const now = deps.now ?? (() => Date.now());

  const members: AgentMember[] = [
    {
      name: 'search',
      kind: 'method',
      readOnly: true,
      signature: 'search(query?: string, limit = 25)',
      summary: 'Tasks from tasks.json and task providers (words, source:/group:/type: filters, background).',
    },
    { name: 'running', kind: 'property', summary: 'The currently running task executions.' },
    {
      name: 'run',
      kind: 'method',
      signature: 'run(task: string, options?: { waitMs?: number })',
      summary: 'Start a task and wait for its exit code (60 s by default, max 120 s, 0 = start only).',
      caution: 'Runs the task\'s command with the user\'s rights. No task output is available, only the exit code.',
    },
    {
      name: 'stop',
      kind: 'method',
      signature: 'stop(task: string)',
      summary: 'Terminate a running task.',
      caution: 'Kills the task\'s process.',
    },
  ];

  async function resolveTask(ref: unknown, example: string): Promise<TaskRecord> {
    const text = requireString(ref, 'task', example);
    const records = await port.fetch();
    const resolved = resolveByRef(records, text);
    if ('found' in resolved) {
      return resolved.found;
    }
    if ('ambiguous' in resolved) {
      throw new Error(`Task ${JSON.stringify(text)} is ambiguous. Use one of the keys: ${candidates(resolved.ambiguous.map((record) => record.key))}.`);
    }
    throw new Error(`No task ${JSON.stringify(text)}.${resolved.missing.length > 0 ? ` Did you mean ${candidates(resolved.missing)}?` : ' Run tasks.search() to list the tasks.'}`);
  }

  async function detail(ref: string): Promise<unknown> {
    const records = await port.fetch();
    const resolved = resolveByRef(records, ref);
    if ('ambiguous' in resolved) {
      return { ambiguous: true, matches: resolved.ambiguous.map((record) => record.key) };
    }
    if ('missing' in resolved) {
      throw new Error(`No item ${JSON.stringify(ref)} in "tasks".${resolved.missing.length > 0 ? ` Did you mean ${candidates(resolved.missing)}?` : ''}`);
    }
    const record = resolved.found;
    const out: Record<string, unknown> = summaryOf(record);
    out.detail = record.detail;
    out.definition = toJsonSafe(record.definition, { stringChars: 400 });
    out.scope = record.scope;
    out.isDefaultOfGroup = record.isDefaultOfGroup === true;
    out.problemMatchers = record.problemMatchers;
    out.execution = record.execution;
    out.running = port.running().some((task) => task.key === record.key);
    return out;
  }

  return {
    aiVision: {
      kind: 'Tasks',
      summary: 'List and run VS Code tasks.',
      members,
      help: HELP,
      summarize: () => ({ running: port.running().length }),
      index: (key) => (typeof key === 'string' ? detail(key) : undefined),
    },

    get running() {
      const items = port.running().map((task) => {
        const item: Record<string, unknown> = { key: task.key, isBackground: task.isBackground };
        if (task.startedAtMs !== undefined) {
          item.startedAtMs = task.startedAtMs;
        }
        return item;
      });
      return { total: items.length, items };
    },

    async search(query?: unknown, limit?: unknown) {
      const example = 'tasks.search("build")';
      const text = query === undefined || query === null || query === '' ? '' : requireString(query, 'query', example);
      const max = optionalLimit(limit, DEFAULT_TASK_LIMIT, 'tasks.search("test", 10)', MAX_TASK_LIMIT);
      const tokens = text.split(/\s+/).filter((token) => token !== '');
      const backgroundOnly = tokens.some((token) => token.toLowerCase() === 'background');
      const rest = tokens.filter((token) => token.toLowerCase() !== 'background').join(' ');
      const all = (await port.fetch()).filter((record) => !backgroundOnly || record.isBackground).sort((x, y) => x.key.localeCompare(y.key));
      // Default task of a group first, then the Workspace source, then alphabetical (the input order).
      const { total, items } = searchItems(all, rest, {
        text: (record) => `${record.key} ${record.detail ?? ''} ${record.type} ${record.group ?? ''}`,
        filters: {
          source: (record, value) => record.source.toLowerCase() === value,
          group: (record, value) => record.group?.toLowerCase() === value,
          type: (record, value) => record.type.toLowerCase() === value,
        },
        rank: (record) => (record.isDefaultOfGroup ? 0 : record.source === 'Workspace' ? 1 : 2),
        limit: max,
      });
      const sorted = items.map(summaryOf);
      return {
        total,
        shown: sorted.length,
        items: sorted,
        note: 'The task list comes from tasks.json and task providers; npm tasks need the npm extension. Run one with tasks.run("<key>").',
      };
    },

    async run(task?: unknown, options?: unknown) {
      const example = 'tasks.run("build", { waitMs: 30000 })';
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['waitMs'], example);
      const waitMs = optionalInteger(bag.waitMs, 'waitMs', example, { min: 0, max: MAX_RUN_WAIT_MS }) ?? DEFAULT_RUN_WAIT_MS;
      const record = await resolveTask(task, example);
      if (port.running().some((running) => running.key === record.key)) {
        return { state: 'alreadyRunning', key: record.key, note: `Already running; tasks.stop("${record.key}") ends it.` };
      }
      const startedAt = now();
      let handle: TaskRunHandle;
      try {
        handle = await port.start(record.key);
      } catch (error) {
        throw new Error(`Could not run task ${record.key}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      if (waitMs === 0) {
        return { state: 'started', key: record.key, note: 'Started, not waited for. tasks.running lists it; ' + RUN_NOTE };
      }
      const waited = await waitWithTimeout(handle.ended, waitMs, timers);
      if (waited.timedOut) {
        return {
          state: 'running',
          key: record.key,
          timedOut: true,
          durationMs: now() - startedAt,
          note: `Still running after ${Math.round(waitMs / 1000)} s${record.isBackground ? ' (a background task does not end by itself)' : ''}; tasks.stop("${record.key}") ends it.`,
        };
      }
      const { exitCode, hadProcess } = waited.value;
      const terminated = hadProcess && exitCode === undefined;
      const known = exitCode !== undefined;
      return {
        state: terminated ? 'terminated' : 'finished',
        key: record.key,
        exitCode: known ? exitCode : null,
        succeeded: known ? exitCode === 0 : null,
        durationMs: now() - startedAt,
        outputAvailable: false,
        note: terminated ? `The task was terminated. ${RUN_NOTE}` : known ? RUN_NOTE : `This task reports no exit code. ${RUN_NOTE}`,
      };
    },

    async stop(task?: unknown) {
      const text = requireString(task, 'task', 'tasks.stop("watch")');
      const resolved = resolveByRef(
        port.running().map((running) => ({ key: running.key, name: running.key.replace(/^[^:]*: /, '').replace(/ \([^)]*\)$/, '') })),
        text,
      );
      if ('ambiguous' in resolved) {
        throw new Error(`Task ${JSON.stringify(text)} is ambiguous. Running: ${candidates(resolved.ambiguous.map((item) => item.key))}.`);
      }
      if ('missing' in resolved) {
        return { stopped: false, note: 'not running' };
      }
      const key = resolved.found.key;
      return port.terminate(key) ? { stopped: true, key } : { stopped: false, key, note: 'not running' };
    },
  };
}
