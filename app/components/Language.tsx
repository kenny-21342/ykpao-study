'use client';

import { createContext, useContext, useMemo, useTransition, type ReactNode } from 'react';
import { Languages } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { languages, preference, translator, type Dictionary, type Locale } from '@/lib/i18n/locale';

const LanguageContext = createContext(translator('en', {}));

export function LanguageProvider({ children, locale, messages }: {
  children: ReactNode; locale: Locale; messages: Dictionary;
}) {
  const translate = useMemo(() => translator(locale, messages), [locale, messages]);
  return <LanguageContext.Provider value={translate}>{children}</LanguageContext.Provider>;
}

export function useTranslations() {
  return useContext(LanguageContext);
}

export function LanguagePicker() {
  const { locale } = useTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const label = locale === 'en' ? 'Language' : locale === 'zh-Hans' ? '语言' : '語言';

  return (
    <label title={label} className="relative inline-flex shrink-0 items-center gap-1 rounded-md p-2 text-sm font-medium text-secondary hover:bg-surface-hover focus-within:ring-2 focus-within:ring-accent">
      <Languages aria-hidden className="size-5" />
      <span aria-hidden className="hidden sm:inline">{languages[locale]}</span>
      <select
        aria-label={label}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        value={locale}
        disabled={pending}
        onChange={event => {
          document.cookie = `${preference}=${event.target.value}; Path=/; Max-Age=31536000; SameSite=Lax`;
          // Keep the current tab, typed answers and open forms during the server refresh.
          startTransition(() => router.refresh());
        }}
      >
        {Object.entries(languages).map(([code, name]) => (
          <option key={code} lang={code} value={code}>{name}</option>
        ))}
      </select>
    </label>
  );
}
