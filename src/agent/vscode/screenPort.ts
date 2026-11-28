// One job: `ScreenPort` over the test-instance launcher (ports, state), a CDP client and the forwarded-call port
// (to read a board page's `frame` marker from the test instance). Wiring only; the work is in `src/vision`.
import { CdpClient } from '../../vision/cdpClient';
import { ScreenError } from '../../vision/screenCdp';
import { TEST_TOKEN_ENV, type TestInstanceLauncher } from '../../vision/testInstanceLauncher';
import { createWorkbenchScreen } from '../../vision/workbenchScreen';
import type { ScreenPort } from '../nodes/screenNode';
import type { TestInstancePort } from '../nodes/testInstanceNode';

const FRAME_TIMEOUT_MS = 10_000;
const RETRY_DELAY_MS = 500;

interface Frame {
  board?: string;
  visible: boolean;
  loaded: boolean;
  marker: string | null;
}

export interface VsCodeScreenPortDeps {
  launcher: TestInstanceLauncher;
  testInstance: TestInstancePort;
}

export function createVsCodeScreenPort(deps: VsCodeScreenPortDeps): ScreenPort {
  const { launcher, testInstance } = deps;
  const screen = createWorkbenchScreen({
    connection: () => launcher.connection(),
    state: () => launcher.snapshot().state,
    launchId: () => {
      const snapshot = launcher.snapshot();
      return snapshot.pid !== undefined ? `${snapshot.pid}@${snapshot.startedAt ?? ''}` : undefined;
    },
    connect: (url) => CdpClient.connect(url),
    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });

  /** Reads `boards.pages["pN"].frame` in the test instance (a free read). */
  async function readFrame(id: string): Promise<Frame> {
    const outcome = await testInstance.forwardInvoke({ path: `boards.pages["${id}"].frame`, expect: 'read', timeoutMs: FRAME_TIMEOUT_MS });
    const first = outcome.blocks[0] ?? '';
    if (outcome.isError) {
      throw new ScreenError('page-not-found', `Page ${id} is not available in the test instance: ${first.slice(0, 300)} Read testInstance.call("boards.pages") for the live pages.`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(first);
    } catch {
      throw new ScreenError('page-not-found', `The test instance answered something unexpected for page ${id}.`);
    }
    const value = parsed as Partial<Frame> | null;
    return {
      ...(typeof value?.board === 'string' ? { board: value.board } : {}),
      visible: value?.visible === true,
      loaded: value?.loaded === true,
      marker: typeof value?.marker === 'string' ? value.marker : null,
    };
  }

  return {
    async screenshot(request) {
      const { page, ...rest } = request;
      if (page === undefined) {
        return screen.screenshot(rest);
      }
      let frame = await readFrame(page);
      const attempt = async (): Promise<Awaited<ReturnType<typeof screen.screenshot>>> => {
        if (frame.marker === null) {
          throw new ScreenError('page-not-found', `Page ${page} has not loaded yet (no document marker). Read testInstance.call("boards.pages") until it says loaded, then try again.`);
        }
        return screen.screenshot({ ...rest, page: { id: page, marker: frame.marker } });
      };
      let outcome;
      try {
        outcome = await attempt();
      } catch (error) {
        // A reload between reading the marker and the lookup: read it once more, and retry only when it changed.
        if (!(error instanceof ScreenError) || error.code !== 'page-not-found' || frame.marker === null) {
          throw error;
        }
        const previous = frame.marker;
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        frame = await readFrame(page);
        if (frame.marker === previous) {
          throw error;
        }
        outcome = await attempt();
      }
      return { ...outcome, page: { id: page, ...(frame.board !== undefined ? { board: frame.board } : {}) } };
    },
    outline: (request) => screen.outline(request),
    click: (request) =>
      screen.click({ ...(request.ref !== undefined ? { ref: request.ref } : {}), ...(request.x !== undefined ? { x: request.x } : {}), ...(request.y !== undefined ? { y: request.y } : {}), options: request.options }),
    type: (request) => screen.type(request),
    press: (spec) => screen.press(spec),
    refInfo: (ref) => screen.refInfo(ref),
    nested: () => Boolean(process.env[TEST_TOKEN_ENV]),
  };
}
