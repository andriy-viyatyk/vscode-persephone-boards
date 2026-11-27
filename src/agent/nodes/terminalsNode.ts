// One job: the `terminals` node: list and control terminals, run a command and read its output (through shell
// integration). Logic over `TerminalsPort`; the `vscode` implementation is `vscode/terminalsPort.ts`.
// VS Code has no API for existing terminal output: output exists only for commands the agent runs from now on.
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { optionalBoolean, optionalInteger, optionalOptions, optionalString, requireOptions, requireString } from '../argChecks';
import type { ExecutionRecord } from '../executionLog';
import { suggestSimilar } from '../textSearch';
import { REAL_TIMERS, waitWithTimeout, type Timers } from '../waitFor';

export const SHELL_INTEGRATION_WAIT_MS = 5000;
export const DEFAULT_RUN_TIMEOUT_MS = 60_000;
export const MAX_RUN_TIMEOUT_MS = 120_000;
export const DEFAULT_OUTPUT_CHARS = 8000;
export const MAX_OUTPUT_CHARS = 30_000;
export const MAX_TEXT_CHARS = 8192;
export const MAX_OUTPUT_COUNT = 10;

export interface TerminalInfo {
  id: string;
  name: string;
  shell?: string;
  shellIntegration: boolean;
  exited: boolean;
  exitCode?: number;
  interactedWith: boolean;
  cwd?: string;
  /** The agent created it or ran a command in it. */
  agent: boolean;
}

export interface TerminalDetail {
  processId: number | null;
  creationOptions: Record<string, unknown>;
  shellIntegrationCwd?: string;
  exitStatus?: { code?: number; reason: string };
}

export interface ExecutionHandle {
  /** Resolves when the command ended and its output stream drained (or the terminal closed). */
  ended: Promise<{ exitCode: number | undefined }>;
  /** The cleaned output so far. */
  snapshot(): { text: string; droppedChars: number };
}

export interface CreateTerminalOptions {
  name?: string;
  cwd?: string;
  env?: Record<string, string>;
  show: boolean;
}

export interface TerminalsPort {
  list(): TerminalInfo[];
  activeId(): string | undefined;
  detail(id: string): Promise<TerminalDetail>;
  /** The recorded executions of a terminal, oldest first. */
  records(id: string): readonly ExecutionRecord[];
  /** Opens a terminal (default shell profile) and marks it as used by the agent. Rejects when cwd does not exist. */
  create(options: CreateTerminalOptions): Promise<TerminalInfo>;
  /** The agent's own terminal when it is alive. */
  agentTerminal(): TerminalInfo | undefined;
  /** The agent's own terminal, created on demand. */
  ensureAgentTerminal(): Promise<TerminalInfo>;
  markAgentUsed(id: string): void;
  /** `true` when shell integration is (or becomes, within `ms`) active. */
  waitForShellIntegration(id: string, ms: number): Promise<boolean>;
  /** Runs one command through shell integration and records it. Throws when shell integration is not active. */
  execute(id: string, command: string, maxOutputChars: number): ExecutionHandle;
  sendText(id: string, text: string, execute: boolean): void;
  show(id: string, preserveFocus: boolean): void;
  close(id: string): void;
}

export interface TerminalsNodeDeps {
  port: TerminalsPort;
  timers?: Timers;
  now?: () => number;
  shellIntegrationWaitMs?: number;
}

const RUN_CAUTION = 'Runs the command in the user\'s shell with the user\'s rights; the confirmation shows it. In a terminal the agent names, it first sends Ctrl+C to whatever is running there.';

