// One job: one view slot. It is the WebviewViewProvider of its view id and shows the chosen board in
// whatever WebviewView VS Code currently gives it (resolved more than once; disposed when the user hides it).
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { errorPage } from '../host/boardHtml';
import { boardWebviewOptions, type BoardPanelContext } from '../host/boardLoader';
import { BoardWebviewSession } from '../host/boardWebviewSession';
import { fromView } from '../host/pageVisibilitySource';
import type { EnsureMode } from '../permissions/permissionService';
import { resolveChoice, type SlotChoice, type SlotChoices } from './slotChoices';
import type { SlotContext } from './slotContext';
import type { SlotDefinition } from './slotTable';
import { isOpenable } from '../board/boardOpenability';

const BLANK_PAGE =
  '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">' +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head><body></body></html>`;

export type SlotRegistry =Pick<BoardRegistry, 'get' | 'list' | 'refresh'>;

export interface BoardSlotDeps {
  registry: SlotRegistry;
  choices: SlotChoices;
  contextKeys: SlotContext;
  context: BoardPanelContext;
  /** Test seam (default: the VS Code window focus). */
  isFocused?: () => boolean;
  /** Test seam (default: execute the command). */
  executeCommand?: (command: string) => Thenable<unknown>;
}

function isUsable(entry: BoardEntry | undefined): entry is BoardEntry {
  return !!entry && isOpenable(entry);
}

export class BoardSlot implements vscode.WebviewViewProvider, vscode.Disposable {
  private choice: SlotChoice | undefined;
  private view: vscode.WebviewView | undefined;
  private viewSubscription: vscode.Disposable | undefined;
  private session: BoardWebviewSession | undefined;
  private pendingMode: EnsureMode | undefined;
  private showingUnavailable = false;
  private generation = 0;
  private rendering: Promise<void> = Promise.resolve();

  constructor(
    readonly definition: SlotDefinition,
    private readonly deps: BoardSlotDeps,
  ) {
    this.choice = deps.choices.get(definition.id);
  }

  get boardKey(): string | undefined {
    return this.choice?.boardKey;
  }

  get filled(): boolean {
    return this.choice !== undefined;
  }

  /** The board's name for pickers; the stored id when the board is not discovered. */
  displayName(): string | undefined {
    if (!this.choice) {
      return undefined;
    }
    return resolveChoice(this.deps.registry, this.choice)?.name ?? this.choice.boardId;
  }

  /** Resolves when the render in flight (if any) has finished. */
  idle(): Promise<void> {
    return this.rendering;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.viewSubscription?.dispose();
    this.view = view;
    // Never leave a resolved view with empty content: a later options change (or a slow board load) would
    // render the empty document, which VS Code reports as a webview without a content security policy.
    view.webview.html = BLANK_PAGE;
    this.viewSubscription = view.onDidDispose(() => {
      if (this.view !== view) {
        return;
      }
      // The user hid the view: keep the choice, end the page (kills its processes and watchers).
      this.view = undefined;
      this.generation++;
      this.disposeSession();
    });
    this.startRender();
  }

  /** Put a board in this slot (a user action: the trust prompt asks again). */
  async assign(entry: BoardEntry): Promise<void> {
    this.choice = { boardKey: entry.key, boardId: entry.id };
    this.pendingMode = 'ask-again';
    await this.deps.choices.set(this.definition.id, this.choice);
    await this.deps.contextKeys.set(this.definition.id, true);
    if (this.view) {
      this.startRender();
    }
  }

  async clear(): Promise<void> {
    this.choice = undefined;
    this.pendingMode = undefined;
    this.generation++;
    this.disposeSession();
    this.showingUnavailable = false;
    if (this.view) {
      try {
        // A blank page with a CSP (an empty string would trigger VS Code's missing-CSP warning).
        this.view.webview.html = BLANK_PAGE;
      } catch {
        // The view may already be disposed.
      }
    }
    await this.deps.choices.clear(this.definition.id);
    await this.deps.contextKeys.set(this.definition.id, false);
  }

  async reveal(): Promise<void> {
    if (this.view) {
      this.view.show(false);
      return;
    }
    await (this.deps.executeCommand ?? ((command) => vscode.commands.executeCommand(command)))(`${this.definition.viewId}.focus`);
  }

  /**
   * The registry changed: a board that went away (folder removed, manifest broken) stops and shows the
   * unavailable page; an unavailable board that came back loads; a rename updates the title. A running
   * page of a board that is still usable is not reloaded.
   */
  onRegistryChanged(): void {
    if (!this.choice || !this.view) {
      return;
    }
    const entry = resolveChoice(this.deps.registry, this.choice);
    if (!isUsable(entry)) {
      if (!this.showingUnavailable) {
        this.generation++;
        this.disposeSession();
        this.showUnavailable(this.view, this.choice, entry);
      }
      return;
    }
    if (this.showingUnavailable) {
      this.startRender();
    } else if (this.session && this.view.title !== entry.name) {
      this.view.title = entry.name;
    }
  }

  dispose(): void {
    this.generation++;
    this.viewSubscription?.dispose();
    this.disposeSession();
    this.view = undefined;
  }

  private disposeSession(): void {
    this.session?.dispose();
    this.session = undefined;
  }

  private startRender(): void {
    this.rendering = this.render().catch((error: unknown) => {
      this.deps.context.log.warn(
        `Slot ${this.definition.id} failed to load its board: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private async render(): Promise<void> {
    const generation = ++this.generation;
    this.disposeSession();
    this.showingUnavailable = false;
    const view = this.view;
    const choice = this.choice;
    if (!view || !choice) {
      return;
    }
    if (this.deps.registry.list().length === 0) {
      await this.deps.registry.refresh();
    }
    const entry = resolveChoice(this.deps.registry, choice);
    if (generation !== this.generation || this.view !== view) {
      return;
    }
    if (!isUsable(entry)) {
      this.showUnavailable(view, choice, entry);
      return;
    }
    view.webview.options = boardWebviewOptions(entry, this.deps.context.extensionUri);
    view.title = entry.name;
    const focused = (this.deps.isFocused ?? (() => vscode.window.state.focused))();
    const mode: EnsureMode = this.pendingMode ?? (focused ? 'ask' : 'toast');
    this.pendingMode = undefined;
    const session = new BoardWebviewSession({
      webview: view.webview,
      entry,
      context: this.deps.context,
      host: (hostMode) => ({ kind: 'view', slot: this.definition.id, mode: hostMode }),
      initialMode: mode,
      visibility: fromView(view),
    });
    this.session = session;
    await session.reload();
  }

  private showUnavailable(view: vscode.WebviewView, choice: SlotChoice, entry: BoardEntry | undefined): void {
    this.showingUnavailable = true;
    const name = entry?.name ?? choice.boardId;
    view.title = 'Board unavailable';
    view.webview.options = { enableScripts: false };
    view.webview.html = errorPage(
      'Board unavailable',
      `The board "${name}" is missing, invalid or has no index.html. It appears here again when it comes back. To clear this slot, use "Remove Board from View" in this view's title menu.`,
    );
  }
}
