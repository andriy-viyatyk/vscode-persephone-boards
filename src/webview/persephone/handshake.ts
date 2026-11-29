// The one `persephone.init` request (Persephone's init message): the hosted file path, whether `host.*` is live and the
// page's visibility. Sent eagerly when the shim is installed, right after `hello`, so the host sees page start first.
// `getFilePath`, `host.*` and `page.*` all wait on this one promise. DOM-free.
import { PERSEPHONE_METHODS } from '../../bridge/protocol';
import type { BridgeClient } from '../bridgeClient';
import { HOST_UNAVAILABLE_MESSAGE, plainError } from './errors';
import type { HandshakeInfo } from './types';

/** Validates the host's reply: a non-string path is `undefined`, a non-boolean flag is `false`. */
export function parseHandshake(result: unknown): HandshakeInfo {
  const record = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  const info: HandshakeInfo = { contentHost: record.contentHost === true, visible: record.visible === true, busy: record.busy === true };
  if (typeof record.filePath === 'string' && record.filePath !== '') {
    info.filePath = record.filePath;
  }
  return info;
}

export function createHandshake(
  client: BridgeClient,
  log: Pick<Console, 'error'>,
): { whenHandshake(): Promise<HandshakeInfo> } {
  const promise = client.request(PERSEPHONE_METHODS.init, {}).then(parseHandshake, (failure: unknown) => {
    log.error('persephone: the host handshake failed', failure);
    throw plainError(HOST_UNAVAILABLE_MESSAGE);
  });
  // Nobody may be waiting yet: a failure must not surface as an unhandled rejection.
  promise.catch(() => undefined);
  return { whenHandshake: () => promise };
}
