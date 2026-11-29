// One job: the CSS text of the board chrome. `CHROME_CSS` goes into the shadow root (so a board's `button { }` or `* { }` cannot
// reach it); `layoutRule` is the one rule added to the board's document while a bar is up (it reserves the bars' space).
// Metrics are Persephone's (toolbar and footer: padding xs / sm, gap sm, 24px controls, 16px icons); every colour is a `--p-*`
// variable (the theme contract defines them at parse time), never a literal. DOM-free.

/** The bars' height in px, fixed constants: showing a bar never needs a layout read, and the number is the same in every theme. */
export const TOOLBAR_HEIGHT = 30;
export const FOOTER_HEIGHT = 30;

/** The same stack `templates/_shared/board-base.css` gives a board body (a test pins the two). */
export const CHROME_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

export const CHROME_HOST_TAG = 'persephone-board-chrome';
export const LAYOUT_STYLE_ATTRIBUTE = 'data-persephone-chrome';

/** Above board content, below the browser top layer (so `<dialog>.showModal()` still covers the bars). */
export const CHROME_Z_INDEX = 2147483000;

/** Inline style of the host element: `all: initial` so no board rule styles the host; a zero-size fixed anchor for the fixed bars. */
export const CHROME_HOST_STYLE = `all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: ${CHROME_Z_INDEX}; pointer-events: none;`;

/**
 * Reserves the bars' space on the board's `<html>` (Investigation 1, technique T1): the board's `100%` / flex / grid /
 * `position: relative` layouts then resolve against "the window minus the bars". Only the visible bar's side is present.
 */
export function layoutRule(toolbarVisible: boolean, footerVisible: boolean): string {
  const declarations = ['box-sizing: border-box;'];
  if (toolbarVisible) {
    declarations.push(`padding-top: ${TOOLBAR_HEIGHT}px;`, `scroll-padding-top: ${TOOLBAR_HEIGHT}px;`);
  }
  if (footerVisible) {
    declarations.push(`padding-bottom: ${FOOTER_HEIGHT}px;`, `scroll-padding-bottom: ${FOOTER_HEIGHT}px;`);
  }
  return `:root { ${declarations.join(' ')} }`;
}

