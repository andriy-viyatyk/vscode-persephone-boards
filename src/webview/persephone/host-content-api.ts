// `persephone.host.*` (contract 2.2), a port of Persephone's `board-shim/host-content-api.ts` over the document sync.
// Live only on a content-host board (the handshake says so); on any other board `getContent` / `getLanguage` reject with
// Persephone's text, `setContent` / `save` do nothing and `onContentChange` never fires. `streamUrl` is absent.
//
// The first content is fetched after the handshake and emitted like Persephone's first `host.content` message (a listener
// registered at load is called once, a later one is not). Later changes arrive as `persephone.host.contentChanged`;
// both carry the document `version`, and a payload older than the last applied one is ignored. Own `setContent` edits
// never come back (the host suppresses the echo). Text is the document's raw text (CRLF kept). DOM-free.
import { MAX_DOCUMENT_CHARS } from '../../bridge/documentText';
import { PERSEPHONE_CONTENT_EVENT, PERSEPHONE_METHODS } from '../../bridge/protocol';
import { toBoardError } from './errors';
import { Listeners, SettledValue } from './primitives';
import type { PersephoneFragment } from './types';

export const NOT_CONTENT_HOST_MESSAGE = 'persephone.host is available only for content-host boards';

export const createHostContentApi: PersephoneFragment = ({ client, whenHandshake, log }) => {
  let hostContent = '';
  let hostLanguage: string | undefined;
  let lastVersion = -1;
  let warnedTooLarge = false;
  const ready = new SettledValue<void>();
  const changeListeners = new Listeners<[string, string?]>('persephone.host.onContentChange callback error:', {
    log: (...args) => log.error(...args),
  });
  /** Rejects when the initial fetch failed; `getContent` / `getLanguage` race it against `ready`. */
  let failInitial: (error: Error) => void = () => undefined;
  const initialFailure = new Promise<never>((_resolve, reject) => {
    failInitial = reject;
  });
  initialFailure.catch(() => undefined);

  const apply = (payload: unknown): void => {
    const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    if (typeof data.version !== 'number' || data.version < lastVersion) {
      return;
    }
    if (data.tooLarge === true) {
      if (!warnedTooLarge) {
        warnedTooLarge = true;
        log.warn(`persephone.host: the document is longer than ${MAX_DOCUMENT_CHARS} characters; changes are not delivered.`);
      }
      return;
    }
    if (typeof data.content !== 'string' || typeof data.language !== 'string') {
      return;
    }
    lastVersion = data.version;
    hostContent = data.content;
    hostLanguage = data.language;
    ready.settle(undefined);
    changeListeners.emit(data.content, data.language);
  };

  // Subscribed at creation, so an event that races the initial fetch is not lost (the version guard orders them).
  client.onEvent(PERSEPHONE_CONTENT_EVENT, apply);
  void whenHandshake().then(
    async (info) => {
      if (!info.contentHost) {
        return;
      }
      try {
        apply(await client.request(PERSEPHONE_METHODS.hostContent, {}));
      } catch (failure: unknown) {
        failInitial(toBoardError(failure));
      }
    },
    () => undefined,
  );

  const requireContentHost = async (): Promise<void> => {
    if (!(await whenHandshake()).contentHost) {
      throw new Error(NOT_CONTENT_HOST_MESSAGE);
    }
    await Promise.race([ready.get(), initialFailure]);
  };

  return {
    api: {
      host: {
        async getContent(): Promise<string> {
          await requireContentHost();
          return hostContent;
        },
        async getLanguage(): Promise<string | undefined> {
          await requireContentHost();
          return hostLanguage;
        },
        setContent(content: string): void {
          if (typeof content === 'string' && content.length > MAX_DOCUMENT_CHARS) {
            // Cannot throw (Persephone's signature) and local state must not diverge from the document.
            log.error('[host.setContent]', `text is longer than ${MAX_DOCUMENT_CHARS} characters; not applied.`);
            return;
          }
          hostContent = content;
          ready.settle(undefined);
          try {
            client.fire(PERSEPHONE_METHODS.hostSetContent, { content: typeof content === 'string' ? content : '' });
          } catch {
            // fire-and-forget, as Persephone swallows a send failure
          }
        },
        onContentChange(callback: (content: string, language?: string) => void): () => void {
          return changeListeners.add(callback);
        },
        save(): void {
          try {
            client.fire(PERSEPHONE_METHODS.hostSave, {});
          } catch {
            // fire-and-forget
          }
        },
      },
    },
  };
};
