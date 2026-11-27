// One job: the text VS Code shows for a call. Pure. Agent-controlled text is shown as plain text.
import type { CallKind } from '../agent/callClassifier';
import type { CallInput } from '../agent/callInput';

export const PREVIEW_CHARS = 300;

export interface CallDescription {
  invocationMessage: string;
  confirmation?: { title: string; message: string };
}

function preview(input: CallInput): string {
  const data = input.args ?? input.value;
  let text: string;
  try {
    text = JSON.stringify(data) ?? '';
  } catch {
    text = String(data);
  }
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}...` : text;
}

/** Collapses control characters and line breaks so the text cannot fake layout. */
function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ');
}

export function describeCall(input: CallInput, kind: CallKind, trusted: boolean): CallDescription {
  const shownPath = input.path === '' ? 'overview' : plain(input.path);
  if (kind === 'read') {
    return { invocationMessage: `Reading ${shownPath}` };
  }
  const label = kind === 'method' ? 'method call' : 'assignment';
  if (!trusted) {
    return { invocationMessage: `Refused: ${label} on ${shownPath}; the workspace is not trusted (Restricted Mode)` };
  }
  const data = preview(input);
  const dataText = data ? `; ${kind === 'method' ? 'args' : 'value'}: ${data}` : '';
  return {
    invocationMessage: `Running ${label} on ${shownPath}`,
    confirmation: {
      title: 'Persephone: run a VS Code action',
      message: plain(`${label} on path: ${input.path === '' ? '(none)' : input.path}${dataText}`),
    },
  };
}
