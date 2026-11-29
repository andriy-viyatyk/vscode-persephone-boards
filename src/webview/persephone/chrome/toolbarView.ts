// One job: the board toolbar. A DOM port of the behaviour of Persephone's `BoardToolbar.ts` (layout order),
// `BoardToolbarControls.ts` (control records, `accepts` rebuild rule, host-owned values, 500 ms input debounce, clear button,
// breadcrumb, menu, focus preservation) and the "..." menu, over plain DOM in the chrome's shadow root. Persephone's own buttons
// (Explorer, history, editor switch) and its Reload / Log / Properties entries are not reproduced. The one visual difference: `select`
// is a native `<select>`. DOM-bound; proved by the integration test.
import { breadcrumbClickValue, breadcrumbParts } from './breadcrumbModel';
import { createFallbackIcon, createNamedIcon, resolveBoardIcon } from './chromeIcons';
import { openMenuPopup, type MenuPopupHandle, type MenuPopupItem } from './menuPopup';
import type { BoardToolbarControlDescriptor, BoardToolbarControlType } from './uiCatalog';

export interface ToolbarViewOptions {
  /** A user action; the fragment validates it before a board callback sees it. */
  emit(action: { id: string; type: BoardToolbarControlType; value?: boolean | string }): void;
  warn(message: string): void;
}

type Descriptor<T extends BoardToolbarControlType> = Extract<BoardToolbarControlDescriptor, { type: T }>;

const INPUT_DEBOUNCE_MS = 500;
// Captured when the bootstrap runs, before any board script can replace them.
const nativeSetTimeout: typeof setTimeout = window.setTimeout.bind(window);
const nativeClearTimeout: typeof clearTimeout = window.clearTimeout.bind(window);

function titleOf(descriptor: BoardToolbarControlDescriptor): string {
  return descriptor.title ?? descriptor.label ?? descriptor.id;
}

function labelOf(descriptor: BoardToolbarControlDescriptor): string {
  return descriptor.label ?? descriptor.title ?? descriptor.id;
}

function inBoardMenu(descriptor: BoardToolbarControlDescriptor): boolean {
  return descriptor.type === 'menu' && descriptor.placement === 'board-menu';
}

/** A `placement: "start"` button or menu sits at the left of the toolbar, before the text slot. */
function atStart(descriptor: BoardToolbarControlDescriptor): boolean {
  return (descriptor.type === 'button' || descriptor.type === 'menu') && descriptor.placement === 'start';
}

function hasTextLabel(descriptor: BoardToolbarControlDescriptor): boolean {
  return (descriptor.type === 'button' || descriptor.type === 'menu') && !!descriptor.label;
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'invalid icon';
}

function createButton(className: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  return button;
}

interface FocusSnapshot {
  id: string;
  selection: [number | null, number | null, 'forward' | 'backward' | 'none' | null] | undefined;
}

interface RecordContext {
  emit: ToolbarViewOptions['emit'];
  warn(message: string): void;
  /** The toolbar element: menu popups are appended there, inside the shadow root. */
  popupHost: HTMLElement;
}

class ControlRecord {
  /** What the toolbar places in a group. A `board-menu` menu has none (it draws no button). */
  readonly root: HTMLElement | undefined;
  descriptor: BoardToolbarControlDescriptor;
  private disposed = false;
  private iconRequest = 0;
  private segmentRequest = 0;
  private menu: MenuPopupHandle | undefined;
  private inputDebounce: ReturnType<typeof setTimeout> | undefined;
  // Per-type parts.
  private button: HTMLButtonElement | undefined;
  private labelElement: HTMLElement | undefined;
  private iconElement: Element | undefined;
  private iconHost: HTMLElement | undefined;
  private select: HTMLSelectElement | undefined;
  private segmentedRoot: HTMLElement | undefined;
  private segmentSignature = '';
  private input: HTMLInputElement | undefined;
  private clearButton: HTMLButtonElement | undefined;
  private breadcrumb: HTMLElement | undefined;
  private optionSignature = '';
  /** The last descriptor the catalog handed over (identity check in `update`). */
  private catalogDescriptor: BoardToolbarControlDescriptor;

  constructor(descriptor: BoardToolbarControlDescriptor, private readonly context: RecordContext) {
    this.descriptor = descriptor;
    this.catalogDescriptor = descriptor;
    this.root = this.build(descriptor);
    this.sync();
    this.startIconResolution();
  }

