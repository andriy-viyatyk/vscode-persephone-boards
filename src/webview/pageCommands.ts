// One job: the handler map of the page commands (D2). Owns the `RefTable`, parses arguments with the shared parsers
// and delegates; a thrown `PageCommandError` is turned into an error answer by `installDebugPage`.
import {
  parseEvalArgs,
  parseSnapshotArgs,
  parseTargetArgs,
  parseTypeArgs,
  parseWaitForArgs,
} from '../debug/pageCommandProtocol';
import { clickTarget, typeInto } from './pageActions';
import type { PageEnv } from './pageDom';
import { createEvalRunner } from './pageEval';
import { nativeThen } from './pageIntrinsics';
import { takeSnapshot } from './pageSnapshot';
import { RefTable } from './pageTargets';
import { startWait, type WaitHandle } from './pageWait';

export type CommandHandler = (args: unknown) => unknown | Promise<unknown>;

export interface PageCommands {
  handlers: Record<string, CommandHandler>;
  /** For `installDebugPage`'s `ignoreError` option. */
  ignoreError(event: unknown): boolean;
  /** Cancels pending waits. */
  dispose(): void;
}

export function createPageCommands(env: PageEnv): PageCommands {
  const table = new RefTable();
  const evalRunner = createEvalRunner(env);
  const waits = new Set<WaitHandle>();
  const handlers: Record<string, CommandHandler> = {
    snapshot: (raw) => takeSnapshot(parseSnapshotArgs(raw), table, env),
    click: (raw) => clickTarget(parseTargetArgs(raw), table, env),
    type: (raw) => typeInto(parseTypeArgs(raw), table, env),
    waitFor: (raw) => {
      const handle = startWait(parseWaitForArgs(raw), env);
      waits.add(handle);
      const forget = (): void => void waits.delete(handle);
      nativeThen.call(handle.promise, forget, forget);
      return handle.promise;
    },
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
