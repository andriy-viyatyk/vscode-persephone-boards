// One job: turn raw terminal data (escape sequences, CRLF, `\r` progress redraws) into plain text, and keep a
// bounded head + tail of it. Pure: no `vscode` import.

const ESC = '\u001b';
const BEL = '\u0007';

/**
 * Incremental stripper: CSI, OSC (BEL or ST terminated, which covers titles, hyperlinks and the 633 shell
 * integration marks), other ESC sequences and BEL are removed. An escape cut by a chunk boundary is held
 * back until the next chunk (or dropped by `flush`).
 */
export class ControlStripper {
  private pending = '';

  push(chunk: string): string {
    const data = this.pending + chunk;
    this.pending = '';
    let out = '';
    let i = 0;
    while (i < data.length) {
      const ch = data[i];
      if (ch === BEL) {
        i++;
        continue;
      }
      if (ch !== ESC) {
        out += ch;
        i++;
        continue;
      }
      if (i + 1 >= data.length) {
        this.pending = data.slice(i);
        return out;
      }
      const kind = data[i + 1];
      if (kind === '[') {
        let j = i + 2;
        while (j < data.length && !(data.charCodeAt(j) >= 0x40 && data.charCodeAt(j) <= 0x7e)) {
          j++;
        }
        if (j >= data.length) {
          this.pending = data.slice(i);
          return out;
        }
        i = j + 1;
      } else if (kind === ']') {
        let j = i + 2;
        let end = -1;
        while (j < data.length) {
          if (data[j] === BEL) {
            end = j + 1;
            break;
          }
          if (data[j] === ESC && data[j + 1] === '\\') {
            end = j + 2;
            break;
          }
          j++;
        }
        if (end < 0) {
          this.pending = data.slice(i);
          return out;
        }
        i = end;
      } else {
        // ESC followed by an intermediate byte (e.g. `ESC ( B`) takes one more byte.
        const intermediate = data.charCodeAt(i + 1) >= 0x20 && data.charCodeAt(i + 1) <= 0x2f;
        if (intermediate && i + 2 >= data.length) {
          this.pending = data.slice(i);
          return out;
        }
        i += intermediate ? 3 : 2;
      }
    }
    return out;
  }

  /** Drops an unfinished escape. */
  flush(): void {
    this.pending = '';
  }
}

/** Collapses CRLF to LF and a line redrawn with `\r` (progress bars) to its last non-empty state. */
export function collapseCarriageReturns(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) {
        return line;
      }
      const parts = line.split('\r').filter((part) => part !== '');
      return parts.length > 0 ? parts[parts.length - 1] : '';
    })
    .join('\n');
}

export function stripTerminalControl(raw: string): string {
  const stripper = new ControlStripper();
  const text = stripper.push(raw);
  stripper.flush();
  return collapseCarriageReturns(text);
}

/** Bounded buffer of terminal data: the first 25% and the last 75% of `maxChars` are kept, the middle is counted. */
export class OutputTail {
  private readonly stripper = new ControlStripper();
  private readonly headMax: number;
  private readonly tailMax: number;
  private head = '';
  private tail = '';
  private dropped = 0;

  constructor(maxChars: number) {
    this.headMax = Math.floor(maxChars * 0.25);
    this.tailMax = maxChars - this.headMax;
  }

  get droppedChars(): number {
    return this.dropped;
  }

  push(raw: string): void {
    let text = this.stripper.push(raw);
    if (this.head.length < this.headMax) {
      const room = this.headMax - this.head.length;
      this.head += text.slice(0, room);
      text = text.slice(room);
    }
    this.tail += text;
    if (this.tail.length > this.tailMax) {
      const excess = this.tail.length - this.tailMax;
      this.dropped += excess;
      this.tail = this.tail.slice(excess);
    }
  }

  /** The cleaned text so far; a marker line stands where characters were dropped. */
  text(): string {
    const marker = this.dropped > 0 ? `\n[... ${this.dropped} characters omitted ...]\n` : '';
    return collapseCarriageReturns(this.head + marker + this.tail).replace(/\s+$/, '');
  }
}
