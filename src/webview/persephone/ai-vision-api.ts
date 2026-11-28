// `persephone.aiVision` (contract 2.5): a port of Persephone's `board-shim/ai-vision-api.ts` for the main view only. A board
// exposes its model with `expose(root)` and declares UI controls with `createElements(declarations)`; the agent then drives
// the model through the host (`pages["pN"].app`). The transport is the `board-debug` channel (`AppChannel`), not the bridge:
// a registration is bound to one document and dropped when the page reloads. The library is injected (`deps.aiVision.lib`,
// the real `ai-vision/remote` and `ai-vision/dom` are imported in `installPersephone.ts` only) so this file stays DOM-free,
// typechecks under the CJS root config and runs in mocha. The secondary-view branch of the original is not ported
// (decision 3: `view` is always "main"); `window.__aiVision` is never published (`publish: false`).
import type {
  AiVisionElementDeclarationLike,
  AiVisionNodeShapeLike,
  AiVisionRemoteLike,
  AiVisionRequestLike,
  AiVisionResponseLike,
  AiVisionShapeLike,
  PersephoneFragment,
} from './types';

export const REQUEST_COMMAND = 'aiVision.request';
export const REPLACED_MESSAGE = 'The AiVision remote has been replaced.';
export const NOT_EXPOSED_MESSAGE = 'The board has not exposed an AiVision root.';

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return typeof error === 'string' && error ? error : fallback;
}

export const createAiVisionApi: PersephoneFragment = ({ aiVision, log }) => {
  const { lib, channel } = aiVision;
  let current: AiVisionRemoteLike | null = null;
  let generation = 0;
  let declared: readonly AiVisionElementDeclarationLike[] | undefined;

  function registerElements(declarations: readonly AiVisionElementDeclarationLike[]): void {
    const names = new Set<string>();
    for (const declaration of declarations) {
      if (names.has(declaration.name)) {
        throw new Error(`Duplicate AiVision element name ${JSON.stringify(declaration.name)}.`);
      }
      names.add(declaration.name);
    }
    if (declared) {
      throw new Error('Only one complete AiVision element declaration set may be registered per frame.');
    }
    declared = declarations.map((declaration) => ({ ...declaration }));
  }

  /** Adds each declaration's `view` to the matching shape element (the host rejects a non-main view). */
  function decorate(shape: AiVisionShapeLike): AiVisionShapeLike {
    const registry = declared;
    if (!registry) {
      return shape;
    }
    const viewByName = new Map(registry.map((declaration) => [declaration.name, declaration.view]));
    const decorateNode = (node: AiVisionNodeShapeLike): AiVisionNodeShapeLike => ({
      ...node,
      ...(node.elements
        ? {
            elements: node.elements.map((element) => {
              const view = viewByName.get(element.name);
              return view === undefined ? element : { ...element, view };
            }),
          }
        : {}),
      members: node.members.map((member) => ({
        ...member,
        ...(member.node ? { node: decorateNode(member.node) } : {}),
        ...(member.item ? { item: decorateNode(member.item) } : {}),
      })),
      ...(node.item ? { item: decorateNode(node.item) } : {}),
    });
    return { ...shape, root: decorateNode(shape.root) };
  }

  function createElements(declarations: readonly AiVisionElementDeclarationLike[]) {
    const result = lib.createElements(declarations, lib.highlightElement);
    registerElements(declarations);
    return result;
  }

  channel.handle(REQUEST_COMMAND, async (args): Promise<AiVisionResponseLike> => {
    const request = (args as { request?: unknown } | null)?.request;
    if (typeof request !== 'object' || request === null || typeof (request as { action?: unknown }).action !== 'string') {
      return { ok: false, error: 'The AiVision request is malformed.' };
    }
    const remote = current;
    const startedIn = generation;
    if (!remote) {
      return { ok: false, error: NOT_EXPOSED_MESSAGE };
    }
    try {
      const response = await remote.handle(request as AiVisionRequestLike);
      // The host already rejected the pending request at the re-register; this answer is only a courtesy (Persephone sends NO_REPLY here).
      return current !== remote || generation !== startedIn ? { ok: false, error: REPLACED_MESSAGE } : response;
    } catch (error: unknown) {
      return current !== remote || generation !== startedIn
        ? { ok: false, error: REPLACED_MESSAGE }
        : { ok: false, error: errorText(error, 'The AiVision request failed.') };
    }
  });

  function postRegistration(remote: AiVisionRemoteLike, reason: 'register' | 'refresh'): void {
    try {
      channel.emit('register', { schemaVersion: remote.schemaVersion, shape: decorate(remote.describe()), reason });
    } catch {
      // The host may have gone away while the board is being replaced.
    }
  }

  function expose(root: object): AiVisionRemoteLike {
    current?.dispose();
    const myGeneration = ++generation;
    const remote: AiVisionRemoteLike = lib.expose(root, {
      publish: false,
      onWarning: (message) => log.warn('[persephone.aiVision]', message),
      onHostSignal: (signal) => {
        if (signal.type !== 'notify' || current !== remote || generation !== myGeneration) {
          return;
        }
        try {
          channel.emit('notify', { text: signal.text });
        } catch {
          // see postRegistration
        }
      },
    });
    current = remote;
    postRegistration(remote, 'register');
    const live = (): boolean => current === remote && generation === myGeneration;
    return {
      schemaVersion: remote.schemaVersion,
      get version(): number {
        return remote.version;
      },
      describe: () => decorate(remote.describe()),
      handle: async (request): Promise<AiVisionResponseLike> => {
        const response = await remote.handle(request);
        return live() ? response : { ok: false, error: REPLACED_MESSAGE };
      },
      refresh: () => {
        if (!live()) {
          return;
        }
        remote.refresh();
        postRegistration(remote, 'refresh');
      },
      notify: (text: string): void => {
        if (live()) {
          remote.notify(text);
        }
      },
      dispose: () => {
        if (!live()) {
          return;
        }
        remote.dispose();
        current = null;
        generation++;
      },
    };
  }

  return { api: { aiVision: { schemaVersion: lib.AI_VISION_SCHEMA_VERSION, expose, createElements } } };
};
