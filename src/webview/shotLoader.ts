// One job: load the rasterizer bundle on the first screenshot and hand its API over without ever exposing it to the board:
// a randomly named one-shot global is defined, the script (from the extension's own `dist/webview`) calls it once from
// `document.currentScript`'s URL hash, and the global is deleted again. Memoised for the page's lifetime.
import { PageCommandError } from '../debug/pageCommandProtocol';
import type { PageEnv } from './pageDom';
import { NativePromise, nativeThen } from './pageIntrinsics';
import type { RasterApi } from './shotRasterApi';

export const SHOT_SCRIPT_NAME = 'shot-rasterizer.js';
export const SHOT_LOAD_TIMEOUT_MS = 5000;

export interface ShotLoader {
  load(): Promise<RasterApi>;
}

const UNAVAILABLE_HINT = 'the rasterizer script could not be loaded (see the page console for a CSP or resource error)';

export function createShotLoader(env: PageEnv, baseUrl: string | undefined, timeoutMs: number = SHOT_LOAD_TIMEOUT_MS): ShotLoader {
  let loaded: Promise<RasterApi> | undefined;
  const start = (): Promise<RasterApi> =>
    new NativePromise<RasterApi>((resolve, reject) => {
      if (!baseUrl) {
        reject(new PageCommandError('shot-unavailable', `${UNAVAILABLE_HINT}: the bootstrap script URL is unknown`));
        return;
      }
      const name = `__shot_${env.randomHex(8)}`;
      let settled = false;
      const settle = (action: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        env.timers.clearTimeout(timer);
        env.deleteGlobal(name);
        action();
      };
      const timer = env.timers.setTimeout(
        () => settle(() => reject(new PageCommandError('shot-unavailable', `${UNAVAILABLE_HINT}: no answer within ${timeoutMs} ms`))),
        timeoutMs,
      );
      env.defineGlobal(name, (api: RasterApi) => settle(() => resolve(api)));
      let url: string;
      try {
        url = `${new URL(SHOT_SCRIPT_NAME, baseUrl).href}#${name}`;
      } catch {
        settle(() => reject(new PageCommandError('shot-unavailable', `${UNAVAILABLE_HINT}: bad script URL`)));
        return;
      }
      env.loadScript(url, () => settle(() => reject(new PageCommandError('shot-unavailable', UNAVAILABLE_HINT))));
    });
  return {
    load: () => {
      if (!loaded) {
        const attempt = start();
        loaded = attempt;
        // A failed load is not remembered: the next screenshot tries again.
        nativeThen.call(attempt, undefined, () => {
          if (loaded === attempt) {
            loaded = undefined;
          }
        });
      }
      return loaded;
    },
  };
}
