// Decides whether a text change should be forwarded to a board. Pure: no `vscode` import.
// Order-independent: it compares the text the board already knows with the document's current text.

export class DocumentEchoTracker {
  private baselineText: string | undefined;
  private baselineVersion = -1;
  private previous: { text: string | undefined; version: number } | undefined;

  /** The board was given this text (a `getText` answer or a forwarded event). */
  seen(text: string, version: number): void {
    this.baselineText = text;
    this.baselineVersion = version;
    this.previous = undefined;
  }

  /** The board is about to apply this (LF-normalized) text itself. */
  beginOwn(text: string): void {
    this.previous = { text: this.baselineText, version: this.baselineVersion };
    this.baselineText = text;
  }

  /** The own edit was not applied: the board still knows what it knew before. */
  failedOwn(): void {
    if (this.previous) {
      this.baselineText = this.previous.text;
      this.baselineVersion = this.previous.version;
      this.previous = undefined;
    }
  }

  /** True (and the baseline advances) when the board does not yet know the current text. */
  shouldNotify(currentText: string, currentVersion: number): boolean {
    if (currentText === this.baselineText || currentVersion < this.baselineVersion) {
      return false;
    }
    this.baselineText = currentText;
    this.baselineVersion = currentVersion;
    this.previous = undefined;
    return true;
  }
}
