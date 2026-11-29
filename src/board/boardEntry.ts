import type * as vscode from 'vscode';
import type { ParsedManifest } from './boardManifest';

export interface BoardIssue {
  level: 'warning' | 'error';
  field?: string;
  message: string;
}

export interface BoardLogger {
  info(message: string): void;
  warn(message: string): void;
}

// No separate kind for boards from `persephoneBoards.workspaceBoards`: they are `workspace` boards (same Restricted Mode
// rules, trust text and grouping as `.boards/` boards), so permissions, grouping and trust code need no change.
export type BoardSourceKind = 'workspace' | 'folders' | 'global';

/** One discovered board folder, as emitted by the registry. */
export interface BoardEntry {
  /** Normalized folder key (dedupe, state). */
  key: string;
  /** Stable identity (`author/name`) or the key. */
  id: string;
  folder: vscode.Uri;
  source: BoardSourceKind;
  status: 'ok' | 'invalid';
  /** Display name, never empty. */
  name: string;
  /** Present when status is `ok`. */
  manifest?: ParsedManifest;
  /** Present when status is `invalid`. */
  error?: string;
  issues: BoardIssue[];
  /** Why Persephone's compatibility rules refuse this board (set by the registry); it stays listed. */
  incompatible?: string;
  hasEntryHtml: boolean;
  /** icon.svg | icon.png | icon.ico, first match. */
  iconUri?: vscode.Uri;
}
