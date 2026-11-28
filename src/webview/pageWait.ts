// One job: `waitFor` (D10): resolve when the page shows (or stops showing) some text / selector. Checks at once, then
// on every DOM mutation and on a 100 ms fallback tick; everything is cancelled when it settles.
import { PageCommandError, type ParsedWaitForArgs, type WaitForResult } from '../debug/pageCommandProtocol';
import type { PageEnv } from './pageDom';
import { NativePromise } from './pageIntrinsics';
import { quote } from './pageNaming';
import { isVisible } from './pageVisibility';

export const WAIT_TICK_MS = 100;

export interface WaitHandle {
  promise: Promise<WaitForResult>;
  cancel(): void;
}

function visibleMatches(selector: string, env: PageEnv): number {
  let count = 0;
  for (const node of env.queryAll(selector)) {
    if (isVisible(node, env)) {
      count++;
    }
  }
  return count;
}

export function startWait(args: ParsedWaitForArgs, env: PageEnv): WaitHandle {
  const probe = (): { holds: boolean; text?: boolean; visible?: number } => {
    const textOk = args.text === undefined ? undefined : env.getVisibleText().includes(args.text);
    const visible = args.selector === undefined ? undefined : visibleMatches(args.selector, env);
    const holds = (textOk ?? true) && (visible === undefined || visible > 0);
    return { holds, text: textOk, visible };
  };
  const describe = (state: { text?: boolean; visible?: number }): string => {
    const parts: string[] = [];
    if (args.text !== undefined) {
      parts.push(`text ${quote(args.text)} ${args.gone ? 'still present' : 'not found'}`);
    }
    if (args.selector !== undefined) {
      parts.push(`selector ${quote(args.selector)}: ${state.visible ?? 0} visible matches`);
    }
    return parts.join(', ');
  };

  // An invalid selector fails now, not after the timeout.
  const first = (() => {
    try {
      return probe();
    } catch (error) {
      throw new PageCommandError('invalid-selector', `invalid selector "${args.selector}": ${error instanceof Error ? error.message : String(error)}`);
    }
  })();

  const started = env.now();
  let settle: (action: () => void) => void = () => undefined;
  let cleanup: () => void = () => undefined;
  const promise = new NativePromise<WaitForResult>((resolve, reject) => {
    let done = false;
    let stopObserving: (() => void) | undefined;
    const handles: { tick?: unknown; deadline?: unknown } = {};
    cleanup = () => {
      stopObserving?.();
      stopObserving = undefined;
      env.timers.clearTimeout(handles.tick);
      env.timers.clearTimeout(handles.deadline);
    };
    settle = (action) => {
      if (!done) {
        done = true;
        cleanup();
        action();
      }
    };
    const succeed = (): void => settle(() => resolve({ ok: true, elapsedMs: Math.max(0, env.now() - started) }));
    const check = (): void => {
      if (done) {
        return;
      }
      let state: ReturnType<typeof probe>;
      try {
        state = probe();
      } catch (error) {
        settle(() => reject(error));
        return;
      }
      if (state.holds !== args.gone) {
        succeed();
      }
    };
    if (first.holds !== args.gone) {
      succeed();
      return;
    }
    stopObserving = env.observe(check);
    const schedule = (): void => {
      handles.tick = env.timers.setTimeout(() => {
        check();
        if (!done) {
          schedule();
        }
      }, WAIT_TICK_MS);
    };
    schedule();
    handles.deadline = env.timers.setTimeout(() => {
      let message: string;
      try {
        message = describe(probe());
      } catch {
        message = describe({});
      }
      settle(() => reject(new PageCommandError('timeout', `${message} after ${args.timeoutMs} ms`)));
    }, args.timeoutMs);
  });
  return { promise, cancel: () => settle(() => undefined) };
}

export function waitForCondition(args: ParsedWaitForArgs, env: PageEnv): Promise<WaitForResult> {
  return startWait(args, env).promise;
}
