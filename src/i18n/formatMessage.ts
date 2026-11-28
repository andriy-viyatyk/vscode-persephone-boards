// Board message tables and the message formatter, ported from Persephone (`shared/i18n/format-message.ts:3-18`,
// `ipc/board-bridge/boot.ts:24-25`). Pure and DOM-free: the host validates packs with the types, the page formats with
// `formatMessage`.

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
export const PLURAL_CATEGORIES: readonly PluralCategory[] = ['zero', 'one', 'two', 'few', 'many', 'other'];

export type BoardI18nMessage = string | Partial<Record<PluralCategory, string>>;
export type BoardI18nTable = Record<string, BoardI18nMessage>;
/** Current locale, base locale (text before the first `-`), default pack: looked up in this order. */
export type BoardI18nTables = [BoardI18nTable, BoardI18nTable, BoardI18nTable];

/** A string, or a plural object resolved on a numeric `params.count`; then `{name}` placeholders are replaced. */
export function formatMessage(
  message: BoardI18nMessage | undefined,
  params: Record<string, unknown> | undefined,
  selectCategory: (count: number) => Intl.LDMLPluralRule,
): string | undefined {
  let selected = message;
  if (selected && typeof selected === 'object') {
    const count = params?.count;
    const category = typeof count === 'number' ? selectCategory(count) : 'other';
    selected = selected[category] ?? selected.other;
  }
  if (typeof selected !== 'string') {
    return undefined;
  }
  return selected.replace(/\{([\w.-]+)\}/g, (match, name: string) => {
    const value = params?.[name];
    return value === undefined || value === null ? match : String(value);
  });
}
