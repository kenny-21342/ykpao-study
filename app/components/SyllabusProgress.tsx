'use client';
import { useTranslations } from '@/app/components/Language';

import { useEffect, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, ListChecks, Loader2 } from 'lucide-react';
import type { TopicProgress } from '@/lib/syllabus-progress';

type Order = 'syllabus' | 'weakest' | 'untouched';

function scoreClass(score: number | null): string {
  if (score === null) return 'text-muted';
  if (score >= 0.7) return 'text-accent-text';
  if (score >= 0.5) return 'text-warning';
  return 'text-danger';
}

/**
 * The subject's syllabus as a checklist: every topic, how many of its
 * questions this student has done, and how they scored. Choosing a topic
 * filters the question list to it.
 */
export default function SyllabusProgress({
  subjectId,
  activeTopic,
  onPick,
  onOpenGuide,
}: {
  subjectId: string;
  activeTopic: string;
  onPick: (topic: string) => void;
  onOpenGuide: (guideId: number) => void;
}) {
  const tr = useTranslations();
  const [open, setOpen] = useState(false);
  const [topics, setTopics] = useState<TopicProgress[] | null>(null);
  const [error, setError] = useState(false);
  const [order, setOrder] = useState<Order>('syllabus');
  const [guides, setGuides] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/study-guides?subject=${encodeURIComponent(subjectId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { guides: Array<{ id: number; topic: string }> } | null) => {
        if (!cancelled && data) setGuides(new Map(data.guides.map((g) => [g.topic, g.id])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [subjectId]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/bank/questions?action=syllabus&subject=${encodeURIComponent(subjectId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(tr('load')))))
      .then((data: { topics: TopicProgress[] }) => {
        if (!cancelled) setTopics(data.topics);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
    // Reopening the panel refetches, so progress made since shows up.
  }, [subjectId, open, tr]);

  if (error) return null;
  if (topics && topics.length === 0) return null;

  const started = topics?.filter((t) => t.done > 0).length ?? 0;
  const rows = [...(topics ?? [])];
  if (order === 'weakest') {
    rows.sort((a, b) => (a.score ?? 2) - (b.score ?? 2));
  } else if (order === 'untouched') {
    rows.sort((a, b) => a.done / a.total - b.done / b.total);
  }

  return (
    <section className="rounded-lg border border-line bg-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
      >
        <ListChecks className="h-4 w-4 text-accent-text" aria-hidden="true" />
        <span className="text-sm font-semibold text-primary">{tr("Syllabus progress")}</span>
        <span className="text-xs text-muted">
          {topics ? `${started}${tr(" of ")}${topics.length}${tr(" topics started")}` : <Loader2 className="inline h-3 w-3 animate-spin" />}
        </span>
        <span className="ml-auto text-muted">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </span>
      </button>

      {open && topics && (
        <div className="border-t border-line px-3 pb-3">
          <div className="flex flex-wrap items-center gap-1 py-2 text-xs" role="group" aria-label={tr("Order topics")}>
            {(
              [
                ['syllabus', 'Syllabus order'],
                ['weakest', 'Lowest score'],
                ['untouched', 'Least done'],
              ] as Array<[Order, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={order === value}
                onClick={() => setOrder(value)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  order === value ? 'bg-accent-subtle text-accent-text' : 'text-secondary hover:bg-surface-raised'
                }`}
              >
                {tr(label)}
              </button>
            ))}
          </div>
          <ul className="max-h-80 space-y-1 overflow-y-auto pr-1">
            {rows.map((row) => {
              const share = row.total ? row.done / row.total : 0;
              const active = row.topic === activeTopic;
              const guideId = guides.get(row.topic);
              return (
                <li key={row.topic} className="flex items-start gap-1">
                  <button
                    type="button"
                    onClick={() => onPick(active ? '' : row.topic)}
                    aria-pressed={active}
                    title={active ? tr('Show all topics again') : `${tr("Practise ")}${row.topic}`}
                    aria-label={active ? `${row.topic}${tr(": show all topics again")}` : `${tr("Practise ")}${row.topic}`}
                    className={`grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-left ${
                      active ? 'bg-accent-subtle' : 'hover:bg-surface-raised'
                    }`}
                  >
                    <span className="truncate text-sm text-primary">{row.topic}</span>
                    <span className="text-xs tabular-nums text-muted">
                      {row.done}/{row.total}
                      {row.score !== null && (
                        <span className={`ml-2 font-semibold ${scoreClass(row.score)}`}>
                          {Math.round(row.score * 100)}%
                        </span>
                      )}
                    </span>
                    <span className="col-span-2 h-1 overflow-hidden rounded-full bg-surface-raised">
                      <span
                        className="block h-full rounded-full bg-accent"
                        style={{ width: `${Math.max(share > 0 ? 3 : 0, Math.round(share * 100))}%` }}
                      />
                    </span>
                  </button>
                  {guideId && (
                    <button
                      type="button"
                      onClick={() => onOpenGuide(guideId)}
                      aria-label={`${tr("Study guide: ")}${row.topic}`}
                      title={tr("Study guide")}
                      className="mt-1 shrink-0 rounded-md p-1.5 text-accent-text hover:bg-surface-raised"
                    >
                      <BookOpen className="h-4 w-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-muted">
            {tr("Done counts questions you have attempted; the percentage is your latest marked score.")}{guides.size > 0 && tr(' The book icon opens the topic\'s study guide.')}
          </p>
        </div>
      )}
    </section>
  );
}
