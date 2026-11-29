// One job: the real `PageEnv` over `window` / `document`. The only page-command module that touches DOM globals; it
// captures every prototype method it needs when the bootstrap runs, before any board script can replace them.
// Proved by the integration test, not by unit tests.
import type { EventInit, PageEnv, PageNode, PageRect, PageStyle } from './pageDom';
import { getChromeRoots } from './persephone/chrome/chromeRegistry';

const MOUSE_EVENT_TYPES = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick'];

export function createPageDomEnv(): PageEnv {
  const doc = document;
  const win = window;
  const documentQuery = Document.prototype.querySelector;
  const documentQueryAll = Document.prototype.querySelectorAll;
  const elementQuery = Element.prototype.querySelector;
  const elementQueryAll = Element.prototype.querySelectorAll;
  const getElementById = Document.prototype.getElementById;
  const createElement = Document.prototype.createElement;
  const appendChild = Node.prototype.appendChild;
  const removeElement = Element.prototype.remove;
  const getRectOf = Element.prototype.getBoundingClientRect;
  const focusOf = HTMLElement.prototype.focus;
  const clickOf = HTMLElement.prototype.click;
  const scrollOf = Element.prototype.scrollIntoView;
  const requestSubmitOf = HTMLFormElement.prototype.requestSubmit;
  const dispatchOf = EventTarget.prototype.dispatchEvent;
  const computed = win.getComputedStyle.bind(win);
  const setTimeoutOf = win.setTimeout.bind(win);
  const clearTimeoutOf = win.clearTimeout.bind(win);
  const dateNow = Date.now;
  const slice = Array.prototype.slice;
  const getRandomValues = win.crypto.getRandomValues.bind(win.crypto);
  const defineProperty = Object.defineProperty;
  const deleteProperty = Reflect.deleteProperty;
  const NativeMutationObserver = win.MutationObserver;
  const inputValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  const textareaValueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  const selectedIndexSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')?.set;
  const optionSelectedSetter = Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'selected')?.set;
  const activeElementGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement')?.get;
  const bodyInnerText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText')?.get;
  const NativeMouseEvent = MouseEvent;
  const NativeKeyboardEvent = KeyboardEvent;
  const NativeInputEvent = InputEvent;
  const NativeEvent = Event;

  const asNode = (node: Node | null): PageNode | null => node as unknown as PageNode | null;
  const asElement = (node: PageNode): Element => node as unknown as Element;
  const asHtml = (node: PageNode): HTMLElement => node as unknown as HTMLElement;

  return {
    documentBody: () => asNode(doc.body),
    chromeRoots: () => getChromeRoots(),
    title: () => doc.title,
    getStyle: (node): PageStyle => {
      const style = computed(asElement(node));
      return { display: style.display, visibility: style.visibility, cursor: style.cursor };
    },
    getRect: (node): PageRect => {
      const rect = getRectOf.call(asElement(node));
      return { width: rect.width, height: rect.height };
    },
    documentElement: () => asNode(doc.documentElement),
    getBounds: (node) => {
      const rect = getRectOf.call(asElement(node));
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    },
    layout: () => {
      const root = doc.documentElement;
      return {
        scrollX: win.scrollX,
        scrollY: win.scrollY,
        innerWidth: win.innerWidth,
        innerHeight: win.innerHeight,
        scrollWidth: root.scrollWidth,
        scrollHeight: root.scrollHeight,
        devicePixelRatio: win.devicePixelRatio,
      };
    },
    backgroundColorOf: (node) => computed(asElement(node)).backgroundColor,
    getVisibleText: () => {
      const body = doc.body;
      const parts: string[] = [];
      if (body) {
        const text = bodyInnerText?.call(body) as string | undefined;
        parts.push(text ?? body.textContent ?? '');
      }
      // The chrome sits in a shadow root: its text (the status text, control labels) is part of what the page shows.
      for (const root of getChromeRoots()) {
        const text = bodyInnerText?.call(asElement(root)) as string | undefined;
        parts.push(text ?? root.textContent ?? '');
      }
      return parts.join('\n');
    },
    // The document first, then the chrome roots: a board's own match wins, and a ref-less click can still reach `board-toolbar-control-<id>`.
    querySelector: (selector) => {
      const found = documentQuery.call(doc, selector);
      if (found) {
        return asNode(found);
      }
      for (const root of getChromeRoots()) {
        const inChrome = elementQuery.call(asElement(root), selector);
        if (inChrome) {
          return asNode(inChrome);
        }
      }
      return null;
    },
    queryAll: (selector) => {
      const found = slice.call(documentQueryAll.call(doc, selector)) as unknown as PageNode[];
      for (const root of getChromeRoots()) {
        found.push(...(slice.call(elementQueryAll.call(asElement(root), selector)) as unknown as PageNode[]));
      }
      return found;
    },
    getById: (id) => asNode(getElementById.call(doc, id)),
    focus: (node) => {
      try {
        focusOf.call(asHtml(node));
      } catch {
        // not focusable
      }
    },
    scrollIntoView: (node) => {
      try {
        scrollOf.call(asElement(node), { block: 'center' });
      } catch {
        // best effort
      }
    },
    dispatch: (node: PageNode, type: string, init: EventInit = {}): boolean => {
      const base = { bubbles: true, cancelable: true };
      let event: Event;
      const modifierFlags = {
        ctrlKey: init.ctrlKey ?? false,
        shiftKey: init.shiftKey ?? false,
        altKey: init.altKey ?? false,
        metaKey: init.metaKey ?? false,
      };
      if (MOUSE_EVENT_TYPES.includes(type)) {
        event = new NativeMouseEvent(type, {
          ...base,
          ...modifierFlags,
          view: win,
          button: init.button ?? 0,
          buttons: init.buttons ?? 0,
          detail: init.detail ?? 0,
        });
      } else if (type === 'keydown' || type === 'keypress' || type === 'keyup') {
        const keyInit: KeyboardEventInit = {
          ...base,
          ...modifierFlags,
          key: init.key ?? '',
          code: init.code ?? init.key ?? '',
          location: init.location ?? 0,
        };
        if (init.keyCode !== undefined) {
          keyInit.keyCode = init.keyCode;
          keyInit.charCode = type === 'keypress' ? init.keyCode : 0;
          (keyInit as { which?: number }).which = init.keyCode;
        }
        event = new NativeKeyboardEvent(type, keyInit);
      } else if (type === 'input') {
        event = new NativeInputEvent(type, { ...base, inputType: init.inputType ?? '', data: init.data ?? null });
      } else {
        event = new NativeEvent(type, base);
      }
      return dispatchOf.call(asElement(node), event);
    },
    nativeClick: (node) => clickOf.call(asHtml(node)),
    setValue: (node, value) => {
      const element = asElement(node);
      const setter = element instanceof HTMLTextAreaElement ? textareaValueSetter : inputValueSetter;
      if (setter) {
        setter.call(element, value);
      } else {
        (element as HTMLInputElement).value = value;
      }
    },
    setSelectedIndex: (node, index) => {
      if (selectedIndexSetter) {
        selectedIndexSetter.call(asElement(node), index);
      } else {
        (asElement(node) as HTMLSelectElement).selectedIndex = index;
      }
    },
    setSelectedOptions: (node, indices) => {
      const options = (asElement(node) as HTMLSelectElement).options;
      for (let index = 0; index < options.length; index++) {
        const option = options[index];
        const selected = indices.includes(index);
        if (optionSelectedSetter) {
          optionSelectedSetter.call(option, selected);
        } else {
          option.selected = selected;
        }
      }
    },
    activeElement: () => asNode((activeElementGetter?.call(doc) as Element | null | undefined) ?? null),
    setText: (node, text) => {
      asElement(node).textContent = text;
    },
    requestSubmit: (form) => requestSubmitOf.call(asElement(form) as HTMLFormElement),
    observe: (callback) => {
      const observeOptions = { subtree: true, childList: true, attributes: true, characterData: true };
      const watched = new Set<Node>();
      // The document observer does not cross the chrome's shadow root, so each chrome root is observed too (a root that appears later is
      // picked up on the next mutation of the document, and the 100 ms tick of `waitFor` covers the rest).
      const watchChrome = (): void => {
        for (const root of getChromeRoots()) {
          const element = asElement(root);
          if (!watched.has(element)) {
            watched.add(element);
            observer.observe(element, observeOptions);
          }
        }
      };
      const observer = new NativeMutationObserver(() => {
        watchChrome();
        callback();
      });
      observer.observe(doc, observeOptions);
      watchChrome();
      return () => observer.disconnect();
    },
    injectScript: (code) => {
      const script = createElement.call(doc, 'script');
      script.text = code;
      const parent = doc.head ?? doc.documentElement;
      appendChild.call(parent, script);
      removeElement.call(script);
    },
    loadScript: (url, onError) => {
      const script = createElement.call(doc, 'script');
      script.src = url;
      script.onerror = onError;
      appendChild.call(doc.head ?? doc.documentElement, script);
    },
    defineGlobal: (name, value) => {
      defineProperty(win, name, { value, configurable: true, enumerable: false, writable: false });
    },
    deleteGlobal: (name) => {
      deleteProperty(win, name);
    },
    timers: {
      setTimeout: (callback, ms) => setTimeoutOf(callback, ms),
      clearTimeout: (handle) => clearTimeoutOf(handle as number),
    },
    now: () => dateNow(),
    randomHex: (bytes) => {
      const buffer = getRandomValues(new Uint8Array(bytes));
      let hex = '';
      for (let index = 0; index < buffer.length; index++) {
        hex += buffer[index].toString(16).padStart(2, '0');
      }
      return hex;
    },
  };
}
