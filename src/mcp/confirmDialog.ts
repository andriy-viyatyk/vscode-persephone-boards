// One job: the confirmation dialog for an MCP call on `showWarningMessage`: modal, one at a time, at most 5 waiting,
// a timeout that counts as a deny. The dialog and the timer are injected, so tests need no VS Code UI.
import { raceTimeout } from '../agent/withTimeout';
import { describeCall } from '../chatTool/confirmationText';
import { CONFIRMATION_TIMEOUT_MS, type ConfirmationAnswer, type ConfirmationRequest, type ConfirmPort } from './confirmationPolicy';

export const MAX_PENDING_CONFIRMATIONS = 5;

export interface DialogItem {
  title: string;
  isCloseAffordance?: boolean;
}

export type ShowWarning = (message: string, options: { modal: true; detail: string }, ...items: DialogItem[]) => PromiseLike<DialogItem | undefined>;

export interface ConfirmDialogDeps {
  showWarning: ShowWarning;
  timeoutMs?: number;
  maxPending?: number;
}

const ALLOW_ONCE = 'Allow once';
const ALLOW_SESSION = 'Allow for this session';
const DENY = 'Deny';

/** The title and detail the modal shows: `describeCall`'s text (no second copy), plus the origin, the session scope and the expiry. */
export function dialogText(request: ConfirmationRequest, timeoutMs: number): { title: string; detail: string } {
  const confirmation = describeCall(request.input, request.classification.kind, true, {
    detail: request.classification.detail,
    caution: request.classification.caution,
  }).confirmation;
  const title = `MCP agent: ${confirmation?.title ?? 'Persephone: run a VS Code action'}`;
  const lines = [confirmation?.message ?? ''];
  if (request.sessionKey !== undefined) {
    lines.push(`Session allow covers: ${request.sessionKey}`);
  }
  lines.push(`This request expires in ${Math.round(timeoutMs / 1000)} s.`);
  return { title, detail: lines.join('\n') };
}

export function createVsCodeConfirm(deps: ConfirmDialogDeps): ConfirmPort {
  const timeoutMs = deps.timeoutMs ?? CONFIRMATION_TIMEOUT_MS;
  const maxPending = deps.maxPending ?? MAX_PENDING_CONFIRMATIONS;
  let pending = 0;
  let tail: Promise<unknown> = Promise.resolve();

  const show = async (request: ConfirmationRequest): Promise<ConfirmationAnswer> => {
    const { title, detail } = dialogText(request, timeoutMs);
    const items: DialogItem[] = [{ title: ALLOW_ONCE }];
    if (request.sessionKey !== undefined) {
      items.push({ title: ALLOW_SESSION });
    }
    items.push({ title: DENY, isCloseAffordance: true });
    const raced = await raceTimeout(Promise.resolve(deps.showWarning(title, { modal: true, detail }, ...items)), timeoutMs);
    if (!raced.done) {
      return 'timeout';
    }
    switch (raced.value?.title) {
      case ALLOW_ONCE:
        return 'once';
      case ALLOW_SESSION:
        return request.sessionKey !== undefined ? 'session' : 'once';
      default:
        return 'deny';
    }
  };

  return async (request, recheck) => {
    if (pending >= maxPending) {
      return 'busy';
    }
    pending++;
    const run = tail.then(async (): Promise<ConfirmationAnswer> => {
      if (recheck()) {
        return 'session';
      }
      return show(request);
    });
    tail = run.catch(() => undefined);
    try {
      return await run;
    } catch {
      return 'deny';
    } finally {
      pending--;
    }
  };
}