  /** Whether `descriptor` can be shown by this record's DOM; otherwise the record is rebuilt (Persephone `accepts`). */
  accepts(descriptor: BoardToolbarControlDescriptor): boolean {
    return descriptor.type === this.descriptor.type && hasTextLabel(descriptor) === hasTextLabel(this.descriptor)
      && inBoardMenu(descriptor) === inBoardMenu(this.descriptor) && atStart(descriptor) === atStart(this.descriptor);
  }

  update(descriptor: BoardToolbarControlDescriptor): void {
    // The catalog keeps a descriptor's identity until the board patches it; an unchanged one is skipped, so a render
    // caused by another control, `setText` or the footer never resets what the user is typing or just picked.
    if (descriptor === this.catalogDescriptor) {
      return;
    }
    this.catalogDescriptor = descriptor;
    const previous = this.descriptor;
    this.descriptor = descriptor;
    if (previous.type === 'input' && descriptor.type === 'input' && previous.value !== descriptor.value && this.inputDebounce !== undefined) {
      nativeClearTimeout(this.inputDebounce);
      this.inputDebounce = undefined;
    }
    this.sync();
    this.startIconResolution();
  }

  /** The element that takes keyboard focus. */
  focusTarget(): HTMLElement | undefined {
    return this.input ?? this.select ?? this.button ?? this.segmentedRoot?.querySelector('button') ?? this.breadcrumb ?? undefined;
  }

  /** This control's entries for the "..." menu (a `placement: "board-menu"` menu only), disabled per item and per control. */
  boardMenuItems(): MenuPopupItem[] {
    const descriptor = this.descriptor;
    if (descriptor.type !== 'menu' || !inBoardMenu(descriptor)) {
      return [];
    }
    return descriptor.items.map((item) => ({
      dataName: `board-control-${descriptor.id}-${item.id}`,
      label: item.label,
      disabled: item.disabled === true || descriptor.disabled === true,
      onSelect: () => this.context.emit({ id: descriptor.id, type: 'menu', value: item.id }),
    }));
  }

  dispose(): void {
    this.disposed = true;
    if (this.inputDebounce !== undefined) {
      nativeClearTimeout(this.inputDebounce);
      this.inputDebounce = undefined;
    }
    this.menu?.dispose();
    this.menu = undefined;
    this.root?.remove();
  }

  private dataName(): string {
    return `board-toolbar-control-${this.descriptor.id}`;
  }

  private build(descriptor: BoardToolbarControlDescriptor): HTMLElement | undefined {
    const name = this.dataName();
    switch (descriptor.type) {
      case 'button':
      case 'menu': {
        if (inBoardMenu(descriptor)) {
          return undefined;
        }
        const text = hasTextLabel(descriptor);
        const button = createButton(text ? 'btn text' : 'btn');
        button.dataset.name = name;
        if (descriptor.type === 'menu') {
          button.setAttribute('aria-haspopup', 'menu');
          button.setAttribute('aria-expanded', 'false');
          button.addEventListener('click', () => this.toggleMenu());
        } else {
          button.addEventListener('click', () => this.context.emit({ id: this.descriptor.id, type: 'button' }));
        }
        if (text) {
          this.labelElement = document.createElement('span');
          button.append(this.labelElement);
        } else {
          // An icon button shows the `circle` fallback until its declared icon resolves (or when it is unknown).
          this.iconElement = createFallbackIcon();
          button.append(this.iconElement);
        }
        this.button = button;
        return button;
      }
      case 'toggle': {
        const root = document.createElement('div');
        root.className = 'toggle';
        this.iconHost = document.createElement('span');
        this.iconHost.hidden = true;
        const toggle = createButton('switch');
        toggle.setAttribute('role', 'switch');
        toggle.dataset.name = name;
        toggle.addEventListener('click', () => this.toggleChanged());
        this.button = toggle;
        this.labelElement = document.createElement('span');
        root.append(this.iconHost, toggle, this.labelElement);
        return root;
      }
      case 'select': {
        const select = document.createElement('select');
        select.dataset.name = name;
        select.addEventListener('change', () => this.selectChanged());
        this.select = select;
        return select;
      }
      case 'segmented': {
        const root = document.createElement('div');
        root.className = 'segmented';
        root.setAttribute('role', 'group');
        root.dataset.name = name;
        this.segmentedRoot = root;
        return root;
      }
      case 'input': {
        const root = document.createElement('div');
        root.className = 'input-wrap';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'field';
        input.dataset.name = name;
        input.addEventListener('input', () => this.inputChanged());
        const clear = createButton('btn clear');
        clear.dataset.name = `${name}-clear`;
        clear.title = 'Clear';
        clear.setAttribute('aria-label', 'Clear');
        clear.append(createNamedIcon('close'));
        clear.addEventListener('click', () => this.clearInput());
        root.append(input, clear);
        this.input = input;
        this.clearButton = clear;
        return root;
      }
      default: {
        const root = document.createElement('div');
        root.className = 'breadcrumb';
        root.dataset.name = name;
        root.dataset.type = 'breadcrumb';
        root.dataset.clipStart = '';
        root.addEventListener('click', (event) => this.breadcrumbClicked(event));
        this.breadcrumb = root;
        return root;
      }
    }
  }

