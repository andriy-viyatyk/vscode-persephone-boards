// Provenance: the three registry icons the chrome itself always needs (`circle` = the fallback, `close` = the input's clear button,
// `more-horiz` = the "..." button), split out of `iconSet.ts` so they stay inline in the always-loaded bootstrap while the other 118
// icons are loaded lazily from `chrome-icons.json` (built from `iconSet.ts`, which spreads these back in: one source of truth).
// DOM-free data.

/** `[viewBox, body]`; the body is the markup inside the root `<svg>` (wrapped in one `<g>`). */
export type IconEntry = readonly [viewBox: string, body: string];

export const CORE_ICONS: Readonly<Record<string, IconEntry>> = {
  "close": ["0 0 24 24", "<g id=\"Page-1\" stroke=\"none\" stroke-width=\"1\" fill=\"none\" fill-rule=\"evenodd\"><g id=\"Close\"><line x1=\"16.9999\" y1=\"7\" x2=\"7.00001\" y2=\"16.9999\" id=\"Path\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" /><line x1=\"7.00006\" y1=\"7\" x2=\"17\" y2=\"16.9999\" id=\"Path\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" /></g></g>"],
  "circle": ["0 0 24 24", "<circle cx=\"12\" cy=\"12\" r=\"5\" fill=\"currentColor\" />"],
  "more-horiz": ["0 0 24 24", "<circle cx=\"6\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" /><circle cx=\"12\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" /><circle cx=\"18\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" />"],
};
