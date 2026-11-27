import type * as vscode from 'vscode';

export const EDITOR_CHOICES_KEY = 'persephoneBoards.editorChoices';
const MAX_CHOICES = 200;

/** Remembers which board the user picked for a document when several boards tied (document URI -> board id). */
export class BoardEditorChoices {
  constructor(private readonly storage: Pick<vscode.Memento, 'get' | 'update'>) {}

  get(documentUri: string): string | undefined {
    const value = this.read()[documentUri];
    return typeof value === 'string' ? value : undefined;
  }

  async set(documentUri: string, boardId: string): Promise<void> {
    const all = this.read();
    // Delete first so the entry moves to the end (most recent).
    delete all[documentUri];
    all[documentUri] = boardId;
    const keys = Object.keys(all);
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_CHOICES))) {
      delete all[key];
    }
    await this.storage.update(EDITOR_CHOICES_KEY, all);
  }

  private read(): Record<string, string> {
    const raw = this.storage.get<unknown>(EDITOR_CHOICES_KEY);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, string>) } : {};
  }
}
