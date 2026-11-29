// One job: the board footer. A DOM port of the behaviour of Persephone's `BoardStatusBarItems.ts` and its CSS: a start group (text items
// truncate with an ellipsis, chips do not stretch), the legacy `setStatusText` label, then the `align: "end"` group; text items and
// ghost buttons with an optional icon, `data-type` / `data-variant` / `data-tone` / `data-align`, hidden items not rendered, and only
// visible, enabled buttons emit. Persephone's own pipe / provider / encoding items are not reproduced. DOM-bound; proved by the
// integration test.
import { resolveBoardIcon } from './chromeIcons';
import type { BoardStatusBarItem } from './uiCatalog';

export interface StatusBarViewOptions {
  /** A click on a visible, enabled button item; the fragment validates it before a board callback sees it. */
  emit(action: { id: string }): void;
  warn(message: string): void;
}

interface ItemRecord {
  item: BoardStatusBarItem;
  element: HTMLElement;
  textElement: HTMLElement | undefined;
  iconKey: string | undefined;
  iconElement: Element | undefined;
  iconRequest: number;
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'invalid icon';
}

export class StatusBarView {
  readonly root: HTMLElement;
  private readonly startGroup = document.createElement('span');
  private readonly legacyText = document.createElement('span');
  private readonly endGroup = document.createElement('span');
  private readonly records = new Map<string, ItemRecord>();
  private disposed = false;

  constructor(private readonly options: StatusBarViewOptions) {
    this.root = document.createElement('div');
    this.root.className = 'bar footer';
    this.root.dataset.name = 'board-status-bar';
    this.startGroup.className = 'status-start';
    this.startGroup.dataset.part = 'board-status-start';
    this.legacyText.className = 'status-text';
    this.legacyText.dataset.part = 'board-status-text';
    this.endGroup.className = 'status-end';
    this.endGroup.dataset.part = 'board-status-end';
    // Persephone's order: start items (flexible), the legacy label, then the end items.
    this.root.append(this.startGroup, this.legacyText, this.endGroup);
  }

  update(items: readonly BoardStatusBarItem[], text: string): void {
    const next = new Map<string, ItemRecord>();
    for (const item of items) {
      const existing = this.records.get(item.id);
      if (existing && existing.item.type === item.type) {
        this.render(existing, item);
        next.set(item.id, existing);
      } else {
        existing?.element.remove();
        const record = this.create(item);
        this.render(record, item);
        next.set(item.id, record);
      }
    }
    for (const [id, record] of this.records) {
      if (next.get(id) !== record) {
        record.iconRequest++;
        record.element.remove();
      }
    }
    this.records.clear();
    const start: HTMLElement[] = [];
    const end: HTMLElement[] = [];
    for (const [id, record] of next) {
      this.records.set(id, record);
      if (record.item.hidden) {
        record.element.remove();
        continue;
      }
      (record.item.align === 'end' ? end : start).push(record.element);
    }
    this.reconcile(this.startGroup, start);
    this.reconcile(this.endGroup, end);
    this.legacyText.textContent = text;
    this.legacyText.hidden = text === '';
  }

  dispose(): void {
    this.disposed = true;
    for (const record of this.records.values()) {
      record.iconRequest++;
    }
    this.records.clear();
    this.root.remove();
  }

  private create(item: BoardStatusBarItem): ItemRecord {
    const record: ItemRecord = {
      item,
      element: document.createElement(item.type === 'text' ? 'span' : 'button'),
      textElement: undefined,
      iconKey: undefined,
      iconElement: undefined,
      iconRequest: 0,
    };
    record.element.dataset.name = `board-status-bar-item-${item.id}`;
    record.element.dataset.type = item.type;
    if (item.type === 'button') {
      const button = record.element as HTMLButtonElement;
      button.type = 'button';
      record.textElement = document.createElement('span');
      button.append(record.textElement);
      button.addEventListener('click', () => {
        const current = record.item;
        if (current.type !== 'button' || current.hidden || current.disabled || this.disposed) {
          return;
        }
        this.options.emit({ id: current.id });
      });
    }
    return record;
  }

  private render(record: ItemRecord, item: BoardStatusBarItem): void {
    record.item = item;
    const element = record.element;
    element.className = item.type === 'button' ? 'btn text status-item' : 'status-item';
    element.dataset.tone = item.tone ?? 'normal';
    element.dataset.align = item.align ?? 'start';
    if (item.type === 'text') {
      element.dataset.variant = item.variant ?? 'plain';
      element.title = item.title ?? '';
      if (element.textContent !== item.text) {
        element.textContent = item.text;
      }
      return;
    }
    (element as HTMLButtonElement).disabled = item.disabled === true;
    element.title = item.title ?? item.text;
    if (record.textElement) {
      record.textElement.textContent = item.text;
    }
    const key = item.icon ? JSON.stringify(item.icon) : undefined;
    if (key === record.iconKey) {
      return;
    }
    record.iconKey = key;
    const request = ++record.iconRequest;
    if (!item.icon) {
      record.iconElement?.remove();
      record.iconElement = undefined;
      return;
    }
    resolveBoardIcon(item.icon).then((resolved) => {
      if (this.disposed || request !== record.iconRequest) {
        return;
      }
      record.iconElement?.remove();
      record.iconElement = resolved;
      element.prepend(resolved);
    }).catch((error: unknown) => {
      if (!this.disposed && request === record.iconRequest) {
        this.options.warn(`Ignored board status-bar icon for "${item.id}": ${errorText(error)}.`);
      }
    });
  }

  private reconcile(group: HTMLElement, elements: readonly HTMLElement[]): void {
    elements.forEach((element, index) => {
      if (group.children[index] !== element) {
        group.insertBefore(element, group.children[index] ?? null);
      }
    });
    while (group.children.length > elements.length) {
      group.lastElementChild?.remove();
    }
  }
}
