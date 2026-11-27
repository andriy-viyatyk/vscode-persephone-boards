// Which addresses `network: "internet"` refuses. Built on `net.BlockList`, which matches IPv4-mapped IPv6
// (`::ffff:127.0.0.1` and `::ffff:7f00:1`) against the IPv4 rules. Pure: no `vscode` import.
import { BlockList, isIP } from 'node:net';

export type AddressClass =
  | 'public'
  | 'unspecified'
  | 'loopback'
  | 'private'
  | 'shared'
  | 'link-local'
  | 'multicast'
  | 'reserved'
  | 'documentation'
  | 'transition'
  | 'invalid';

type Range = readonly [address: string, prefix: number, family: 'ipv4' | 'ipv6'];

const RANGES: Readonly<Record<Exclude<AddressClass, 'public' | 'invalid'>, readonly Range[]>> = {
  unspecified: [
    ['0.0.0.0', 8, 'ipv4'],
    ['::', 128, 'ipv6'],
  ],
  loopback: [
    ['127.0.0.0', 8, 'ipv4'],
    ['::1', 128, 'ipv6'],
  ],
  private: [
    ['10.0.0.0', 8, 'ipv4'],
    ['172.16.0.0', 12, 'ipv4'],
    ['192.168.0.0', 16, 'ipv4'],
    ['fc00::', 7, 'ipv6'],
  ],
  shared: [['100.64.0.0', 10, 'ipv4']],
  'link-local': [
    ['169.254.0.0', 16, 'ipv4'],
    ['fe80::', 10, 'ipv6'],
    ['fec0::', 10, 'ipv6'],
  ],
  multicast: [
    ['224.0.0.0', 4, 'ipv4'],
    ['ff00::', 8, 'ipv6'],
  ],
  reserved: [
    ['192.0.0.0', 24, 'ipv4'],
    ['198.18.0.0', 15, 'ipv4'],
    ['240.0.0.0', 4, 'ipv4'],
    ['::', 96, 'ipv6'],
    ['100::', 64, 'ipv6'],
  ],
  documentation: [
    ['192.0.2.0', 24, 'ipv4'],
    ['198.51.100.0', 24, 'ipv4'],
    ['203.0.113.0', 24, 'ipv4'],
    ['2001:db8::', 32, 'ipv6'],
  ],
  // IPv4-embedding forms are refused whole instead of decoded.
  transition: [
    ['64:ff9b::', 96, 'ipv6'],
    ['64:ff9b:1::', 48, 'ipv6'],
    ['2002::', 16, 'ipv6'],
    ['2001::', 32, 'ipv6'],
  ],
};

const LISTS = Object.entries(RANGES).map(([reason, ranges]) => {
  const list = new BlockList();
  for (const [address, prefix, family] of ranges) {
    list.addSubnet(address, prefix, family);
  }
  return [reason as AddressClass, list] as const;
});

/** `'public'` or the reason class of a refused address. `ip` is a literal, no brackets (a zone id is ignored). */
export function classifyAddress(ip: string): AddressClass {
  const bare = ip.split('%')[0];
  const version = isIP(bare);
  if (version === 0) {
    return 'invalid';
  }
  const family = version === 4 ? 'ipv4' : 'ipv6';
  for (const [reason, list] of LISTS) {
    if (list.check(bare, family)) {
      return reason;
    }
  }
  return 'public';
}
