// One job: the catalog state of the board's toolbar and footer, the catalog half of Persephone's `BoardFrameChrome`
// (`renderer/editors/board/model/BoardFrameChrome.ts:91-152`): what `set` / `update` / the two texts leave behind, with the
// same warnings, plus the derived "is a bar needed at all" flags. One document, so there is no owner or generation.
// DOM-free; the view subscribes.
import {
  mergePatch,
  mergeStatusBarPatch,
  type BoardChromeWarning,
} from './boardChromeProtocol';
import type {
  BoardStatusBarItem,
  BoardStatusBarPatch,
  BoardToolbarControlDescriptor,
  BoardToolbarControlPatch,
} from './uiCatalog';

export interface ChromeSnapshot {
  readonly toolbar: readonly BoardToolbarControlDescriptor[];
  readonly statusItems: readonly BoardStatusBarItem[];
  readonly toolbarText: string;
  readonly statusText: string;
  /** At least one control that draws something, or a non-empty `setText()` text. */
  readonly toolbarVisible: boolean;
  /** At least one item that is not `hidden`, or a non-empty `setStatusText()` text. */
  readonly footerVisible: boolean;
}

function drawsInToolbar(control: BoardToolbarControlDescriptor): boolean {
  if (control.type === 'menu' && control.placement === 'board-menu') {
    // A board-menu control has no element of its own; with items it produces the "..." button.
    return control.items.length > 0;
  }
  return true;
}

export class ChromeState {
  private toolbar: BoardToolbarControlDescriptor[] = [];
  /** `undefined` until `statusBar.set` ran: an update before that is silent (Persephone `updateStatusBar`). */
  private statusItems: BoardStatusBarItem[] | undefined;
  private toolbarText = '';
  private statusText = '';
  private readonly listeners = new Set<(snapshot: ChromeSnapshot) => void>();

  constructor(private readonly warn: BoardChromeWarning) {}

  subscribe(listener: (snapshot: ChromeSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): ChromeSnapshot {
    const statusItems = this.statusItems ?? [];
    return {
      toolbar: this.toolbar,
      statusItems,
      toolbarText: this.toolbarText,
      statusText: this.statusText,
      toolbarVisible: this.toolbarText !== '' || this.toolbar.some(drawsInToolbar),
      footerVisible: this.statusText !== '' || statusItems.some((item) => item.hidden !== true),
    };
  }

  /** `controls` are already normalised (`normalizeToolbarControlSet`). */
  setToolbar(controls: readonly BoardToolbarControlDescriptor[]): void {
    this.toolbar = [...controls];
    this.publish();
  }

  /** `patches` are already normalised (`normalizeToolbarControlPatches`). */
  updateToolbar(patches: readonly BoardToolbarControlPatch[]): void {
    const items = [...this.toolbar];
    for (const patch of patches) {
      const index = items.findIndex((control) => control.id === patch.id);
      if (index < 0) {
        this.warn(`Ignored board toolbar update for unknown control "${patch.id}".`);
        continue;
      }
      const next = mergePatch(items[index], patch, this.warn);
      if (next) {
        items[index] = next;
      }
    }
    this.toolbar = items;
    this.publish();
  }

  /**
   * A user action changed a control's value (toggle, select, segmented, input, breadcrumb). The record already shows
   * it, so the catalog descriptor is updated **in place** without publishing: the toolbar view skips a descriptor
   * whose identity did not change (so typing in the input is never reset by an unrelated render), and the next board
   * `update` merges over the user's value.
   */
  recordUserValue(id: string, type: BoardToolbarControlDescriptor['type'], value: boolean | string): void {
    const index = this.toolbar.findIndex((control) => control.id === id && control.type === type);
    if (index < 0) {
      return;
    }
    const control = this.toolbar[index];
    const valid = control.type === 'toggle' ? typeof value === 'boolean'
      : control.type === 'select' || control.type === 'segmented' || control.type === 'input' || control.type === 'breadcrumb'
        ? typeof value === 'string' : false;
    if (!valid) {
      return;
    }
    (control as { value: boolean | string }).value = value;
  }

  setStatusBar(items: readonly BoardStatusBarItem[]): void {
    this.statusItems = [...items];
    this.publish();
  }

  updateStatusBar(patches: readonly BoardStatusBarPatch[]): void {
    if (!this.statusItems) {
      return;
    }
    const items = [...this.statusItems];
    for (const patch of patches) {
      const index = items.findIndex((item) => item.id === patch.id);
      if (index < 0) {
        this.warn(`Ignored board status-bar update for unknown item "${patch.id}".`);
        continue;
      }
      const next = mergeStatusBarPatch(items[index], patch, this.warn);
      if (next) {
        items[index] = next;
      }
    }
    this.statusItems = items;
    this.publish();
  }

  setToolbarText(text: string): void {
    this.toolbarText = text;
    this.publish();
  }

  setStatusText(text: string): void {
    this.statusText = text;
    this.publish();
  }

  private publish(): void {
    const snapshot = this.snapshot();
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }
}
