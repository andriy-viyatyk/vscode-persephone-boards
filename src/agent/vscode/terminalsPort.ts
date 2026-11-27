// One job: `TerminalsPort` over `vscode.window` terminals and shell integration. Owns the terminal ids, the set of
// terminals the agent used, and the execution log (in memory only, bounded, cleared when a terminal closes).
// One shared instance: it subscribes to terminal events, so `disposeVsCodeTerminalsPort` must run at deactivation.
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ExecutionLog } from '../executionLog';
import type { CreateTerminalOptions, ExecutionHandle, TerminalDetail, TerminalInfo, TerminalsPort } from '../nodes/terminalsNode';
import { OutputTail } from '../terminalOutput';
import { raceTimeout } from '../withTimeout';
import { waitWithTimeout } from '../waitFor';

const AGENT_TERMINAL_NAME = 'Persephone Agent';
const PASSIVE_OUTPUT_CHARS = 20_000;
const DRAIN_WAIT_MS = 300;
const PROCESS_ID_WAIT_MS = 500;

interface Recorder {
  terminalId: string;
  command: string;
  startedAt: number;
  tail: OutputTail;
  drained: Promise<void>;
  resolveEnded(value: { exitCode: number | undefined }): void;
  ended: Promise<{ exitCode: number | undefined }>;
}

function cwdOf(terminal: vscode.Terminal): string | undefined {
  const cwd = (terminal.creationOptions as vscode.TerminalOptions).cwd;
  if (typeof cwd === 'string') {
    return cwd;
  }
  if (cwd) {
    return cwd.scheme === 'file' ? cwd.fsPath : cwd.toString();
  }
  const live = terminal.shellIntegration?.cwd;
  return live ? (live.scheme === 'file' ? live.fsPath : live.toString()) : undefined;
}

