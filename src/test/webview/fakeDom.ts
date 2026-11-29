// A tiny DOM and a scripted `PageEnv` for the page-command unit tests: no jsdom, no layout, no browser.
import type { EventInit, PageBounds, PageEnv, PageLayout, PageNode, PageRect, PageStyle } from '../../webview/pageDom';

export class FakeNode implements PageNode {
  nodeType: number;
  tagName?: string;
  childNodes: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  data = '';
  attrs: Record<string, string>;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  selected?: boolean;
  isConnected = true;
  options?: FakeNode[];
  labels?: FakeNode[] | null;
  form?: FakeNode | null;

  constructor(nodeType: number, tagName: string | undefined, attrs: Record<string, string> = {}) {
    this.nodeType = nodeType;
    this.tagName = tagName?.toUpperCase();
    this.attrs = attrs;
  }

  get textContent(): string {
    return this.nodeType === 3 ? this.data : this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(content: string) {
    this.childNodes = [text(content)];
    this.childNodes[0].parentNode = this;
  }

  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null;
  }
  hasAttribute(name: string): boolean {
    return name in this.attrs;
  }
}

export function text(data: string): FakeNode {
  const node = new FakeNode(3, undefined);
  node.data = data;
  return node;
}

export function el(tag: string, attrs: Record<string, string> = {}, children: (FakeNode | string)[] = [], props: Partial<FakeNode> = {}): FakeNode {
  const node = new FakeNode(1, tag, attrs);
  for (const child of children) {
    const childNode = typeof child === 'string' ? text(child) : child;
    childNode.parentNode = node;
    node.childNodes.push(childNode);
  }
  Object.assign(node, props);
  return node;
}

export interface Recorded {
  node: FakeNode;
  type: string;
  init?: EventInit;
}

/** A manual clock: `advance(ms)` runs due timers, including ones scheduled meanwhile. */
export class ManualTimers {
  now = 0;
  private next = 1;
  readonly pending = new Map<number, { at: number; callback: () => void }>();
  setTimeout(callback: () => void, ms: number): unknown {
    const handle = this.next++;
    this.pending.set(handle, { at: this.now + ms, callback });
    return handle;
  }
  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due = [...this.pending.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) {
        break;
      }
      this.pending.delete(due[0]);
      this.now = Math.max(this.now, due[1].at);
      due[1].callback();
    }
    this.now = target;
  }
}

