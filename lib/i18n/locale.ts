export const languages = { en: 'English', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文' } as const;
export type Locale = keyof typeof languages;
export const preference = 'study-language';

export function resolveLocale(saved?: string, header?: string | null): Locale {
  if (saved && Object.hasOwn(languages, saved)) return saved as Locale;
  const choices = (header ?? '').toLowerCase().split(',').map(part => {
    const [tag, quality] = part.trim().split(/\s*;\s*q=/);
    return { tag, weight: Number(quality ?? 1) };
  }).filter(choice => choice.weight > 0).sort((a, b) => b.weight - a.weight);
  for (const { tag } of choices) {
    const [lang, ...variants] = tag.split('-');
    if (lang === 'en') return 'en';
    if (lang === 'zh' || lang === 'yue') {
      if (variants.includes('hans')) return 'zh-Hans';
      return lang === 'yue' || variants.some(v => ['tw', 'hk', 'mo', 'hant'].includes(v)) ? 'zh-Hant' : 'zh-Hans';
    }
  }
  return 'en';
}

export type Dictionary = Record<string, string>;
export function translator(locale: Locale, messages: Dictionary) {
  function translate(text: string): string;
  function translate<T>(text: T): T extends string ? string : T;
  function translate(text: unknown): unknown {
    if (locale === 'en' || typeof text !== 'string' || !text) return text;
    const key = text.trim().replace(/\s+/g, ' ');
    return Object.hasOwn(messages, key) ? text.replace(text.trim(), () => messages[key]) : text;
  }
  return Object.assign(translate, { locale });
}