  /** Brings the DOM to `this.descriptor` in place, so focus, selection and an open dropdown survive an update. */
  private sync(): void {
    const descriptor = this.descriptor;
    const disabled = descriptor.disabled === true;
    switch (descriptor.type) {
      case 'button':
      case 'menu': {
        const button = this.button;
        if (!button) {
          return;
        }
        button.disabled = disabled;
        if (this.labelElement) {
          this.labelElement.textContent = descriptor.label ?? '';
          if (descriptor.title !== undefined) {
            button.title = descriptor.title;
          } else {
            button.removeAttribute('title');
          }
          button.removeAttribute('aria-label');
        } else {
          button.title = titleOf(descriptor);
          button.setAttribute('aria-label', labelOf(descriptor));
        }
        return;
      }
      case 'toggle': {
        const toggle = this.button;
        if (!toggle) {
          return;
        }
        toggle.disabled = disabled;
        toggle.setAttribute('aria-checked', String(descriptor.value));
        toggle.setAttribute('aria-label', labelOf(descriptor));
        if (this.labelElement) {
          this.labelElement.textContent = descriptor.label ?? '';
          this.labelElement.hidden = descriptor.label === undefined;
        }
        if (descriptor.title !== undefined) {
          toggle.title = descriptor.title;
        } else {
          toggle.removeAttribute('title');
        }
        return;
      }
      case 'select': {
        this.syncSelect(descriptor, disabled);
        return;
      }
      case 'segmented': {
        this.syncSegmented(descriptor, disabled);
        return;
      }
      case 'input': {
        const input = this.input;
        if (!input) {
          return;
        }
        input.disabled = disabled;
        input.placeholder = descriptor.placeholder ?? '';
        input.setAttribute('aria-label', labelOf(descriptor));
        if (input.value !== descriptor.value) {
          input.value = descriptor.value;
        }
        this.syncClearButton();
        return;
      }
      default: {
        const root = this.breadcrumb;
        if (!root || descriptor.type !== 'breadcrumb') {
          return;
        }
        root.title = descriptor.title ?? '';
        root.setAttribute('aria-disabled', String(disabled));
        const parts = breadcrumbParts(descriptor.rootLabel, descriptor.value, descriptor.separators ?? '/');
        // DOM order = reading order (root first); clip-start is done in CSS (justify-content: flex-end + overflow: hidden).
        const elements = new Map<string, HTMLElement>();
        for (const child of Array.from(root.children) as HTMLElement[]) {
          elements.set(child.dataset.key ?? '', child);
        }
        parts.forEach((part, index) => {
          let element = elements.get(part.key);
          if (!element) {
            element = document.createElement('span');
            element.dataset.key = part.key;
          }
          elements.delete(part.key);
          element.dataset.part = part.part;
          if (part.current) {
            element.dataset.current = '';
          } else {
            delete element.dataset.current;
          }
          if (part.segmentIndex === undefined) {
            delete element.dataset.index;
          } else {
            element.dataset.index = String(part.segmentIndex);
          }
          if (element.textContent !== part.text) {
            element.textContent = part.text;
          }
          if (root.children[index] !== element) {
            root.insertBefore(element, root.children[index] ?? null);
          }
        });
        elements.forEach((stale) => stale.remove());
      }
    }
  }

  private syncSelect(descriptor: Descriptor<'select'>, disabled: boolean): void {
    const select = this.select;
    if (!select) {
      return;
    }
    select.disabled = disabled;
    select.setAttribute('aria-label', labelOf(descriptor));
    const title = descriptor.title ?? descriptor.label;
    if (title !== undefined) {
      select.title = title;
    } else {
      select.removeAttribute('title');
    }
    const signature = JSON.stringify(descriptor.options);
    if (signature !== this.optionSignature) {
      this.optionSignature = signature;
      select.replaceChildren(...descriptor.options.map((option) => {
        const element = document.createElement('option');
        element.value = option.value;
        element.textContent = option.label;
        return element;
      }));
    }
    // A value that is not among the options shows nothing selected.
    select.selectedIndex = descriptor.options.findIndex((option) => option.value === descriptor.value);
  }

