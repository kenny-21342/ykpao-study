'use client';
import { useTranslations } from '@/app/components/Language';

import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Circle, Loader2, Timer } from 'lucide-react';

type TodayQuestion = {
  id: number;
  code: string;
  subject: string;
  topic: string | null;
  marks: number;
  difficulty: number;
  weakTopic: boolean;
  done: boolean;
};

type TodaySet = {
  course: string;
  targetGrade: string | null;
  minutes: number;
  marks: number;
  questions: TodayQuestion[];
};

function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Home card: a few short past-paper questions for today, from one of the
 * student's courses, pitched at their target grade. The set stays the same
 * all day (app/api/today), and ticks off as questions are attempted.
 */
export default function TodaysTen({ onOpenQuestion }: { onOpenQuestion: (bankQuestionId: number) => void }) {
  const tr = useTranslations();
  const [set, setSet] = useState<TodaySet | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/today?tz=${encodeURIComponent(deviceZone())}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(tr('load')))))
      .then((data: { set: TodaySet | null; reason?: string }) => {
        if (cancelled) return;
        setSet(data.set);
        setReason(data.reason ?? null);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tr]);

  if (failed) return null;

  const doneCount = set?.questions.filter((q) => q.done).length ?? 0;
  const next = set?.questions.find((q) => !q.done) ?? null;
  const finished = Boolean(set && !next);

  return (
    <section className="rounded-lg border border-line bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-primary">
            <Timer className="h-5 w-5 text-accent-text" aria-hidden="true" />
            {tr("Today's")} {set ? set.minutes : 10} {tr("minutes")}
          </h2>
          {set && (
            <p className="mt-1 text-xs text-muted">
              {set.course} · {set.marks} {tr("marks")}
              {set.targetGrade ? `${tr(" · pitched at a ")}${set.targetGrade}` : ''}
            </p>
          )}
        </div>
        {set && (
          <span className="rounded-md bg-surface-raised px-2 py-1 text-xs font-semibold tabular-nums text-secondary">
            {doneCount}/{set.questions.length}
          </span>
        )}
      </div>

      {loading ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> {tr("Choosing today's questions…")}
        </p>
      ) : !set ? (
        <p className="mt-3 text-sm text-secondary">
          {reason === 'no-courses'
            ? tr('Add your courses in Account and a short set will appear here each day.')
            : tr('No short questions are ready for your courses yet.')}
        </p>
      ) : (
        <>
          <ul className="mt-4 space-y-1.5">
            {set.questions.map((q) => (
              <li key={q.id}>
                <button
                  type="button"
                  onClick={() => onOpenQuestion(q.id)}
                  className="flex w-full items-center gap-3 rounded-md border border-line bg-surface-raised px-3 py-2 text-left hover:border-accent-border"
                >
                  {q.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-accent-text" aria-label={tr("Done")} />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-muted" aria-label={tr("Not done")} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-primary">{q.topic ?? q.subject}</span>
                    <span className="block truncate text-xs text-muted">
                      {q.code}
                      {q.weakTopic ? tr(' · a topic to work on') : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">
                    {q.marks} {tr("mark")}{q.marks === 1 || tr.locale !== 'en' ? '' : 's'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {finished ? (
            <p className="mt-3 text-sm font-medium text-accent-text">{tr("Done for today. A new set arrives tomorrow.")}</p>
          ) : (
            next && (
              <button
                type="button"
                onClick={() => onOpenQuestion(next.id)}
                className="mt-3 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white"
              >
                {doneCount === 0 ? tr('Start') : tr('Next question')}
                <ArrowRight className="h-4 w-4" />
              </button>
            )
          )}
        </>
      )}
    </section>
  );
}
