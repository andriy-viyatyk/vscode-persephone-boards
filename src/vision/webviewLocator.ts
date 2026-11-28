// One job: find where a board page's webview is in the workbench window. The page marker (its `board-load` token)
// is matched against every webview target's document; the webview's uuid then names the `iframe.webview` element
// in the workbench DOM, whose rect (and computed visibility) is the answer. Hidden webviews keep a rect that equals
// their visible sibling's, so visibility is part of the lookup. No `vscode` import; CDP is injected.
import type { CdpLike, Rect, SessionLike, Viewport } from './screenCdp';

export const MAX_WEBVIEW_TARGETS = 50;
export const TARGET_TIMEOUT_MS = 2000;

const UUID = /^[0-9a-f-]{36}$/;

export type FrameLookup =
  | { status: 'ok'; rect: Rect; viewport: Viewport; dpr: number; partlyOffscreen: boolean }
  | { status: 'hidden'; viewport: Viewport; dpr: number }
  | { status: 'not-found'; reason: 'no-webview-target' | 'no-element' };

const MARKER_EXPRESSION =
  "(()=>{try{return document.getElementById('active-frame').contentDocument.querySelector('meta[name=\"board-load\"]').content}catch(e){return null}})()";

function elementExpression(uuid: string): string {
  return `(()=>{const id=${JSON.stringify(uuid)};const frame=[...document.querySelectorAll('iframe.webview')].find((el)=>el.name===id);const viewport={width:window.innerWidth,height:window.innerHeight};const dpr=window.devicePixelRatio;if(!frame){return{found:false,viewport,dpr}}const r=frame.getBoundingClientRect();return{found:true,visibility:getComputedStyle(frame).visibility,rect:{x:r.x,y:r.y,width:r.width,height:r.height},viewport,dpr}})()`;
}

interface TargetInfo {
  targetId?: unknown;
  type?: unknown;
  url?: unknown;
}

/** The webview uuid from a `vscode-webview://<authority>/index.html?id=<uuid>` target url, or `undefined`. */
export function webviewUuid(url: string): string | undefined {
  if (!url.startsWith('vscode-webview://')) {
    return undefined;
  }
  try {
    const id = new URL(url).searchParams.get('id');
    return id !== null && UUID.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

async function readMarker(browser: CdpLike, targetId: string): Promise<string | null> {
  let session: SessionLike | undefined;
  try {
    session = await browser.attach(targetId);
    const answer = (await session.send('Runtime.evaluate', { expression: MARKER_EXPRESSION, returnByValue: true }, { timeoutMs: TARGET_TIMEOUT_MS })) as
      | { result?: { value?: unknown } }
      | undefined;
    const value = answer?.result?.value;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  } finally {
    await session?.detach().catch(() => undefined);
  }
}

function intersect(rect: Rect, viewport: Viewport): Rect | undefined {
  const left = Math.max(rect.x, 0);
  const top = Math.max(rect.y, 0);
  const right = Math.min(rect.x + rect.width, viewport.width);
  const bottom = Math.min(rect.y + rect.height, viewport.height);
  return right - left >= 1 && bottom - top >= 1 ? { x: left, y: top, width: right - left, height: bottom - top } : undefined;
}

/** Whole CSS pixels covering the rect's visible part (a fractional iframe rect would give an off-by-one picture). */
function round(rect: Rect): Rect {
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) };
}

/** `browser` is the browser-level connection; `workbench` a session on the workbench page. */
export async function locatePageFrame(browser: CdpLike, workbench: SessionLike, marker: string): Promise<FrameLookup> {
  const listed = (await browser.send('Target.getTargets')) as { targetInfos?: TargetInfo[] } | undefined;
  const candidates = (listed?.targetInfos ?? [])
    .filter((info) => info.type === 'iframe' && typeof info.url === 'string' && typeof info.targetId === 'string' && webviewUuid(info.url) !== undefined)
    .slice(0, MAX_WEBVIEW_TARGETS)
    .map((info) => ({ targetId: info.targetId as string, uuid: webviewUuid(info.url as string) as string }));
  const markers = await Promise.all(candidates.map((candidate) => readMarker(browser, candidate.targetId)));
  const index = markers.findIndex((found) => found === marker);
  if (index < 0) {
    return { status: 'not-found', reason: 'no-webview-target' };
  }
  const answer = (await workbench.send('Runtime.evaluate', { expression: elementExpression(candidates[index].uuid), returnByValue: true })) as
    | { result?: { value?: Record<string, unknown> } }
    | undefined;
  const value = answer?.result?.value as
    | { found?: boolean; visibility?: string; rect?: Rect; viewport?: Viewport; dpr?: number }
    | undefined;
  if (!value?.viewport || typeof value.dpr !== 'number') {
    return { status: 'not-found', reason: 'no-element' };
  }
  if (!value.found || !value.rect) {
    return { status: 'not-found', reason: 'no-element' };
  }
  const { viewport, dpr } = value;
  const visible = intersect(value.rect, viewport);
  if (value.visibility !== 'visible' || !visible) {
    return { status: 'hidden', viewport, dpr };
  }
  const cut = visible.width < value.rect.width - 0.5 || visible.height < value.rect.height - 0.5;
  return { status: 'ok', rect: round(visible), viewport, dpr, partlyOffscreen: cut };
}
