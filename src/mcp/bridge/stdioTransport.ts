// One job: newline-delimited JSON framing for stdio. Splits chunks into lines, parses them, and writes one line per message.
import { errorResponse, INVALID_REQUEST, PARSE_ERROR, type JsonRpcResponse } from '../jsonRpc';

export interface LineReader {
  push(chunk: string): void;
  end(): void;
}

/** `onMessage` gets each parsed object; `onInvalid` gets the error response for a line that is not valid JSON or is an array. */
export function createLineReader(onMessage: (message: Record<string, unknown>) => void, onInvalid: (response: JsonRpcResponse) => void): LineReader {
  let buffer = '';
  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed === '') {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      onInvalid(errorResponse(null, PARSE_ERROR, 'Parse error: the line is not valid JSON.'));
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      onInvalid(errorResponse(null, INVALID_REQUEST, 'Invalid request: batches and non-objects are not supported.'));
      return;
    }
    onMessage(parsed as Record<string, unknown>);
  };
  return {
    push(chunk: string): void {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        handleLine(line);
        newline = buffer.indexOf('\n');
      }
    },
    end(): void {
      const rest = buffer;
      buffer = '';
      handleLine(rest);
    },
  };
}

/** One message, one line, one `write` (JSON.stringify never emits a raw newline). */
export function writeMessage(write: (text: string) => void, message: unknown): void {
  write(`${JSON.stringify(message)}\n`);
}
