// One job: the language intrinsics the page commands rely on, captured when the bootstrap runs (before any board
// script), so a board that replaces `Promise`, `JSON.stringify` or `Array.isArray` cannot break them.
import type { PageEnv } from './pageDom';

export const NativePromise: PromiseConstructor = Promise;
export const nativeThen = Promise.prototype.then;
export const nativeIsArray = Array.isArray;

/** Resolves on the next macrotask of the env's timers (synchronous handler effects have settled by then). */
export function nextTask(env: PageEnv): Promise<void> {
  return new NativePromise<void>((resolve) => {
    env.timers.setTimeout(() => resolve(), 0);
  });
}
