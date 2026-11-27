import * as assert from 'assert';
import { checkLiteral, createCheckedLookup, type Resolver, type ResolvedAddress } from '../../network/checkedLookup';
import { NetworkRefusal } from '../../network/fetchErrors';

function resolverOf(...answers: ResolvedAddress[][]): { resolve: Resolver; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    resolve: async (hostname) => {
      calls.push(hostname);
      return answers[Math.min(calls.length - 1, answers.length - 1)];
    },
  };
}

function run(lookup: ReturnType<typeof createCheckedLookup>, options: unknown): Promise<unknown[]> {
  return new Promise((resolve) => lookup('host.test', options, (...args: unknown[]) => resolve(args)));
}

const v4 = (address: string): ResolvedAddress => ({ address, family: 4 });
const v6 = (address: string): ResolvedAddress => ({ address, family: 6 });

suite('checkedLookup', () => {
  test('all public: answers in the array form (all) and the single form', async () => {
    const { resolve } = resolverOf([v4('93.184.216.34'), v6('2606:4700:4700::1111')]);
    const lookup = createCheckedLookup('internet', resolve);
    assert.deepStrictEqual(await run(lookup, { all: true }), [null, [v4('93.184.216.34'), v6('2606:4700:4700::1111')]]);
    assert.deepStrictEqual(await run(lookup, {}), [null, '93.184.216.34', 4]);
    assert.deepStrictEqual(await run(lookup, { family: 6 }), [null, '2606:4700:4700::1111', 6]);
  });

  test('the callback may be the second argument', async () => {
    const { resolve } = resolverOf([v4('93.184.216.34')]);
    const lookup = createCheckedLookup('internet', resolve);
    const args = await new Promise<unknown[]>((done) => lookup('host.test', ((...a: unknown[]) => done(a)) as never, undefined as never));
    assert.deepStrictEqual(args, [null, '93.184.216.34', 4]);
  });

  test('one private address among several refuses the whole answer', async () => {
    const lookup = createCheckedLookup('internet', resolverOf([v4('93.184.216.34'), v4('10.0.0.5')]).resolve);
    const [error] = await run(lookup, { all: true });
    assert.ok(error instanceof NetworkRefusal);
    assert.strictEqual((error as NetworkRefusal).reason, 'private');
  });

  test('mapped IPv4, unique-local and loopback answers are refused', async () => {
    for (const address of ['::ffff:127.0.0.1', 'fd12::1', '::1', '169.254.169.254', '2002::1']) {
      const lookup = createCheckedLookup('internet', resolverOf([{ address, family: address.includes(':') ? 6 : 4 }]).resolve);
      const [error] = await run(lookup, { all: true });
      assert.ok(error instanceof NetworkRefusal, address);
    }
  });

  test('full passes private addresses', async () => {
    const lookup = createCheckedLookup('full', resolverOf([v4('127.0.0.1'), v6('::1')]).resolve);
    assert.deepStrictEqual(await run(lookup, { all: true }), [null, [v4('127.0.0.1'), v6('::1')]]);
  });

  test('a resolver error is passed through; an empty or filtered-out answer is ENOTFOUND', async () => {
    const failing = createCheckedLookup('internet', async () => {
      throw Object.assign(new Error('boom'), { code: 'EAI_AGAIN' });
    });
    const [error] = await run(failing, { all: true });
    assert.strictEqual((error as { code?: string }).code, 'EAI_AGAIN');
    const empty = createCheckedLookup('internet', resolverOf([]).resolve);
    assert.strictEqual(((await run(empty, { all: true }))[0] as { code?: string }).code, 'ENOTFOUND');
    const onlyV4 = createCheckedLookup('internet', resolverOf([v4('93.184.216.34')]).resolve);
    assert.strictEqual(((await run(onlyV4, { family: 6 }))[0] as { code?: string }).code, 'ENOTFOUND');
  });

  test('rebinding: the resolver is called once per lookup and the answer is exactly the checked one', async () => {
    const { resolve, calls } = resolverOf([v4('93.184.216.34')], [v4('127.0.0.1')]);
    const lookup = createCheckedLookup('internet', resolve);
    assert.deepStrictEqual(await run(lookup, { all: true }), [null, [v4('93.184.216.34')]]);
    assert.strictEqual(calls.length, 1);
  });

  test('checkLiteral classifies IP-literal hosts under internet only', () => {
    for (const host of ['127.0.0.1', '[::1]', '10.1.2.3', '[::ffff:7f00:1]', '169.254.169.254', '0.0.0.0']) {
      assert.throws(() => checkLiteral('internet', host), NetworkRefusal, host);
      checkLiteral('full', host);
    }
    for (const host of ['8.8.8.8', '[2606:4700:4700::1111]', 'example.com', 'localhost']) {
      checkLiteral('internet', host);
    }
  });
});
