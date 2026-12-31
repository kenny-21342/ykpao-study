import { test } from 'node:test';
import assert from 'node:assert/strict';

const { assertPublicHost, providerFetch } = await import('../lib/safe-fetch.ts');

const resolvesTo = (address: string) => async () => [{ address }];

test('assertPublicHost rejects a public name that resolves into the network', async () => {
  for (const address of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '::1', 'fd00::1']) {
    await assert.rejects(assertPublicHost('https://sneaky.example/v1', resolvesTo(address)), /private address/);
  }
});

test('assertPublicHost accepts public and unresolvable names', async () => {
  await assertPublicHost('https://api.example/v1', resolvesTo('93.184.216.34'));
  await assertPublicHost('https://nowhere.example/v1', async () => { throw new Error('ENOTFOUND'); });
});

test('providerFetch refuses redirects and blocks a private user endpoint', async (t) => {
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    calls.push(init);
    return new Response('{}');
  });
  await providerFetch({ endpoint: 'https://127.0.0.1/v1', source: 'shared' }, { method: 'POST' });
  assert.equal(calls[0].redirect, 'error');
  await assert.rejects(providerFetch({ endpoint: 'https://127.0.0.1/v1', source: 'user' }, {}), /private address/);
  assert.equal(calls.length, 1);
});
