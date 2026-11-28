// One job: capture what goes wrong inside a board page (console, errors, rejections, CSP violations, failed
// resource loads) and report it to the host on the `board-debug` channel. DOM-free: `bootstrap.ts` builds the env
// from the real globals, tests pass fakes. Capture never throws into the page.
import {
  DEBUG_CHANNEL,
  DEBUG_PROTOCOL_VERSION,
  MAX_STACK_CHARS,
  MAX_TEXT_CHARS,
  MAX_URL_CHARS,
  clampText,
  isDebugEnvelope,
  type DebugAnswer,
  type DebugLevel,
  type WireEntry,
  type WireEntryKind,
  type WireSource,
} from '../debug/debugProtocol';
import { PageCommandError } from '../debug/pageCommandProtocol';
import { DebugBatcher, type DebugTimers } from './debugBatcher';
import { describeError, formatArgs } from './debugSerialize';

type ConsoleMethod = (...args: unknown[]) => void;

export interface DebugConsole {
  log: ConsoleMethod;
  info: ConsoleMethod;
  warn: ConsoleMethod;
  error: ConsoleMethod;
  debug: ConsoleMethod;
  assert: (condition?: unknown, ...args: unknown[]) => void;
  trace: ConsoleMethod;
}

export interface DebugEventTarget {
  addEventListener(type: string, listener: (event: unknown) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: unknown) => void, capture?: boolean): void;
}

export interface DebugPageEnv {
  /** The window: `error`, `unhandledrejection`, `securitypolicyviolation`, `pagehide` and `message` come here. */
  target: DebugEventTarget;
  console: DebugConsole;
  /** `vscodeApi.postMessage`: the only way out, held by the bootstrap (board code cannot post). */
  post(message: unknown): void;
  timers: DebugTimers;
  now(): number;
  random(): number;
  /** For the `ping` answer. */
  describePage(): { readyState: string; visibility: string };
}

/** A page command: its result or rejection becomes the answer (`PageCommandError` -> `{ code, message }`). */
export type CommandHandler = (args: unknown) => unknown | Promise<unknown>;

export interface DebugPageOptions {
  /** Commands beyond the built-in `ping` (US-028). */
  commands?: Record<string, CommandHandler>;
  /** Consulted by the window `error` listener: true drops the event (eval's own parse failure is not a board error). */
  ignoreError?: (event: unknown) => boolean;
}

export interface InstalledDebugPage {
  loadId: string;
  /** Posts one `app` message (a registration or a note of the page's exposed model) with this document's load id. Never throws. */
  emit(type: 'app', fields: Record<string, unknown>): void;
  /**
   * Adds a host command (`persephone.aiVision` answers `aiVision.request` this way). Refuses to shadow a built-in or a
   * page command, or to register a name twice. Returns the function that removes it.
   */
  registerCommand(name: string, handler: CommandHandler): () => void;
  dispose(): void;
}

/** Appended to an `error` entry the browser sanitised (an exception thrown in an external script file). */
export const SANITISED_ERROR_HINT = ' (details hidden by the browser for errors in external script files; the stack is missing)';

const CONSOLE_LEVELS = ['log', 'info', 'warn', 'error', 'debug'] as const satisfies readonly (keyof DebugConsole)[];

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

