// One job: turn a toolbar / status-bar icon descriptor (`{ name }`, `{ svg }`, `{ file }`) into a DOM element. The `{ svg }` rules are a
// PORT of Persephone's `renderer/editors/board/board-toolbar-icon.ts:9-102` (`sanitizeSvg`: 64 KiB cap, `svg` root with a `viewBox`,
// element and attribute allow-lists, no `on*` / `style` / non-fragment links, concrete colours become `currentColor` unless
// `preserveColors`), with Persephone's error texts. `{ name }` reads the ported 121-icon set (3 core icons inline, the rest lazily from `chrome-icons.json`); `{ file }` is read page-side against
// `<base href>` (`iconFilePath.ts`): an `.svg` is fetched, size-capped, cached and sanitised, any other type becomes an `<img>`.
// DOM-bound (excluded from the DOM-free tsconfig); proved by the integration test.
import { CORE_ICONS, type IconEntry } from './coreIcons';
import { confinedIconUrl } from './iconFilePath';
import type { BoardToolbarIcon } from './uiCatalog';

const MAX_SVG_SOURCE_LENGTH = 64 * 1024;
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const SVG_ELEMENTS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect']);
const SVG_ATTRIBUTES = new Set([
  'viewBox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'fill-rule', 'clip-rule',
  'fill-opacity', 'stroke-opacity', 'opacity', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x',
  'y', 'x1', 'x2', 'y1', 'y2', 'points', 'width', 'height', 'transform', 'xmlns',
  'href', 'xlink:href',
]);
const ICON_SIZE = 16;

// Captured when the bootstrap runs, before any board script can replace them.
const nativeFetch: typeof fetch = window.fetch.bind(window);
const bootstrapUrl: string | undefined = (document.currentScript as HTMLScriptElement | null)?.src || undefined;
const fileCache = new Map<string, Promise<string>>();

// The 118 icons beyond `CORE_ICONS` live in `chrome-icons.json` next to the bootstrap script (built from `iconSet.ts` by esbuild.js), fetched
// once per page the first time a `{ name }` icon outside the core set must be resolved.
let loadedIcons: Readonly<Record<string, IconEntry>> | undefined;
let iconSetLoad: Promise<Readonly<Record<string, IconEntry>> | undefined> | undefined;

function loadIconSet(): Promise<Readonly<Record<string, IconEntry>> | undefined> {
  if (!iconSetLoad) {
    iconSetLoad = (async () => {
      try {
        if (!bootstrapUrl) {
          throw new Error('no bootstrap script url');
        }
        const response = await nativeFetch(new URL('chrome-icons.json', bootstrapUrl).href);
        if (!response.ok) {
          throw new Error(`status ${response.status}`);
        }
        loadedIcons = (await response.json()) as Record<string, IconEntry>;
        return loadedIcons;
      } catch (error) {
        console.warn(`Toolbar icon set could not be loaded (${error instanceof Error ? error.message : String(error)}); named icons show a placeholder.`);
        return undefined;
      }
    })();
  }
  return iconSetLoad;
}

function lookupIcon(name: string): IconEntry | undefined {
  const has = (set: Readonly<Record<string, IconEntry>> | undefined): boolean => !!set && Object.prototype.hasOwnProperty.call(set, name);
  if (has(CORE_ICONS)) {
    return CORE_ICONS[name];
  }
  return has(loadedIcons) ? loadedIcons?.[name] : undefined;
}

function buildIcon(entry: IconEntry): SVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttribute('viewBox', entry[0]);
  svg.setAttribute('width', String(ICON_SIZE));
  svg.setAttribute('height', String(ICON_SIZE));
  const group = document.createElementNS(SVG_NAMESPACE, 'g');
  group.innerHTML = entry[1];
  svg.append(group);
  return svg;
}

/** A core or already loaded registry icon as an `<svg>`; throws Persephone's text for an unknown name. */
export function createNamedIcon(name: string): SVGElement {
  const entry = lookupIcon(name);
  if (!entry) {
    throw new Error(`Unknown toolbar icon "${name}".`);
  }
  return buildIcon(entry);
}

/** The fallback of an icon button whose icon is unknown (Persephone `createToolbarIconFallback`). */
export function createFallbackIcon(): SVGElement {
  return createNamedIcon('circle');
}

function isConcreteColor(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'none' || normalized === 'transparent' || normalized === 'currentcolor' || normalized === 'inherit') {
    return false;
  }
  if (normalized.includes('(')) {
    const colorFunctions = ['rgb(', 'rgba(', 'hsl(', 'hsla('];
    if (!colorFunctions.some((prefix) => normalized.startsWith(prefix))) {
      return false;
    }
  }
  return typeof CSS !== 'undefined' && CSS.supports('color', normalized);
}

