'use client';
import { useTranslations } from '@/app/components/Language';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Loader2, Sparkles } from 'lucide-react';
import { Button } from './ui';
import {
  CUSTOM_PROMPT_MAX, paperListLabel, suggestedMinutes, topicListLabel,
  type CustomOptions, type CustomRequest,
} from '@/lib/custom-paper';

/**
 * A paper built from the student's own choice of papers and topics.
 *
 * The box at the top only fills in the controls under it: the student sees what
 * was understood and can correct it before anything is built, and someone with
 * no AI access can ignore the box and use the controls.
 */

const DEFAULT_MARKS = 60;

type Match = { paperNumber: number; questions: number; marks: number };

type Settings = {
  paperNumbers: number[];
  topics: string[];
  totalMarks: number;
  /** Null follows the real papers' pace; a number is the student's own. */
  minutes: number | null;
};

const START: Settings = { paperNumbers: [], topics: [], totalMarks: DEFAULT_MARKS, minutes: null };

/** Everything the custom form holds, so the page's own Generate button can use it. */
export function useCustomPaper(subjectCode: string, active: boolean) {
  const tr = useTranslations();
  const [options, setOptions] = useState<CustomOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(START);
  const [prompt, setPrompt] = useState('');
  /** The text the controls currently reflect; typing more makes it out of date. */
  const [readPrompt, setReadPrompt] = useState('');
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [cannotDo, setCannotDo] = useState<string[]>([]);
  const [matches, setMatches] = useState<Match[] | null>(null);

  const load = useCallback(async (level: string | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ subjectCode, ...(level ? { level } : {}) });
    const res = await fetch(`/api/mock-exams/custom?${query}`, { signal });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || tr('Could not load the topics for this subject'));
    return data.options as CustomOptions;
  }, [subjectCode, tr]);

  // Topics and papers are per subject, so a new subject starts the form again.
  useEffect(() => {
    if (!active || !subjectCode) return;
    const abort = new AbortController();
    (async () => {
      try {
        const next = await load(null, abort.signal);
        setOptions(next);
        setLoadError(null);
        setSettings(START);
        setReadPrompt('');
        setCannotDo([]);
      } catch (error) {
        if (abort.signal.aborted) return;
        setOptions(null);
        setLoadError(error instanceof Error ? error.message : tr('Could not load the topics for this subject'));
      }
    })();
    return () => abort.abort();
  }, [active, subjectCode, load, tr]);

  const { paperNumbers, topics } = settings;
  const level = options?.level ?? null;

  // How many questions the choices match, a moment after the last change.
  useEffect(() => {
    if (!active || !subjectCode) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      if (paperNumbers.length === 0) { setMatches(null); return; }
      try {
        const res = await fetch('/api/mock-exams/custom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subjectCode, level, paperNumbers, topics }),
          signal: abort.signal,
        });
        const data = await res.json();
        setMatches(res.ok ? data.matches : null);
      } catch {
        // The count is a help, not a gate: generating still works without it.
        if (!abort.signal.aborted) setMatches(null);
      }
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [active, subjectCode, level, paperNumbers, topics]);

  const changeLevel = async (next: string) => {
    try {
      const loaded = await load(next);
      const papers = new Set(loaded.papers.map((paper) => paper.paperNumber));
      const known = new Set(loaded.groups.flatMap((group) => group.topics));
      setOptions(loaded);
      setSettings((current) => ({
        ...current,
        paperNumbers: current.paperNumbers.filter((number) => papers.has(number)),
        topics: current.topics.filter((topic) => known.has(topic)),
      }));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : tr('Could not load that level'));
    }
  };

  const readRequest = async () => {
    const request = prompt.trim();
    if (!request || reading) return;
    setReading(true);
    setReadError(null);
    try {
      const res = await fetch('/api/mock-exams/custom/interpret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectCode, level, request }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.settings) throw new Error(data?.error || tr('Could not read that. Set the paper up below.'));
      const read = data.settings as CustomRequest;
      setOptions(data.options);
      setSettings({
        paperNumbers: read.paperNumbers,
        topics: read.topics,
        totalMarks: read.totalMarks ?? DEFAULT_MARKS,
        minutes: read.durationMinutes,
      });
      setCannotDo(read.cannotDo);
      setReadPrompt(request);
    } catch (error) {
      setReadError(error instanceof Error ? error.message : tr('Could not read that. Set the paper up below.'));
    } finally {
      setReading(false);
    }
  };

  const chosenPapers = options?.papers.filter((paper) => paperNumbers.includes(paper.paperNumber)) ?? [];
  const minutes = settings.minutes ?? suggestedMinutes(chosenPapers, settings.totalMarks);

  return {
    options, loadError, settings, setSettings, changeLevel,
    prompt, setPrompt, readRequest, reading, readError, cannotDo,
    /** Typed but not yet turned into settings. */
    unread: prompt.trim() !== '' && prompt.trim() !== readPrompt,
    wasRead: readPrompt !== '' && prompt.trim() === readPrompt,
    matches, minutes,
    ready: options !== null && paperNumbers.length > 0,
    body: { level, paperNumbers, topics, totalMarks: settings.totalMarks, durationMinutes: minutes },
  };
}

