// One job: show a board's `persephone.notify` as a VS Code notification. `success` maps to information, warnings and
// errors also go to the output log (Persephone writes them to the board log). A flood cap keeps a looping board from
// stacking notifications: at most 20 per 10 seconds per page, the rest dropped with one log line per window; the board
// cannot observe it. Takes a port and a clock so tests need no `vscode`.
import type { BoardNotifyPort, NotifyType } from '../bridge/appMethods';

export const NOTIFY_WINDOW_MS = 10_000;
export const NOTIFY_MAX_PER_WINDOW = 20;

export interface NotifyWindowPort {
  info(message: string): void;
  warning(message: string): void;
  error(message: string): void;
}

export class BoardNotifier implements BoardNotifyPort {
  private windowStart = 0;
  private shown = 0;
  private dropped = 0;

  constructor(
    private readonly boardName: string,
    private readonly window: NotifyWindowPort,
    private readonly log: { warn(message: string): void },
    private readonly now: () => number = Date.now,
  ) {}

  notify(message: string, type: NotifyType): void {
    const time = this.now();
    if (this.windowStart === 0 || time - this.windowStart >= NOTIFY_WINDOW_MS) {
      this.windowStart = time;
      this.shown = 0;
      this.dropped = 0;
    }
    if (this.shown >= NOTIFY_MAX_PER_WINDOW) {
      if (this.dropped++ === 0) {
        this.log.warn(`[${this.boardName}] more than ${NOTIFY_MAX_PER_WINDOW} notifications in ${NOTIFY_WINDOW_MS / 1000} seconds; the rest are dropped.`);
      }
      return;
    }
    this.shown++;
    if (type === 'warning' || type === 'error') {
      this.log.warn(`[${this.boardName}] ${type}: ${message}`);
    }
    if (type === 'warning') {
      this.window.warning(message);
    } else if (type === 'error') {
      this.window.error(message);
    } else {
      this.window.info(message);
    }
  }
}
