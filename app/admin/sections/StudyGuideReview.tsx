'use client';
import { useTranslations } from '@/app/components/Language';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, Loader2, Pencil, Save, Undo2 } from 'lucide-react';
import FormattedMessage from '@/app/components/FormattedMessage';

type Guide = {
  id: number;
  subjectCode: string;
  topic: string;
  hlOnly: boolean;
  status: 'draft' | 'published';
  model: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  bodyMd: string;
};

/**
 * Review AI-drafted study guides: read, edit the Markdown, publish. Students
 * see a guide (book icon in Practice -> Syllabus progress) only once it is
 * published here.
 */
export default function StudyGuideReview() {
  const tr = useTranslations();
  const [guides, setGuides] = useState<Guide[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/study-guides');
    if (!res.ok) {
      setError(tr('Could not load the guides.'));
      return;
    }
    const data = (await res.json()) as { guides: Guide[] };
    setGuides(data.guides);
  }, [tr]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    void load();
  }, [load]);

  const selected = guides?.find((g) => g.id === selectedId) ?? null;

  const save = async (patch: { bodyMd?: string; status?: 'draft' | 'published' }) => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/study-guides/${selected.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(tr('The change was not saved.'));
      setGuides((list) => list?.map((g) => (g.id === selected.id ? { ...g, ...patch, reviewedAt: new Date().toISOString() } : g)) ?? null);
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const published = guides?.filter((g) => g.status === 'published').length ?? 0;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-primary">{tr("Study guides")}</h2>
        <p className="mt-1 text-sm text-secondary">
          {tr("AI drafts, one per syllabus topic. Read each one, fix anything wrong, then publish. Students see only published guides.")}
        </p>
        {guides && <p className="mt-1 text-xs text-muted">{published} {tr("of")} {guides.length} {tr("published")}</p>}
      </div>
      {error && <p className="text-sm text-danger">{tr(error)}</p>}
      {!guides ? (
        <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading…")}</p>
      ) : guides.length === 0 ? (
        <p className="text-sm text-secondary">{tr("No drafts yet. Run scripts/draft-study-guides.ts to create them.")}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <ul className="max-h-[70vh] space-y-1 overflow-y-auto rounded-lg border border-line bg-surface p-2">
            {guides.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(g.id);
                    setEditing(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                    g.id === selectedId ? 'bg-accent-subtle text-primary' : 'text-secondary hover:bg-surface-raised'
                  }`}
                >
                  {g.status === 'published'
                    ? <CheckCircle2 className="h-4 w-4 shrink-0 text-accent-text" aria-label={tr("Published")} />
                    : <Eye className="h-4 w-4 shrink-0 text-muted" aria-label={tr("Draft")} />}
                  <span className="truncate">{g.topic}</span>
                </button>
              </li>
            ))}
          </ul>
          <section className="min-w-0 rounded-lg border border-line bg-surface p-5">
            {!selected ? (
              <p className="text-sm text-muted">{tr("Choose a topic to review.")}</p>
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <h3 className="mr-auto text-lg font-bold text-primary">
                    {selected.topic}
                    {selected.hlOnly && <span className="ml-2 text-xs font-semibold text-secondary">{tr("HL only")}</span>}
                  </h3>
                  {editing ? (
                    <>
                      <button type="button" disabled={busy} onClick={() => save({ bodyMd: draft })} className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
                        <Save className="h-4 w-4" /> {tr("Save")}
                      </button>
                      <button type="button" onClick={() => setEditing(false)} className="rounded-md border border-line px-3 py-1.5 text-sm text-secondary">{tr("Cancel")}</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => { setDraft(selected.bodyMd); setEditing(true); }} className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm text-secondary">
                      <Pencil className="h-4 w-4" /> {tr("Edit")}
                    </button>
                  )}
                  {selected.status === 'published' ? (
                    <button type="button" disabled={busy} onClick={() => save({ status: 'draft' })} className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm text-secondary disabled:opacity-50">
                      <Undo2 className="h-4 w-4" /> {tr("Unpublish")}
                    </button>
                  ) : (
                    <button type="button" disabled={busy || editing} onClick={() => save({ status: 'published' })} className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
                      <CheckCircle2 className="h-4 w-4" /> {tr("Publish")}
                    </button>
                  )}
                </div>
                <p className="mb-3 text-xs text-muted">
                  {selected.status === 'published' ? tr('Published') : tr('Draft')} {tr("· drafted by")} {selected.model ?? tr('unknown model')}
                  {selected.reviewedAt ? `${tr(" · last reviewed ")}${new Date(selected.reviewedAt).toLocaleString()}` : tr(' · not reviewed yet')}
                </p>
                {editing ? (
                  <textarea
                    aria-label={tr("Guide Markdown")}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    className="h-[60vh] w-full rounded-md border border-strong bg-surface-raised p-3 font-mono text-xs text-primary"
                  />
                ) : (
                  <div className="text-sm text-primary"><FormattedMessage content={selected.bodyMd} /></div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
