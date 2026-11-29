// One job: typed host-side calls of the page commands over `LivePage.request`: validate the arguments, apply the
// timeout policy (D11) and normalise every failure to one `PageCommandError`. `vscode`-free (a fake page in tests).
import { DEFAULT_REQUEST_TIMEOUT_MS, DebugRequestError } from './debugRequests';
import {
  HOST_TIMEOUT_MARGIN_MS,
  PageCommandError,
  parseCheckArgs,
  parseClickArgs,
  parseEvalArgs,
  parsePressKeyArgs,
  parseSelectArgs,
  parseSnapshotArgs,
  parseTypeArgs,
  parseWaitForArgs,
  type CheckResult,
  type ClickArgs,
  type ClickResult,
  type EvalResult,
  type PressKeyResult,
  type SelectResult,
  type SnapshotArgs,
  type SnapshotResult,
  type TypeResult,
  type WaitForArgs,
  type WaitForResult,
} from './pageCommandProtocol';
import { parseKeyChord } from './pageKeyTable';

/** The part of `LivePage` used here. */
export interface PageRequester {
  request(command: string, args?: unknown, timeoutMs?: number): Promise<unknown>;
}

export async function call(page: PageRequester, command: string, args: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
  let answer: unknown;
  try {
    answer = await page.request(command, args, timeoutMs);
  } catch (error) {
    if (error instanceof PageCommandError) {
      throw error;
    }
    if (error instanceof DebugRequestError) {
      if (error.code === 'timeout' && !error.fromPage) {
        throw new PageCommandError(
          'no-answer',
          `the page did not answer within ${timeoutMs} ms (it may be frozen, hidden without layout, or reloading)`,
        );
      }
      throw new PageCommandError(error.code, error.message);
    }
    throw new PageCommandError('internal', error instanceof Error ? error.message : String(error));
  }
  if (typeof answer !== 'object' || answer === null) {
    throw new PageCommandError('internal', `the page answered ${command} with an unexpected value`);
  }
  return answer as Record<string, unknown>;
}

function expectString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') {
    throw new PageCommandError('internal', `the page's answer has no "${key}" text`);
  }
  return value;
}

export async function snapshotPage(page: PageRequester, args: SnapshotArgs = {}): Promise<SnapshotResult> {
  const parsed = parseSnapshotArgs(args);
  const answer = await call(page, 'snapshot', parsed, DEFAULT_REQUEST_TIMEOUT_MS);
  return {
    text: expectString(answer, 'text'),
    refs: typeof answer.refs === 'number' ? answer.refs : 0,
    truncated: answer.truncated === true,
    title: typeof answer.title === 'string' ? answer.title : '',
  };
}

export async function clickInPage(page: PageRequester, target: string, options: Omit<ClickArgs, 'target'> = {}): Promise<ClickResult> {
  const parsed = parseClickArgs({ target, ...options });
  const answer = await call(page, 'click', parsed, DEFAULT_REQUEST_TIMEOUT_MS);
  return { ok: true, target: expectString(answer, 'target'), ...(typeof answer.matches === 'number' ? { matches: answer.matches } : {}) };
}

export async function pressKeyInPage(page: PageRequester, key: string, options: { target?: string } = {}): Promise<PressKeyResult> {
  const parsed = parsePressKeyArgs({ key, ...options });
  parseKeyChord(parsed.key); // an unknown key or modifier fails here, before anything is sent
  const answer = await call(page, 'pressKey', parsed, DEFAULT_REQUEST_TIMEOUT_MS);
  return {
    ok: true,
    key: typeof answer.key === 'string' ? answer.key : parsed.key,
    target: expectString(answer, 'target'),
    ...(typeof answer.matches === 'number' ? { matches: answer.matches } : {}),
    ...(typeof answer.focused === 'string' || answer.focused === null ? { focused: answer.focused } : {}),
  };
}

export async function selectInPage(page: PageRequester, target: string, values: string | string[]): Promise<SelectResult> {
  const parsed = parseSelectArgs({ target, values });
  const answer = await call(page, 'select', parsed, DEFAULT_REQUEST_TIMEOUT_MS);
  return {
    ok: true,
    target: expectString(answer, 'target'),
    ...(typeof answer.matches === 'number' ? { matches: answer.matches } : {}),
    selected: Array.isArray(answer.selected) ? answer.selected.filter((value): value is string => typeof value === 'string') : [],
  };
}

export async function checkInPage(page: PageRequester, target: string, desired: boolean): Promise<CheckResult> {
  const command = desired ? 'check' : 'uncheck';
  const parsed = parseCheckArgs({ target }, command);
  const answer = await call(page, command, parsed, DEFAULT_REQUEST_TIMEOUT_MS);
  return {
    ok: true,
    target: expectString(answer, 'target'),
    ...(typeof answer.matches === 'number' ? { matches: answer.matches } : {}),
    checked: answer.checked === true,
    changed: answer.changed === true,
  };
}

export async function typeInPage(
  page: PageRequester,
  target: string,
  text: string,
  options: { submit?: boolean; clear?: boolean } = {},
): Promise<TypeResult> {
  const parsed = parseTypeArgs({ target, text, ...options });
  const answer = await call(page, 'type', parsed, DEFAULT_REQUEST_TIMEOUT_MS);
  return {
    ok: true,
    target: expectString(answer, 'target'),
    ...(typeof answer.matches === 'number' ? { matches: answer.matches } : {}),
    valueLength: typeof answer.valueLength === 'number' ? answer.valueLength : 0,
  };
}

export async function waitForInPage(page: PageRequester, args: WaitForArgs): Promise<WaitForResult> {
  const parsed = parseWaitForArgs(args);
  const answer = await call(page, 'waitFor', parsed, parsed.timeoutMs + HOST_TIMEOUT_MARGIN_MS);
  return { ok: true, elapsedMs: typeof answer.elapsedMs === 'number' ? answer.elapsedMs : 0 };
}

export async function evalInPage(page: PageRequester, code: string, options: { timeoutMs?: number } = {}): Promise<EvalResult> {
  const parsed = parseEvalArgs({ code, ...options });
  const answer = await call(page, 'eval', parsed, parsed.timeoutMs + HOST_TIMEOUT_MARGIN_MS);
  return { type: expectString(answer, 'type'), text: expectString(answer, 'text'), truncated: answer.truncated === true };
}
