// `persephone.theme`, `getTheme()`, `tokens`, `getTokens()` and `onThemeChange()` (contract 2.1 and section 5), a port
// of the `P.theme*` half of Persephone's `board-shim/themes-api.ts:53-107`. Pure over a `ThemeResolver`: the DOM
// probe, the observers and the inline `<html>` writes live in `themeDom.ts`.
import { P_TOKENS } from '../../theme/pThemeContract';
import { Listeners } from './primitives';
import type { PersephoneFragment, ThemeSnapshot } from './types';

export interface BoardThemePalette {
  id: string;
  isDark: boolean;
  vars: Record<string, string>;
  graph: Record<string, string>;
}

const GRAPH_PREFIX = '--p-graph-';

/** `--p-graph-node-default` becomes `nodeDefault`; every other var is left out of `graph`. */
export function withGraphPalette(snapshot: ThemeSnapshot): BoardThemePalette {
  const graph: Record<string, string> = {};
  for (const [name, value] of Object.entries(snapshot.vars)) {
    if (name.startsWith(GRAPH_PREFIX)) {
      graph[name.slice(GRAPH_PREFIX.length).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())] = value;
    }
  }
  return { id: snapshot.id, isDark: snapshot.isDark, vars: { ...snapshot.vars }, graph };
}

function sameSnapshot(a: ThemeSnapshot, b: ThemeSnapshot): boolean {
  if (a.id !== b.id || a.isDark !== b.isDark) {
    return false;
  }
  const names = Object.keys(b.vars);
  return Object.keys(a.vars).length === names.length && names.every((name) => a.vars[name] === b.vars[name]);
}

export const createThemesApi: PersephoneFragment = ({ theme: resolver, log }) => {
  let snapshot = resolver.resolve();
  let currentTheme = withGraphPalette(snapshot);
  const tokens: Record<string, string> = { ...P_TOKENS };
  const listeners = new Listeners<[BoardThemePalette]>('persephone.onThemeChange callback error:', {
    replay: () => [currentTheme],
    log: (...args) => log.error(...args),
  });
  // The shim's own inline writes also trigger the `<html>` observer: comparing makes that a no-op.
  resolver.subscribe(() => {
    const next = resolver.resolve();
    if (sameSnapshot(snapshot, next)) {
      return;
    }
    snapshot = next;
    currentTheme = withGraphPalette(next);
    resolver.apply(next.vars);
    listeners.emit(currentTheme);
  });
  return {
    api: {
      get theme(): BoardThemePalette {
        return currentTheme;
      },
      getTheme(): BoardThemePalette {
        return currentTheme;
      },
      tokens: Object.freeze({ ...tokens }),
      getTokens(): Record<string, string> {
        return tokens;
      },
      onThemeChange(callback: (theme: BoardThemePalette) => void): () => void {
        return listeners.add(callback);
      },
    },
  };
};
