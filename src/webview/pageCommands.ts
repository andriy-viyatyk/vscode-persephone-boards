// One job: the handler map of the page commands (D2). Owns the `RefTable`, parses arguments with the shared parsers
// and delegates; a thrown `PageCommandError` is turned into an error answer by `installDebugPage`.
import {
  parseCheckArgs,
  parseClickArgs,
  parseEvalArgs,
  parsePressKeyArgs,
  parseSelectArgs,
  parseSnapshotArgs,
  parseTypeArgs,
  parseWaitForArgs,
} from '../debug/pageCommandProtocol';
import { parseShotArgs, SHOT_COMMAND } from '../debug/pageShotProtocol';
import { clickTarget, typeInto } from './pageActions';
import type { PageEnv } from './pageDom';
import { selectOptions, setChecked } from './pageForms';
import { createEvalRunner } from './pageEval';
import { nativeThen } from './pageIntrinsics';
import { pressKeyOn } from './pageKeyboard';
import { createShotCommand } from './pageShot';
import { takeSnapshot } from './pageSnapshot';
import { RefTable } from './pageTargets';
import { createShotLoader, type ShotLoader } from './shotLoader';
import { startWait, type WaitHandle } from './pageWait';

export type CommandHandler = (args: unknown) => unknown | Promise<unknown>;

export interface PageCommands {
  handlers: Record<string, CommandHandler>;
  /** For `installDebugPage`'s `ignoreError` option. */
  ignoreError(event: unknown): boolean;
  /** Cancels pending waits. */
  dispose(): void;
}

export interface PageCommandsOptions {
  /** URL of the running bootstrap script: the lazy rasterizer is loaded from next to it. Without it `screenshot` reports `shot-unavailable`. */
  bootstrapUrl?: string;
  /** Replaces the loader built from `bootstrapUrl` (tests). */
  shotLoader?: ShotLoader;
}

export function createPageCommands(env: PageEnv, options: PageCommandsOptions = {}): PageCommands {
  const table = new RefTable();
  const shot = createShotCommand(env, table, options.shotLoader ?? createShotLoader(env, options.bootstrapUrl));
  const evalRunner = createEvalRunner(env);
  const waits = new Set<WaitHandle>();
  const handlers: Record<string, CommandHandler> = {
    snapshot: (raw) => takeSnapshot(parseSnapshotArgs(raw), table, env),
    click: (raw) => clickTarget(parseClickArgs(raw), table, env),
    type: (raw) => typeInto(parseTypeArgs(raw), table, env),
    pressKey: (raw) => pressKeyOn(parsePressKeyArgs(raw), table, env),
    select: (raw) => selectOptions(parseSelectArgs(raw), table, env),
    check: (raw) => setChecked(parseCheckArgs(raw, 'check'), true, table, env),
    uncheck: (raw) => setChecked(parseCheckArgs(raw, 'uncheck'), false, table, env),
    waitFor: (raw) => {
      const handle = startWait(parseWaitForArgs(raw), env);
      waits.add(handle);
      const forget = (): void => void waits.delete(handle);
      nativeThen.call(handle.promise, forget, forget);
      return handle.promise;
    },
    [SHOT_COMMAND]: (raw) => shot.run(parseShotArgs(raw)),
    eval: (raw) => evalRunner.run(parseEvalArgs(raw)),
  };
  return {
    handlers,
    ignoreError: evalRunner.ignoreError,
    dispose: () => {
      for (const handle of [...waits]) {
        handle.cancel();
      }
      waits.clear();
    },
  };
}
