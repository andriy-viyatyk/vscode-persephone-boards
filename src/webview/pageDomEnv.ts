// One job: the real `PageEnv` over `window` / `document`. The only page-command module that touches DOM globals; it
// captures every prototype method it needs when the bootstrap runs, before any board script can replace them.
// Proved by the integration test, not by unit tests.
import type { EventInit, PageEnv, PageNode, PageRect, PageStyle } from './pageDom';

export function createPageDomEnv(): PageEnv {
  const doc = document;
  const win = window;
  const documentQuery = Document.prototype.querySelector;
  const documentQueryAll = Document.prototype.querySelectorAll;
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
    title: () => doc.title,
    getStyle: (node): PageStyle => {
      const style = computed(asElement(node));
      return { display: style.display, visibility: style.visibility, cursor: style.cursor };
    },
    getRect: (node): PageRect => {
      const rect = getRectOf.call(asElement(node));
      return { width: rect.width, height: rect.height };
    },
    getVisibleText: () => {
      const body = doc.body;
      if (!body) {
        return '';
      }
      const text = bodyInnerText?.call(body) as string | undefined;
      return text ?? body.textContent ?? '';
    },
    querySelector: (selector) => asNode(documentQuery.call(doc, selector)),
    queryAll: (selector) => slice.call(documentQueryAll.call(doc, selector)) as unknown as PageNode[],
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
      if (type === 'mousedown' || type === 'mouseup' || type === 'click') {
        event = new NativeMouseEvent(type, { ...base, view: win, button: 0 });
      } else if (type === 'keydown' || type === 'keypress' || type === 'keyup') {
        event = new NativeKeyboardEvent(type, { ...base, key: init.key ?? '', code: init.key ?? '' });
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
    setText: (node, text) => {
      asElement(node).textContent = text;
    },
    requestSubmit: (form) => requestSubmitOf.call(asElement(form) as HTMLFormElement),
    observe: (callback) => {
      const observer = new NativeMutationObserver(() => callback());
      observer.observe(doc, { subtree: true, childList: true, attributes: true, characterData: true });
      return () => observer.disconnect();
    },
    injectScript: (code) => {
      const script = createElement.call(doc, 'script');
      script.text = code;
      const parent = doc.head ?? doc.documentElement;
      appendChild.call(parent, script);
      removeElement.call(script);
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