const HELP = [
  'Terminals: list them, run a command and read its output, send text. Coordinates elsewhere are 0-based; editors display line + 1.',
  '- terminals.list: { total, activeId, items: [{ id, name, shell?, shellIntegration, exited, exitCode?, interactedWith, cwd?, agent }] }. Ids ("t1", "t2") are assigned by this tool; names are not unique. A terminal argument is an id, a unique name, or (index only) a position.',
  '- terminals.active: the active terminal item or null.',
  '- terminals["t2"] (or a name): the item plus processId, creationOptions (env values are never shown), shellIntegrationCwd, exitStatus and the number of recorded executions.',
  '- terminals.output(terminal?, count = 1, maxChars = 8000): read-only, no confirmation. The last recorded command executions (max 10) with command, exit code and cleaned output. Only executions the agent started are recorded: by terminals.run, or in a terminal the agent created. Terminals the user types in are never recorded. In memory only, cleared when the terminal closes.',
  '- terminals.run(command, { terminal?, timeoutMs?, maxOutputChars? }): CONFIRMED. One single-line command. By default it runs in the agent terminal "Persephone Agent" (created on demand, shown to the user). Result { mode: "shellIntegration", terminal, command, exitCode, succeeded, timedOut, durationMs, output, outputTruncated, droppedChars, note? }. timeoutMs 60000 by default, max 120000; on timeout the output so far comes back with timedOut: true and the command keeps running (terminals.interrupt stops it). The wait cannot be cancelled by the chat Stop button.',
  '  Without shell integration (for example Command Prompt, or it did not activate within 5 s) VS Code gives no output or exit code: the command is typed into the terminal and the result is { mode: "sendText", started: true, outputAvailable: false, note }. Use tasks.run when an exit code matters.',
  '- terminals.create({ name?, cwd?, env?, show? }): CONFIRMED. Opens a terminal in the default shell profile (cwd absolute or relative to the first workspace folder and it must exist; env: up to 32 string values).',
  '- terminals.sendText(terminal, text, execute = true): CONFIRMED. Types text into a terminal; no output capture, no wait.',
  '- terminals.interrupt(terminal): CONFIRMED. Sends Ctrl+C. terminals.show(terminal?, preserveFocus = true): CONFIRMED. terminals.dispose(terminal): CONFIRMED, closes the terminal and kills what runs in it.',
  'Limits: no API reads a terminal\'s existing scrollback or output of commands it did not record. Output is plain text (escape sequences removed, progress redraws collapsed) and capped.',
  'Examples: terminals.list; terminals.run("npm test"); terminals.output("t1", 2).',
].join('\n');

export interface TerminalsNode extends IAiVisible {
  readonly list: Record<string, unknown>;
  readonly active: Record<string, unknown> | null;
  output(terminal?: unknown, count?: unknown, maxChars?: unknown): Record<string, unknown>;
  create(options?: unknown): Promise<Record<string, unknown>>;
  run(command?: unknown, options?: unknown): Promise<Record<string, unknown>>;
  sendText(terminal?: unknown, text?: unknown, execute?: unknown): Record<string, unknown>;
  interrupt(terminal?: unknown): Record<string, unknown>;
  show(terminal?: unknown, preserveFocus?: unknown): Record<string, unknown>;
  dispose(terminal?: unknown): Record<string, unknown>;
}

function itemOf(info: TerminalInfo): Record<string, unknown> {
  const item: Record<string, unknown> = { id: info.id, name: info.name };
  if (info.shell !== undefined) {
    item.shell = info.shell;
  }
  item.shellIntegration = info.shellIntegration;
  item.exited = info.exited;
  if (info.exitCode !== undefined) {
    item.exitCode = info.exitCode;
  }
  item.interactedWith = info.interactedWith;
  if (info.cwd !== undefined) {
    item.cwd = info.cwd;
  }
  item.agent = info.agent;
  return item;
}

