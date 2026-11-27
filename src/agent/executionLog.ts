// One job: the in-memory record of terminal command executions the agent started. Bounded per terminal and in
// total, oldest dropped, never persisted. Pure: no `vscode` import.

export interface ExecutionRecord {
  command: string;
  startedAt: number;
  endedAt: number;
  exitCode: number | null;
  output: string;
  droppedChars: number;
}

export const MAX_EXECUTIONS_PER_TERMINAL = 10;
export const MAX_LOG_CHARS = 200_000;

export class ExecutionLog {
  private readonly byTerminal = new Map<string, ExecutionRecord[]>();
  private sequence = 0;
  private readonly order = new Map<ExecutionRecord, number>();

  constructor(
    private readonly maxPerTerminal = MAX_EXECUTIONS_PER_TERMINAL,
    private readonly maxChars = MAX_LOG_CHARS,
  ) {}

  add(terminalId: string, record: ExecutionRecord): void {
    const list = this.byTerminal.get(terminalId) ?? [];
    list.push(record);
    this.order.set(record, this.sequence++);
    while (list.length > this.maxPerTerminal) {
      this.order.delete(list.shift()!);
    }
    this.byTerminal.set(terminalId, list);
    this.trimTotal();
  }

  get(terminalId: string): readonly ExecutionRecord[] {
    return this.byTerminal.get(terminalId) ?? [];
  }

  count(terminalId: string): number {
    return this.get(terminalId).length;
  }

  clear(terminalId?: string): void {
    if (terminalId === undefined) {
      this.byTerminal.clear();
      this.order.clear();
      return;
    }
    for (const record of this.byTerminal.get(terminalId) ?? []) {
      this.order.delete(record);
    }
    this.byTerminal.delete(terminalId);
  }

  totalChars(): number {
    let sum = 0;
    for (const list of this.byTerminal.values()) {
      for (const record of list) {
        sum += record.output.length + record.command.length;
      }
    }
    return sum;
  }

  private trimTotal(): void {
    while (this.totalChars() > this.maxChars) {
      let oldest: { id: string; seq: number } | undefined;
      for (const [id, list] of this.byTerminal) {
        if (list.length > 0) {
          const seq = this.order.get(list[0]) ?? 0;
          if (!oldest || seq < oldest.seq) {
            oldest = { id, seq };
          }
        }
      }
      if (!oldest) {
        return;
      }
      const list = this.byTerminal.get(oldest.id)!;
      this.order.delete(list.shift()!);
      if (list.length === 0) {
        this.byTerminal.delete(oldest.id);
      }
    }
  }
}
