// One job: tokenised AND search with ranking, shared by the agent nodes. Pure: no `vscode` import.
// Matching also sees camelCase boundaries and `.`/`_`/`-` as spaces, so "split editor" finds
// `workbench.action.splitEditor`.

export interface SearchOptions<T> {
  /** The text the tokens are matched against. */
  text: (item: T) => string;
  /** `name:value` tokens handled by a filter instead of text matching. */
  filters?: Record<string, (item: T, value: string) => boolean>;
  /** Lower is better; equal ranks keep the input order. Receives the lower-case text tokens and query. */
  rank?: (item: T, tokens: readonly string[], query: string) => number;
  limit: number;
}

export interface SearchResult<T> {
  total: number;
  items: T[];
}

export function spaced(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._\-/:]+/g, ' ');
}

export function haystack(text: string): string {
  return `${text.toLowerCase()} ${spaced(text).toLowerCase()}`;
}

export function truncateText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function searchItems<T>(items: readonly T[], query: string, options: SearchOptions<T>): SearchResult<T> {
  const filters: ((item: T) => boolean)[] = [];
  const tokens: string[] = [];
  for (const raw of query.trim().split(/\s+/)) {
    if (raw === '') {
      continue;
    }
    const colon = raw.indexOf(':');
    const filter = colon > 0 ? options.filters?.[raw.slice(0, colon).toLowerCase()] : undefined;
    if (filter) {
      const value = raw.slice(colon + 1).toLowerCase();
      filters.push((item) => filter(item, value));
    } else {
      tokens.push(raw.toLowerCase());
    }
  }
  const matched: { item: T; rank: number; index: number }[] = [];
  items.forEach((item, index) => {
    if (!filters.every((filter) => filter(item))) {
      return;
    }
    if (tokens.length > 0) {
      const text = haystack(options.text(item));
      if (!tokens.every((token) => text.includes(token))) {
        return;
      }
    }
    matched.push({ item, rank: options.rank ? options.rank(item, tokens, query.trim().toLowerCase()) : 0, index });
  });
  matched.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return { total: matched.length, items: matched.slice(0, options.limit).map((entry) => entry.item) };
}

function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    previous = row;
  }
  return previous[b.length];
}

/**
 * "Did you mean" candidates for a mistyped id or key: names whose last dotted segment is within two
 * edits of the query's, else names containing all but one of the query's dotted parts.
 */
export function suggestSimilar(candidates: readonly string[], query: string, limit = 5): string[] {
  const lowered = query.trim().toLowerCase();
  const parts = lowered.split(/[\s.]+/).filter((part) => part !== '');
  const last = parts[parts.length - 1] ?? lowered;
  const scored: { name: string; dist: number; matched: number; index: number }[] = [];
  candidates.forEach((name, index) => {
    const text = haystack(name);
    const matched = parts.filter((part) => text.includes(part)).length;
    const dist = distance(last, (name.toLowerCase().split('.').pop() ?? name).toLowerCase());
    scored.push({ name, dist, matched, index });
  });
  const near = scored.filter((entry) => entry.dist <= 2 && entry.matched >= Math.min(parts.length - 1, 1));
  const pool = near.length > 0 ? near : scored.filter((entry) => parts.length > 0 && entry.matched >= Math.max(parts.length - 1, 1));
  pool.sort((a, b) => a.dist - b.dist || b.matched - a.matched || a.index - b.index);
  return pool.slice(0, limit).map((entry) => entry.name);
}
