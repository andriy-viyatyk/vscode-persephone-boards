// Scheme and redirect rules of `network.fetch`. Pure functions over `URL`. No `vscode` import.
import { FetchFailure, type NetworkMode } from './fetchErrors';

/** Both modes allow `http:` and `https:`: the resolved address, not the scheme, is the boundary. */
export function schemeAllowed(_mode: NetworkMode, protocol: string): boolean {
  return protocol === 'http:' || protocol === 'https:';
}

export interface HopRequest {
  method: string;
  /** Lower-cased names, no `content-length`. */
  headers: Record<string, string>;
  body: Buffer | undefined;
}

export function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * The request for the next hop. Cross-origin (a scheme change counts) drops `authorization` and
 * `proxy-authorization`. 303, and 301/302 after POST, become a bodyless GET (Fetch spec); 307/308 keep method and body.
 * Throws when the target scheme is not allowed.
 */
export function checkRedirect(mode: NetworkMode, from: URL, to: URL, request: HopRequest, status: number): HopRequest {
  if (!schemeAllowed(mode, to.protocol)) {
    throw new FetchFailure('permission-denied', 'redirect to a scheme that is not allowed');
  }
  const headers = { ...request.headers };
  if (from.origin !== to.origin) {
    delete headers.authorization;
    delete headers['proxy-authorization'];
  }
  const toGet = status === 303 || ((status === 301 || status === 302) && request.method === 'POST');
  if (toGet && request.method !== 'GET' && request.method !== 'HEAD') {
    delete headers['content-type'];
    delete headers['content-encoding'];
    delete headers['content-language'];
    delete headers['content-location'];
    return { method: 'GET', headers, body: undefined };
  }
  return { method: request.method, headers, body: request.body };
}
