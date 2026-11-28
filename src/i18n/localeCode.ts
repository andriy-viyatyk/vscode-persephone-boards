// Locale codes the way Persephone normalises them (`shared/i18n/validate-pack.ts:31-35`): primary subtag lower-case,
// a 2-letter subtag after it upper-case, every other subtag lower-case, `_` read as `-`. Pure.

/** `pt-br` and `pt_BR` become `pt-BR`; `zh-hans-cn` becomes `zh-hans-CN`. */
export function normalizeLocaleCode(code: string): string {
  return code
    .trim()
    .replace(/_/g, '-')
    .split('-')
    .map((part, index) => (index === 0 ? part.toLowerCase() : part.length === 2 ? part.toUpperCase() : part.toLowerCase()))
    .join('-');
}

/** The base locale: the text before the first `-`. */
export function baseLocaleCode(code: string): string {
  return code.split('-')[0];
}
