// Validation of a `persephone.execute.start` payload (untrusted). Pure. The messages are plain texts the page turns into
// the handle's `error` event. Only shapes are checked: no path or command policy (the `execute` grant is the boundary).
import { BridgeFailure } from '../bridge/protocol';

export interface JobRequest {
  jobId: string;
  command: string;
  /** Node scripts only. */
  args: string[];
  node: boolean;
  cwd: string | undefined;
  env: Record<string, string>;
  shell: boolean | string;
  name: string | undefined;
}

const JOB_ID = /^[A-Za-z0-9_.-]{1,64}$/;
export const COMMAND_REQUIRED_MESSAGE = 'persephone.execute() requires a command string.';

function fail(message: string): never {
  throw new BridgeFailure('invalid-params', message);
}

export function parseJobRequest(params: unknown): JobRequest {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    fail('persephone.execute() payload must be an object.');
  }
  const raw = params as Record<string, unknown>;
  if (typeof raw.jobId !== 'string' || !JOB_ID.test(raw.jobId)) {
    fail('persephone.execute() jobId is not valid.');
  }
  if (typeof raw.command !== 'string' || raw.command.length === 0) {
    fail(COMMAND_REQUIRED_MESSAGE);
  }
  const node = raw.node === true;
  let args: string[] = [];
  if (raw.args !== undefined && raw.args !== null) {
    if (!Array.isArray(raw.args) || raw.args.some((arg) => typeof arg !== 'string')) {
      fail('persephone.executeNode() args must be an array of strings.');
    }
    args = raw.args as string[];
  }
  const opts = raw.opts === undefined || raw.opts === null ? {} : raw.opts;
  if (typeof opts !== 'object' || Array.isArray(opts)) {
    fail('persephone.execute() options must be an object.');
  }
  const options = opts as Record<string, unknown>;
  if (options.cwd !== undefined && typeof options.cwd !== 'string') {
    fail('persephone.execute() options.cwd must be a string.');
  }
  if (options.name !== undefined && typeof options.name !== 'string') {
    fail('persephone.execute() options.name must be a string.');
  }
  if (options.shell !== undefined && typeof options.shell !== 'boolean' && typeof options.shell !== 'string') {
    fail('persephone.execute() options.shell must be a boolean or a string.');
  }
  const env: Record<string, string> = {};
  if (options.env !== undefined) {
    if (!options.env || typeof options.env !== 'object' || Array.isArray(options.env)) {
      fail('persephone.execute() options.env must be an object of strings.');
    }
    for (const [name, value] of Object.entries(options.env as Record<string, unknown>)) {
      if (name.length === 0 || name.includes('=') || name.includes('\u0000')) {
        fail('persephone.execute() options.env has an invalid variable name.');
      }
      if (typeof value !== 'string' || value.includes('\u0000')) {
        fail(`persephone.execute() options.env value of "${name}" must be a string without NUL.`);
      }
      env[name] = value;
    }
  }
  return {
    jobId: raw.jobId,
    command: raw.command,
    args,
    node,
    cwd: options.cwd as string | undefined,
    env,
    shell: (options.shell as boolean | string | undefined) ?? true,
    name: options.name as string | undefined,
  };
}
