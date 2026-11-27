// What the "Persephone Boards" output channel says about a run. Pure: no `vscode` import.
// Auditability is the point (the user can see what a board ran), secrets in arguments are the risk: the command
// line is redacted and shortened, env VALUES and `input` content are never logged.
import { LOG_OUTPUT_BYTES } from './executeLimits';
import type { OutputStream } from './streamCapture';

const SECRET_NAME = /(token|password|passwd|secret|api[-_]?key|auth|credential)/i;
const MAX_ARG_LOG = 200;
const MAX_LINE_LOG = 1000;

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/**
 * Replaces the value of an argument with `***` when the preceding flag or the `name=` prefix looks secret
 * (token, password, secret, api key, auth, credential), for `Bearer <token>` and for `://user:pass@` URLs.
 * A HEURISTIC: it cannot catch a secret in an arbitrary positional argument.
 */
export function redactCommandLine(args: readonly string[]): string {
  const parts: string[] = [];
  let previousSecretFlag = false;
  for (const arg of args) {
    let shown = arg;
    const isFlag = arg.startsWith('-');
    const assignment = /^(-{0,2}[^=\s]+)=(.*)$/s.exec(arg);
    if (previousSecretFlag && !isFlag) {
      shown = '***';
    } else if (assignment && SECRET_NAME.test(assignment[1])) {
      shown = `${assignment[1]}=***`;
    } else {
      shown = shown.replace(/\bBearer\s+\S+/gi, 'Bearer ***').replace(/(:\/\/[^\s/:@]+):[^\s/@]*@/g, '$1:***@');
    }
    previousSecretFlag = isFlag && !assignment && SECRET_NAME.test(arg);
    parts.push(cut(shown, MAX_ARG_LOG));
  }
  return cut(parts.join(' '), MAX_LINE_LOG);
}

export interface RunDescription {
  boardName: string;
  id: string;
  kind: 'program' | 'node' | 'shell';
  /** The program, the script, or (shell) the whole command line. */
  program: string;
  args: readonly string[];
  /** Board path of the working folder. */
  cwd: string;
  envNames: readonly string[];
  inputBytes: number;
}

export function describeRun(run: RunDescription): string {
  const label = run.kind === 'node' ? 'node script' : run.kind === 'shell' ? 'shell' : 'program';
  const line = redactCommandLine(run.kind === 'shell' ? [run.program] : [run.program, ...run.args]);
  const extras = [
    run.envNames.length > 0 ? ` env=${run.envNames.join(',')}` : '',
    run.inputBytes > 0 ? ` input=${run.inputBytes} B` : '',
  ].join('');
  return `[${run.boardName}] execute #${run.id} start (${label}): ${line} cwd=${run.cwd || '.'}${extras}`;
}

export interface ExitDescription {
  boardName: string;
  id: string;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  stdoutBytes: number;
  stderrBytes: number;
  timedOut: boolean;
  cancelled: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}

export function formatExit(exit: ExitDescription): string {
  const flags = [
    exit.timedOut ? ' [timed out]' : '',
    exit.cancelled ? ' [cancelled]' : '',
    exit.stdoutTruncated ? ' [stdout truncated]' : '',
    exit.stderrTruncated ? ' [stderr truncated]' : '',
  ].join('');
  return (
    `[${exit.boardName}] execute exit #${exit.id}: code=${exit.exitCode ?? '-'} signal=${exit.signal ?? '-'} ` +
    `${Math.round(exit.durationMs)} ms stdout=${exit.stdoutBytes} B stderr=${exit.stderrBytes} B${flags}`
  );
}

/** Splits output into lines per stream and stops after `maxBytes` (one "truncated" line, then silence). */
export class LineLogger {
  private readonly partial: Record<OutputStream, string> = { stdout: '', stderr: '' };
  private used = 0;
  private stopped = false;

  constructor(
    private readonly emit: (stream: OutputStream, line: string) => void,
    private readonly notify: (message: string) => void,
    private readonly maxBytes = LOG_OUTPUT_BYTES,
  ) {}

  feed(stream: OutputStream, text: string): void {
    if (this.stopped) {
      return;
    }
    const lines = (this.partial[stream] + text).split(/\r?\n/);
    this.partial[stream] = lines.pop() ?? '';
    for (const line of lines) {
      this.line(stream, line);
    }
    if (this.partial[stream].length > MAX_LINE_LOG * 4) {
      this.line(stream, this.partial[stream]);
      this.partial[stream] = '';
    }
  }

  /** Emits what is left of an unterminated last line. */
  flush(): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.partial[stream].length > 0 && !this.stopped) {
        this.line(stream, this.partial[stream]);
      }
      this.partial[stream] = '';
    }
  }

  private line(stream: OutputStream, line: string): void {
    if (this.stopped) {
      return;
    }
    this.used += Buffer.byteLength(line, 'utf8') + 1;
    if (this.used > this.maxBytes) {
      this.stopped = true;
      this.notify('output log truncated');
      return;
    }
    this.emit(stream, line);
  }
}
