// The DOM-bound `ThemeResolver` of `window.persephone` (contract section 5.4, measurements M1-M4 in US-039).
//
// Resolution: a short-lived hidden probe `<div>` on `<html>` (it works at `<head>` time, `<body>` may not exist) gets each
// colour's *source expression* (`--vscode-*` with fallbacks) and `getComputedStyle(probe).color` is normalised by the pure
// parser. Never through `var(--p-*)`: after the shim writes the concrete `--p-*` inline on `<html>`, that would return
// the shim's own stale value and never notice a VS Code change.
//
// Triggers (M4): a theme switch fires ~1900 `<html style>` mutations and then `<body>` class and `data-vscode-theme-*`
// attributes, the id last. The `<body>` attributes are the trigger; `<html style>` mutations only schedule one re-resolve
// 100 ms after the last of them (a colour customisation changes no body attribute); a hidden page re-resolves when shown.
// The consumer compares before emitting, so the shim's own inline writes are a no-op.
import { P_COLORS, expressionFor, fallbackFor } from '../../theme/pThemeContract';
import type { ThemeKind } from '../../bridge/protocol';
import { themeKindFromClasses } from '../themeKind';
import { normalizeCssColor } from './themeColor';
import type { ThemeResolver, ThemeSnapshot } from './types';

const HTML_STYLE_QUIET_MS = 100;
const BODY_ATTRIBUTES = ['class', 'data-vscode-theme-id', 'data-vscode-theme-name', 'data-vscode-theme-kind'];

export function createDomThemeResolver(options: { bootKind: ThemeKind }): ThemeResolver {
  const kindNow = (): ThemeKind => themeKindFromClasses(document.body?.className ?? '') ?? options.bootKind;
  const isDark = (kind: ThemeKind): boolean => kind === 'dark' || kind === 'high-contrast';

  const resolveColors = (kind: ThemeKind): Record<string, string> => {
    const vars: Record<string, string> = {};
    const probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;pointer-events:none';
    document.documentElement.appendChild(probe);
    try {
      for (const record of P_COLORS) {
        probe.style.color = '';
        probe.style.color = expressionFor(record.name, kind);
        const computed = probe.style.color === '' ? '' : getComputedStyle(probe).color;
        vars[record.name] = (computed && normalizeCssColor(computed)) || fallbackFor(record.name, kind);
      }
    } finally {
      probe.remove();
    }
    return vars;
  };

  return {
    resolve(): ThemeSnapshot {
      const kind = kindNow();
      return {
        id: document.body?.dataset.vscodeThemeId ?? '',
        isDark: isDark(kind),
        vars: resolveColors(kind),
      };
    },
    subscribe(onMaybeChanged) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const scheduleQuiet = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        timer = setTimeout(() => {
          timer = undefined;
          onMaybeChanged();
        }, HTML_STYLE_QUIET_MS);
      };
      const htmlObserver = new MutationObserver(scheduleQuiet);
      htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
      let bodyObserver: MutationObserver | undefined;
      let rootObserver: MutationObserver | undefined;
      const observeBody = (): void => {
        bodyObserver = new MutationObserver(onMaybeChanged);
        bodyObserver.observe(document.body, { attributes: true, attributeFilter: BODY_ATTRIBUTES });
        // `<body>` appearing may already carry the theme id the head-time resolve lacked.
        onMaybeChanged();
      };
      if (document.body) {
        observeBody();
      } else {
        // The bootstrap runs in <head>, before <body> exists.
        rootObserver = new MutationObserver(() => {
          if (document.body) {
            rootObserver?.disconnect();
            rootObserver = undefined;
            observeBody();
          }
        });
        rootObserver.observe(document.documentElement, { childList: true });
      }
      const onVisibility = (): void => {
        if (document.visibilityState === 'visible') {
          onMaybeChanged();
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        htmlObserver.disconnect();
        bodyObserver?.disconnect();
        rootObserver?.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      };
    },
    apply(vars) {
      const root = document.documentElement;
      for (const [name, value] of Object.entries(vars)) {
        root.style.setProperty(name, value);
      }
    },
  };
}
