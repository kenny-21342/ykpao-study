'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { preference, resolveLocale } from '@/lib/i18n/locale';

// This boundary also replaces the language provider.
const subscribe = () => () => {};
function browserLocale() {
  const saved = document.cookie.split('; ').find(item => item.startsWith(preference + '='));
  return resolveLocale(saved?.split('=')[1], navigator.languages.join(','));
}

const copy = {
  en: {
    title: 'Something went wrong',
    detail: 'YKPao Study failed to start. Please try again — if this keeps happening, let your teacher know.',
    retry: 'Try again',
    reference: 'Reference: ',
  },
  'zh-Hans': {
    title: '出现错误',
    detail: 'YKPao Study 无法启动。请重试，如果问题持续出现，请联系老师。',
    retry: '重试',
    reference: '错误编号：',
  },
  'zh-Hant': {
    title: '發生錯誤',
    detail: 'YKPao Study 無法啟動。請再試一次，如果問題持續發生，請聯絡老師。',
    retry: '再試一次',
    reference: '錯誤編號：',
  },
};

/**
 * Last-resort boundary for errors thrown by the root layout itself.
 *
 * This replaces the root layout when active, so it must supply its own
 * <html>/<body> — and it cannot rely on globals.css or the Geist fonts being
 * loaded, which is why the styling here is inline and deliberately minimal.
 * It only renders when the app is too broken for `app/error.tsx` to run.
 */
export default function GlobalError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  const locale = useSyncExternalStore(subscribe, browserLocale, () => 'en' as const);
  const labels = copy[locale];
  useEffect(() => {
    console.error('Root layout error:', error);
  }, [error]);

  return (
    <html lang={locale}>
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1rem',
          backgroundColor: '#f8fafc',
          color: '#0f172a',
          fontFamily:
            'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        }}
      >
        <title>{`${labels.title} — YKPao Study`}</title>
        <div
          style={{
            width: '100%',
            maxWidth: '28rem',
            textAlign: 'center',
            border: '1px solid #e2e8f0',
            borderRadius: '1rem',
            background: '#ffffff',
            padding: '2rem',
          }}
        >
          <h1 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem' }}>
            {labels.title}
          </h1>
          <p
            style={{
              margin: '0 0 1.5rem',
              fontSize: '0.875rem',
              lineHeight: 1.6,
              color: '#475569',
            }}
          >
            {labels.detail}
          </p>
          <button
            onClick={() => unstable_retry()}
            style={{
              minHeight: '2.75rem',
              padding: '0 1.25rem',
              border: 'none',
              borderRadius: '0.75rem',
              background: '#1A7F4B',
              color: '#ffffff',
              fontSize: '0.875rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {labels.retry}
          </button>
          {error.digest && (
            <p style={{ marginTop: '1.5rem', fontSize: '0.6875rem', color: '#94a3b8' }}>
              {labels.reference}{error.digest}
            </p>
          )}
        </div>
      </body>
    </html>
  );
}
