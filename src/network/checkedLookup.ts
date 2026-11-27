// The DNS answer is classified once and the socket uses exactly that answer: no second resolution, so no
// DNS-rebinding gap. Pure (the resolver is injectable): no `vscode` import.
import * as dns from 'node:dns';
import { isIP } from 'node:net';
import { classifyAddress } from './addressClass';
import { NetworkRefusal, type NetworkMode } from './fetchErrors';

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export const systemResolver: Resolver = (hostname) => dns.promises.lookup(hostname, { all: true });

/** The `lookup` option of `http.request` (both the `all` and the single-address callback forms). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LookupFunction = (hostname: string, options: unknown, callback: (...args: any[]) => void) => void;

/** Under `internet` every resolved address must be public; one disallowed address refuses the whole answer. */
export function createCheckedLookup(mode: NetworkMode, resolve: Resolver = systemResolver): LookupFunction {
  return (hostname, optionsOrCallback, maybeCallback) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback) as (...args: any[]) => void;
    const options = (typeof optionsOrCallback === 'object' && optionsOrCallback ? optionsOrCallback : {}) as {
      all?: boolean;
      family?: number | string;
    };
    resolve(hostname).then(
      (addresses) => {
        if (mode === 'internet') {
          for (const { address } of addresses) {
            const reason = classifyAddress(address);
            if (reason !== 'public') {
              callback(new NetworkRefusal(reason));
              return;
            }
          }
        }
        const wanted = options.family === 4 || options.family === 'IPv4' ? 4 : options.family === 6 || options.family === 'IPv6' ? 6 : 0;
        const usable = wanted === 0 ? addresses : addresses.filter((entry) => entry.family === wanted);
        if (usable.length === 0) {
          callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }));
        } else if (options.all) {
          callback(
            null,
            usable.map(({ address, family }) => ({ address, family })),
          );
        } else {
          callback(null, usable[0].address, usable[0].family);
        }
      },
      (error: unknown) => callback(error),
    );
  };
}

/** Node skips `lookup` for an IP-literal host, so literals are classified here. `hostname` is `URL.hostname` (brackets allowed). */
export function checkLiteral(mode: NetworkMode, hostname: string): void {
  if (mode !== 'internet') {
    return;
  }
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (isIP(bare) === 0) {
    return;
  }
  const reason = classifyAddress(bare);
  if (reason !== 'public') {
    throw new NetworkRefusal(reason);
  }
}
