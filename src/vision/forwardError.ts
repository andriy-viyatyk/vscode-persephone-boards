// One job: the error type and the token scrubbing shared by the forward client and the inspector evaluator.
// No `vscode` import.

export type ForwardErrorCode =
  | 'not-running'
  | 'unreachable'
  | 'hook-missing'
  | 'bad-token'
  | 'timeout'
  | 'too-large'
  | 'bad-response'
  | 'evaluate-exception'
  | 'internal';

export class ForwardError extends Error {
  constructor(
    readonly code: ForwardErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ForwardError';
  }
}

/** Replaces every occurrence of the token (and of its JSON-escaped form) by `[token]`. */
export function scrubToken(text: string, token: string | undefined): string {
  if (!token) {
    return text;
  }
  const escaped = JSON.stringify(token).slice(1, -1);
  let out = text.split(token).join('[token]');
  if (escaped !== token) {
    out = out.split(escaped).join('[token]');
  }
  return out;
}
