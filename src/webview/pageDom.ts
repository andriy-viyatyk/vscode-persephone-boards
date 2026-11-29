// Structural view of the DOM the page commands work on. Types only: no DOM lib, so the page logic compiles in
// both TypeScript projects and is unit-tested over plain fakes. `pageDomEnv.ts` builds the real `PageEnv`.

/** An element (`nodeType` 1) or a text node (3); the element members are only called on elements. */
export interface PageNode {
  nodeType: number;
  /** Upper case for HTML elements. */
  tagName?: string;
  childNodes: ArrayLike<PageNode>;
  parentNode: PageNode | null;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  selected?: boolean;
  isConnected?: boolean;
  options?: ArrayLike<PageNode>;
  labels?: ArrayLike<PageNode> | null;
  form?: PageNode | null;
}

export interface PageStyle {
  display: string;
  visibility: string;
  cursor: string;
}

export interface PageRect {
  width: number;
  height: number;
}

/** Position and size of an element relative to the viewport (CSS pixels). */
export interface PageBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The page's scroll and size numbers (CSS pixels). */
export interface PageLayout {
  scrollX: number;
  scrollY: number;
  innerWidth: number;
  innerHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  devicePixelRatio: number;
}

export interface PageTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface EventInit {
  key?: string;
  inputType?: string;
  data?: string;
  /** Mouse events: the changed button (0 left, 1 middle, 2 right), the pressed set, and the click count. */
  button?: number;
  buttons?: number;
  detail?: number;
  /** Mouse and keyboard events. */
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  /** Keyboard events. */
  code?: string;
  keyCode?: number;
  location?: number;
}

/** Everything environmental the page commands need; the real one captures its prototypes when the bootstrap runs. */
export interface PageEnv {
  documentBody(): PageNode | null;
  /**
   * The containers of the board chrome (toolbar and footer) while it is up, `[]` otherwise. They live in a shadow root, which
   * `querySelector` and the body walk do not enter, so the selector lookups, the snapshot and `getVisibleText` read them too.
   */
  chromeRoots(): readonly PageNode[];
  title(): string;
  getStyle(node: PageNode): PageStyle;
  getRect(node: PageNode): PageRect;
  /** `document.documentElement`. */
  documentElement(): PageNode | null;
  /** Viewport-relative bounds of an element (read only: no scrolling). */
  getBounds(node: PageNode): PageBounds;
  layout(): PageLayout;
  /** The computed `background-color` string of an element. */
  backgroundColorOf(node: PageNode): string;
  /** The page's visible text (`body.innerText`). */
  getVisibleText(): string;
  /** First match; throws when the selector is invalid. */
  querySelector(selector: string): PageNode | null;
  /** All matches; throws when the selector is invalid. */
  queryAll(selector: string): PageNode[];
  getById(id: string): PageNode | null;
  focus(node: PageNode): void;
  scrollIntoView(node: PageNode): void;
  /** Dispatches a bubbling, cancelable event of the matching class; true when it was not default-prevented. */
  dispatch(node: PageNode, type: string, init?: EventInit): boolean;
  nativeClick(node: PageNode): void;
  /** Sets `value` through the native prototype setter, so framework-controlled inputs notice. */
  setValue(node: PageNode, value: string): void;
  setSelectedIndex(node: PageNode, index: number): void;
  /** Sets `selected` on every option of a `<select>`: true for the listed indices, false for the rest (native setter). */
  setSelectedOptions(node: PageNode, indices: readonly number[]): void;
  /** `document.activeElement` (`null` when none). */
  activeElement(): PageNode | null;
  setText(node: PageNode, text: string): void;
  requestSubmit(form: PageNode): void;
  /** Calls `callback` on every DOM mutation; returns the stop function. */
  observe(callback: () => void): () => void;
  /** Appends an inline script (run synchronously by the browser), then removes it. */
  injectScript(code: string): void;
  /** Appends `<script src=url>`; `onError` runs when it fails to load. The script stays in place (its `currentScript` must resolve). */
  loadScript(url: string, onError: () => void): void;
  defineGlobal(name: string, value: unknown): void;
  deleteGlobal(name: string): void;
  timers: PageTimers;
  now(): number;
  /** `bytes` random bytes as hex. */
  randomHex(bytes: number): string;
}