  private syncSegmented(descriptor: Descriptor<'segmented'>, disabled: boolean): void {
    const root = this.segmentedRoot;
    if (!root) {
      return;
    }
    root.setAttribute('aria-label', labelOf(descriptor));
    root.setAttribute('aria-disabled', String(disabled));
    if (descriptor.title !== undefined) {
      root.title = descriptor.title;
    } else {
      root.removeAttribute('title');
    }
    const signature = JSON.stringify(descriptor.options);
    if (signature !== this.segmentSignature) {
      this.segmentSignature = signature;
      const request = ++this.segmentRequest;
      root.replaceChildren(...descriptor.options.map((option) => {
        const segment = createButton('');
        segment.dataset.value = option.value;
        const title = option.title ?? option.label;
        if (title !== undefined) {
          segment.title = title;
        }
        if (option.label !== undefined) {
          const label = document.createElement('span');
          label.textContent = option.label;
          segment.append(label);
        }
        segment.addEventListener('click', () => this.segmentedChanged(option.value));
        if (option.icon) {
          const icon = option.icon;
          resolveBoardIcon(icon).then((resolved) => {
            if (!this.disposed && request === this.segmentRequest) {
              segment.prepend(resolved);
            }
          }).catch((error: unknown) => {
            if (!this.disposed && request === this.segmentRequest) {
              this.context.warn(`Ignored icon of segment "${option.value}" on "${descriptor.id}": ${errorText(error)}.`);
            }
          });
        }
        return segment;
      }));
    }
    Array.from(root.children).forEach((child, index) => {
      const segment = child as HTMLButtonElement;
      const option = descriptor.options[index];
      segment.setAttribute('aria-pressed', String(option.value === descriptor.value));
      segment.disabled = disabled || option.disabled === true;
    });
  }

  private syncClearButton(): void {
    const descriptor = this.descriptor;
    if (descriptor.type !== 'input' || !this.input || !this.clearButton) {
      return;
    }
    // The clear button shows while the field has text and is enabled.
    const show = !!this.input.value && !descriptor.disabled;
    this.clearButton.hidden = !show;
    this.input.classList.toggle('has-clear', show);
  }

  private startIconResolution(): void {
    const request = ++this.iconRequest;
    const descriptor = this.descriptor;
    const icon = 'icon' in descriptor ? descriptor.icon : undefined;
    if (!icon) {
      return;
    }
    resolveBoardIcon(icon).then((resolved) => {
      if (this.disposed || request !== this.iconRequest) {
        return;
      }
      if (this.iconHost) {
        this.iconHost.replaceChildren(resolved);
        this.iconHost.hidden = false;
      } else if (this.button) {
        this.iconElement?.remove();
        this.iconElement = resolved;
        this.button.prepend(resolved);
      }
    }).catch((error: unknown) => {
      if (!this.disposed && request === this.iconRequest) {
        this.context.warn(`Ignored board toolbar icon for "${descriptor.id}": ${errorText(error)}.`);
      }
    });
  }

  private toggleChanged(): void {
    if (this.descriptor.type !== 'toggle') {
      return;
    }
    const value = !this.descriptor.value;
    // Host-owned value: written back before the board hears, so a later `update` patches over it.
    this.descriptor = { ...this.descriptor, value };
    this.button?.setAttribute('aria-checked', String(value));
    this.context.emit({ id: this.descriptor.id, type: 'toggle', value });
  }

  private selectChanged(): void {
    if (this.descriptor.type !== 'select' || !this.select) {
      return;
    }
    const value = this.select.value;
    this.descriptor = { ...this.descriptor, value };
    this.context.emit({ id: this.descriptor.id, type: 'select', value });
  }

  private segmentedChanged(value: string): void {
    // A click on the selected option emits nothing (Persephone `segmentedChanged`).
    if (this.descriptor.type !== 'segmented' || value === this.descriptor.value) {
      return;
    }
    this.descriptor = { ...this.descriptor, value };
    this.syncSegmented(this.descriptor, this.descriptor.disabled === true);
    this.context.emit({ id: this.descriptor.id, type: 'segmented', value });
  }