function isPendingAnswer(value: DebugAnswer | PromiseLike<DebugAnswer>): value is PromiseLike<DebugAnswer> {
  return typeof (value as { then?: unknown }).then === 'function';
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function sourceOf(url: unknown, line: unknown, col: unknown): WireSource | undefined {
  if (typeof url !== 'string' || url === '') {
    return undefined;
  }
  return {
    url: clampText(url, MAX_URL_CHARS),
    line: typeof line === 'number' && Number.isFinite(line) ? line : 0,
    col: typeof col === 'number' && Number.isFinite(col) ? col : 0,
  };
}

export function installDebugPage(env: DebugPageEnv, options: DebugPageOptions = {}): InstalledDebugPage {
  const loadId = `${env.now().toString(36)}-${env.random().toString(36).slice(2, 10)}`;
  const post = (message: Record<string, unknown>): void => {
    try {
      env.post({ channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, load: loadId, ...message });
    } catch {
      // The host may be gone; capture is best effort.
    }
  };
  const batcher = new DebugBatcher({
    timers: env.timers,
    now: () => env.now(),
    send: (batch) => post({ type: 'entries', entries: batch.entries, ...(batch.suppressed ? { suppressed: batch.suppressed } : {}) }),
  });
  post({ type: 'hello' });
  const extraCommands = new Map<string, CommandHandler>();

  let capturing = false;
  const report = (
    kind: WireEntryKind,
    level: DebugLevel,
    text: string,
    extra: { stack?: string; source?: WireSource; url?: string } = {},
  ): void => {
    if (capturing) {
      return;
    }
    capturing = true;
    try {
      const entry: WireEntry = { t: env.now(), kind, level, text: clampText(text, MAX_TEXT_CHARS) };
      if (extra.stack) {
        entry.stack = clampText(extra.stack, MAX_STACK_CHARS);
      }
      if (extra.source) {
        entry.source = extra.source;
      }
      batcher.add(entry, extra.url);
    } catch {
      // A hostile value or a failing post must never reach the page.
    } finally {
      capturing = false;
    }
  };

  // Console: record, then call the original so DevTools keeps working.
  const originals = new Map<keyof DebugConsole, ConsoleMethod>();
  const wrap = (name: keyof DebugConsole, before: (args: unknown[]) => void): void => {
    const original = env.console[name] as ConsoleMethod;
    originals.set(name, original);
    env.console[name] = ((...args: unknown[]) => {
      try {
        before(args);
      } catch {
        // see `report`
      }
      try {
        original.apply(env.console, args);
      } catch {
        // an original that throws is not the page's problem either
      }
    }) as never;
  };
  for (const level of CONSOLE_LEVELS) {
    wrap(level, (args) => report('console', level, formatArgs(args)));
  }
  wrap('assert', (args) => {
    if (!args[0]) {
      const rest = formatArgs(args.slice(1));
      report('console', 'error', rest === '' ? 'Assertion failed' : `Assertion failed: ${rest}`);
    }
  });
  wrap('trace', (args) => report('console', 'debug', formatArgs(args), { stack: new Error('trace').stack }));

  const onError = (event: unknown): void => {
    try {
      if (options.ignoreError?.(event)) {
        return;
      }
    } catch {
      // a failing hook never hides a real error
    }
    const record = asRecord(event);
    const target = asRecord(record.target);
    if (typeof target.tagName === 'string') {
      const url = str(target.currentSrc) || str(target.src) || str(target.href);
      const attribute = str(target.src) || str(target.currentSrc) ? 'src' : 'href';
      report('resource', 'error', `<${target.tagName.toLowerCase()} ${attribute}=${url}>`, { url });
      return;
    }
    const error = record.error;
    const described = error === undefined || error === null ? undefined : describeError(error);
    let text = str(record.message) || described?.text || 'Error';
    if (text === 'Script error.' && str(record.filename) === '' && (error === undefined || error === null)) {
      text += SANITISED_ERROR_HINT;
    }
    report('error', 'error', text, {
      stack: described?.stack,
      source: sourceOf(record.filename, record.lineno, record.colno),
    });
  };
  const onRejection = (event: unknown): void => {
    const described = describeError(asRecord(event).reason);
    report('rejection', 'error', `Unhandled promise rejection: ${described.text}`, { stack: described.stack });
  };
  const onViolation = (event: unknown): void => {
    const record = asRecord(event);
    const blocked = str(record.blockedURI);
    const directive = str(record.effectiveDirective) || str(record.violatedDirective);
    report('csp', 'error', `Blocked by ${directive}: ${blocked} (policy: ${str(record.violatedDirective)})`, {
      source: sourceOf(record.sourceFile, record.lineNumber, record.columnNumber),
      url: blocked,
    });
  };
  const onPageHide = (): void => batcher.flushNow();
  const onMessage = (event: unknown): void => {
    try {
      const data = asRecord(event).data;
      if (!isDebugEnvelope(data) || data.type !== 'command' || typeof data.id !== 'number' || typeof data.command !== 'string') {
        return;
      }
      const id = data.id;
      const answered = runCommand(data.command, data.args);
      if (isPendingAnswer(answered)) {
        answered.then((answer) => post({ type: 'answer', id, ...answer }));
      } else {
        post({ type: 'answer', id, ...answered });
      }
    } catch {
      // a malformed command is dropped
    }
  };
  const failure = (error: unknown): DebugAnswer => {
    if (error instanceof PageCommandError) {
      return { ok: false, error: { code: error.code, message: error.message } };
    }
    return { ok: false, error: { code: 'internal', message: clampText(describeError(error).text, MAX_TEXT_CHARS) } };
  };
  const runCommand = (command: string, args: unknown): DebugAnswer | PromiseLike<DebugAnswer> => {
    if (command === 'ping') {
      return { ok: true, result: { load: loadId, ...env.describePage() } };
    }
    const handler =
      extraCommands.get(command) ?? (Object.prototype.hasOwnProperty.call(options.commands ?? {}, command) ? options.commands?.[command] : undefined);
    if (!handler) {
      return { ok: false, error: { code: 'unknown-command', message: `unknown command "${command}"` } };
    }
    try {
      const out = handler(args);
      return isThenable(out)
        ? out.then((result): DebugAnswer => ({ ok: true, result }), failure)
        : { ok: true, result: out };
    } catch (error) {
      return failure(error);
    }
  };

  env.target.addEventListener('error', onError, true);
  env.target.addEventListener('unhandledrejection', onRejection);
  env.target.addEventListener('securitypolicyviolation', onViolation, true);
  env.target.addEventListener('pagehide', onPageHide);
  env.target.addEventListener('message', onMessage);

  return {
    loadId,
    emit: (type, fields) => post({ ...fields, type }),
    registerCommand: (name, handler) => {
      if (name === 'ping' || extraCommands.has(name) || Object.prototype.hasOwnProperty.call(options.commands ?? {}, name)) {
        throw new Error(`The debug command "${name}" is already taken.`);
      }
      extraCommands.set(name, handler);
      return () => void extraCommands.delete(name);
    },
    dispose: () => {
      env.target.removeEventListener('error', onError, true);
      env.target.removeEventListener('unhandledrejection', onRejection);
      env.target.removeEventListener('securitypolicyviolation', onViolation, true);
      env.target.removeEventListener('pagehide', onPageHide);
      env.target.removeEventListener('message', onMessage);
      for (const [name, original] of originals) {
        env.console[name] = original as never;
      }
      batcher.dispose();
    },
  };
}
