'use client';
import { useTranslations } from '@/app/components/Language';

import { useEffect, useState } from 'react';
import { BookOpen, Loader2, X } from 'lucide-react';
import FormattedMessage from './FormattedMessage';

type Guide = {
  id: number;
  topic: string;
  hlOnly: boolean;
  bodyMd: string;
  status: string;
  questions: Array<{ id: number; code: string; marks: number | null }>;
};

/**
 * One topic's study guide over the Practice tab. The questions it cites open
 * in Practice, so reading and doing stay one click apart.
 */
export default function StudyGuideDialog({
  guideId,
  onClose,
  onOpenQuestion,
}: {
  guideId: number;
  onClose: () => void;
  onOpenQuestion: (id: number) => void;
}) {
  const tr = useTranslations();
  const [guide, setGuide] = useState<Guide | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/study-guides/${guideId}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(tr('load')))))
      .then((data: { guide: Guide }) => !cancelled && setGuide(data.guide))
      .catch(() => !cancelled && setFailed(true));
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey);
    };
  }, [guideId, onClose, tr]);

  return (
    <div className="fixed inset-0 z-[90] flex items-stretch justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="study-guide-title"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden bg-surface shadow-overlay sm:rounded-lg sm:border sm:border-line"
      >
        <div className="flex items-center gap-2 border-b border-line px-5 py-3">
          <BookOpen className="h-5 w-5 text-accent-text" aria-hidden="true" />
          <h2 id="study-guide-title" className="min-w-0 flex-1 truncate text-base font-bold text-primary">
            {guide?.topic ?? tr('Study guide')}
            {guide?.hlOnly && <span className="ml-2 rounded-md bg-surface-raised px-1.5 py-0.5 text-xs font-semibold text-secondary">{tr("HL only")}</span>}
          </h2>
          <button type="button" onClick={onClose} aria-label={tr("Close study guide")} className="rounded-md p-1.5 text-muted hover:bg-surface-raised">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          {failed ? (
            <p className="text-sm text-danger">{tr("This guide could not be loaded.")}</p>
          ) : !guide ? (
            <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading…")}</p>
          ) : (
            <>
              {guide.status !== 'published' && (
                <p className="mb-3 rounded-md bg-warning-subtle px-3 py-2 text-xs text-warning">{tr("Draft: students cannot see this yet.")}</p>
              )}
              <div className="prose-sm text-sm text-primary">
                <FormattedMessage content={guide.bodyMd} />
              </div>
              {guide.questions.length > 0 && (
                <div className="mt-6 border-t border-line pt-4">
                  <h3 className="mb-2 text-sm font-semibold text-primary">{tr("Practise these")}</h3>
                  <ul className="flex flex-wrap gap-2">
                    {guide.questions.map((q) => (
                      <li key={q.id}>
                        <button
                          type="button"
                          onClick={() => onOpenQuestion(q.id)}
                          className="rounded-md border border-line bg-surface-raised px-2.5 py-1 text-xs font-medium text-accent-text hover:border-accent-border"
                        >
                          {q.code}{q.marks ? ` · ${q.marks}${tr(" marks")}` : ''}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="mt-6 text-xs text-muted">
                {tr("Written for this site from the official IB subject guide's topic outline and past mark schemes, and checked before publishing.")}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
