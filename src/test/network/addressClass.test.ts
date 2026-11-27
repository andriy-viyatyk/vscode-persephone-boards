import * as assert from 'assert';
import { classifyAddress, type AddressClass } from '../../network/addressClass';

// [first, inside, last, class]
const REFUSED: [string, string, string, AddressClass][] = [
  ['0.0.0.0', '0.1.2.3', '0.255.255.255', 'unspecified'],
  ['10.0.0.0', '10.20.30.40', '10.255.255.255', 'private'],
  ['100.64.0.0', '100.100.100.100', '100.127.255.255', 'shared'],
  ['127.0.0.0', '127.0.0.1', '127.255.255.255', 'loopback'],
  ['169.254.0.0', '169.254.169.254', '169.254.255.255', 'link-local'],
  ['172.16.0.0', '172.20.1.1', '172.31.255.255', 'private'],
  ['192.0.0.0', '192.0.0.8', '192.0.0.255', 'reserved'],
  ['192.0.2.0', '192.0.2.77', '192.0.2.255', 'documentation'],
  ['192.168.0.0', '192.168.1.1', '192.168.255.255', 'private'],
  ['198.18.0.0', '198.19.1.1', '198.19.255.255', 'reserved'],
  ['198.51.100.0', '198.51.100.9', '198.51.100.255', 'documentation'],
  ['203.0.113.0', '203.0.113.9', '203.0.113.255', 'documentation'],
  ['224.0.0.0', '230.1.1.1', '239.255.255.255', 'multicast'],
  ['240.0.0.0', '250.1.1.1', '255.255.255.255', 'reserved'],
  ['::', '::', '::', 'unspecified'],
  ['::1', '::1', '::1', 'loopback'],
  ['::2', '::1:2', '::ffff:ffff', 'reserved'],
  ['fc00::', 'fd12:3456::1', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'private'],
  ['fe80::', 'fe80::1', 'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'link-local'],
  ['fec0::', 'fec0::5', 'feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'link-local'],
  ['ff00::', 'ff02::1', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'multicast'],
  ['2001:db8::', '2001:db8:1::1', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff', 'documentation'],
  ['100::', '100::1', '100::ffff:ffff:ffff:ffff', 'reserved'],
  ['64:ff9b::', '64:ff9b::808:808', '64:ff9b::ffff:ffff', 'transition'],
  ['64:ff9b:1::', '64:ff9b:1:2::3', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff', 'transition'],
  ['2002::', '2002:7f00:1::1', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'transition'],
  ['2001::', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:0:ffff:ffff:ffff:ffff:ffff:ffff', 'transition'],
];

suite('classifyAddress', () => {
  for (const [first, inside, last, reason] of REFUSED) {
    test(`refuses ${first} .. ${last} (${reason})`, () => {
      for (const address of [first, inside, last]) {
        assert.notStrictEqual(classifyAddress(address), 'public', address);
      }
      assert.strictEqual(classifyAddress(inside), reason);
    });
  }

  test('public neighbours of the refused ranges stay public', () => {
    for (const address of [
      '100.63.255.255',
      '100.128.0.0',
      '172.15.255.255',
      '172.32.0.0',
      '169.253.255.255',
      '169.255.0.0',
      '126.255.255.255',
      '128.0.0.0',
      '11.0.0.0',
      '9.255.255.255',
      '192.167.255.255',
      '192.169.0.0',
      '198.17.255.255',
      '198.20.0.0',
      '223.255.255.255',
      '1.1.1.1',
      '8.8.8.8',
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '2001:db9::1',
      '2003::1',
    ]) {
      assert.strictEqual(classifyAddress(address), 'public', address);
    }
  });

  test('IPv4-mapped IPv6 inherits the IPv4 rules in both spellings; a mapped public address stays public', () => {
    assert.strictEqual(classifyAddress('::ffff:127.0.0.1'), 'loopback');
    assert.strictEqual(classifyAddress('::ffff:7f00:1'), 'loopback');
    assert.strictEqual(classifyAddress('::ffff:10.0.0.1'), 'private');
    assert.strictEqual(classifyAddress('::ffff:a00:1'), 'private');
    assert.strictEqual(classifyAddress('::ffff:169.254.169.254'), 'link-local');
    assert.strictEqual(classifyAddress('::ffff:8.8.8.8'), 'public');
    assert.strictEqual(classifyAddress('::ffff:808:808'), 'public');
  });

  test('a zone id is ignored and a non-address is invalid', () => {
    assert.strictEqual(classifyAddress('fe80::1%eth0'), 'link-local');
    assert.strictEqual(classifyAddress('not-an-ip'), 'invalid');
    assert.strictEqual(classifyAddress(''), 'invalid');
  });
});