  private inputChanged(): void {
    if (this.descriptor.type !== 'input' || !this.input) {
      return;
    }
    this.descriptor = { ...this.descriptor, value: this.input.value };
    this.syncClearButton();
    if (this.inputDebounce !== undefined) {
      nativeClearTimeout(this.inputDebounce);
    }
    this.inputDebounce = nativeSetTimeout(() => {
      this.inputDebounce = undefined;
      if (!this.disposed && this.descriptor.type === 'input') {
        this.context.emit({ id: this.descriptor.id, type: 'input', value: this.descriptor.value });
      }
    }, INPUT_DEBOUNCE_MS);
  }

  /** Empties the field and tells the board at once, without the typing debounce. */
  private clearInput(): void {
    if (this.descriptor.type !== 'input' || this.disposed || !this.input) {
      return;
    }
    if (this.inputDebounce !== undefined) {
      nativeClearTimeout(this.inputDebounce);
      this.inputDebounce = undefined;
    }
    this.descriptor = { ...this.descriptor, value: '' };
    this.input.value = '';
    this.syncClearButton();
    this.input.focus();
    this.context.emit({ id: this.descriptor.id, type: 'input', value: '' });
  }

  private breadcrumbClicked(event: MouseEvent): void {
    const descriptor = this.descriptor;
    if (descriptor.type !== 'breadcrumb' || descriptor.disabled) {
      return;
    }
    const target = (event.target as Element | null)?.closest<HTMLElement>('span[data-part]');
    if (!target || target.parentElement !== this.breadcrumb) {
      return;
    }
    const value = breadcrumbClickValue(
      target.dataset.part as 'root' | 'separator' | 'segment',
      target.dataset.current !== undefined,
      Number(target.dataset.index),
      descriptor.value,
      descriptor.separators ?? '/',
    );
    if (value === undefined) {
      return;
    }
    this.descriptor = { ...descriptor, value };
    this.sync();
    this.context.emit({ id: descriptor.id, type: 'breadcrumb', value });
  }

  private toggleMenu(): void {
    if (this.menu) {
      this.menu.dispose();
      this.menu = undefined;
      this.button?.setAttribute('aria-expanded', 'false');
      return;
    }
    const descriptor = this.descriptor;
    const anchor = this.button;
    if (descriptor.type !== 'menu' || descriptor.disabled || !anchor) {
      return;
    }
    anchor.setAttribute('aria-expanded', 'true');
    this.menu = openMenuPopup({
      anchor,
      container: this.context.popupHost,
      align: 'start',
      items: descriptor.items.map((item) => ({
        dataName: `board-control-${descriptor.id}-${item.id}`,
        label: item.label,
        disabled: item.disabled === true,
        onSelect: () => this.context.emit({ id: descriptor.id, type: 'menu', value: item.id }),
      })),
      onClose: () => {
        this.menu = undefined;
        anchor.setAttribute('aria-expanded', 'false');
        anchor.focus({ preventScroll: true });
      },
    });
  }
}

export class ToolbarView {
  readonly root: HTMLElement;
  private readonly startGroup = ToolbarView.group('board-toolbar-start-controls', 'group start-controls');
  private readonly textSlot = document.createElement('div');
  private readonly breadcrumbGroup = ToolbarView.group('board-toolbar-breadcrumbs', 'group breadcrumbs');
  private readonly controlsGroup = ToolbarView.group('board-toolbar-controls', 'group controls');
  private readonly moreButton = createButton('btn');
  private readonly records = new Map<string, ControlRecord>();
  private readonly context: RecordContext;
  private moreMenu: MenuPopupHandle | undefined;
  private moreSignature = '';

  constructor(options: ToolbarViewOptions) {
    this.root = document.createElement('div');
    this.root.className = 'bar toolbar';
    this.root.dataset.name = 'board-toolbar';
    this.context = { emit: options.emit, warn: options.warn, popupHost: this.root };
    this.textSlot.className = 'text-slot';
    this.startGroup.hidden = true;
    this.breadcrumbGroup.hidden = true;
    this.moreButton.dataset.name = 'board-toolbar-more';
    this.moreButton.title = 'More actions';
    this.moreButton.setAttribute('aria-label', 'More actions');
    this.moreButton.setAttribute('aria-haspopup', 'menu');
    this.moreButton.setAttribute('aria-expanded', 'false');
    this.moreButton.append(createNamedIcon('more-horiz'));
    this.moreButton.hidden = true;
    this.moreButton.addEventListener('click', () => this.toggleMoreMenu());
    this.root.append(this.startGroup, this.textSlot, this.breadcrumbGroup, this.controlsGroup, this.moreButton);
  }

