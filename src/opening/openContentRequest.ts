// `persephone.openContent` validation (the host-side messages of Persephone's `board-open-content.ts:51-90`) and the
// editor map of contract decision 4. Pure: no `vscode` import.
import { plain } from '../files/fileErrors';

export const MAX_OPEN_CONTENT_CHARS = 16 * 1024 * 1024;
export const MAX_TITLE_CHARS = 200;
export const DEFAULT_LANGUAGE = 'plaintext';
export const DEFAULT_TITLE = 'untitled';

export interface OpenContentRequest {
  editor: string;
  language: string;
  title: string;
  content: string;
  /** `languageId` was given by the board (otherwise `md-view` forces `markdown`). */
  languageGiven: boolean;
}

/** `md-view` is the Markdown preview; every other editor id (including `monaco`) is the text editor. */
export function editorTarget(editor: string): 'markdown' | 'text' {
  return editor === 'md-view' ? 'markdown' : 'text';
}

export function parseOpenContent(options: unknown): OpenContentRequest {
  if (!options || typeof options !== 'object') {
    throw plain('openContent() expects an options object, e.g. { editor: "md-view" }.');
  }
  const raw = options as Record<string, unknown>;
  const editor = typeof raw.editor === 'string' ? raw.editor.trim() : '';
  if (!editor) {
    throw plain('openContent() requires an "editor" id, e.g. { editor: "md-view" }.');
  }
  if (editor.startsWith('board-editor:')) {
    throw plain('openContent() cannot open another board — pass a built-in editor id.');
  }
  if (raw.content !== undefined && typeof raw.content !== 'string') {
    throw plain('openContent() "content" must be a string.');
  }
  const content = (raw.content as string | undefined) ?? '';
  if (content.length > MAX_OPEN_CONTENT_CHARS) {
    throw plain(
      `openContent() content is too large (${content.length} characters, limit ${MAX_OPEN_CONTENT_CHARS}). Write it to a file and use openRawLink() instead.`,
    );
  }
  const languageGiven = typeof raw.language === 'string' && raw.language.trim() !== '';
  const language = languageGiven ? (raw.language as string).trim() : DEFAULT_LANGUAGE;
  const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
  return { editor, language, languageGiven, title: (rawTitle || DEFAULT_TITLE).slice(0, MAX_TITLE_CHARS), content };
}
