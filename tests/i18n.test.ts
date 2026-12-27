import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolveLocale, translator } from '../lib/i18n/locale.ts';

const load = (tag: string) => JSON.parse(readFileSync(new URL(`../lib/i18n/${tag}.json`, import.meta.url), 'utf8'));

test('language preference wins, otherwise negotiate script and region with English fallback', () => {
  assert.equal(resolveLocale('en', 'zh-CN'), 'en');
  assert.equal(resolveLocale('zh-Hant', 'en'), 'zh-Hant');
  for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans-HK']) assert.equal(resolveLocale(undefined, tag), 'zh-Hans');
  for (const tag of ['zh-HK', 'zh-MO', 'zh-TW', 'zh-Hant-CN', 'yue-HK']) assert.equal(resolveLocale(undefined, tag), 'zh-Hant');
  assert.equal(resolveLocale('constructor', 'en;q=0.4, zh-TW;q=0.9'), 'zh-Hant');
  assert.equal(resolveLocale(undefined, 'de, zh;q=0'), 'en');
  assert.equal(resolveLocale(), 'en');
});

test('Chinese dictionaries cover the same keys and preserve non-UI text', () => {
  const simplified = load('zh-Hans');
  const traditional = load('zh-Hant');
  assert.deepEqual(Object.keys(simplified).sort(), Object.keys(traditional).sort());
  const cn = translator('zh-Hans', simplified);
  const tw = translator('zh-Hant', traditional);
  assert.equal(cn('Sign in'), '登录');
  assert.equal(tw('Sign in'), '登入');
  assert.equal(cn('  Past Papers '), '  历年真题 ');
  assert.equal(tw('Practice'), '練習');
  assert.equal(tw('constructor'), 'constructor');
  assert.equal(cn('Student-written response'), 'Student-written response');
  assert.equal(translator('en', simplified)('Practice'), 'Practice');
});