  private static group(name: string, className: string): HTMLElement {
    const group = document.createElement('div');
    group.className = className;
    group.dataset.name = name;
    return group;
  }

  update(controls: readonly BoardToolbarControlDescriptor[], text: string): void {
    const focus = this.captureFocus();
    const next = new Map<string, ControlRecord>();
    for (const descriptor of controls) {
      const existing = this.records.get(descriptor.id);
      if (existing && existing.accepts(descriptor)) {
        existing.update(descriptor);
        next.set(descriptor.id, existing);
      } else {
        existing?.dispose();
        next.set(descriptor.id, new ControlRecord(descriptor, this.context));
      }
    }
    for (const [id, record] of this.records) {
      if (next.get(id) !== record) {
        record.dispose();
      }
    }
    this.records.clear();
    const start: HTMLElement[] = [];
    const crumbs: HTMLElement[] = [];
    const normal: HTMLElement[] = [];
    for (const [id, record] of next) {
      this.records.set(id, record);
      if (!record.root) {
        continue;
      }
      const descriptor = record.descriptor;
      (atStart(descriptor) ? start : descriptor.type === 'breadcrumb' ? crumbs : normal).push(record.root);
    }
    this.reconcile(this.startGroup, start);
    this.reconcile(this.breadcrumbGroup, crumbs);
    this.reconcile(this.controlsGroup, normal);
    this.startGroup.hidden = start.length === 0;
    this.breadcrumbGroup.hidden = crumbs.length === 0;
    this.controlsGroup.hidden = normal.length === 0;
    // The text slot gives way to breadcrumbs while any exist; its text is kept.
    this.textSlot.textContent = text;
    this.textSlot.hidden = crumbs.length > 0;

    const menuItems = this.boardMenuItems();
    this.moreButton.hidden = menuItems.length === 0;
    const signature = JSON.stringify(menuItems.map((item) => [item.dataName, item.label, item.disabled === true]));
    if (this.moreMenu && (menuItems.length === 0 || signature !== this.moreSignature)) {
      this.moreMenu.dispose();
      this.moreMenu = undefined;
      this.moreButton.setAttribute('aria-expanded', 'false');
    }
    this.moreSignature = signature;
    this.restoreFocus(focus);
  }

  dispose(): void {
    this.moreMenu?.dispose();
    this.moreMenu = undefined;
    for (const record of this.records.values()) {
      record.dispose();
    }
    this.records.clear();
    this.root.remove();
  }

  /** The board's own entries for the "..." menu, in declaration order. */
  private boardMenuItems(): MenuPopupItem[] {
    return [...this.records.values()].flatMap((record) => record.boardMenuItems());
  }

  private toggleMoreMenu(): void {
    if (this.moreMenu) {
      this.moreMenu.dispose();
      this.moreMenu = undefined;
      this.moreButton.setAttribute('aria-expanded', 'false');
      return;
    }
    const items = this.boardMenuItems();
    if (items.length === 0) {
      return;
    }
    this.moreButton.setAttribute('aria-expanded', 'true');
    this.moreMenu = openMenuPopup({
      anchor: this.moreButton,
      container: this.root,
      align: 'end',
      items,
      onClose: () => {
        this.moreMenu = undefined;
        this.moreButton.setAttribute('aria-expanded', 'false');
        this.moreButton.focus({ preventScroll: true });
      },
    });
  }

  /** Puts `elements` in `group` in order, moving only what is out of place (a moved focused element would lose focus). */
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

  private captureFocus(): FocusSnapshot | undefined {
    const active = (this.root.getRootNode() as ShadowRoot | Document).activeElement;
    if (!active) {
      return undefined;
    }
    for (const [id, record] of this.records) {
      if (record.root?.contains(active)) {
        return {
          id,
          selection: active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : undefined,
        };
      }
    }
    return undefined;
  }

  private restoreFocus(snapshot: FocusSnapshot | undefined): void {
    if (!snapshot) {
      return;
    }
    const target = this.records.get(snapshot.id)?.focusTarget();
    if (!target || (this.root.getRootNode() as ShadowRoot | Document).activeElement === target) {
      return;
    }
    target.focus({ preventScroll: true });
    if (target instanceof HTMLInputElement && snapshot.selection) {
      const length = target.value.length;
      target.setSelectionRange(Math.min(snapshot.selection[0] ?? 0, length), Math.min(snapshot.selection[1] ?? 0, length), snapshot.selection[2] ?? 'none');
    }
  }
}