export type CustomPaper = ReturnType<typeof useCustomPaper>;

const chip = (on: boolean) => `rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
  on ? 'bg-accent text-white border-transparent' : 'bg-surface text-secondary border-strong hover:border-accent'
}`;

function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const tr = useTranslations();
  return (
    // A fieldset is as wide as its content by default, which overflows a phone.
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-secondary">{tr(label)}</legend>
      {children}
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </fieldset>
  );
}

export default function CustomPaperBuilder({ paper }: { paper: CustomPaper }) {
  const tr = useTranslations();
  const { options, settings, setSettings, matches } = paper;
  const [open, setOpen] = useState<string | null>(null);

  if (paper.loadError) return <p className="text-sm text-danger">{paper.loadError}</p>;
  if (!options) {
    return (
      <p className="flex items-center gap-2 py-4 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading papers and topics…")}
      </p>
    );
  }

  const chosen = new Set(settings.topics);
  const toggleTopics = (names: string[], on: boolean) => setSettings((current) => {
    const next = new Set(current.topics);
    for (const name of names) if (on) next.add(name); else next.delete(name);
    return { ...current, topics: options.groups.flatMap((group) => group.topics).filter((topic) => next.has(topic)) };
  });
  const togglePaper = (number: number) => setSettings((current) => ({
    ...current,
    paperNumbers: current.paperNumbers.includes(number)
      ? current.paperNumbers.filter((n) => n !== number)
      : [...current.paperNumbers, number].sort((a, b) => a - b),
  }));

  const available = matches?.reduce((sum, match) => sum + match.marks, 0) ?? 0;
  const empty = matches?.filter((match) => match.questions === 0).map((match) => match.paperNumber) ?? [];
  // A subject with no numbered syllabus has one list, so there is nothing to open.
  const single = options.groups.length === 1;

  const topicBoxes = (topics: string[]) => (
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
      {topics.map((topic) => (
        <label key={topic} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-sm text-secondary hover:bg-surface-hover">
          <input
            type="checkbox"
            checked={chosen.has(topic)}
            onChange={(event) => toggleTopics([topic], event.target.checked)}
            className="mt-0.5 accent-[var(--accent)]"
          />
          <span>{topic}</span>
        </label>
      ))}
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="custom-paper-prompt" className="mb-1.5 block text-sm font-medium text-secondary">
          {tr("Describe the paper you want")}
        </label>
        <textarea
          id="custom-paper-prompt"
          rows={2}
          maxLength={CUSTOM_PROMPT_MAX}
          value={paper.prompt}
          onChange={(event) => paper.setPrompt(event.target.value)}
          onKeyDown={(event) => {
            // Enter also confirms a Chinese input method's suggestion; leave that one alone.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void paper.readRequest();
            }
          }}
          placeholder={tr("e.g. Paper 2 and Paper 3 combined, only calculus, 80 marks. 中文也可以。")}
          className="w-full resize-y rounded-lg border border-strong bg-surface px-3 py-2.5 text-sm text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-ring/25"
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            icon={Sparkles}
            disabled={!paper.unread || paper.reading}
            onClick={() => void paper.readRequest()}
          >
            {paper.reading ? tr('Reading…') : tr('Fill in the settings')}
          </Button>
          <p className="text-xs text-muted">{tr("AI fills in the settings below. The questions are all real past questions.")}</p>
        </div>
        <div aria-live="polite">
          {paper.readError && <p className="mt-2 text-sm text-danger">{paper.readError}</p>}
          {paper.wasRead && (
            <p className="mt-2 text-sm text-secondary">
              {settings.paperNumbers.length > 0
                ? `${tr("Set to ")}${paperListLabel(settings.paperNumbers)}, ${topicListLabel(options.groups, settings.topics)}${tr(". Check it below, then generate.")}`
                : tr('You did not name a paper. Choose at least one below.')}
            </p>
          )}
          {paper.cannotDo.length > 0 && (
            <p className="mt-1 text-sm text-warning">{tr("Not possible here:")} {paper.cannotDo.join('; ')}</p>
          )}
        </div>
      </div>

      {options.levels.length > 1 && (
        <Group label={tr("Level")}>
          <div className="flex flex-wrap gap-2">
            {options.levels.map((level) => (
              <button key={level} type="button" aria-pressed={options.level === level}
                onClick={() => void paper.changeLevel(level)} className={chip(options.level === level)}>
                {level}
              </button>
            ))}
          </div>
        </Group>
      )}

      <Group label={tr("Papers to draw from")} hint={settings.paperNumbers.length === 0 ? tr('Choose at least one. Choose more to combine them.') : tr('Choose more than one to combine them.')}>
        <div className="flex flex-wrap gap-2">
          {options.papers.map(({ paperNumber }) => {
            const on = settings.paperNumbers.includes(paperNumber);
            return (
              <button key={paperNumber} type="button" aria-pressed={on} onClick={() => togglePaper(paperNumber)} className={chip(on)}>
                {tr("Paper")} {paperNumber}
              </button>
            );
          })}
        </div>
      </Group>

      {options.groups.length > 0 && (
        <Group label={tr("Topics")} hint={settings.topics.length === 0 ? tr('None chosen: questions come from every topic.') : undefined}>
          {single ? topicBoxes(options.groups[0].topics) : (
            <div className="divide-y divide-line rounded-lg border border-line">
              {options.groups.map((group) => {
                const count = group.topics.filter((topic) => chosen.has(topic)).length;
                const expanded = open === group.key;
                return (
                  <div key={group.key}>
                    <div className="flex items-center gap-2 px-3 py-2">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm font-medium text-primary">
                        <input
                          type="checkbox"
                          checked={count === group.topics.length}
                          ref={(box) => { if (box) box.indeterminate = count > 0 && count < group.topics.length; }}
                          onChange={(event) => toggleTopics(group.topics, event.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>{tr(group.label)}</span>
                      </label>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? tr('Hide') : tr('Show')}${tr(" the topics in ")}${group.label}`}
                        onClick={() => setOpen(expanded ? null : group.key)}
                        className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-hover hover:text-secondary"
                      >
                        {count > 0 ? `${count}${tr(" of ")}${group.topics.length}` : `${group.topics.length}${tr(" topics")}`}
                        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                    {expanded && <div className="px-3 pb-3">{topicBoxes(group.topics)}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </Group>
      )}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-secondary">{tr("Total marks:")} {settings.totalMarks}</span>
          <input
            type="range" min={20} max={160} step={5} value={settings.totalMarks}
            onChange={(event) => setSettings((current) => ({ ...current, totalMarks: Number(event.target.value) }))}
            className="w-full accent-[var(--accent)]"
          />
        </label>
        <div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-secondary">{tr("Time:")} {paper.minutes} {tr("min")}</span>
            <input
              type="range" min={10} max={240} step={5} value={paper.minutes}
              onChange={(event) => setSettings((current) => ({ ...current, minutes: Number(event.target.value) }))}
              className="w-full accent-[var(--accent)]"
            />
          </label>
          {settings.minutes === null
            ? <p className="text-xs text-muted">{tr("Follows the pace of the real papers.")}</p>
            : (
              <button type="button" onClick={() => setSettings((current) => ({ ...current, minutes: null }))}
                className="text-xs text-accent-text hover:underline">
                {tr("Use the real papers’ pace")}
              </button>
            )}
        </div>
      </div>

      {matches && settings.paperNumbers.length > 0 && (
        <p className="text-sm text-secondary" aria-live="polite">
          {matches.map((match) => `${tr('Paper')} ${match.paperNumber}: ${match.questions} ${tr('matching questions')}`).join(' · ')}.
          {available === 0
            ? tr(' Add a paper or more topics.')
            : available < settings.totalMarks
              ? `${tr(" They hold ")}${available}${tr(" marks, so the paper will probably be shorter than ")}${settings.totalMarks}.`
              : empty.length > 0
                ? ` ${paperListLabel(empty)}${tr(" may have nothing to add.")}`
                : ''}
        </p>
      )}
    </div>
  );
}
