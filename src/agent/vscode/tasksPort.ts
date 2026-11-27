// One job: `TasksPort` over `vscode.tasks`. Keeps the real `Task` objects (a hand-made one would miss what
// tasks.json resolution adds) and turns the global task events into one run's end (see `TaskRunTracker`).
import * as vscode from 'vscode';
import type { RunningTask, TaskRecord, TaskRunHandle, TasksPort } from '../nodes/tasksNode';
import { taskKey } from '../nodes/tasksNode';
import { TaskRunTracker } from '../taskRunTracker';

const GROUPS = ['build', 'test', 'clean', 'rebuild'];

function folderNameOf(task: vscode.Task): string | undefined {
  const scope = task.scope;
  return typeof scope === 'object' && scope !== null ? scope.name : undefined;
}

function scopeOf(task: vscode.Task): string | null {
  const scope = task.scope;
  if (scope === vscode.TaskScope.Global) {
    return 'global';
  }
  if (scope === vscode.TaskScope.Workspace) {
    return 'workspace';
  }
  return typeof scope === 'object' && scope !== null ? `folder:${scope.name}` : null;
}

function executionOf(task: vscode.Task): Record<string, unknown> {
  const execution = task.execution;
  if (execution instanceof vscode.ShellExecution) {
    const out: Record<string, unknown> = { type: 'shell' };
    const line = execution.commandLine ?? (typeof execution.command === 'string' ? execution.command : execution.command?.value);
    if (line !== undefined) {
      out.commandLine = [line, ...(execution.args ?? []).map((arg) => (typeof arg === 'string' ? arg : arg.value))].join(' ');
    }
    if (execution.options?.cwd) {
      out.cwd = execution.options.cwd;
    }
    return out;
  }
  if (execution instanceof vscode.ProcessExecution) {
    const out: Record<string, unknown> = { type: 'process', command: execution.process, args: execution.args };
    if (execution.options?.cwd) {
      out.cwd = execution.options.cwd;
    }
    return out;
  }
  return { type: 'custom' };
}

export function createVsCodeTasksPort(): TasksPort {
  const started = new WeakMap<vscode.TaskExecution, number>();
  let tasksByKey = new Map<string, vscode.Task>();

  const multiRoot = () => (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const keyOf = (task: vscode.Task) => taskKey(task.source, task.name, multiRoot() ? folderNameOf(task) : undefined);

  return {
    fetch: async () => {
      const tasks = await vscode.tasks.fetchTasks();
      const map = new Map<string, vscode.Task>();
      const records: TaskRecord[] = [];
      for (const task of tasks) {
        let key = keyOf(task);
        for (let n = 2; map.has(key); n++) {
          key = `${keyOf(task)} #${n}`;
        }
        map.set(key, task);
        const record: TaskRecord = {
          key,
          name: task.name,
          source: task.source,
          type: task.definition.type,
          isBackground: task.isBackground,
          scope: scopeOf(task),
          definition: task.definition,
          problemMatchers: [...task.problemMatchers],
          execution: executionOf(task),
        };
        if (task.detail) {
          record.detail = task.detail;
        }
        const folder = folderNameOf(task);
        if (folder !== undefined) {
          record.folder = folder;
        }
        if (task.group && GROUPS.includes(task.group.id)) {
          record.group = task.group.id;
          if (task.group.isDefault === true) {
            record.isDefaultOfGroup = true;
          }
        }
        records.push(record);
      }
      tasksByKey = map;
      return records;
    },

    running: (): RunningTask[] =>
      vscode.tasks.taskExecutions.map((execution) => {
        const item: RunningTask = { key: keyOf(execution.task), isBackground: execution.task.isBackground };
        const at = started.get(execution);
        if (at !== undefined) {
          item.startedAtMs = at;
        }
        return item;
      }),

    start: async (key): Promise<TaskRunHandle> => {
      const task = tasksByKey.get(key);
      if (!task) {
        throw new Error('the task list changed; call tasks.search() again');
      }
      const tracker = new TaskRunTracker<vscode.TaskExecution>((a, b) => a === b || (a.task.name === b.task.name && a.task.source === b.task.source));
      const subscriptions = [
        vscode.tasks.onDidStartTaskProcess((event) => tracker.event('processStart', event.execution)),
        vscode.tasks.onDidEndTaskProcess((event) => tracker.event('processEnd', event.execution, event.exitCode)),
        vscode.tasks.onDidEndTask((event) => tracker.event('end', event.execution)),
      ];
      void tracker.ended.finally(() => subscriptions.forEach((subscription) => subscription.dispose()));
      try {
        const execution = await vscode.tasks.executeTask(task);
        started.set(execution, Date.now());
        tracker.attach(execution);
      } catch (error) {
        subscriptions.forEach((subscription) => subscription.dispose());
        throw error;
      }
      return { ended: tracker.ended };
    },

    terminate: (key) => {
      const execution = vscode.tasks.taskExecutions.find((candidate) => keyOf(candidate.task) === key);
      if (!execution) {
        return false;
      }
      execution.terminate();
      return true;
    },
  };
}
