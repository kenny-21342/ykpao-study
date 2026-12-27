'use client';
import { useTranslations } from '@/app/components/Language';

import { useState, useEffect } from 'react';
import { Megaphone, Pin, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { sanitizeHtml } from '@/lib/sanitize-html';

type Announcement = {
  id: string;
  title: string;
  body: string;
  published: boolean;
  pinned: boolean;
  createdAt: string;
};

/**
 * Renders published announcements on the dashboard.
 * Pinned announcements show first.
 */
export default function AnnouncementBanner() {
  const tr = useTranslations();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetch('/api/announcements')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.announcements) setAnnouncements(data.announcements);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Load dismissed IDs from sessionStorage so dismissed announcements
  // don't reappear within the session.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = sessionStorage.getItem('dismissed-announcements');
        if (raw) setDismissed(new Set(JSON.parse(raw)));
      } catch {
        // ignore
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const dismiss = (id: string) => {
    const next = new Set(dismissed);
    next.add(id);
    setDismissed(next);
    try {
      sessionStorage.setItem('dismissed-announcements', JSON.stringify([...next]));
    } catch {
      // ignore
    }
  };

  if (loading) {
    return null; // don't show a spinner for the banner — just appear when ready
  }

  const visible = announcements.filter((a) => !dismissed.has(a.id));
  if (visible.length === 0) return null;

  return (
    <div id="announcements" className="space-y-3">
      {visible.slice(0, 3).map((a) => (
        <div
          key={a.id}
          className={`rounded-lg p-4 border ${
            a.pinned
              ? 'bg-accent-subtle border-accent-border'
              : 'bg-surface border-line'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className={`flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${
              a.pinned ? 'bg-accent' : 'bg-muted'
            }`}>
              {a.pinned ? <Pin className="w-4 h-4 text-white" /> : <Megaphone className="w-4 h-4 text-white" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <h4 className="min-w-0 pr-2 text-sm font-bold leading-snug break-words text-primary">
                  {a.title}
                </h4>
                <button
                  onClick={() => dismiss(a.id)}
                  className="text-muted hover:text-secondary text-xs flex-shrink-0"
                  title={tr("Dismiss")} aria-label={tr("Dismiss")}
                >
                  ✕
                </button>
              </div>
              <div
                // Lists as written: Tailwind's reset strips bullets and indent, so
                // an announcement written as a bulleted list read as loose lines.
                // Matches app/announcements/page.tsx.
                className="mt-1 break-words text-sm text-secondary prose-sm max-w-none [&_p]:my-1 [&_a]:break-words [&_a]:text-accent-text [&_a]:underline [&_img]:max-w-full [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_li>p]:my-0 [&_p:empty]:hidden"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(a.body) }}
              />
              <p className="text-[10px] text-muted mt-1.5">
                {new Date(a.createdAt).toLocaleDateString(tr.locale, {
                  month: 'short', day: 'numeric', year: 'numeric',
                })}
              </p>
            </div>
          </div>
        </div>
      ))}
      {visible.length > 3 && (
        <Link
          href="/announcements"
          className="inline-flex items-center gap-1 text-sm text-accent-text hover:underline font-medium"
        >
          {tr("View all")} {visible.length} {tr("announcements")}
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      )}
      {visible.length > 0 && visible.length <= 3 && (
        <Link
          href="/announcements"
          className="inline-flex items-center gap-1 text-xs text-muted hover:text-secondary"
        >
          {tr("All announcements")}
          <ChevronRight className="w-3 h-3" />
        </Link>
      )}
    </div>
  );
}
