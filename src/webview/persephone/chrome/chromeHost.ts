// One job: the DOM host of the board chrome. Lazy: nothing is created until a snapshot says a bar is needed, and everything (host element,
// shadow root, layout `<style>`, views, timers) is removed again when neither bar is. The chrome lives in an open shadow root under
// `<html>` (so board CSS and `querySelectorAll` cannot reach it, and `document.body.innerHTML = ""` cannot wipe it); the board's own
// document gets ONE `<style data-persephone-chrome>` rule while a bar is up, reserving the bars' space (`chromeStyles.ts: layoutRule`).
// Plain keys and pointer presses inside the chrome do not reach board hotkey handlers; Ctrl / Meta / Alt combinations, Escape and
// F-keys still bubble so VS Code's keybinding forwarding keeps working with focus in the chrome input. DOM-bound; proved by the
// integration test.
import type { PageNode } from '../../pageDom';
import { setChromeRoots } from './chromeRegistry';
import { CHROME_CSS, CHROME_HOST_STYLE, CHROME_HOST_TAG, LAYOUT_STYLE_ATTRIBUTE, layoutRule } from './chromeStyles';
import { StatusBarView } from './statusBarView';
import { ToolbarView } from './toolbarView';
import type { ChromeActionSinks, ChromePort } from '../types';
import type { ChromeSnapshot } from './chromeState';

export interface DomChromePortOptions {
  warn(message: string): void;
  error(...args: unknown[]): void;
}

const POINTER_EVENTS = ['pointerdown', 'mousedown', 'click', 'contextmenu'] as const;
const KEY_EVENTS = ['keydown', 'keyup', 'keypress'] as const;

function insulate(shadow: ShadowRoot): void {
  for (const type of POINTER_EVENTS) {
    shadow.addEventListener(type, (event) => event.stopPropagation());
  }
  for (const type of KEY_EVENTS) {
    shadow.addEventListener(type, (event) => {
      const key = event as KeyboardEvent;
      if (key.ctrlKey || key.metaKey || key.altKey || key.key === 'Escape' || /^F\d{1,2}$/.test(key.key)) {
        return;
      }
      event.stopPropagation();
    });
  }
}

export function createDomChromePort(options: DomChromePortOptions): ChromePort {
  let sinks: ChromeActionSinks | undefined;
  let host: HTMLElement | undefined;
  let shadow: ShadowRoot | undefined;
  let layoutStyle: HTMLStyleElement | undefined;
  let toolbar: ToolbarView | undefined;
  let footer: StatusBarView | undefined;

  function ensureHost(): ShadowRoot {
    if (!host || !shadow) {
      host = document.createElement(CHROME_HOST_TAG);
      host.setAttribute('style', CHROME_HOST_STYLE);
      shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = CHROME_CSS;
      shadow.append(style);
      insulate(shadow);
    }
    // A board that rewrote `<html>` takes the host out of the document; put it back.
    if (!host.isConnected) {
      document.documentElement.append(host);
    }
    return shadow;
  }

  function applyLayout(snapshot: ChromeSnapshot): void {
    if (!layoutStyle) {
      layoutStyle = document.createElement('style');
      layoutStyle.setAttribute(LAYOUT_STYLE_ATTRIBUTE, '');
    }
    const rule = layoutRule(snapshot.toolbarVisible, snapshot.footerVisible);
    if (layoutStyle.textContent !== rule) {
      layoutStyle.textContent = rule;
    }
    if (!layoutStyle.isConnected) {
      (document.head ?? document.documentElement).append(layoutStyle);
    }
  }

  function teardown(): void {
    toolbar?.dispose();
    footer?.dispose();
    toolbar = undefined;
    footer = undefined;
    host?.remove();
    layoutStyle?.remove();
    host = undefined;
    shadow = undefined;
    layoutStyle = undefined;
    setChromeRoots([]);
  }

  return {
    setActions(next: ChromeActionSinks): void {
      sinks = next;
    },
    render(snapshot: ChromeSnapshot): void {
      try {
        if (!snapshot.toolbarVisible && !snapshot.footerVisible) {
          if (host || layoutStyle) {
            teardown();
          }
          return;
        }
        const root = ensureHost();
        applyLayout(snapshot);
        if (snapshot.toolbarVisible) {
          if (!toolbar) {
            toolbar = new ToolbarView({ emit: (action) => sinks?.toolbar(action), warn: options.warn });
          }
          if (!toolbar.root.isConnected) {
            root.prepend(toolbar.root);
          }
          toolbar.update(snapshot.toolbar, snapshot.toolbarText);
        } else if (toolbar) {
          toolbar.dispose();
          toolbar = undefined;
        }
        if (snapshot.footerVisible) {
          if (!footer) {
            footer = new StatusBarView({ emit: (action) => sinks?.statusBar(action), warn: options.warn });
          }
          if (!footer.root.isConnected) {
            root.append(footer.root);
          }
          footer.update(snapshot.statusItems, snapshot.statusText);
        } else if (footer) {
          footer.dispose();
          footer = undefined;
        }
        const roots = [toolbar?.root, footer?.root].filter((element): element is HTMLElement => element !== undefined);
        setChromeRoots(roots as unknown as PageNode[]);
      } catch (error: unknown) {
        // A failing render must never break the board's own call.
        options.error('persephone: the board toolbar or footer could not be drawn', error);
      }
    },
  };
}
