// `persephone.locale` and `persephone.i18n.t/has` (contract 2.1), a port of Persephone's `board-shim/i18n-api.ts`.
// The three tables arrive in the boot block; lookups are synchronous. DOM-free.
import { formatMessage, type BoardI18nMessage } from '../../i18n/formatMessage';
import type { PersephoneFragment } from './types';

export const createI18nApi: PersephoneFragment = ({ boot }) => {
  const locale = Object.freeze({ code: boot.locale });
  const tables = boot.tables;
  let pluralRules: Intl.PluralRules;
  try {
    pluralRules = new Intl.PluralRules(locale.code);
  } catch {
    pluralRules = new Intl.PluralRules('en');
  }
  const owns = (table: object, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);
  function translate(key: string, params?: Record<string, unknown>): string {
    let message: BoardI18nMessage | undefined;
    for (const table of tables) {
      if (owns(table, key)) {
        message = table[key];
        if (message !== undefined) {
          break;
        }
      }
    }
    if (message === undefined) {
      return key;
    }
    return formatMessage(message, params, (count) => pluralRules.select(count)) ?? key;
  }
  const has = (key: string): boolean => tables.some((table) => owns(table, key));
  return { api: { locale, i18n: { t: translate, has } } };
};
