import { test } from 'node:test';
import assert from 'node:assert/strict';

const { hasCronSecret } = await import('../lib/cron-auth.ts');

const request = (authorization?: string) =>
  new Request('https://example.test', { headers: authorization ? { authorization } : {} });

test('hasCronSecret accepts only the exact bearer token', () => {
  assert.equal(hasCronSecret(request('Bearer s3cret'), 's3cret'), true);
  for (const header of [undefined, 's3cret', 'Bearer s3cre', 'Bearer s3cret2']) {
    assert.equal(hasCronSecret(request(header), 's3cret'), false, String(header));
  }
});

test('hasCronSecret refuses everything when no secret is set', () => {
  assert.equal(hasCronSecret(request('Bearer '), ''), false);
});
