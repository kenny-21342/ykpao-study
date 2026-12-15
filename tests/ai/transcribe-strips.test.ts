import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';

import { MAX_VISION_IMAGES, transcribeBankMarkScheme } from '../../lib/vision.ts';

/**
 * A long mark scheme is stored as more strips than one call takes. The strips
 * after the ceiling used to be dropped without a word, so the saved text
 * stopped partway through and still looked complete.
 */

const credential = {
  provider: 'openai-compatible', endpoint: 'https://gateway.example/v1/chat/completions',
  apiKey: 'k', model: 'm', source: 'shared',
} as unknown as Parameters<typeof transcribeBankMarkScheme>[1];

const strips = (n: number) => Array.from({ length: n }, (_, i) => `https://img.example/${i + 1}.png`);
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** Answers each call with the strip numbers it was sent; `fail` rejects that call. */
function stubProvider(fail?: number) {
  const calls: number[][] = [];
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    const content = JSON.parse(init.body).messages[1].content as Array<{ image_url?: { url: string } }>;
    const seen = content.flatMap((p) => (p.image_url ? [Number(p.image_url.url.match(/(\d+)\.png/)![1])] : []));
    calls.push(seen);
    if (calls.length === fail) return new Response('no', { status: 400 });
    return Response.json({
      choices: [{ message: { content: `strips ${seen.join(',')}` }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 3 },
    });
  }) as unknown as typeof fetch;
  return calls;
}

test('every strip is read, in order, when there are more than one call takes', async () => {
  const calls = stubProvider();
  const result = await transcribeBankMarkScheme(strips(MAX_VISION_IMAGES * 2 + 1), credential);
  assert.deepEqual(calls.flat(), Array.from({ length: MAX_VISION_IMAGES * 2 + 1 }, (_, i) => i + 1));
  assert.ok(calls.every((c) => c.length <= MAX_VISION_IMAGES));
  assert.equal(result?.text, calls.map((c) => `strips ${c.join(',')}`).join('\n\n'));
  assert.deepEqual(result?.usage, { tokensIn: 30, tokensOut: 9 });
});

test('a short mark scheme still takes one call', async () => {
  const calls = stubProvider();
  await transcribeBankMarkScheme(strips(MAX_VISION_IMAGES), credential);
  assert.equal(calls.length, 1);
});

test('a failed later call gives no text rather than a cut one', async () => {
  stubProvider(2);
  assert.equal(await transcribeBankMarkScheme(strips(MAX_VISION_IMAGES + 1), credential), null);
});
