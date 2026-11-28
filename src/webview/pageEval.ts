// One job: `eval` (D9). The code is never compiled by us (`eval` / `new Function` are blocked by the board CSP): it is
// embedded in an inline `<script>` that hands a thunk to a one-time global, and the browser compiles it. Two wrappers are
// tried (expression, then statements). Intrinsics are captured at module load so a board cannot break the runner.
import { EVAL_RESULT_MAX, PageCommandError, type EvalResult, type ParsedEvalArgs } from '../debug/pageCommandProtocol';
import { clampText } from '../debug/debugProtocol';
import { DEFAULT_FORMAT_LIMITS, formatArgs, type FormatLimits } from './debugSerialize';
import type { PageEnv } from './pageDom';
import { NativePromise, nativeIsArray, nativeThen } from './pageIntrinsics';

const RESULT_LIMITS: FormatLimits = { ...DEFAULT_FORMAT_LIMITS, maxText: Number.MAX_SAFE_INTEGER, maxNestedString: EVAL_RESULT_MAX };
const ERROR_LIMITS: FormatLimits = { ...DEFAULT_FORMAT_LIMITS, maxText: 3900 };

type Thunk = () => unknown;

export interface EvalRunner {
  run(args: ParsedEvalArgs): Promise<EvalResult>;
  /** For `installDebugPage`'s `ignoreError`: true for an error event raised by our own script injection. */
  ignoreError(event: unknown): boolean;
}

function typeOfValue(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (nativeIsArray(value)) {
    return 'array';
  }
  if (typeof value === 'object') {
    try {
      if ((value as { nodeType?: unknown }).nodeType === 1) {
        return 'element';
      }
      if (value instanceof Error) {
        return 'error';
      }
    } catch {
      return 'object';
    }
  }
  return typeof value;
}

function shapeResult(value: unknown): EvalResult {
  const full = formatArgs([value], RESULT_LIMITS);
  const truncated = full.length > EVAL_RESULT_MAX;
  return { type: typeOfValue(value), text: truncated ? clampText(full, EVAL_RESULT_MAX) : full, truncated };
}

type Outcome = { value: unknown } | { error: unknown } | { timedOut: true };

function runThunk(thunk: Thunk, timeoutMs: number, env: PageEnv): Promise<Outcome> {
  return new NativePromise<Outcome>((resolve) => {
    let done = false;
    const handle: { timer?: unknown } = {};
    const finish = (outcome: Outcome): void => {
      if (!done) {
        done = true;
        env.timers.clearTimeout(handle.timer);
        resolve(outcome);
      }
    };
    handle.timer = env.timers.setTimeout(() => finish({ timedOut: true }), timeoutMs);
    try {
      const result = thunk();
      nativeThen.call(
        NativePromise.resolve(result),
        (value: unknown) => finish({ value }),
        (error: unknown) => finish({ error }),
      );
    } catch (error) {
      finish({ error });
    }
  });
}

type Injected = { thunk: Thunk } | { syntax: string } | { unavailable: true };

export function createEvalRunner(env: PageEnv): EvalRunner {
  let injecting = false;
  let syntaxMessage: string | undefined;

  const ignoreError = (event: unknown): boolean => {
    if (!injecting) {
      return false;
    }
    // Only our own code runs during the synchronous injection window, so any error is the parse failure.
    const record = (typeof event === 'object' && event !== null ? event : {}) as { message?: unknown; error?: unknown };
    const message = typeof record.message === 'string' ? record.message : '';
    syntaxMessage = message !== '' ? message : record.error instanceof Error ? record.error.message : 'SyntaxError';
    return true;
  };

  /** Injects one wrapper; returns the thunk, or why there is none. */
  const inject = (build: (name: string) => string): Injected => {
    const name = `__pb${env.randomHex(16)}`;
    let thunk: Thunk | undefined;
    syntaxMessage = undefined;
    env.defineGlobal(name, (candidate: Thunk) => {
      if (thunk === undefined && typeof candidate === 'function') {
        thunk = candidate;
      }
    });
    injecting = true;
    try {
      env.injectScript(build(name));
    } finally {
      env.deleteGlobal(name);
      injecting = false;
    }
    if (thunk) {
      return { thunk };
    }
    return syntaxMessage !== undefined ? { syntax: syntaxMessage } : { unavailable: true };
  };

  const run = async (args: ParsedEvalArgs): Promise<EvalResult> => {
    // CODE starts on the first line of the script so reported line numbers match the agent's code.
    const forms = [
      (name: string) => `${name}(async function(){ return (${args.code}\n) })`,
      (name: string) => `${name}(async function(){ ${args.code}\n })`,
    ];
    let injected: Injected = { unavailable: true };
    for (const form of forms) {
      injected = inject(form);
      if (!('syntax' in injected)) {
        break;
      }
    }
    if ('unavailable' in injected) {
      throw new PageCommandError('eval-unavailable', 'inline scripts are blocked in this page or did not run; the board CSP may have changed');
    }
    if ('syntax' in injected) {
      throw new PageCommandError('eval-syntax', injected.syntax);
    }
    const outcome = await runThunk(injected.thunk, args.timeoutMs, env);
    if ('timedOut' in outcome) {
      throw new PageCommandError('timeout', `the code did not finish within ${args.timeoutMs} ms (it keeps running; it cannot be cancelled)`);
    }
    if ('error' in outcome) {
      throw new PageCommandError('eval-error', formatArgs([outcome.error], ERROR_LIMITS));
    }
    return shapeResult(outcome.value);
  };

  return { run, ignoreError };
}
