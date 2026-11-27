// DOM-bound ThemeSource: reads the `<body>` class and watches it for changes.
import type { ThemeSource } from './boardApi';
import { themeKindFromClasses } from './themeKind';

export function createBodyThemeSource(): ThemeSource {
  return {
    current: () => (document.body ? themeKindFromClasses(document.body.className) : undefined),
    subscribe(onMaybeChanged) {
      let bodyObserver: MutationObserver | undefined;
      const observeBody = (): void => {
        bodyObserver?.disconnect();
        bodyObserver = new MutationObserver(onMaybeChanged);
        bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        onMaybeChanged();
      };
      let rootObserver: MutationObserver | undefined;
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
      return () => {
        bodyObserver?.disconnect();
        rootObserver?.disconnect();
      };
    },
  };
}
