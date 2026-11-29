// One job: the popup list under a toolbar menu button and under the "..." button. Drawn inside the chrome's shadow root (so it is
// isolated and the agent's chrome roots reach its rows), `position: fixed` under the anchor (offset 2px, like Persephone's
// `bottom-start` / `[0, 2]`). Arrow keys, Home / End, Enter (the native button click), Escape and an outside `pointerdown` close it;
// the caller refocuses its control in `onClose`. DOM-bound; proved by the integration test.

export interface MenuPopupItem {
  /** The row's `data-name` (`board-control-<controlId>-<itemId>`). */
  dataName: string;
  label: string;
  disabled?: boolean;
  onSelect(): void;
}

export interface MenuPopupOptions {
  anchor: HTMLElement;
  /** Where the popup element is appended: a node inside the shadow root (the toolbar). */
  container: HTMLElement;
  items: readonly MenuPopupItem[];
  /** Align the popup's left edge (`start`) or right edge (`end`) with the anchor. */
  align: 'start' | 'end';
  /** Called when the user closes the popup (a pick, Escape, an outside click); not on `dispose()`. */
  onClose(): void;
}

export interface MenuPopupHandle {
  /** Removes the popup without calling `onClose`. */
  dispose(): void;
}

const MENU_OFFSET_PX = 2;
const VIEWPORT_MARGIN_PX = 4;

export function openMenuPopup(options: MenuPopupOptions): MenuPopupHandle {
  const { anchor, container, items, align, onClose } = options;
  const popup = document.createElement('div');
  popup.className = 'menu';
  popup.setAttribute('role', 'menu');
  popup.dataset.name = 'board-menu';
  let open = true;

  const rows = items.map((item) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'menu-item';
    row.setAttribute('role', 'menuitem');
    row.dataset.name = item.dataName;
    row.textContent = item.label;
    row.disabled = item.disabled === true;
    row.addEventListener('click', () => {
      if (row.disabled) {
        return;
      }
      close();
      item.onSelect();
    });
    popup.append(row);
    return row;
  });

  const enabledRows = (): HTMLButtonElement[] => rows.filter((row) => !row.disabled);
  const focusAt = (index: number): void => {
    const list = enabledRows();
    if (list.length > 0) {
      list[(index + list.length) % list.length].focus({ preventScroll: true });
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const list = enabledRows();
    const active = (popup.getRootNode() as ShadowRoot | Document).activeElement;
    const current = list.indexOf(active as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      focusAt(current + 1);
    } else if (event.key === 'ArrowUp') {
      focusAt(current < 0 ? -1 : current - 1);
    } else if (event.key === 'Home') {
      focusAt(0);
    } else if (event.key === 'End') {
      focusAt(-1);
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      close();
    } else {
      return;
    }
    if (event.key !== 'Tab') {
      event.preventDefault();
    }
    event.stopPropagation();
  };
  const onOutsidePointerDown = (event: Event): void => {
    const path = event.composedPath();
    // A press on the anchor is left to the anchor's own click handler, which toggles.
    if (!path.includes(popup) && !path.includes(anchor)) {
      close();
    }
  };
  const onWindowChange = (): void => close();

  popup.addEventListener('keydown', onKeyDown);
  window.addEventListener('pointerdown', onOutsidePointerDown, true);
  window.addEventListener('blur', onWindowChange);
  window.addEventListener('resize', onWindowChange);

  function teardown(): void {
    if (!open) {
      return;
    }
    open = false;
    window.removeEventListener('pointerdown', onOutsidePointerDown, true);
    window.removeEventListener('blur', onWindowChange);
    window.removeEventListener('resize', onWindowChange);
    popup.remove();
  }
  function close(): void {
    if (!open) {
      return;
    }
    teardown();
    onClose();
  }

  container.append(popup);
  const anchorRect = anchor.getBoundingClientRect();
  const width = popup.offsetWidth;
  const wanted = align === 'start' ? anchorRect.left : anchorRect.right - width;
  const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(wanted, window.innerWidth - width - VIEWPORT_MARGIN_PX));
  popup.style.left = `${left}px`;
  popup.style.top = `${anchorRect.bottom + MENU_OFFSET_PX}px`;
  focusAt(0);

  return { dispose: teardown };
}
