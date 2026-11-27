// One job: validate the raw tool input.

export interface CallInput {
  path: string;
  args?: unknown[];
  value?: unknown;
  maxLength?: number;
}

export function parseCallInput(raw: unknown): CallInput | { error: string } {
  if (raw === undefined || raw === null) {
    return { path: '' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Invalid input: expected an object with optional path, args, value and maxLength.' };
  }
  const record = raw as Record<string, unknown>;
  const input: CallInput = { path: '' };
  if (record.path !== undefined) {
    if (typeof record.path !== 'string') {
      return { error: 'Invalid input: "path" must be a string.' };
    }
    input.path = record.path;
  }
  if (record.args !== undefined) {
    if (!Array.isArray(record.args)) {
      return { error: 'Invalid input: "args" must be an array.' };
    }
    input.args = record.args;
  }
  if (record.value !== undefined) {
    input.value = record.value;
  }
  if (input.args !== undefined && input.value !== undefined) {
    return { error: 'Invalid input: pass either "args" (call a method) or "value" (assign), not both.' };
  }
  if (record.maxLength !== undefined) {
    if (typeof record.maxLength !== 'number' || !Number.isInteger(record.maxLength) || record.maxLength < 1) {
      return { error: 'Invalid input: "maxLength" must be a positive integer.' };
    }
    input.maxLength = record.maxLength;
  }
  return input;
}