function describeAll(items: readonly TerminalInfo[]): string {
  return items.length === 0 ? 'No terminals are open.' : `Terminals: ${items.map((info) => `${info.id} ("${info.name}")`).join(', ')}.`;
}

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function createTerminalsNode(deps: TerminalsNodeDeps): TerminalsNode {
  const { port } = deps;
  const timers = deps.timers ?? REAL_TIMERS;
  const now = deps.now ?? (() => Date.now());
  const shellWaitMs = deps.shellIntegrationWaitMs ?? SHELL_INTEGRATION_WAIT_MS;

  const members: AgentMember[] = [
    { name: 'list', kind: 'property', summary: 'Open terminals with ids, shell and shell-integration state.' },
    { name: 'active', kind: 'property', summary: 'The active terminal, or null.' },
    {
      name: 'output',
      kind: 'method',
      readOnly: true,
      signature: 'output(terminal?: string, count = 1, maxChars = 8000)',
      summary: 'The last recorded command executions of an agent-used terminal (command, exit code, output).',
    },
    {
      name: 'create',
      kind: 'method',
      signature: 'create(options?: { name?, cwd?, env?, show? })',
      summary: 'Open a terminal in the default shell profile.',
      caution: 'Starts the user\'s shell with the given environment.',
    },
    {
      name: 'run',
      kind: 'method',
      signature: 'run(command: string, options?: { terminal?, timeoutMs?, maxOutputChars? })',
      summary: 'Run one command in a terminal and return its exit code and output (needs shell integration).',
      caution: RUN_CAUTION,
    },
    {
      name: 'sendText',
      kind: 'method',
      signature: 'sendText(terminal: string, text: string, execute = true)',
      summary: 'Type text into a terminal (no output capture).',
      caution: 'Runs text in the user\'s shell with the user\'s rights; the confirmation shows it.',
    },
    {
      name: 'interrupt',
      kind: 'method',
      signature: 'interrupt(terminal: string)',
      summary: 'Send Ctrl+C to a terminal.',
      caution: 'Interrupts whatever runs in that terminal.',
    },
    {
      name: 'show',
      kind: 'method',
      signature: 'show(terminal?: string, preserveFocus = true)',
      summary: 'Reveal a terminal in the panel.',
      caution: 'Changes the visible panel.',
    },
    {
      name: 'dispose',
      kind: 'method',
      signature: 'dispose(terminal: string)',
      summary: 'Close a terminal.',
      caution: 'Kills the terminal\'s shell and what runs in it.',
    },
  ];

  function resolveTerminal(ref: unknown, example: string): TerminalInfo {
    const all = port.list();
    if (typeof ref === 'number' && Number.isInteger(ref)) {
      const at = all[ref];
      if (!at) {
        throw new Error(`No terminal at position ${ref}. ${describeAll(all)}`);
      }
      return at;
    }
    const text = requireString(ref, 'terminal', example).trim();
    const byId = all.find((info) => info.id.toLowerCase() === text.toLowerCase());
    if (byId) {
      return byId;
    }
    const byName = all.filter((info) => info.name.toLowerCase() === text.toLowerCase());
    if (byName.length === 1) {
      return byName[0];
    }
    if (byName.length > 1) {
      throw new Error(`Terminal name ${JSON.stringify(text)} is ambiguous. Use an id. ${describeAll(byName)}`);
    }
    const near = suggestSimilar(all.map((info) => info.name), text);
    throw new Error(`No terminal ${JSON.stringify(text)}. ${describeAll(all)}${near.length > 0 ? ` Did you mean ${near.map((name) => `"${name}"`).join(', ')}?` : ''}`);
  }

  function defaultTerminal(example: string): TerminalInfo {
    const found = port.agentTerminal() ?? port.list().find((info) => info.id === port.activeId());
    if (!found) {
      throw new Error(`No terminal given and none is active. ${describeAll(port.list())} Example: ${example}`);
    }
    return found;
  }

  function optionalRef(ref: unknown, example: string): TerminalInfo {
    return ref === undefined || ref === null ? defaultTerminal(example) : resolveTerminal(ref, example);
  }

  async function detail(key: string | number): Promise<unknown> {
    const all = port.list();
    let info: TerminalInfo | undefined;
    if (typeof key === 'number') {
      info = all[key];
    } else {
      info =
        all.find((item) => item.id.toLowerCase() === key.toLowerCase()) ??
        (all.filter((item) => item.name.toLowerCase() === key.toLowerCase()).length === 1 ? all.find((item) => item.name.toLowerCase() === key.toLowerCase()) : undefined);
    }
    if (!info) {
      const near = suggestSimilar(all.map((item) => item.id), String(key));
      throw new Error(`No item ${JSON.stringify(key)} in "terminals". ${describeAll(all)}${near.length > 0 ? ` Did you mean ${near.map((id) => `"${id}"`).join(', ')}?` : ''}`);
    }
    const extra = await port.detail(info.id);
    const out = itemOf(info);
    out.processId = extra.processId;
    out.creationOptions = extra.creationOptions;
    if (extra.shellIntegrationCwd !== undefined) {
      out.shellIntegrationCwd = extra.shellIntegrationCwd;
    }
    if (extra.exitStatus !== undefined) {
      out.exitStatus = extra.exitStatus;
    }
    out.executions = port.records(info.id).length;
    return out;
  }

  function validateEnv(env: unknown, example: string): Record<string, string> | undefined {
    if (env === undefined || env === null) {
      return undefined;
    }
    if (typeof env !== 'object' || Array.isArray(env)) {
      throw new Error(`"env" must be an object of strings. Example: ${example}`);
    }
    const entries = Object.entries(env as Record<string, unknown>);
    if (entries.length > 32) {
      throw new Error(`"env" has ${entries.length} entries; at most 32 are allowed. Example: ${example}`);
    }
    const out: Record<string, string> = {};
    for (const [key, value] of entries) {
      if (!ENV_KEY.test(key)) {
        throw new Error(`"env" key ${JSON.stringify(key)} is not a valid variable name. Example: ${example}`);
      }
      if (typeof value !== 'string' || value.length > 2000) {
        throw new Error(`"env" value of ${key} must be a string of at most 2000 characters. Example: ${example}`);
      }
      out[key] = value;
    }
    return out;
  }

  function checkText(text: unknown, name: string, example: string): string {
    if (typeof text !== 'string') {
      throw new Error(`"${name}" must be a string. Example: ${example}`);
    }
    if (text.length > MAX_TEXT_CHARS) {
      throw new Error(`"${name}" is longer than ${MAX_TEXT_CHARS} characters. Example: ${example}`);
    }
    return text;
  }

  return {
    aiVision: {
      kind: 'Terminals',
      summary: 'Terminals: list, run a command and read its output.',
      members,
      help: HELP,
      summarize: () => {
        const all = port.list();
        return { total: all.length, agentTerminals: all.filter((info) => info.agent).length, activeId: port.activeId() ?? null };
      },
      index: (key) => detail(key),
    },

    get list() {
      const all = port.list();
      return { total: all.length, activeId: port.activeId() ?? null, items: all.map(itemOf) };
    },

    get active() {
      const id = port.activeId();
      const info = id === undefined ? undefined : port.list().find((item) => item.id === id);
      return info ? itemOf(info) : null;
    },

    output(terminal?: unknown, count?: unknown, maxChars?: unknown) {
      const example = 'terminals.output("t1", 2)';
      const info = optionalRef(terminal, example);
      const wanted = optionalInteger(count, 'count', example, { min: 1, max: MAX_OUTPUT_COUNT }) ?? 1;
      const limit = optionalInteger(maxChars, 'maxChars', example, { min: 1, max: MAX_OUTPUT_CHARS }) ?? DEFAULT_OUTPUT_CHARS;
      const records = port.records(info.id);
      const out: Record<string, unknown> = { terminal: info.id, total: records.length };
      out.items = records.slice(-wanted).map((record) => ({
        command: record.command,
        startedAt: new Date(record.startedAt).toISOString(),
        endedAt: new Date(record.endedAt).toISOString(),
        exitCode: record.exitCode,
        output: record.output.length > limit ? `[... earlier output cut ...]\n${record.output.slice(-limit)}` : record.output,
        outputTruncated: record.output.length > limit || record.droppedChars > 0,
      }));
      if (!info.agent) {
        out.note = 'Not recorded: only commands the agent runs (terminals.run) or runs in a terminal it created are recorded, never what the user types.';
      } else if (records.length === 0) {
        out.note = 'No command was recorded yet in this terminal. Output of earlier commands cannot be read (VS Code has no API for it).';
      }
      return out;
    },

    async create(options?: unknown) {
      const example = 'terminals.create({ name: "build", cwd: "packages/api" })';
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['name', 'cwd', 'env', 'show'], example);
      const name = optionalString(bag.name, 'name', example);
      if (name !== undefined && name.length > 60) {
        throw new Error(`"name" is longer than 60 characters. Example: ${example}`);
      }
      const cwd = optionalString(bag.cwd, 'cwd', example);
      const env = validateEnv(bag.env, example);
      const show = optionalBoolean(bag.show, 'show', example) ?? true;
      const request: CreateTerminalOptions = { show };
      if (name !== undefined) {
        request.name = name;
      }
      if (cwd !== undefined) {
        request.cwd = cwd;
      }
      if (env !== undefined) {
        request.env = env;
      }
      return itemOf(await port.create(request));
    },

    async run(command?: unknown, options?: unknown) {
      const example = 'terminals.run("npm test", { timeoutMs: 30000 })';
      const text = requireString(command, 'command', example).trim();
      if (text.length > MAX_TEXT_CHARS) {
        throw new Error(`"command" is longer than ${MAX_TEXT_CHARS} characters. Example: ${example}`);
      }
      if (/[\r\n]/.test(text)) {
        throw new Error(`"command" must be a single line: shell integration reports one command. Call terminals.run once per line, or join the commands with && (or ; in PowerShell). Example: ${example}`);
      }
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['terminal', 'timeoutMs', 'maxOutputChars'], example);
      const timeoutMs = optionalInteger(bag.timeoutMs, 'timeoutMs', example, { min: 1, max: MAX_RUN_TIMEOUT_MS }) ?? DEFAULT_RUN_TIMEOUT_MS;
      const maxChars = optionalInteger(bag.maxOutputChars, 'maxOutputChars', example, { min: 100, max: MAX_OUTPUT_CHARS }) ?? DEFAULT_OUTPUT_CHARS;
      let info: TerminalInfo;
      if (bag.terminal !== undefined && bag.terminal !== null) {
        info = resolveTerminal(bag.terminal, example);
        if (info.exited) {
          throw new Error(`Terminal ${info.id} ("${info.name}") has exited. Use terminals.create() or omit "terminal" to use the agent terminal.`);
        }
      } else {
        info = await port.ensureAgentTerminal();
        port.show(info.id, true);
      }
      port.markAgentUsed(info.id);
      const active = await port.waitForShellIntegration(info.id, shellWaitMs);
      if (!active) {
        port.sendText(info.id, text, true);
        return {
          mode: 'sendText',
          started: true,
          outputAvailable: false,
          terminal: info.id,
          command: text,
          note: `Shell integration is not active in this terminal (shell: ${info.shell ?? 'unknown'}), so VS Code gives no output or exit code. The command was typed into the terminal. Use tasks.run for an exit code, or look at the terminal.`,
        };
      }
      const startedAt = now();
      const handle = port.execute(info.id, text, maxChars);
      const waited = await waitWithTimeout(handle.ended, timeoutMs, timers);
      const snapshot = handle.snapshot();
      const base: Record<string, unknown> = { mode: 'shellIntegration', terminal: info.id, command: text };
      if (waited.timedOut) {
        return {
          ...base,
          exitCode: null,
          succeeded: null,
          timedOut: true,
          durationMs: now() - startedAt,
          output: snapshot.text,
          outputTruncated: snapshot.droppedChars > 0,
          droppedChars: snapshot.droppedChars,
          note: `Still running in terminal ${info.id} after ${Math.round(timeoutMs / 1000)} s; terminals.interrupt("${info.id}") sends Ctrl+C, or terminals.output("${info.id}") later.`,
        };
      }
      const { exitCode } = waited.value;
      const result: Record<string, unknown> = {
        ...base,
        exitCode: exitCode ?? null,
        succeeded: exitCode === undefined ? null : exitCode === 0,
        timedOut: false,
        durationMs: now() - startedAt,
        output: snapshot.text,
        outputTruncated: snapshot.droppedChars > 0,
        droppedChars: snapshot.droppedChars,
      };
      if (exitCode === undefined) {
        result.note = 'Exit code unknown (the command was cancelled or the shell did not report one).';
      }
      return result;
    },

    sendText(terminal?: unknown, text?: unknown, execute?: unknown) {
      const example = 'terminals.sendText("t1", "ls", true)';
      const info = resolveTerminal(terminal, example);
      const value = checkText(text, 'text', example);
      const run = optionalBoolean(execute, 'execute', example) ?? true;
      if (info.exited) {
        throw new Error(`Terminal ${info.id} ("${info.name}") has exited.`);
      }
      port.sendText(info.id, value, run);
      return { terminal: info.id, sent: true, executed: run, outputAvailable: false };
    },

    interrupt(terminal?: unknown) {
      const info = resolveTerminal(terminal, 'terminals.interrupt("t1")');
      port.sendText(info.id, '\u0003', false);
      return itemOf(info);
    },

    show(terminal?: unknown, preserveFocus?: unknown) {
      const example = 'terminals.show("t1")';
      const info = optionalRef(terminal, example);
      port.show(info.id, optionalBoolean(preserveFocus, 'preserveFocus', example) ?? true);
      return itemOf(info);
    },

    dispose(terminal?: unknown) {
      const info = resolveTerminal(terminal, 'terminals.dispose("t1")');
      port.close(info.id);
      return { id: info.id, disposed: true };
    },
  };
}