export const CHROME_CSS = `
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
.bar {
  position: fixed; left: 0; right: 0; height: ${TOOLBAR_HEIGHT}px;
  display: flex; align-items: center; gap: var(--p-gap-sm, 4px);
  padding: var(--p-space-xs, 2px) var(--p-space-sm, 4px);
  background: var(--p-bg-dark); color: var(--p-text);
  font-family: ${CHROME_FONT_FAMILY}; font-size: var(--p-font-sm, 12px); line-height: 1.5;
  pointer-events: auto; user-select: none;
}
.toolbar { top: 0; border-bottom: 1px solid var(--p-border); }
.footer { bottom: 0; height: ${FOOTER_HEIGHT}px; border-top: 1px solid var(--p-border); }

svg, img { width: var(--p-size-icon-md, 16px); height: var(--p-size-icon-md, 16px); flex: 0 0 auto; object-fit: contain; }

button, select, input { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; }
button:disabled, select:disabled, input:disabled { opacity: 0.5; cursor: default; }
:focus-visible { outline: 1px solid var(--p-accent); outline-offset: -1px; }

.group { display: flex; align-items: center; gap: var(--p-gap-sm, 4px); flex: 0 0 auto; min-width: 0; }
.start-controls { flex: 0 0 auto; }
.text-slot {
  flex: 1 1 0; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  color: var(--p-text-muted);
}
.breadcrumbs { flex: 1 1 0; min-width: 0; }
/* Narrow views: the controls scroll sideways and never wrap, so the reserved height always holds. */
.controls {
  flex: 0 1 auto; padding: 1px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
}
.controls::-webkit-scrollbar { display: none; }
.controls > * { flex: 0 0 auto; }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--p-gap-sm, 4px);
  height: var(--p-size-control-sm, 24px); min-width: var(--p-size-control-sm, 24px); padding: 0 var(--p-space-sm, 4px);
  border: 0; border-radius: var(--p-radius-sm, 3px); background: transparent; color: var(--p-text-muted);
  white-space: nowrap;
}
.btn.text { padding: 0 var(--p-space-md, 8px); color: var(--p-text); }
.btn:hover:not(:disabled) { background: var(--p-hover); color: var(--p-text); }
.btn[aria-expanded="true"] { background: var(--p-hover); color: var(--p-text); }

.toggle { display: inline-flex; align-items: center; gap: var(--p-gap-sm, 4px); }
.switch {
  position: relative; flex: 0 0 auto; width: 26px; height: 14px; padding: 0;
  border: 1px solid var(--p-border); border-radius: 7px; background: var(--p-panel);
}
.switch::after {
  content: ""; position: absolute; top: 1px; left: 1px; width: 10px; height: 10px; border-radius: 50%;
  background: var(--p-text-muted); transition: left 0.12s;
}
.switch[aria-checked="true"] { background: var(--p-accent); border-color: var(--p-accent); }
.switch[aria-checked="true"]::after { left: 13px; background: var(--p-accent-text); }

select, .field {
  height: var(--p-size-control-sm, 24px); max-width: 220px; padding: 0 var(--p-space-sm, 4px);
  border: 1px solid var(--p-border); border-radius: var(--p-radius-sm, 3px);
  background: var(--p-panel); color: var(--p-text);
}
.input-wrap { position: relative; display: inline-flex; align-items: center; }
.field { width: 160px; user-select: text; }
.field.has-clear { padding-right: 22px; }
.clear { position: absolute; right: 2px; top: 50%; transform: translateY(-50%); width: 18px; height: 18px; min-width: 18px; padding: 0; }
.clear svg { width: var(--p-size-icon-sm, 12px); height: var(--p-size-icon-sm, 12px); }

.segmented {
  display: inline-flex; align-items: center; height: var(--p-size-control-sm, 24px);
  border: 1px solid var(--p-border); border-radius: var(--p-radius-sm, 3px); overflow: hidden;
}
.segmented button {
  display: inline-flex; align-items: center; gap: var(--p-gap-sm, 4px); height: 100%; padding: 0 var(--p-space-md, 8px);
  border: 0; border-left: 1px solid var(--p-border); border-radius: 0; background: transparent; color: var(--p-text);
}
.segmented button:first-child { border-left: 0; }
.segmented button:hover:not(:disabled) { background: var(--p-hover); }
.segmented button[aria-pressed="true"] { background: var(--p-accent); color: var(--p-accent-text); }
.segmented[aria-disabled="true"] { opacity: 0.5; }

.breadcrumb { display: flex; align-items: center; min-width: 0; color: var(--p-text-muted); white-space: nowrap; }
.breadcrumb [data-part="separator"] { margin: 0 var(--p-space-sm, 4px); }
.breadcrumb [data-part="root"], .breadcrumb [data-part="segment"] { cursor: pointer; }
.breadcrumb [data-part="root"]:hover, .breadcrumb [data-part="segment"]:hover { color: var(--p-text); }
.breadcrumb [data-current] { color: var(--p-link); cursor: default; }
.breadcrumb[data-clip-start] { overflow: hidden; justify-content: flex-end; }
.breadcrumb[data-clip-start] > span { flex-shrink: 0; }
.breadcrumb[aria-disabled="true"] { opacity: 0.5; }
.breadcrumb[aria-disabled="true"] [data-part] { cursor: default; }

.menu {
  position: fixed; min-width: 140px; max-width: 320px; max-height: 60vh; overflow-y: auto; padding: var(--p-space-xs, 2px);
  background: var(--p-panel); color: var(--p-text); border: 1px solid var(--p-border); border-radius: var(--p-radius-md, 4px);
  box-shadow: 0 2px 8px var(--p-shadow);
}
.menu-item {
  display: block; width: 100%; padding: var(--p-space-sm, 4px) var(--p-space-md, 8px); border: 0; border-radius: var(--p-radius-sm, 3px);
  background: transparent; color: inherit; text-align: left; white-space: nowrap;
}
.menu-item:hover:not(:disabled), .menu-item:focus-visible { background: var(--p-selection-bg); color: var(--p-selection-text); outline: none; }

.status-start { display: inline-flex; align-items: center; gap: var(--p-gap-sm, 4px); flex: 1 1 auto; min-width: 0; overflow: hidden; }
.status-end { display: inline-flex; align-items: center; gap: var(--p-gap-sm, 4px); flex: 0 0 auto; }
.status-text { flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--p-text); }
.status-item { flex: 0 0 auto; }
.status-start .status-item[data-type="text"] { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.status-item[data-type="text"][data-variant="chip"] {
  padding: 0 7px; line-height: 16px; border: 1px solid var(--p-border); border-radius: var(--p-radius-sm, 3px); background: var(--p-panel);
}
.status-start .status-item[data-type="text"][data-variant="chip"] { flex: 0 1 auto; }
.status-item[data-tone="normal"] { color: var(--p-text); }
.status-item[data-tone="muted"] { color: var(--p-text-muted); }
.status-item[data-tone="error"] { color: var(--p-error); }
.status-item[data-tone="accent"] { color: var(--p-link); }
`;
