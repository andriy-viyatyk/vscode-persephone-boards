// One job: the `screenshot` page command: plan the region, hand the DOM to the lazily loaded rasterizer, encode within the
// size caps and answer with base64. A pure read: no scrolling, no focus, no events.
import { PageCommandError } from '../debug/pageCommandProtocol';
import { SHOT_RENDER_TIMEOUT_MS, type ShotArgs, type ShotCaptured, type ShotPageAnswer } from '../debug/pageShotProtocol';
import type { PageEnv, PageNode } from './pageDom';
import { NativePromise, nativeThen } from './pageIntrinsics';
import { resolveTarget, type RefTable } from './pageTargets';
import { isHiddenPage } from './pageVisibility';
import { createFormStateTracker, type CloneTarget } from './shotFormState';
import type { ShotLoader } from './shotLoader';
import { encodeWithLadder, isTransparentColor, planShot } from './shotPlan';
import type { RenderedImage } from './shotRasterApi';

const HIDDEN_MESSAGE =
  'the page is in a hidden tab or view and has no layout, so a screenshot would be blank; open the board (boards["<name>"].open()) and retry';

/** The nearest painted background from `node` up to the root; the clone is drawn on it so the picture is not transparent. */
function nearestBackground(node: PageNode | null, env: PageEnv): string | undefined {
  for (let current = node; current && current.nodeType === 1; current = current.parentNode) {
    const color = env.backgroundColorOf(current);
    if (!isTransparentColor(color)) {
      return color;
    }
  }
  return undefined;
}

interface StyledClone extends CloneTarget {
  style?: { getPropertyValue(name: string): string; setProperty(name: string, value: string): void };
}

export interface ShotCommand {
  run(args: ShotArgs): Promise<ShotPageAnswer>;
}

export function createShotCommand(env: PageEnv, table: RefTable, loader: ShotLoader): ShotCommand {
  let busy = false;

  async function capture(args: ShotArgs): Promise<ShotPageAnswer> {
    if (isHiddenPage(env)) {
      throw new PageCommandError('not-visible', HIDDEN_MESSAGE);
    }
    const body = env.documentBody();
    const html = env.documentElement();
    if (!body || !html) {
      throw new PageCommandError('shot-failed', 'the page has no document to draw');
    }
    const layout = env.layout();
    let mode: ShotCaptured = args.fullPage === true ? 'fullPage' : 'viewport';
    let root: PageNode = html;
    let bounds;
    if (args.target !== undefined) {
      mode = 'element';
      const { node } = resolveTarget(args.target, table, env);
      bounds = env.getBounds(node);
      if (bounds.width < 1 || bounds.height < 1) {
        throw new PageCommandError('not-visible', `${args.target} has no size on the page (hidden or collapsed), so there is nothing to draw`);
      }
      root = node;
    }
    const plan = planShot({ mode, layout, bounds, maxEdge: args.maxEdge });
    const rasterizer = await loader.load();
    const tracker = createFormStateTracker(root);
    const notes: string[] = [];
    let iframes = 0;
    // Only the page's own iframes count: the rasterizer appends a sandbox iframe of its own to the document while it clones.
    const pageIframes = new Set(env.queryAll('iframe'));
    // The rasterizer's restoreScrollPosition moves every child of a scrolled element by its scroll offset, so a scrolled
    // document shifts all children of <html> up and left. The viewport keeps that for <body> and undoes it for the other
    // children (the fixed chrome host) and for fixed descendants of <body>; fullPage undoes it for every child of <html>.
    const scrolled = mode !== 'element' && (layout.scrollX !== 0 || layout.scrollY !== 0);
    const unshift = `${layout.scrollX}px ${layout.scrollY}px`;
    const background = nearestBackground(mode === 'element' ? root : body, env) ?? nearestBackground(html, env);

    const render = (scale: number): Promise<RenderedImage> => {
      iframes = 0;
      return rasterizer.render({
        root,
        width: plan.region.width,
        height: plan.region.height,
        scale,
        ...(background !== undefined ? { backgroundColor: background } : {}),
        timeoutMs: SHOT_RENDER_TIMEOUT_MS,
        filter: (node) => {
          const element = node as PageNode;
          if (element.nodeType !== 1) {
            return true;
          }
          if (element.tagName === 'IFRAME') {
            if (pageIframes.has(element)) {
              iframes++;
            }
            return false;
          }
          tracker.enter(element);
          return true;
        },
        onCloneEachNode: (clone) => {
          const target = clone as StyledClone;
          const original = tracker.leave(target);
          if (scrolled && target.style && original) {
            const childOfHtml = original.parentNode === html;
            if (mode === 'fullPage') {
              if (childOfHtml) {
                target.style.setProperty('translate', unshift);
              }
            } else if (childOfHtml ? original !== body : target.style.getPropertyValue('position') === 'fixed') {
              // The fixed chrome host stays put; a transformed body is the containing block of its fixed descendants, so undo the shift for them too.
              target.style.setProperty('translate', unshift);
            }
          }
        },
      });
    };

    let ladder;
    try {
      ladder = await encodeWithLadder(render, { format: args.format, quality: args.quality, scale: plan.outScale });
    } catch (error) {
      if (error instanceof PageCommandError) {
        throw error;
      }
      throw new PageCommandError('shot-failed', `the page could not draw itself: ${error instanceof Error ? error.message : String(error)}`);
    }
    notes.push(...ladder.notes);
    if (iframes > 0) {
      notes.push(`${iframes} iframe${iframes === 1 ? '' : 's'} not drawn (cross-origin webview frames cannot be read)`);
    }
    notes.push(...tracker.notes());
    return {
      data: ladder.encoded.base64,
      mimeType: ladder.format === 'png' ? 'image/png' : 'image/jpeg',
      width: ladder.image.width,
      height: ladder.image.height,
      scale: ladder.scale,
      cssSize: { width: plan.region.width, height: plan.region.height },
      devicePixelRatio: layout.devicePixelRatio,
      format: ladder.format,
      ...(ladder.quality !== undefined ? { quality: ladder.quality } : {}),
      captured: plan.captured,
      region: plan.region,
      ...(plan.truncated ? { truncated: true } : {}),
      notes,
    };
  }

  return {
    run: (args) => {
      if (busy) {
        return NativePromise.reject(new PageCommandError('busy', 'another screenshot of this page is still running; wait for it and retry'));
      }
      busy = true;
      const done = capture(args);
      const release = (): void => {
        busy = false;
      };
      nativeThen.call(done, release, release);
      return done;
    },
  };
}
