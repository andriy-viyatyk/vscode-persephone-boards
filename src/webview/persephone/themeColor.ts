// Normalises the colour strings a browser computes into the two shapes Persephone's `theme.vars` holds: `#rrggbb`
// or `rgba(r, g, b, a)`. A pure parser instead of a 2D canvas round trip: measured in the test instance, a canvas keeps a
// `color(srgb ...)` string (what `getComputedStyle` returns for every `color-mix()`), so it cannot normalise it.
// Handles `rgb()`/`rgba()` (comma or space syntax), `color(srgb ...)`, hex and `transparent`. DOM-free.

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** `12`, `12.5` or `50%` of `scale`. */
function component(token: string, scale: number): number | undefined {
  const text = token.trim();
  if (text === '') {
    return undefined;
  }
  const percent = text.endsWith('%');
  const number = Number(percent ? text.slice(0, -1) : text);
  if (!Number.isFinite(number)) {
    return undefined;
  }
  return percent ? (number / 100) * scale : number;
}

function alphaOf(token: string | undefined): number | undefined {
  if (token === undefined) {
    return 1;
  }
  const value = component(token, 1);
  return value === undefined ? undefined : clamp(value, 0, 1);
}

/** The arguments of `name(...)`: channel tokens and the optional alpha (after `,` or `/`). */
function splitArguments(inner: string): { channels: string[]; alpha: string | undefined } | undefined {
  const slash = inner.split('/');
  if (slash.length > 2) {
    return undefined;
  }
  const head = slash[0].trim();
  const channels = (head.includes(',') ? head.split(',') : head.split(/\s+/)).map((token) => token.trim()).filter((token) => token !== '');
  let alpha: string | undefined = slash[1]?.trim();
  if (alpha === undefined && channels.length === 4) {
    alpha = channels.pop();
  }
  return channels.length === 3 ? { channels, alpha } : undefined;
}

function parseRgbFunction(inner: string, scale: number, channelMax: number): Rgba | undefined {
  const parts = splitArguments(inner);
  if (!parts) {
    return undefined;
  }
  const values = parts.channels.map((token) => component(token, scale));
  const a = alphaOf(parts.alpha);
  if (values.some((value) => value === undefined) || a === undefined) {
    return undefined;
  }
  const [r, g, b] = values.map((value) => Math.round(clamp(((value as number) / scale) * channelMax, 0, 255)));
  return { r, g, b, a };
}

function parseHex(text: string): Rgba | undefined {
  const match = /^#([0-9a-f]{3,8})$/i.exec(text);
  if (!match || ![3, 4, 6, 8].includes(match[1].length)) {
    return undefined;
  }
  let hex = match[1];
  if (hex.length <= 4) {
    hex = [...hex].map((digit) => digit + digit).join('');
  }
  const byte = (index: number): number => parseInt(hex.slice(index, index + 2), 16);
  return { r: byte(0), g: byte(2), b: byte(4), a: hex.length === 8 ? byte(6) / 255 : 1 };
}

function parse(value: string): Rgba | undefined {
  const text = value.trim().toLowerCase();
  if (text === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  if (text.startsWith('#')) {
    return parseHex(text);
  }
  const match = /^([a-z-]+)\((.*)\)$/.exec(text);
  if (!match) {
    return undefined;
  }
  if (match[1] === 'rgb' || match[1] === 'rgba') {
    return parseRgbFunction(match[2], 255, 255);
  }
  if (match[1] === 'color') {
    const inner = match[2].trim();
    if (!/^srgb\s/.test(inner)) {
      return undefined;
    }
    // `color(srgb r g b / a)`: channels are 0-1 floats (or percentages).
    return parseRgbFunction(inner.slice('srgb'.length), 1, 255);
  }
  return undefined;
}

const hex2 = (value: number): string => value.toString(16).padStart(2, '0');

/** `#rrggbb` for an opaque colour, `rgba(r, g, b, a)` otherwise; `undefined` for anything this parser does not know. */
export function normalizeCssColor(value: string): string | undefined {
  const color = parse(value);
  if (!color) {
    return undefined;
  }
  const alpha = Math.round(color.a * 1000) / 1000;
  if (alpha >= 1) {
    return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  }
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}
