// Validation of the untrusted `execute.run` params. Pure: no `vscode` import.
import { BridgeFailure } from '../bridge/protocol';
import { validateEnvOverrides } from './childEnv';
import {
  DEFAULT_TIMEOUT_MS,
  MAX_ARGS,
  MAX_ARG_LENGTH,
  MAX_COMMAND_LENGTH,
  MAX_COMMAND_LINE_CHARS,
  MAX_INPUT_BYTES,
  MAX_TIMEOUT_MS,
} from './executeLimits';

export type RunKind = 'program' | 'node';
export type RunRoot = 'workspace' | 'board';

export interface RunRequest {
  id: string;
  kind: RunKind;
  /** `kind: 'program'`. */
  command?: string;
  /** `kind: 'node'`: a board path. */
  script?: string;
  args: string[];
  shell: boolean;
  root: RunRoot;
  cwd?: string;
  env: Record<string, string>;
  input?: string;
  timeoutMs: number;
}

const RUN_ID = /^[A-Za-z0-9_.-]{1,64}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const DRIVE_ABSOLUTE = /^[A-Za-z]:\//;

export type CommandForm = 'bare' | 'absolute' | 'relative';

/** `.cmd` / `.bat` (Windows also ignores trailing dots and spaces in a name). */
export function isWindowsScript(name: string): boolean {
  return /\.(cmd|bat)[. ]*$/i.test(name);
}

/**
 * `bare`: no separator, left to the OS `PATH` lookup. `absolute`: `/x`, `C:/x`, `//server/share/x` (forward slashes
 * only, like every board path). `relative`: contains a separator, a board path under `root`. Anything else throws.
 */
export function classifyCommand(command: unknown, options: { platform: NodeJS.Platform }): CommandForm {
  if (typeof command !== 'string' || command.length === 0) {
    throw new BridgeFailure('invalid-params', 'command must be a non-empty string');
  }
  if (command.length > MAX_COMMAND_LENGTH) {
    throw new BridgeFailure('invalid-params', `command is longer than ${MAX_COMMAND_LENGTH} characters`);
  }
  if (CONTROL_CHARS.test(command)) {
    throw new BridgeFailure('invalid-params', 'command contains a control character');
  }
  if (command.includes('\\')) {
    throw new BridgeFailure('invalid-params', 'command must use "/" as the separator (no backslash)');
  }
  if (command.startsWith('/')) {
    return 'absolute';
  }
  if (options.platform === 'win32' && DRIVE_ABSOLUTE.test(command)) {
    return 'absolute';
  }
  if (command.includes(':')) {
    throw new BridgeFailure('invalid-params', 'command may not contain ":" (except a drive prefix)');
  }
  return command.includes('/') ? 'relative' : 'bare';
}

function record(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new BridgeFailure('invalid-params', 'params must be an object');
  }
  return params as Record<string, unknown>;
}

function parseArgs(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.length > MAX_ARGS) {
    throw new BridgeFailure('invalid-params', `args must be an array of at most ${MAX_ARGS} strings`);
  }
  return value.map((arg, index) => {
    if (typeof arg !== 'string' || arg.length > MAX_ARG_LENGTH || arg.includes('\u0000')) {
      throw new BridgeFailure('invalid-params', `args[${index}] must be a string of at most ${MAX_ARG_LENGTH} characters without NUL`);
    }
    return arg;
  });
}

export function parseRunRequest(params: unknown, options: { platform: NodeJS.Platform }): RunRequest {
  const raw = record(params);
  if (typeof raw.id !== 'string' || !RUN_ID.test(raw.id)) {
    throw new BridgeFailure('invalid-params', 'id must be 1 to 64 characters of letters, digits, "_", "." or "-"');
  }
  if (raw.kind !== 'program' && raw.kind !== 'node') {
    throw new BridgeFailure('invalid-params', 'kind must be "program" or "node"');
  }
  const kind: RunKind = raw.kind;
  const hasCommand = raw.command !== undefined;
  const hasScript = raw.script !== undefined;
  if (hasCommand === hasScript) {
    throw new BridgeFailure('invalid-params', 'pass exactly one of command and script');
  }
  if (kind === 'program' && !hasCommand) {
    throw new BridgeFailure('invalid-params', 'kind "program" needs a command');
  }
  if (kind === 'node' && !hasScript) {
    throw new BridgeFailure('invalid-params', 'kind "node" needs a script');
  }
  if (raw.shell !== undefined && typeof raw.shell !== 'boolean') {
    throw new BridgeFailure('invalid-params', 'shell must be a boolean');
  }
  const shell = raw.shell === true;
  if (shell && kind !== 'program') {
    throw new BridgeFailure('invalid-params', 'shell is only available for run, not runNode');
  }
  const args = parseArgs(raw.args);
  const request: RunRequest = { id: raw.id, kind, args, shell, root: 'workspace', env: {}, timeoutMs: DEFAULT_TIMEOUT_MS };
  if (kind === 'program') {
    if (typeof raw.command !== 'string' || raw.command.length === 0) {
      throw new BridgeFailure('invalid-params', 'command must be a non-empty string');
    }
    if (shell) {
      if (args.length > 0) {
        throw new BridgeFailure('invalid-params', 'with shell: true the command is one command line and args must be omitted (quote inside the line)');
      }
      if (raw.command.includes('\u0000')) {
        throw new BridgeFailure('invalid-params', 'command contains NUL');
      }
    } else {
      classifyCommand(raw.command, options);
    }
    request.command = raw.command;
  } else {
    if (typeof raw.script !== 'string' || raw.script.length === 0) {
      throw new BridgeFailure('invalid-params', 'script must be a non-empty string');
    }
    request.script = raw.script;
  }
  const lineLength = (request.command ?? request.script ?? '').length + args.reduce((sum, arg) => sum + arg.length + 1, 0);
  if (lineLength > MAX_COMMAND_LINE_CHARS) {
    throw new BridgeFailure('invalid-params', `command line is longer than ${MAX_COMMAND_LINE_CHARS} characters`);
  }
  if (raw.root !== undefined) {
    if (raw.root !== 'workspace' && raw.root !== 'board') {
      throw new BridgeFailure('invalid-params', 'root must be "workspace" or "board"');
    }
    request.root = raw.root;
  }
  if (raw.cwd !== undefined) {
    if (typeof raw.cwd !== 'string') {
      throw new BridgeFailure('invalid-params', 'cwd must be a string');
    }
    request.cwd = raw.cwd;
  }
  request.env = validateEnvOverrides(raw.env, options);
  if (raw.input !== undefined) {
    if (typeof raw.input !== 'string' || LONE_SURROGATE.test(raw.input)) {
      throw new BridgeFailure('invalid-params', 'input must be a well-formed string');
    }
    if (Buffer.byteLength(raw.input, 'utf8') > MAX_INPUT_BYTES) {
      throw new BridgeFailure('invalid-params', `input is larger than ${MAX_INPUT_BYTES} bytes`);
    }
    request.input = raw.input;
  }
  if (raw.timeoutMs !== undefined) {
    const timeout = raw.timeoutMs;
    if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > MAX_TIMEOUT_MS) {
      throw new BridgeFailure('invalid-params', `timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}`);
    }
    request.timeoutMs = timeout;
  }
  return request;
}
