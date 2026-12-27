import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { preference, resolveLocale, translator, type Dictionary } from './locale';

export const languageSettings = cache(async () => {
  const locale = resolveLocale((await cookies()).get(preference)?.value, (await headers()).get('accept-language'));
  const messages: Dictionary = locale === 'zh-Hans' ? (await import('./zh-Hans.json')).default
    : locale === 'zh-Hant' ? (await import('./zh-Hant.json')).default : {};
  return { locale, messages };
});

export async function serverTranslations() {
  const { locale, messages } = await languageSettings();
  return translator(locale, messages);
}
