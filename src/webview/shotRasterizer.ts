// The lazily loaded rasterizer bundle (`dist/webview/shot-rasterizer.js`): `modern-screenshot` behind a two-method API.
// Nothing else: the page's main bundle owns the planning, the form state and the answer. The loader named a one-shot
// receiver function in this script's URL hash; it is called once with the API and then removed.
import { domToCanvas } from 'modern-screenshot';
import type { EncodedImage, RasterApi, RasterRequest, RenderedImage } from './shotRasterApi';

const CHUNK = 0x8000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

async function render(request: RasterRequest): Promise<RenderedImage> {
  const canvas = await domToCanvas(request.root as Element, {
    width: request.width,
    height: request.height,
    scale: request.scale,
    ...(request.backgroundColor !== undefined ? { backgroundColor: request.backgroundColor } : {}),
    timeout: request.timeoutMs,
    features: { restoreScrollPosition: true },
    filter: (node) => request.filter(node),
    onCloneEachNode: (clone) => request.onCloneEachNode(clone),
  });
  return {
    width: canvas.width,
    height: canvas.height,
    encode: async (format, quality): Promise<EncodedImage> => {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', quality === undefined ? undefined : quality / 100);
      });
      if (!blob) {
        throw new Error('The canvas could not be encoded.');
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { byteLength: bytes.length, base64: toBase64(bytes) };
    },
  };
}

const api: RasterApi = { render };
const source = (document.currentScript as HTMLScriptElement | null)?.src;
const name = source ? new URL(source).hash.slice(1) : '';
const receiver = name ? (window as unknown as Record<string, unknown>)[name] : undefined;
if (typeof receiver === 'function') {
  receiver(api);
}