function createPort(): { port: TerminalsPort; dispose(): void } {
  const ids = new WeakMap<vscode.Terminal, string>();
  const byId = new Map<string, vscode.Terminal>();
  const agentUsed = new Set<string>();
  const recorders = new Map<vscode.TerminalShellExecution, Recorder>();
  const log = new ExecutionLog();
  let counter = 0;
  let agentTerminalId: string | undefined;

  function idOf(terminal: vscode.Terminal): string {
    let id = ids.get(terminal);
    if (id === undefined) {
      id = `t${++counter}`;
      ids.set(terminal, id);
      byId.set(id, terminal);
    }
    return id;
  }

  function terminalOf(id: string): vscode.Terminal {
    const terminal = byId.get(id);
    if (!terminal) {
      throw new Error(`Terminal ${id} is closed.`);
    }
    return terminal;
  }

  function infoOf(terminal: vscode.Terminal): TerminalInfo {
    const id = idOf(terminal);
    const info: TerminalInfo = {
      id,
      name: terminal.name,
      shellIntegration: terminal.shellIntegration !== undefined,
      exited: terminal.exitStatus !== undefined,
      interactedWith: terminal.state.isInteractedWith,
      agent: agentUsed.has(id),
    };
    if (terminal.state.shell !== undefined) {
      info.shell = terminal.state.shell;
    }
    if (terminal.exitStatus?.code !== undefined) {
      info.exitCode = terminal.exitStatus.code;
    }
    const cwd = cwdOf(terminal);
    if (cwd !== undefined) {
      info.cwd = cwd;
    }
    return info;
  }

  function startRecorder(terminalId: string, execution: vscode.TerminalShellExecution, command: string, maxChars: number): Recorder {
    const tail = new OutputTail(maxChars);
    let resolveEnded!: Recorder['resolveEnded'];
    const ended = new Promise<{ exitCode: number | undefined }>((resolve) => {
      resolveEnded = resolve;
    });
    // `read()` must be called right after the command starts: it only yields data written after the first call.
    const stream = execution.read();
    const drained = (async () => {
      try {
        for await (const chunk of stream) {
          tail.push(chunk);
        }
      } catch {
        // a terminal that closes mid-command ends the stream with an error: keep what was read
      }
    })();
    const recorder: Recorder = { terminalId, command, startedAt: Date.now(), tail, drained, resolveEnded, ended };
    recorders.set(execution, recorder);
    return recorder;
  }

  const subscriptions: vscode.Disposable[] = [
    vscode.window.onDidOpenTerminal((terminal) => void idOf(terminal)),
    vscode.window.onDidCloseTerminal((terminal) => {
      const id = ids.get(terminal);
      if (id === undefined) {
        return;
      }
      for (const [execution, recorder] of recorders) {
        if (recorder.terminalId === id) {
          recorders.delete(execution);
          recorder.resolveEnded({ exitCode: undefined });
        }
      }
      log.clear(id);
      agentUsed.delete(id);
      byId.delete(id);
      if (agentTerminalId === id) {
        agentTerminalId = undefined;
      }
    }),
    vscode.window.onDidStartTerminalShellExecution((event) => {
      const id = ids.get(event.terminal);
      if (id !== undefined && agentUsed.has(id) && !recorders.has(event.execution)) {
        startRecorder(id, event.execution, event.execution.commandLine.value, PASSIVE_OUTPUT_CHARS);
      }
    }),
    vscode.window.onDidEndTerminalShellExecution((event) => {
      const recorder = recorders.get(event.execution);
      if (!recorder) {
        return;
      }
      recorders.delete(event.execution);
      void (async () => {
        await waitWithTimeout(recorder.drained, DRAIN_WAIT_MS);
        log.add(recorder.terminalId, {
          command: recorder.command,
          startedAt: recorder.startedAt,
          endedAt: Date.now(),
          exitCode: event.exitCode ?? null,
          output: recorder.tail.text(),
          droppedChars: recorder.tail.droppedChars,
        });
        recorder.resolveEnded({ exitCode: event.exitCode });
      })();
    }),
  ];
  for (const terminal of vscode.window.terminals) {
    idOf(terminal);
  }

  function firstFolder(): string | undefined {
    const folder = vscode.workspace.workspaceFolders?.[0];
    return folder?.uri.scheme === 'file' ? folder.uri.fsPath : undefined;
  }

  async function create(options: CreateTerminalOptions): Promise<TerminalInfo> {
    let cwd: string | undefined;
    if (options.cwd !== undefined) {
      cwd = path.isAbsolute(options.cwd) ? options.cwd : firstFolder() === undefined ? undefined : path.join(firstFolder()!, options.cwd);
      if (cwd === undefined) {
        throw new Error(`"cwd" ${JSON.stringify(options.cwd)} is relative and no workspace folder is open; pass an absolute path.`);
      }
      try {
        await vscode.workspace.fs.stat(vscode.Uri.file(cwd));
      } catch {
        throw new Error(`"cwd" ${JSON.stringify(options.cwd)} does not exist (resolved to ${cwd}).`);
      }
    }
    const terminalOptions: vscode.TerminalOptions = { name: options.name ?? 'Persephone' };
    if (cwd !== undefined) {
      terminalOptions.cwd = cwd;
    }
    if (options.env !== undefined) {
      terminalOptions.env = options.env;
    }
    let terminal: vscode.Terminal;
    try {
      terminal = vscode.window.createTerminal(terminalOptions);
    } catch (error) {
      throw new Error(`Could not create a terminal: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    const id = idOf(terminal);
    agentUsed.add(id);
    if (options.show) {
      terminal.show(true);
    }
    return infoOf(terminal);
  }

  function agentTerminal(): vscode.Terminal | undefined {
    const terminal = agentTerminalId === undefined ? undefined : byId.get(agentTerminalId);
    return terminal && terminal.exitStatus === undefined ? terminal : undefined;
  }

  const port: TerminalsPort = {
    list: () => vscode.window.terminals.map(infoOf),
    activeId: () => (vscode.window.activeTerminal ? idOf(vscode.window.activeTerminal) : undefined),

    detail: async (id): Promise<TerminalDetail> => {
      const terminal = terminalOf(id);
      const waited = await raceTimeout(Promise.resolve(terminal.processId), PROCESS_ID_WAIT_MS);
      const options = terminal.creationOptions as vscode.TerminalOptions;
      const creation: Record<string, unknown> = { name: options.name ?? terminal.name };
      const cwd = cwdOf(terminal);
      if (options.cwd !== undefined && cwd !== undefined) {
        creation.cwd = cwd;
      }
      if (options.shellPath !== undefined) {
        creation.shellPath = options.shellPath;
      }
      if (options.shellArgs !== undefined) {
        creation.shellArgs = Array.isArray(options.shellArgs) ? options.shellArgs.slice(0, 10) : '[a command line]';
      }
      if (options.env !== undefined) {
        creation.envKeys = Object.keys(options.env);
      }
      creation.hideFromUser = options.hideFromUser === true;
      creation.isTransient = options.isTransient === true;
      const detail: TerminalDetail = { processId: (waited.done ? waited.value : undefined) ?? null, creationOptions: creation };
      const liveCwd = terminal.shellIntegration?.cwd;
      if (liveCwd) {
        detail.shellIntegrationCwd = liveCwd.scheme === 'file' ? liveCwd.fsPath : liveCwd.toString();
      }
      if (terminal.exitStatus) {
        detail.exitStatus = { reason: vscode.TerminalExitReason[terminal.exitStatus.reason] };
        if (terminal.exitStatus.code !== undefined) {
          detail.exitStatus.code = terminal.exitStatus.code;
        }
      }
      return detail;
    },

    records: (id) => log.get(id),
    create,
    agentTerminal: () => {
      const terminal = agentTerminal();
      return terminal ? infoOf(terminal) : undefined;
    },
    ensureAgentTerminal: async () => {
      const existing = agentTerminal();
      if (existing) {
        return infoOf(existing);
      }
      const created = await create({ name: AGENT_TERMINAL_NAME, show: false, ...(firstFolder() === undefined ? {} : { cwd: firstFolder() }) });
      agentTerminalId = created.id;
      return created;
    },
    markAgentUsed: (id) => {
      agentUsed.add(id);
    },

    waitForShellIntegration: async (id, ms) => {
      const terminal = terminalOf(id);
      if (terminal.shellIntegration) {
        return true;
      }
      let subscription: vscode.Disposable | undefined;
      const activated = new Promise<true>((resolve) => {
        subscription = vscode.window.onDidChangeTerminalShellIntegration((event) => {
          if (event.terminal === terminal) {
            resolve(true);
          }
        });
      });
      try {
        const waited = await waitWithTimeout(activated, ms);
        return !waited.timedOut || terminal.shellIntegration !== undefined;
      } finally {
        subscription?.dispose();
      }
    },

    execute: (id, command, maxOutputChars): ExecutionHandle => {
      const terminal = terminalOf(id);
      const integration = terminal.shellIntegration;
      if (!integration) {
        throw new Error(`Shell integration is not active in terminal ${id}.`);
      }
      const execution = integration.executeCommand(command);
      const recorder = startRecorder(id, execution, command, maxOutputChars);
      return {
        ended: recorder.ended,
        snapshot: () => ({ text: recorder.tail.text(), droppedChars: recorder.tail.droppedChars }),
      };
    },

    sendText: (id, text, execute) => terminalOf(id).sendText(text, execute),
    show: (id, preserveFocus) => terminalOf(id).show(preserveFocus),
    close: (id) => terminalOf(id).dispose(),
  };

  return {
    port,
    dispose: () => {
      subscriptions.forEach((subscription) => subscription.dispose());
      recorders.clear();
      log.clear();
    },
  };
}

let shared: { port: TerminalsPort; dispose(): void } | undefined;

/** The one port of the window. Subscribes on first use. */
export function createVsCodeTerminalsPort(): TerminalsPort {
  shared ??= createPort();
  return shared.port;
}

export function disposeVsCodeTerminalsPort(): void {
  shared?.dispose();
  shared = undefined;
}