export function sanitizeSvg(source: string, preserveColors = false): SVGElement {
  if (source.length > MAX_SVG_SOURCE_LENGTH) {
    throw new Error('SVG icon is too large.');
  }
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) {
    throw new Error('SVG icon could not be parsed.');
  }
  const sourceRoot = parsed.documentElement;
  if (!sourceRoot || sourceRoot.localName.toLowerCase() !== 'svg') {
    throw new Error('SVG icon must have an svg root.');
  }
  const viewBox = sourceRoot.getAttribute('viewBox')?.trim();
  if (!viewBox) {
    throw new Error('SVG icon must declare a viewBox.');
  }

  const rebuild = (sourceElement: Element, parent: Element): void => {
    const localName = sourceElement.localName;
    if (!SVG_ELEMENTS.has(localName)) {
      throw new Error(`Unsupported SVG element "${localName}".`);
    }
    const target = document.createElementNS(SVG_NAMESPACE, localName);
    for (const attribute of Array.from(sourceElement.attributes)) {
      const name = attribute.name;
      const lowerName = name.toLowerCase();
      if (lowerName.startsWith('on') || lowerName === 'style') {
        throw new Error(`SVG icon attribute "${name}" is not supported.`);
      }
      if (!SVG_ATTRIBUTES.has(name) && !SVG_ATTRIBUTES.has(lowerName)) {
        throw new Error(`SVG icon attribute "${name}" is not supported.`);
      }
      if (lowerName === 'href' || lowerName === 'xlink:href') {
        if (!attribute.value.startsWith('#')) {
          throw new Error('SVG icon link must be a fragment.');
        }
      }
      target.setAttribute(name, attribute.value);
    }
    if (!preserveColors) {
      for (const paint of ['fill', 'stroke']) {
        const value = sourceElement.getAttribute(paint);
        if (value !== null && isConcreteColor(value)) {
          target.setAttribute(paint, 'currentColor');
        }
      }
      if (localName === 'svg' && !sourceElement.hasAttribute('fill')) {
        target.setAttribute('fill', 'currentColor');
      }
    }
    if (localName === 'svg') {
      target.setAttribute('viewBox', viewBox);
    }
    parent.append(target);
    for (const child of Array.from(sourceElement.children)) {
      rebuild(child, target);
    }
  };

  const host = document.createElement('div');
  rebuild(sourceRoot, host);
  const result = host.firstElementChild;
  if (!(result instanceof SVGElement)) {
    throw new Error('SVG icon could not be rebuilt.');
  }
  result.setAttribute('viewBox', viewBox);
  return result;
}

function readFileCached(url: string): Promise<string> {
  const cached = fileCache.get(url);
  if (cached) {
    return cached;
  }
  const read = nativeFetch(url).then(async (response) => {
    if (!response.ok) {
      throw new Error(`SVG icon file could not be read (${response.status}).`);
    }
    const source = await response.text();
    if (source.length > MAX_SVG_SOURCE_LENGTH) {
      throw new Error('SVG icon is too large.');
    }
    return source;
  });
  fileCache.set(url, read);
  // A failed read is not cached: the next render retries (Persephone drops failed pending reads too).
  read.catch(() => fileCache.delete(url));
  return read;
}

function createImage(src: string): HTMLImageElement {
  const image = document.createElement('img');
  image.src = src;
  image.alt = '';
  image.draggable = false;
  return image;
}

/** Resolves a descriptor icon; rejects with Persephone's error texts (the caller turns them into the "Ignored ... icon" warning). */
export async function resolveBoardIcon(icon: BoardToolbarIcon): Promise<Element> {
  if ('name' in icon) {
    if (!lookupIcon(icon.name)) {
      const set = await loadIconSet();
      if (!set) {
        return createFallbackIcon();
      }
    }
    return createNamedIcon(icon.name);
  }
  if ('svg' in icon) {
    if (icon.svg.length > MAX_SVG_SOURCE_LENGTH) {
      throw new Error('SVG icon is too large.');
    }
    return sanitizeSvg(icon.svg, icon.preserveColors === true);
  }
  const url = confinedIconUrl(document.baseURI, icon.file);
  if (!new URL(url).pathname.toLowerCase().endsWith('.svg')) {
    return createImage(url);
  }
  return sanitizeSvg(await readFileCached(url), icon.preserveColors === true);
}
