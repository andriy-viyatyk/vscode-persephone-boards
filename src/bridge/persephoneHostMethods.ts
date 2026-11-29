// Host half of `persephone.getFilePath`, `persephone.host.*` and `persephone.page.visible` (US-040; contract 2.2, D5).
// Over a port, no `vscode` import. No permission gate (Persephone has none): the gate is "is this page a content host".
// A page that is not one still answers `setContent` / `save` with `{}` (Persephone ignores them for such boards) and
// `persephone.host.content` fails with Persephone's text. Handlers call the port synchronously (no `await` before), so a
// `setContent` followed at once by a `save` reaches the port in order.
import type { BridgeMethod } from './bridgeMethods';
import { MAX_DOCUMENT_CHARS } from './documentText';
import {
  BridgeFailure,
  PERSEPHONE_METHODS,
  type PersephoneContent,
  type PersephoneInit,
} from './protocol';

export const NOT_CONTENT_HOST_MESSAGE = 'persephone.host is available only for content-host boards';

/** What a content host needs from the document; `BoardDocumentSync` implements it. */
export interface ContentHostPort {
  readContent(): Promise<PersephoneContent>;
  setText(text: string): Promise<unknown>;
  save(): Promise<unknown>;
}

export interface PersephonePagePort {
  /** `hostedFilePath` of the document, `undefined` for tabs, views and non-`file:` documents. */
  hostedFilePath(): string | undefined;
  /** Present only when the page is a content host (`isContentHost`). */
  contentHost: ContentHostPort | undefined;
  /** The page's tab or view is on screen now. */
  visible(): boolean;
  /** The board's busy flag; `false` for a content host. */
  busy(): boolean;
  log?: { warn(message: string): void };
}

export function createPersephoneHostMethods(port: PersephonePagePort): BridgeMethod[] {
  const warn = (what: string, error: unknown): void =>
    port.log?.warn(`persephone.host.${what} failed: ${error instanceof Error ? error.message : String(error)}`);
  return [
    {
      name: PERSEPHONE_METHODS.init,
      handler: (): PersephoneInit => {
        const init: PersephoneInit = { contentHost: port.contentHost !== undefined, visible: port.visible(), busy: port.busy() };
        const filePath = port.hostedFilePath();
        if (filePath !== undefined) {
          init.filePath = filePath;
        }
        return init;
      },
    },
    {
      name: PERSEPHONE_METHODS.hostContent,
      handler: () => {
        if (!port.contentHost) {
          throw new BridgeFailure('internal', NOT_CONTENT_HOST_MESSAGE);
        }
        return port.contentHost.readContent();
      },
    },
    {
      name: PERSEPHONE_METHODS.hostSetContent,
      handler: ({ params }) => {
        const raw = params && typeof params === 'object' ? (params as { content?: unknown }).content : undefined;
        // Persephone coerces a non-string to "" on the host side.
        const content = typeof raw === 'string' ? raw : '';
        if (content.length > MAX_DOCUMENT_CHARS) {
          throw new BridgeFailure('limit-exceeded', `text is longer than ${MAX_DOCUMENT_CHARS} characters`);
        }
        if (!port.contentHost) {
          return {};
        }
        return port.contentHost.setText(content).then(
          () => ({}),
          (error: unknown) => {
            warn('setContent', error);
            return {};
          },
        );
      },
    },
    {
      name: PERSEPHONE_METHODS.hostSave,
      handler: () => {
        if (!port.contentHost) {
          return {};
        }
        return port.contentHost.save().then(
          () => ({}),
          (error: unknown) => {
            warn('save', error);
            return {};
          },
        );
      },
    },
  ];
}