/** A comma list of `tag#id.class[attr]` compounds (an attribute part is presence only). */
function matchesSimple(node: FakeNode, selector: string): boolean {
  if (node.nodeType !== 1) {
    return false;
  }
  return selector.split(',').some((part) => {
    const match = /^([a-z0-9]*)(?:#([\w-]+))?((?:\.[\w-]+)*)((?:\[[\w-]+\])*)$/i.exec(part.trim());
    if (!match) {
      throw new Error(`unsupported selector ${selector}`);
    }
    const [, tag, id, classes, attributes] = match;
    if (tag && node.tagName?.toLowerCase() !== tag.toLowerCase()) {
      return false;
    }
    if (id && node.attrs.id !== id) {
      return false;
    }
    const have = (node.attrs.class ?? '').split(/\s+/);
    if (!classes.split('.').filter(Boolean).every((cls) => have.includes(cls))) {
      return false;
    }
    return attributes
      .split(']')
      .filter(Boolean)
      .every((attribute) => attribute.slice(1) in node.attrs);
  });
}

/** A scripted `PageEnv` over a `FakeNode` tree. */
export class FakeEnv implements PageEnv {
  readonly timers = new ManualTimers();
  readonly events: Recorded[] = [];
  readonly calls: string[] = [];
  readonly styles = new Map<FakeNode, Partial<PageStyle>>();
  readonly rects = new Map<FakeNode, PageRect>();
  readonly globals = new Map<string, unknown>();
  readonly observers = new Set<() => void>();
  readonly scripts: string[] = [];
  bodyRect: PageRect = { width: 800, height: 600 };
  pageTitle = 'Test page';
  visibleText = '';
  prevented = new Set<string>();
  /** The focused element reported by `activeElement()`. */
  active: FakeNode | null = null;
  /** Runs on every native click (a test makes it toggle `checked`, for example). */
  onNativeClick: (node: FakeNode) => void = () => undefined;
  scriptHandler: (code: string, env: FakeEnv) => void = () => undefined;
  /** Urls passed to `loadScript`; `loadHandler` decides what the script does (call a global, or fail through `onError`). */
  readonly loadedScripts: string[] = [];
  loadHandler: (url: string, onError: () => void, env: FakeEnv) => void = () => undefined;
  pageLayout: PageLayout = { scrollX: 0, scrollY: 0, innerWidth: 800, innerHeight: 600, scrollWidth: 800, scrollHeight: 600, devicePixelRatio: 1 };
  readonly bounds = new Map<FakeNode, PageBounds>();
  readonly backgrounds = new Map<FakeNode, string>();
  /** The `<html>` element reported by `documentElement()`. */
  readonly root = el('html');
  private randomCounter = 0;

  constructor(readonly body: FakeNode) {}

  /** The shadow-root containers of the board chrome (empty: no chrome up). `querySelector`, `queryAll`, the text and the snapshot read them. */
  chrome: FakeNode[] = [];
  documentBody = (): PageNode => this.body;
  chromeRoots = (): readonly PageNode[] => this.chrome;
  title = (): string => this.pageTitle;
  getStyle(node: PageNode): PageStyle {
    return { display: 'block', visibility: 'visible', cursor: 'auto', ...this.styles.get(node as FakeNode) };
  }
  getRect(node: PageNode): PageRect {
    if (node === this.body) {
      return this.bodyRect;
    }
    return this.rects.get(node as FakeNode) ?? { width: 100, height: 20 };
  }
  getVisibleText(): string {
    return [this.visibleText, ...this.chrome.map((root) => root.textContent ?? '')].filter((part) => part !== '').join(String.fromCharCode(10));
  }
  private all(root: FakeNode = this.body): FakeNode[] {
    const found: FakeNode[] = [];
    const visit = (node: FakeNode): void => {
      found.push(node);
      node.childNodes.forEach(visit);
    };
    visit(root);
    return found;
  }
  queryAll(selector: string): PageNode[] {
    if (selector.includes('!!')) {
      throw new SyntaxError(`'${selector}' is not a valid selector`);
    }
    return [...this.all(), ...this.chrome.flatMap((root) => this.all(root))].filter((node) => matchesSimple(node, selector));
  }
  querySelector(selector: string): PageNode | null {
    return this.queryAll(selector)[0] ?? null;
  }
  getById(id: string): PageNode | null {
    return this.all().find((node) => node.attrs.id === id) ?? null;
  }
  focus(node: PageNode): void {
    this.active = node as FakeNode;
    this.calls.push(`focus:${(node as FakeNode).tagName}`);
  }
  scrollIntoView(node: PageNode): void {
    this.calls.push(`scroll:${(node as FakeNode).tagName}`);
  }
  dispatch(node: PageNode, type: string, init?: EventInit): boolean {
    this.events.push({ node: node as FakeNode, type, init });
    return !this.prevented.has(type);
  }
  nativeClick(node: PageNode): void {
    this.events.push({ node: node as FakeNode, type: 'native-click' });
    this.onNativeClick(node as FakeNode);
  }
  setValue(node: PageNode, value: string): void {
    (node as FakeNode).value = value;
    this.calls.push('native-setter');
  }
  setSelectedIndex(node: PageNode, index: number): void {
    const select = node as FakeNode;
    select.options?.forEach((option, at) => (option.selected = at === index));
    select.value = select.options?.[index]?.attrs.value ?? select.options?.[index]?.textContent ?? '';
  }
  setSelectedOptions(node: PageNode, indices: readonly number[]): void {
    const select = node as FakeNode;
    select.options?.forEach((option, at) => (option.selected = indices.includes(at)));
    this.calls.push('set-selected-options');
  }
  activeElement(): PageNode | null {
    return this.active;
  }
  setText(node: PageNode, content: string): void {
    (node as FakeNode).textContent = content;
  }
  requestSubmit(form: PageNode): void {
    this.events.push({ node: form as FakeNode, type: 'requestSubmit' });
  }
  observe(callback: () => void): () => void {
    this.observers.add(callback);
    return () => this.observers.delete(callback);
  }
  mutate(): void {
    [...this.observers].forEach((callback) => callback());
  }
  documentElement = (): PageNode => this.root;
  getBounds(node: PageNode): PageBounds {
    return this.bounds.get(node as FakeNode) ?? { x: 0, y: 0, width: 100, height: 20 };
  }
  layout = (): PageLayout => this.pageLayout;
  backgroundColorOf(node: PageNode): string {
    return this.backgrounds.get(node as FakeNode) ?? 'rgba(0, 0, 0, 0)';
  }
  loadScript(url: string, onError: () => void): void {
    this.loadedScripts.push(url);
    this.loadHandler(url, onError, this);
  }
  injectScript(code: string): void {
    this.scripts.push(code);
    this.scriptHandler(code, this);
  }
  defineGlobal(name: string, value: unknown): void {
    this.globals.set(name, value);
  }
  deleteGlobal(name: string): void {
    this.globals.delete(name);
  }
  now = (): number => this.timers.now;
  randomHex(bytes: number): string {
    return String(++this.randomCounter).padStart(bytes * 2, '0');
  }
}

export function setup(...children: (FakeNode | string)[]): { env: FakeEnv; body: FakeNode } {
  const body = el('body', {}, children);
  return { env: new FakeEnv(body), body };
}
