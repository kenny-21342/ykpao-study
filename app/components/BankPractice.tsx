'use client';
import { useTranslations } from '@/app/components/Language';

/* eslint-disable @next/next/no-img-element */

/**
 * The Practice tab, sourced from the crop-first question bank.
 *
 * Students see the question as it was printed: a stack of image strips cut
 * from the original paper, with the answer space and page furniture removed.
 * That is deliberate. A transcription of a physics question is a lossy copy of
 * it — diagrams, tables, graphs and notation are exactly what a past paper is
 * made of — so the crop is the faithful artefact and the text, where it
 * exists, serves the routes that reason about a question rather than show it.
 *
 * Which means most of what this component does is get out of the way of an
 * image. The one piece of real logic is the transcription gate: see
 * `AssistancePanel`.
 */
import { useEffect, useRef, useState } from 'react';
import PreviewNotice from './PreviewNotice';
import SyllabusProgress from './SyllabusProgress';
import StudyGuideDialog from './StudyGuideDialog';
import { useSession } from 'next-auth/react';
import { CheckCircle2, EyeOff, GraduationCap, Loader2, Search, Star, Trophy } from 'lucide-react';
import BankQuestionCard from './BankQuestionView';
import CompetitionVault from './CompetitionVault';
import FormattedMessage from './FormattedMessage';
import { useScreenContext } from './ScreenContext';
import type { BankQuestionView, BankStrip } from '@/lib/bank-questions';
import {
  EMPTY_MEMORY, memoryKey, parseMemory, serializeMemory, type PracticeFilterMemory,
} from '@/lib/practice-filter-memory';
import { PageHeader } from './ui';

type Filters = {
  subjects: Array<{ id: number; code: string; name: string }>;
  years: number[];
  sessions: string[];
  paperNumbers: number[];
  variants: number[];
  timezones: string[];
  topics: string[];
};

type Summary = {
  id: number;
  rootNumber: number;
  totalMarks: number | null;
  hasText: boolean;
  hasMarkScheme: boolean;
  done: boolean;
  /** One line on what the question asks; null until the summary pass reaches it. */
  summary: string | null;
  glimpse: {
    topics: string[];
    tags: string[];
    commandTerms: string[];
    difficulty: number | null;
    difficultyReason: string | null;
    parts: Array<{ label: string; marks: number | null; topic: string | null; difficulty: number | null }>;
  };
  thumbnail: BankStrip | null;
  paper: {
    id: number;
    /** Display name, e.g. "Biology (IGCSE)". */
    subject: string;
    /** Syllabus code, e.g. "0610" -- what scoping wants. The server has always
     *  sent it; this type simply did not declare it, so the screen context
     *  reached for `subject` and told the tutor the course was "Biology
     *  (IGCSE)". */
    subjectCode: string;
    year: number;
    session: string;
    paperNumber: number;
    variant: number;
    /** Readable question code, e.g. "21M.1SL.TZ1.22" -- what the search box accepts. */
    code: string;
  };
};

type FullQuestion = BankQuestionView & { paper: Summary['paper'] };

const EMPTY_FILTERS: Filters = {
  subjects: [], years: [], sessions: [], paperNumbers: [], variants: [], timezones: [], topics: [],
};

/** "s" and "w" are how the corpus stores it; neither is what to show. */
function sessionLabel(session: string): string {
  if (session === 's') return 'May/June';
  if (session === 'w') return 'Oct/Nov';
  if (session === 'm') return 'Feb/March';
  return session;
}

type ListFilters = {
  scope: string; subject: string; year: string; session: string; paperNumber: string;
  variant: string; timezone: string; levels: string; sort: '' | 'easiest' | 'hardest';
  topic: string; search: string; onlyBookmarked: boolean; hideDone: boolean;
};

/** The list request for a set of filters; shared by the list and "select all matching". */
function listQuery(filters: ListFilters, page: number, limit: number): URLSearchParams {
  const params = new URLSearchParams({ page: String(page), limit: String(limit), scope: filters.scope });
  if (filters.subject) params.set('subject', filters.subject);
  if (filters.year) params.set('year', filters.year);
  if (filters.session) params.set('session', filters.session);
  if (filters.paperNumber) params.set('paper', filters.paperNumber);
  if (filters.variant) params.set('variant', filters.variant);
  if (filters.timezone) params.set('tz', filters.timezone);
  if (filters.levels) params.set('levels', filters.levels);
  if (filters.sort) params.set('sort', filters.sort);
  if (filters.topic) params.set('topic', filters.topic);
  // A search needs a subject; the box is disabled without one, and this keeps
  // a stale value from a restored session from reaching the server alone.
  if (filters.search && filters.subject) params.set('q', filters.search);
  if (filters.onlyBookmarked) params.set('bookmarked', '1');
  if (filters.hideDone) params.set('hideDone', '1');
  return params;
}

/** Most questions one worksheet may hold; matches the server's limit. */
const EXPORT_MAX = 100;

type ExportResult = {
  url: string; filename: string; pages: number; questions: number; requested: number;
  withoutMarkScheme: number; missingImages: number;
};

/** The tagging rubric's names, so the number means the same thing everywhere. */
const DIFFICULTY_NAMES = ['', 'Recall', 'Routine', 'Method selection', 'Synthesis', 'Extension'];

/** Toggle `value` in a comma-list string, keeping the list sorted and unique. */
function toggleInList(list: string, value: string): string {
  const items = list ? list.split(',') : [];
  const next = items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
  return next.sort().join(',');
}

/**
 * A row of toggle chips for a multi-select filter.
 *
 * Chips rather than a multi-select <select>: a native one needs ctrl/cmd-click,
 * which a phone cannot do, and these lists are three to seven items long.
 */
function ChipGroup({
  label, options, value, onChange,
}: {
  label: string;
  options: Array<{ value: string; label: string; title?: string }>;
  value: string;
  onChange: (next: string) => void;
}) {
  const tr = useTranslations();
  const chosen = value ? value.split(',') : [];
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={tr(label)}>
      <span className="w-16 text-xs text-secondary">{tr(label)}</span>
      {options.map((option) => {
        const on = chosen.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            aria-label={option.title ? `${label} ${option.label}: ${option.title}` : `${label} ${option.label}`}
            title={tr(option.title)}
            onClick={() => onChange(toggleInList(value, option.value))}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${
              on ? 'border-transparent bg-accent text-white' : 'border-strong text-secondary hover:bg-surface-hover'
            }`}
          >
            {tr(option.label)}
          </button>
        );
      })}
    </div>
  );
}

function hasGlimpse(glimpse: Summary['glimpse']): boolean {
  return (
    glimpse.topics.length > 0 || glimpse.tags.length > 0 || glimpse.commandTerms.length > 0 ||
    glimpse.difficulty !== null || glimpse.difficultyReason !== null || glimpse.parts.length > 0
  );
}

function paperLabel(paper: Summary['paper'], tr: ReturnType<typeof useTranslations>): string {
  // Cambridge numbers its papers 1/1, 4/2 ... ; an IB paper's variant is the
  // letter of paper 1A / 1B (the same reading `formatQuestionCode` uses), so
  // "Paper 1/1" under an IB code like 25M.1ASL read as the wrong paper.
  const cambridge = /^\d{4}$/.test(paper.subjectCode);
  const variant = paper.variant
    ? cambridge ? `/${paper.variant}` : String.fromCharCode(64 + paper.variant)
    : '';
  return `${paper.year} ${tr(sessionLabel(paper.session))} · ${tr('Paper')} ${paper.paperNumber}${variant}`;
}

/**
 * Hints and AI marking, when the question has been transcribed.
 *
 * These read the question, they do not display it, so they need its text and
 * cannot work from an image. The crop-only corpus run produced every published
 * question at no model cost and left `bodyMd` empty; transcription is a
 * separate paid pass that fills it in subject by subject.
 *
 * So the controls are hidden rather than shown-and-broken. Offering a hint
 * button that always fails teaches a student the feature is broken; showing
 * nothing, with one line saying why, is honest and leaves the page usable. As
 * transcription lands the controls appear for the questions that have it, with
 * no change here.
 */
function AssistancePanel({ question }: { question: FullQuestion }) {
  const tr = useTranslations();
  // Hints are kept per sub-part: a question with parts (a), (b), (c) needs a
  // nudge on one of them, not an essay about the whole thing. A single-part
  // question uses the empty key.
  const parts = question.parts ?? [];
  const [activePart, setActivePart] = useState<string>(parts[0]?.label ?? '');
  const [hintsByPart, setHintsByPart] = useState<Record<string, Array<{ level: number; text: string }>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const partKey = parts.length > 0 ? activePart : '';
  const hints = hintsByPart[partKey] ?? [];

  if (!question.hasText) {
    // A keyed question *is* marked automatically -- against the stored answer
    // letter, which needs no transcript. Saying otherwise under a question that
    // just came back "Correct." reads as the app not knowing what it did.
    const keyed = Boolean(question.markScheme?.answerLetter);
    // "Not available yet" alone read as broken-and-coming-soon, sitting
    // directly beneath a self-marking widget that is in fact the intended
    // flow -- so the two messages undercut each other. Name the reason (this
    // question is stored as an image of the printed paper) and present marking
    // it yourself as the way it works, not as a consolation.
    return (
      <p className="px-4 py-3 text-xs text-muted">
        {keyed
          ? tr('This question is stored as a scan of the printed paper, so hints aren\u2019t available for it. Your answer is still marked against the answer key.')
          : tr('This question is stored as a scan of the printed paper, so it can\u2019t be marked automatically. Answer it, then mark yourself against the mark scheme below \u2014 that is how the bank is designed to be used.')}
      </p>
    );
  }

  const requestHint = async () => {
    const asked = partKey;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/hint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bankQuestionId: question.id,
          level: hints.length + 1,
          ...(asked ? { partLabel: asked } : {}),
          // So the next hint builds on these rather than restating them.
          previousHints: hints.map((hint) => hint.text),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || tr('Could not fetch a hint'));
      setHintsByPart((current) => {
        const existing = current[asked] ?? [];
        return { ...current, [asked]: [...existing, { level: existing.length + 1, text: data.hint }] };
      });
    } catch (hintError) {
      setError((hintError as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const what = parts.length > 0 ? `part ${activePart}` : '';
  return (
    <div className="space-y-2 px-4 py-3">
      {parts.length > 1 && (
        <div role="tablist" aria-label={tr("Which part do you want a hint for?")} className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">{tr("Hint for")}</span>
          {parts.map((part) => {
            const count = (hintsByPart[part.label] ?? []).length;
            return (
              <button
                key={part.label}
                type="button"
                role="tab"
                aria-selected={activePart === part.label}
                onClick={() => { setActivePart(part.label); setError(null); }}
                className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                  activePart === part.label
                    ? 'border-accent bg-accent-subtle text-accent-text'
                    : 'border-strong text-secondary hover:bg-surface-hover'
                }`}
              >
                {tr(part.label)}
                {part.marks ? <span className="ml-1 font-normal text-muted">[{part.marks}]</span> : null}
                {count > 0 ? <span className="ml-1 text-warning">{'\u2022'.repeat(Math.min(count, 3))}</span> : null}
              </button>
            );
          })}
        </div>
      )}
      {hints.map((hint) => (
        // The model answers in markdown and LaTeX (bold, numbered steps,
        // \(T\cos\theta\)). Printed as a plain string, all of that showed as
        // raw punctuation and the steps ran together in one paragraph -- the
        // legacy browser renders the same hint through FormattedMessage.
        <div key={hint.level} className="rounded-md border border-warning-border bg-surface px-3 py-2">
          <p className="mb-1 text-[10px] font-bold uppercase text-warning">
            {tr("Hint")} {hint.level}{what ? ` \u00b7 ${what}` : ''}
          </p>
          <div className="text-sm text-secondary">
            <FormattedMessage content={hint.text} />
          </div>
        </div>
      ))}
      {error && <p className="text-sm text-danger">{tr(error)}</p>}
      <button
        type="button"
        onClick={requestHint}
        disabled={loading || hints.length >= 3}
        className="inline-flex items-center gap-2 rounded-md border border-strong px-3 py-1.5 text-sm text-secondary hover:bg-surface-hover disabled:opacity-50"
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {hints.length === 0
          ? (what ? `${tr("Get a hint for ")}${what}` : tr('Get a hint'))
          : hints.length >= 3 ? tr('No more hints') : tr('Another hint')}
      </button>
    </div>
  );
}

export default function BankPractice({
  initialQuestionId = null,
  initialSubjectCode = null,
  initialTopic = null,
  onSubjectApplied,
  onQuestionOpened,
}: {
  /**
   * Open straight onto this bank question, for a deep link from search.
   *
   * Search results used to carry `qid`, which routes to the legacy text-bank
   * browser -- a different table with an independent id space, so a result
   * opened an unrelated question or none at all. The bank needs its own entry
   * point rather than borrowing that one.
   */
  initialQuestionId?: number | null;
  /**
   * Open with this syllabus code ("0625") already chosen, for the course cards
   * on the dashboard. A code rather than the bank's own subject id because the
   * caller has the code and does not know the id -- that mapping lives in the
   * bank's filter list, which this component is already loading.
   */
  initialSubjectCode?: string | null;
  /** A topic to filter to once `initialSubjectCode` is selected. */
  initialTopic?: string | null;
  /** Fired once the code has been applied, so the caller can stop resending it. */
  onSubjectApplied?: () => void;
  onQuestionOpened?: () => void;
} = {}) {
  const tr = useTranslations();
  const { data: authSession, status: sessionStatus } = useSession();
  const userId = authSession?.user?.id ?? null;
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [subject, setSubject] = useState('');
  const [year, setYear] = useState('');
  const [session, setSession] = useState('');
  const [paperNumber, setPaperNumber] = useState('');
  const [variant, setVariant] = useState('');
  const [timezone, setTimezone] = useState('');
  const [levels, setLevels] = useState('');
  const [sort, setSort] = useState<'' | 'easiest' | 'hardest'>('');
  const [page, setPage] = useState(1);
  /**
   * Whose subjects to browse.
   *
   * A student is enrolled in their own courses, so 'enrolled' is the useful
   * default -- but it is also a hard filter, and without a way out of it the
   * other 70 subjects in the bank are unreachable. Someone enrolled only in
   * IGCSE courses would conclude the bank has no IB or A Level papers at all,
   * when it holds tens of thousands.
   */
  const [scope, setScope] = useState<'enrolled' | 'all'>('enrolled');
  /**
   * The syllabus code a course card asked for, still waiting to be resolved
   * against the bank's subject list. A ref because the filter fetch reads it
   * and clearing it must not re-run that fetch.
   */
  const pendingSubjectCode = useRef(initialSubjectCode);
  const pendingTopic = useRef(initialTopic);
  const [topic, setTopic] = useState('');
  const [guideId, setGuideId] = useState<number | null>(null);
  /** What is in the search box, and the trimmed value the list was last asked for. */
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  /** Why a search returned nothing, when the server can say (e.g. an SL code under an HL subject). */
  const [notice, setNotice] = useState<string | null>(null);
  /** Question ids whose Peek is open. Not remembered: it is a glance, not a setting. */
  const [peeking, setPeeking] = useState<Set<number>>(new Set());

  /** Worksheet export: what is ticked, and the state of the dialog. */
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [exportTitle, setExportTitle] = useState(tr('Practice worksheet'));
  const [exportMarkScheme, setExportMarkScheme] = useState(false);
  const [exportOnePerPage, setExportOnePerPage] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [selectBusy, setSelectBusy] = useState(false);
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  /** Ids the signed-in user has starred, so a list row can draw a filled star. */
  const [bookmarked, setBookmarked] = useState<Set<number>>(new Set());

  const [questions, setQuestions] = useState<Summary[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [practiceSurface, setPracticeSurface] = useState<'formal' | 'competitions'>('formal');
  const [selected, setSelected] = useState<FullQuestion | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  /** Set when Next/Previous inside a question has to turn the list page. */
  const openAfterLoadRef = useRef<'first' | 'last' | null>(null);
  /** The open question's scroll container, reset to the top on Next/Previous. */
  const questionScrollRef = useRef<HTMLDivElement | null>(null);
  /** `openQuestion`, for the list loader above where it is declared. */
  const openQuestionRef = useRef<(id: number) => Promise<void>>(async () => {});

  /*
   * Filter memory. See lib/practice-filter-memory.ts for why it exists.
   *
   * `restored` gates every fetch below: restoring sets the subject, topic and
   * page in one go, and a request already in flight for the *default* filters
   * would resolve afterwards and, among other things, clear a restored topic
   * (the topic list is empty when no subject is chosen).
   */
  const [restored, setRestored] = useState(false);
  const restoreStarted = useRef(false);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  /** Latest list scroll offset. A ref: it changes on every scroll tick. */
  const scrollTopRef = useRef(0);
  /** A scroll offset waiting for the list to be on screen and loaded. */
  const pendingScrollRef = useRef<number | null>(null);
  const memoryRef = useRef<PracticeFilterMemory | null>(null);
  /** The account the memory was restored for; nothing is written under another. */
  const restoredUserRef = useRef<string | null>(null);

  useEffect(() => {
    // A second course card sends a different code; re-arm so the next filter
    // response applies it.
    if (initialSubjectCode) pendingSubjectCode.current = initialSubjectCode;
    pendingTopic.current = initialTopic;
  }, [initialSubjectCode, initialTopic]);

  useEffect(() => {
    // Signed-out users simply have none; a 401 here is not an error worth
    // surfacing, it just means no stars are drawn.
    fetch('/api/bank/bookmarks')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setBookmarked(new Set<number>(data.questionIds ?? [])))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    // Refetched when the subject changes, not only the scope: topics are
    // per-subject, so the list has to follow the selection. Without this the
    // control offered all 256 topics in the corpus whatever was on screen.
    if (!restored) return;
    // Ignore a response that a newer subject/scope has already superseded;
    // otherwise an old answer can land last and overwrite the topics list (and,
    // through the reset below, a topic that was just restored).
    let cancelled = false;
    const params = new URLSearchParams({ scope });
    if (subject) params.set('subject', subject);
    // Topics follow the exam year: a syllabus changes between years.
    if (subject && year) params.set('year', year);
    fetch(`/api/bank/questions?action=filters&${params}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data || cancelled) return;
        setFilters({ ...EMPTY_FILTERS, ...data });
        // A topic chosen under the previous subject usually does not exist
        // under the new one, and leaving it set filters the list down to
        // nothing while the control still displays a plausible-looking choice.
        setTopic((current) => (current && !(data.topics ?? []).includes(current) ? '' : current));

        /*
         * Resolve a syllabus code handed in by a course card.
         *
         * The select is keyed on the bank's own subject id and the caller only
         * knows the code, so the translation needs this list. Done here rather
         * than in an effect watching `filters`, which would be a setState
         * cascading off another render.
         *
         * A code that is not in the list while scoped to the student's own
         * courses widens the scope once and resolves on the refetch -- that is
         * a link to a subject they are not enrolled in, and quietly showing
         * them the unfiltered bank would look like the link was ignored.
         */
        if (!pendingSubjectCode.current) return;
        const wanted = pendingSubjectCode.current;
        // Mock exams store IB subjects as "ib-physics"; the bank as "physics".
        const bare = (code: string) => code.toLowerCase().replace(/^ib-/, '');
        const match = (data.subjects ?? []).find(
          (option: Filters['subjects'][number]) => bare(option.code) === bare(wanted),
        );
        if (match) {
          pendingSubjectCode.current = null;
          setSubject(String(match.id));
          if (pendingTopic.current) {
            setTopic(pendingTopic.current);
            pendingTopic.current = null;
          }
          setPage(1);
          onSubjectApplied?.();
        } else if (scope === 'enrolled') {
          setScope('all');
        } else {
          // In neither scope: nothing to select, so stop trying.
          pendingSubjectCode.current = null;
          onSubjectApplied?.();
        }
      })
      .catch(() => {
        if (!cancelled) setFilters(EMPTY_FILTERS);
      });
    return () => {
      cancelled = true;
    };
  }, [scope, subject, year, onSubjectApplied, restored]);


  useEffect(() => {
    // The bank needs a session, so there is nothing to ask for until we have
    // one. Fetching while `loading` would also fire a 401 on first paint for
    // every signed-in student, before the session resolves.
    if (sessionStatus !== 'authenticated' || !restored) return;

    // `stale` guards against responses arriving out of order. Changing two
    // filters quickly starts two requests, and the first one can answer last;
    // without this the older result overwrites the newer and the list stops
    // matching the controls above it.
    let stale = false;
    const controller = new AbortController();

    const params = listQuery(
      { scope, subject, year, session, paperNumber, variant, timezone, levels, sort, topic, search, onlyBookmarked, hideDone },
      page,
      20,
    );

    (async () => {
      try {
        const res = await fetch(`/api/bank/questions?${params}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        if (stale) return;
        if (!res.ok) throw new Error(data?.error || tr('Could not load questions'));
        setQuestions(data.questions ?? []);
        setTotal(data.total ?? 0);
        // Stepping past the end (or start) of a page from inside a question
        // turned the page; open the question it was heading for.
        const after = openAfterLoadRef.current;
        if (after) {
          openAfterLoadRef.current = null;
          const list: Summary[] = data.questions ?? [];
          const target = after === 'first' ? list[0] : list[list.length - 1];
          if (target) void openQuestionRef.current(target.id);
        }
        setNotice(data.notice ?? null);
        setListError(null);
      } catch (error) {
        // An aborted request is this effect superseding itself, not a failure.
        if (stale || (error as Error).name === 'AbortError') return;
        setListError((error as Error).message);
        setQuestions([]);
      } finally {
        if (!stale) setListLoading(false);
      }
    })();

    return () => {
      stale = true;
      controller.abort();
    };
  }, [page, subject, year, session, paperNumber, variant, timezone, levels, sort, scope, topic, search, onlyBookmarked, hideDone, sessionStatus, restored, tr]);

  // Typing searches 300 ms after the last keystroke. The guard against `search`
  // matters on restore: both start equal, and without it this would fire once
  // and put a restored page 3 back on page 1.
  useEffect(() => {
    if (!restored) return;
    const next = searchInput.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setPage(1);
      setSelected(null);
      setListLoading(true);
      scrollTopRef.current = 0;
      pendingScrollRef.current = null;
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, search, restored]);

  // Any filter change invalidates the current page number: page 7 of the old
  // result set is rarely page 7 of the new one, and is often past its end.
  const changeFilter = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setPage(1);
    setSelected(null);
    setListLoading(true);
    scrollTopRef.current = 0;
    pendingScrollRef.current = null;
  };

  /**
   * Star or unstar, updating the set before the request returns.
   *
   * A star is a one-tap action on a list of images; waiting for a round trip
   * to fill it in reads as the tap not registering. If the request fails the
   * change is put back, so the UI never claims something the server rejected.
   */
  const toggleBookmark = async (id: number) => {
    const wasBookmarked = bookmarked.has(id);
    setBookmarked((current) => {
      const next = new Set(current);
      if (wasBookmarked) next.delete(id);
      else next.add(id);
      return next;
    });

    try {
      const res = wasBookmarked
        ? await fetch(`/api/bank/bookmarks?questionId=${id}`, { method: 'DELETE' })
        : await fetch('/api/bank/bookmarks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ questionId: id }),
          });
      if (!res.ok) throw new Error(tr('rejected'));
    } catch {
      setBookmarked((current) => {
        const next = new Set(current);
        if (wasBookmarked) next.add(id);
        else next.delete(id);
        return next;
      });
    }
  };


  const openQuestion = async (id: number) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/bank/questions?action=question&id=${id}`);
      const data = await res.json();
      if (res.ok) setSelected(data.question);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    openQuestionRef.current = openQuestion;
  });

  // Continuous practice: step through the current filtered list without going
  // back to it, turning the page at either end.
  const selectedIndex = selected ? questions.findIndex((item) => item.id === selected.id) : -1;
  const lastPageNumber = Math.max(1, Math.ceil(total / 20));
  const hasPrevQuestion = selectedIndex > 0 || (selectedIndex === 0 && page > 1);
  const hasNextQuestion =
    selectedIndex >= 0 && (selectedIndex < questions.length - 1 || page < lastPageNumber);
  const stepQuestion = (direction: 1 | -1) => {
    if (selectedIndex < 0 || detailLoading) return;
    const next = selectedIndex + direction;
    if (next >= 0 && next < questions.length) {
      void openQuestion(questions[next].id);
    } else if (direction === 1 && page < lastPageNumber) {
      openAfterLoadRef.current = 'first';
      setPage(page + 1);
    } else if (direction === -1 && page > 1) {
      openAfterLoadRef.current = 'last';
      setPage(page - 1);
    } else {
      return;
    }
    // A new question starts at its top, not where the last one was scrolled to.
    questionScrollRef.current?.scrollTo({ top: 0 });
  };
  const stepRef = useRef<(direction: 1 | -1) => void>(() => {});
  useEffect(() => {
    stepRef.current = stepQuestion;
  });
  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      // Never while typing an answer, or inside the drawing canvas's controls.
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === 'ArrowRight') stepRef.current(1);
      else if (event.key === 'ArrowLeft') stepRef.current(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);


  /*
   * Restore on mount, once, as soon as the session says who is asking.
   *
   * A course card (`initialSubjectCode`) names a subject on purpose, so it wins
   * over anything remembered; a deep link (`initialQuestionId`) keeps the
   * remembered filters but not the remembered open question.
   */
  useEffect(() => {
    if (restoreStarted.current || sessionStatus === 'loading') return;
    restoreStarted.current = true;

    if (sessionStatus === 'authenticated' && userId) {
      restoredUserRef.current = userId;
      let saved: PracticeFilterMemory | null = null;
      try {
        saved = parseMemory(window.sessionStorage.getItem(memoryKey(userId)));
      } catch {
        // Storage can throw (blocked, private window); start from the defaults.
      }
      if (saved && !initialSubjectCode) {
        // sessionStorage is an external system that cannot be read during
        // render (it does not exist on the server), so this is the sync point.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setScope(saved.scope);
        setSubject(saved.subject);
        setYear(saved.year);
        setSession(saved.session);
        setPaperNumber(saved.paperNumber);
        setVariant(saved.variant);
        setTimezone(saved.timezone);
        setLevels(saved.levels);
        setSort(saved.sort);
        setTopic(saved.topic);
        setSearchInput(saved.search);
        setSearch(saved.search);
        setOnlyBookmarked(saved.onlyBookmarked);
        setHideDone(saved.hideDone);
        setPage(saved.page);
        scrollTopRef.current = saved.scrollTop;
        pendingScrollRef.current = saved.scrollTop;
        if (saved.selectedId && !initialQuestionId) void openQuestion(saved.selectedId);
      }
    }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once; guarded by restoreStarted
  }, [sessionStatus, userId]);

  const writeMemory = (memory: PracticeFilterMemory | null) => {
    if (!memory || !restoredUserRef.current) return;
    try {
      window.sessionStorage.setItem(
        memoryKey(restoredUserRef.current),
        serializeMemory({ ...memory, scrollTop: Math.round(scrollTopRef.current) }),
      );
    } catch {
      // Quota or blocked storage: remembering is a convenience, never an error.
    }
  };

  // Persist on every change of the remembered state.
  const selectedId = selected?.id ?? null;
  useEffect(() => {
    memoryRef.current = restored
      ? {
          ...EMPTY_MEMORY,
          scope, subject, year, session, paperNumber, variant, timezone, levels, sort, topic, search, onlyBookmarked, hideDone, page, selectedId,
        }
      : null;
    writeMemory(memoryRef.current);
  }, [restored, scope, subject, year, session, paperNumber, variant, timezone, levels, sort, topic, search, onlyBookmarked, hideDone, page, selectedId]);

  // Scroll moves too often to be state, so flush the latest offset when the tab
  // is left (unmount) or the page is closed/hidden.
  useEffect(() => {
    const flush = () => writeMemory(memoryRef.current);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // Put the list back where it was once it is on screen and has rows to scroll.
  useEffect(() => {
    const target = pendingScrollRef.current;
    if (target === null || selected || listLoading || questions.length === 0) return;
    const element = listScrollRef.current;
    if (!element) return;
    pendingScrollRef.current = null;
    element.scrollTop = target;
  }, [selected, listLoading, questions]);

  // Consume a deep link once the session exists: the detail fetch is
  // session-gated, so firing it before that 401s on first paint.
  const deepLinkRef = useRef<number | null>(null);
  useEffect(() => {
    if (sessionStatus !== 'authenticated') return;
    if (!initialQuestionId || deepLinkRef.current === initialQuestionId) return;
    deepLinkRef.current = initialQuestionId;
    void openQuestion(initialQuestionId);
    onQuestionOpened?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openQuestion is recreated each render
  }, [initialQuestionId, sessionStatus]);

  // Tell the AI tutor which question is on screen.
  //
  // The tutor is mounted in `HomeShell` and reads `ScreenContext`, so without
  // this it knew only "Practice" -- the tab label -- while a student stared at
  // a specific past-paper question and asked "how do I do this one?". Three of
  // eight surfaces reported anything at all, and the bank, which is the corpus
  // students actually open, was not one of them.
  //
  // The id goes over rather than the wording: `BankQuestionView` carries
  // `hasText` and no `bodyMd`, so the client has never had the text to send.
  // `/api/ai/rag-chat` resolves it from the database instead.
  const { updateData } = useScreenContext();
  useEffect(() => {
    if (!selected) {
      updateData({
        bankQuestionId: undefined, bankPaperReference: undefined,
        bankCommandTerms: undefined, bankHasText: undefined,
      });
      return;
    }
    const paper = selected.paper;
    updateData({
      bankQuestionId: selected.id,
      // `subject` is the display name ("Biology (IGCSE)"); `subjectCode` is the
      // syllabus code ("0610"). The reference wants the readable one and
      // `subjectCode` wants the code -- passing the name for both is what made
      // the tutor ask "which course?" while looking at a Biology question,
      // because `pageSubjectCode` then matched no enrolled course at all.
      bankPaperReference: `${paper.subject} ${paper.year} ${paper.session} `
        + `Paper ${paper.paperNumber} Variant ${paper.variant} Q${selected.rootNumber}`,
      bankCommandTerms: selected.commandTerms?.length ? selected.commandTerms : undefined,
      bankHasText: selected.hasText,
      subjectCode: paper.subjectCode,
    });
  }, [selected, updateData]);

  const toggleTicked = (id: number) => {
    setExportResult(null);
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Tick up to EXPORT_MAX questions matching the current filters, across pages. */
  const selectMatching = async () => {
    setSelectBusy(true);
    setExportError(null);
    try {
      const res = await fetch(
        `/api/bank/questions?${listQuery({ scope, subject, year, session, paperNumber, variant, timezone, levels, sort, topic, search, onlyBookmarked, hideDone }, 1, EXPORT_MAX)}`,
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || tr('Could not select those questions'));
      setExportResult(null);
      setTicked((current) => {
        const next = new Set(current);
        for (const row of data.questions ?? []) {
          if (next.size >= EXPORT_MAX) break;
          next.add(row.id);
        }
        return next;
      });
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setSelectBusy(false);
    }
  };

  const createWorksheet = async () => {
    setExportBusy(true);
    setExportError(null);
    setExportResult(null);
    try {
      const res = await fetch('/api/bank/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: [...ticked],
          title: exportTitle,
          includeMarkScheme: exportMarkScheme,
          layout: exportOnePerPage ? 'onePerPage' : 'flow',
        }),
      });
      // Read as text first: a platform error (timeout, size) is not JSON.
      const raw = await res.text();
      let data: (ExportResult & { dataBase64?: string; error?: string }) | null = null;
      try { data = JSON.parse(raw); } catch { /* not JSON */ }
      if (!res.ok || !data) throw new Error(data?.error || tr('Could not build the worksheet. Try fewer questions.'));
      if (!data.url && data.dataBase64) {
        const bytes = Uint8Array.from(atob(data.dataBase64), (c) => c.charCodeAt(0));
        data.url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      }
      setExportResult(data);
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExportBusy(false);
    }
  };

  const lastPage = Math.max(1, Math.ceil(total / 20));

  // Browsing the bank needs an account. Saying so beats the alternative, which
  // is the list error surfacing a bare "Sign in to browse the question bank."
  // where a student expected questions, with nothing to click.
  if (sessionStatus === 'unauthenticated') {
    return (
      <div className="h-full grid place-items-center p-6">
        <div className="max-w-md text-center">
          <GraduationCap className="w-10 h-10 mx-auto text-accent-text mb-4" aria-hidden="true" />
          <h2 className="text-xl font-bold text-primary">
            {tr("Sign in to practise")}
          </h2>
          <p className="text-sm text-secondary mt-2">
            {tr("The question bank is scoped to the subjects you study, and your attempts and bookmarks are saved to your account.")}
          </p>
          <a
            href="/auth/login"
            className="inline-flex mt-5 px-4 py-2.5 bg-accent text-white text-sm font-semibold rounded-md hover:bg-accent-hover"
          >
            {tr("Sign in")}
          </a>
        </div>
      </div>
    );
  }

  if (selected) {
    return (
      // The workspace that renders this is `flex-1 overflow-hidden`, so every
      // view has to supply its own scroll container. Without h-full and
      // overflow-y-auto the page is simply clipped at the fold and nothing
      // below the first screenful can be reached.
      <div ref={questionScrollRef} className="h-full overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-4 p-2 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              pendingScrollRef.current = scrollTopRef.current;
              setSelected(null);
            }}
            className="text-sm text-accent-text hover:underline"
          >
            {tr("← Back to questions")}
          </button>
          {selectedIndex >= 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-muted">
                {(page - 1) * 20 + selectedIndex + 1} {tr("of")} {total.toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => stepQuestion(-1)}
                disabled={!hasPrevQuestion || detailLoading || listLoading}
                title={tr("Previous question (←)")}
                aria-label={tr("Previous question")}
                className="rounded-md border border-strong px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
              >
                {tr("← Previous")}
              </button>
              <button
                type="button"
                onClick={() => stepQuestion(1)}
                disabled={!hasNextQuestion || detailLoading || listLoading}
                title={tr("Next question (→)")}
                aria-label={tr("Next question")}
                className="rounded-md border border-strong px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
              >
                {tr("Next →")}
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-secondary">
            {selected.paper.subject} · {paperLabel(selected.paper, tr)}
            <span className="ml-2 font-mono text-xs text-muted">{selected.paper.code}</span>
          </p>
          <button
            type="button"
            onClick={() => toggleBookmark(selected.id)}
            aria-pressed={bookmarked.has(selected.id)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-strong px-2.5 py-1 text-xs text-secondary hover:bg-surface-hover"
          >
            <Star
              className={`h-3.5 w-3.5 ${
                bookmarked.has(selected.id) ? 'fill-warning text-warning' : ''
              }`}
              aria-hidden="true"
            />
            {bookmarked.has(selected.id) ? tr('Starred') : tr('Star')}
          </button>
        </div>
        <BankQuestionCard
          question={selected}
          onAttempted={() =>
            setQuestions((current) => current.map((item) => (item.id === selected.id ? { ...item, done: true } : item)))
          }
        />
          <div className="rounded-lg border border-line bg-surface">
            <AssistancePanel question={selected} />
          </div>
        </div>
      </div>
    );
  }

  const surfaceToggle = (
    <div className="inline-flex rounded-md bg-surface-raised p-0.5 border border-line">
      <button
        type="button"
        aria-pressed={practiceSurface === 'formal'}
        onClick={() => setPracticeSurface('formal')}
        className={`rounded-md px-3 py-1.5 text-xs font-medium ${
          practiceSurface === 'formal'
            ? 'bg-surface text-primary'
            : 'text-secondary hover:text-primary'
        }`}
      >
        {tr("Formal Exams")}
      </button>
      <button
        type="button"
        aria-pressed={practiceSurface === 'competitions'}
        onClick={() => setPracticeSurface('competitions')}
        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
          practiceSurface === 'competitions'
            ? 'bg-surface text-primary'
            : 'text-secondary hover:text-primary'
        }`}
      >
        <Trophy className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
        {tr("Competitions")}
      </button>
    </div>
  );

  return (
    <div
      ref={listScrollRef}
      onScroll={(event) => {
        scrollTopRef.current = event.currentTarget.scrollTop;
      }}
      className={practiceSurface === 'competitions' ? 'h-full flex flex-col' : 'h-full overflow-y-auto'}
    >
      <div
        className={
          practiceSurface === 'competitions'
            ? 'border-b border-line bg-surface px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3'
            : 'mx-auto max-w-5xl px-2 pt-2 sm:px-4 sm:pt-4 flex flex-wrap items-center justify-between gap-3'
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          {/* This is the default body of the Practice tab, so it owns the page
              title. It had none: the shell bar used to label every tab, which hid
              the gap here and in the notebook half of Materials. */}
          <PageHeader className="mb-0" title={tr("Practice")} />
          {surfaceToggle}
        </div>
        {practiceSurface === 'competitions' && (
          <span className="text-xs text-muted">
            {tr("STEP · AMC 8/10/12 · AIME (open access, untimed)")}
          </span>
        )}
      </div>

      {practiceSurface === 'competitions' ? (
        <div className="flex-1 min-h-0">
          <CompetitionVault />
        </div>
      ) : (
      <>
      <div className="mx-auto max-w-5xl space-y-4 p-2 sm:p-4">
      {/* The sidebar badges Practice as "Preview" and every other entrance to
          the bank carries the matching banner -- /bank, /bank/papers/[id] and
          the legacy QuestionsDatabase. This component had none, and it is the
          default body of the tab, so the one surface students actually open
          was the one that never explained itself. The banner text is also
          where self-marking is described, which is why meeting it cold made
          the intended flow read as a broken AI feature. */}
      <PreviewNotice feature="question-bank" />
      <div className="inline-flex rounded-md bg-surface-raised p-0.5">
        {(['enrolled', 'all'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={scope === option}
            onClick={() => {
              // Changing scope changes which subjects exist, so a subject
              // chosen under the old one may not be in the new list.
              setScope(option);
              setSubject('');
              setSearchInput('');
              setSearch('');
              setPage(1);
              setSelected(null);
              setListLoading(true);
            }}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              scope === option
                ? 'bg-surface text-primary'
                : 'text-secondary'
            }`}
          >
            {option === 'enrolled' ? tr('My courses') : tr('All subjects')}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={onlyBookmarked}
          onClick={() => {
            setOnlyBookmarked((current) => !current);
            setPage(1);
            setSelected(null);
            setListLoading(true);
          }}
          className={`ml-1 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
            onlyBookmarked
              ? 'bg-surface text-primary'
              : 'text-secondary'
          }`}
        >
          <Star
            className={`h-3.5 w-3.5 ${onlyBookmarked ? 'fill-warning text-warning' : ''}`}
            aria-hidden="true"
          />
          {tr("Starred")}
        </button>
        <button
          type="button"
          aria-pressed={hideDone}
          onClick={() => {
            setHideDone((current) => !current);
            setPage(1);
            setSelected(null);
            setListLoading(true);
          }}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
            hideDone ? 'bg-surface text-primary' : 'text-secondary'
          }`}
        >
          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
          {tr("Hide done")}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <select
          aria-label={tr("Subject")}
          value={subject}
          onChange={(e) => {
            // A code/keyword search belongs to the subject it was typed under;
            // switching subjects clears it so a stale code cannot trigger a
            // misleading conflict notice on the new subject.
            setSearchInput('');
            setSearch('');
            changeFilter(setSubject)(e.target.value);
          }}
          className="rounded-md border border-strong px-2 py-1.5 text-sm bg-surface"
        >
          <option value="">{tr("All subjects")}</option>
          {filters.subjects.map((option) => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
        <select
          aria-label={tr("Year")}
          value={year}
          onChange={(e) => changeFilter(setYear)(e.target.value)}
          className="rounded-md border border-strong px-2 py-1.5 text-sm bg-surface"
        >
          <option value="">{tr("All years")}</option>
          {filters.years.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
        <select
          aria-label={tr("Session")}
          value={session}
          onChange={(e) => changeFilter(setSession)(e.target.value)}
          className="rounded-md border border-strong px-2 py-1.5 text-sm bg-surface"
        >
          <option value="">{tr("All sessions")}</option>
          {filters.sessions.map((option) => (
            <option key={option} value={option}>{tr(sessionLabel(option))}</option>
          ))}
        </select>
        {/* Topics belong to a subject, so the control only appears once one is
          * chosen -- offering the union across every subject listed topics that
          * could not match a single question on screen. Still gated on the list
          * being non-empty as well, because tagging is part of the model pass a
          * crop-only run skips and some subjects have no topics yet. */}
        {subject && filters.topics.length > 0 && (
          <select
            aria-label={tr("Topic")}
            value={topic}
            onChange={(e) => changeFilter(setTopic)(e.target.value)}
            className="col-span-2 rounded-md border border-strong px-2 py-1.5 text-sm bg-surface sm:col-span-3"
          >
            <option value="">{tr("All topics")}</option>
            {/* A topic picked from Syllabus progress may come from a part only. */}
            {topic && !filters.topics.includes(topic) && <option value={topic}>{topic}</option>}
            {filters.topics.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        )}
      </div>

      {guideId !== null && (
        <StudyGuideDialog
          guideId={guideId}
          onClose={() => setGuideId(null)}
          onOpenQuestion={(id) => {
            setGuideId(null);
            void openQuestion(id);
          }}
        />
      )}
      {subject && (
        <SyllabusProgress
          key={subject}
          subjectId={subject}
          activeTopic={topic}
          onOpenGuide={setGuideId}
          onPick={(picked) => {
            // The syllabus spans every exam year, so a year filter would hide
            // most of the topic's questions.
            if (picked) setYear('');
            changeFilter(setTopic)(picked);
          }}
        />
      )}

      {/* A student can set a background photo; bare labels and outline-only
          chips vanished into it. A solid panel keeps them readable on any
          image while the photo still shows around the content. */}
      <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
        {filters.paperNumbers.length > 0 && (
          <ChipGroup
            label={tr("Paper")}
            options={filters.paperNumbers.map((n) => ({ value: String(n), label: String(n) }))}
            value={paperNumber}
            onChange={changeFilter(setPaperNumber)}
          />
        )}
        {filters.variants.length > 0 && (
          <ChipGroup
            label={tr("Variant")}
            options={filters.variants.map((n) => ({ value: String(n), label: String(n) }))}
            value={variant}
            onChange={changeFilter(setVariant)}
          />
        )}
        {filters.timezones.length > 0 && (
          <ChipGroup
            label={tr("Time zone")}
            options={filters.timezones.map((zone) => ({
              value: zone,
              label: zone === 'TZ0' ? tr('None') : zone,
              title: zone === 'TZ0' ? tr('Sittings with no time zone') : undefined,
            }))}
            value={timezone}
            onChange={changeFilter(setTimezone)}
          />
        )}
        {/* Matched against each sub-part first, so "level 4-5" finds a question
            whose part (d) is an extension even when part (a) is recall. */}
        <ChipGroup
          label={tr("Difficulty")}
          options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n), title: tr(DIFFICULTY_NAMES[n]) }))}
          value={levels}
          onChange={changeFilter(setLevels)}
        />
        <label className="inline-flex items-center gap-1.5 text-xs text-secondary">
          <span className="font-semibold">{tr("Order")}</span>
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as '' | 'easiest' | 'hardest');
              setPage(1);
            }}
            className="rounded-md border border-strong bg-surface px-1.5 py-1 text-xs"
          >
            <option value="">{tr("Paper order")}</option>
            <option value="easiest">{tr("Easiest first")}</option>
            <option value="hardest">{tr("Hardest first")}</option>
          </select>
        </label>
      </div>

      <label className="relative block">
        <span className="sr-only">{tr("Search by question number or keyword")}</span>
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          disabled={!subject}
          maxLength={200}
          placeholder={
            subject
              ? tr('Question number or keyword, e.g. 21M.1SL.TZ1.22, Q22, momentum')
              : tr('Choose a subject to search by question number')
          }
          className="w-full rounded-md border border-strong bg-surface py-1.5 pl-8 pr-2 text-sm disabled:cursor-not-allowed disabled:bg-surface-raised disabled:text-muted"
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
        <p className="text-xs text-secondary">
          {listLoading ? tr('Loading…') : `${total.toLocaleString()}${tr(" questions")}`}
        </p>
        {total > 0 && (
          <button
            type="button"
            onClick={selectMatching}
            disabled={selectBusy || listLoading}
            className="text-xs text-accent-text hover:underline disabled:opacity-50"
          >
            {selectBusy
              ? tr('Selecting…')
              : total > EXPORT_MAX
                ? `${tr("Select the first ")}${EXPORT_MAX}${tr(" matching")}`
                : `${tr("Select all ")}${total.toLocaleString()}${tr(" matching")}`}
          </button>
        )}
      </div>

      {listError && (
        <p className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-danger">
          {tr(listError)}
        </p>
      )}

      {!listLoading && questions.length === 0 && !listError && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-line bg-surface py-12 text-secondary">
          <Search className="h-6 w-6" aria-hidden="true" />
          <p className="max-w-md text-center text-sm">
            {notice ?? (search ? `${tr("No questions match \"")}${search}${tr("\" with those filters.")}` : tr('No questions match those filters.'))}
          </p>
        </div>
      )}

      {/*
        * One surface with divided rows, not a stack of bordered cards. Twenty
        * questions each carrying their own border, radius and background is
        * the pattern CardRow was written to end -- "most of why the dashboard
        * read as a pile of boxes". This is a real ul/li, and CardRow is a
        * div, so the rows take its treatment directly rather than losing the
        * list semantics to use the component.
        */}
      <ul className="overflow-hidden rounded-lg border border-line bg-surface">
        {questions.map((question) => (
          <li
            key={question.id}
            // The star is its own control, so the row cannot be one big
            // button -- a button inside a button is invalid and the inner one
            // stops responding. The row is a container; the open action and
            // the star are siblings inside it.
            className="border-b border-subtle last:border-0 transition-colors hover:bg-surface-hover"
          >
            <div className="flex items-center">
            <label className="shrink-0 self-stretch flex items-center px-3 cursor-pointer">
              <input
                type="checkbox"
                checked={ticked.has(question.id)}
                onChange={() => toggleTicked(question.id)}
                aria-label={`${tr("Select question ")}${question.rootNumber}${tr(" for export")}`}
                className="h-4 w-4"
              />
            </label>
            <button
              type="button"
              onClick={() => openQuestion(question.id)}
              disabled={detailLoading}
              className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left disabled:opacity-60"
            >
              {question.thumbnail && (
                // Decorative: the text beside it already names the question.
                <img
                  src={question.thumbnail.url}
                  alt=""
                  className="hidden h-16 w-28 shrink-0 rounded-sm border border-line object-cover object-top sm:block"
                />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-primary">
                  {tr("Question")} {question.rootNumber}
                  {question.done && (
                    <CheckCircle2
                      className="ml-1.5 inline h-4 w-4 align-text-bottom text-accent-text"
                      aria-label={tr("Attempted")}
                      role="img"
                    />
                  )}
                  {question.totalMarks !== null && question.totalMarks > 0 && (
                    <span className="ml-2 text-xs font-normal text-muted">
                      {question.totalMarks} {tr("marks")}
                    </span>
                  )}
                </span>
                {question.summary && (
                  <span className="block truncate text-xs text-secondary" title={question.summary}>
                    {question.summary}
                  </span>
                )}
                <span className="block truncate text-xs text-muted">
                  {question.paper.subject} · {paperLabel(question.paper, tr)}
                </span>
                <span className="block truncate font-mono text-[11px] text-muted">
                  {question.paper.code}
                </span>
              </span>
              {question.hasMarkScheme && (
                <span className="shrink-0 rounded-full bg-accent-subtle px-2 py-0.5 text-[11px] text-accent-text">
                  {tr("Mark scheme")}
                </span>
              )}
            </button>
            {hasGlimpse(question.glimpse) && (
              <button
                type="button"
                onClick={() =>
                  setPeeking((current) => {
                    const next = new Set(current);
                    if (next.has(question.id)) next.delete(question.id);
                    else next.add(question.id);
                    return next;
                  })
                }
                aria-expanded={peeking.has(question.id)}
                aria-controls={`peek-${question.id}`}
                aria-label={`${tr("Peek at question ")}${question.rootNumber}`}
                className="shrink-0 self-stretch px-2 text-xs text-accent-text hover:underline"
              >
                {peeking.has(question.id) ? tr('Hide') : tr('Peek')}
              </button>
            )}
            <button
              type="button"
              onClick={() => toggleBookmark(question.id)}
              aria-pressed={bookmarked.has(question.id)}
              aria-label={
                bookmarked.has(question.id)
                  ? `${tr("Remove star from question ")}${question.rootNumber}`
                  : `${tr("Star question ")}${question.rootNumber}`
              }
              className="shrink-0 self-stretch px-3 text-muted hover:text-warning"
            >
              <Star
                className={`h-4 w-4 ${
                  bookmarked.has(question.id) ? 'fill-warning text-warning' : ''
                }`}
                aria-hidden="true"
              />
            </button>
            </div>
            {peeking.has(question.id) && (
              // Text only: nothing here loads an image, so skimming twenty rows costs nothing.
              <dl
                id={`peek-${question.id}`}
                className="grid gap-x-4 gap-y-1.5 px-3 pb-3 text-xs sm:grid-cols-[auto_1fr]"
              >
                {question.glimpse.topics.length > 0 && (
                  <>
                    <dt className="text-muted">{tr("Covers")}</dt>
                    <dd className="flex flex-wrap gap-1">
                      {question.glimpse.topics.map((name) => (
                        <span key={name} className="rounded-full bg-accent-subtle px-2 py-0.5 text-accent-text">
                          {name}
                        </span>
                      ))}
                    </dd>
                  </>
                )}
                {question.glimpse.tags.length > 0 && (
                  <>
                    <dt className="text-muted">{tr("Skills")}</dt>
                    <dd className="flex flex-wrap gap-1">
                      {question.glimpse.tags.map((label) => (
                        <span key={label} className="rounded-full border border-line px-2 py-0.5 text-secondary">
                          {tr(label)}
                        </span>
                      ))}
                    </dd>
                  </>
                )}
                {question.glimpse.commandTerms.length > 0 && (
                  <>
                    <dt className="text-muted">{tr("Asks you to")}</dt>
                    <dd className="text-primary">{question.glimpse.commandTerms.join(', ')}</dd>
                  </>
                )}
                {question.glimpse.difficulty !== null && (
                  <>
                    <dt className="text-muted">{tr("Level")}</dt>
                    <dd className="text-primary">
                      {question.glimpse.difficulty}/5 · {tr(DIFFICULTY_NAMES[question.glimpse.difficulty] ?? '')}
                      {question.totalMarks ? ` · ${question.totalMarks}${tr(" marks")}` : ''}
                    </dd>
                  </>
                )}
                {question.glimpse.parts.length > 0 && (
                  <>
                    <dt className="text-muted">{tr("Parts")}</dt>
                    <dd>
                      <ul className="space-y-0.5">
                        {question.glimpse.parts.map((part) => (
                          <li key={part.label} className="text-primary">
                            <span className="font-mono">({tr(part.label)})</span>
                            {part.marks ? <span className="text-muted"> {part.marks}m</span> : null}
                            {part.difficulty !== null && (
                              <span className="text-muted"> · {tr(DIFFICULTY_NAMES[part.difficulty]) ?? part.difficulty}</span>
                            )}
                            {part.topic && <span className="text-muted"> · {part.topic}</span>}
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </>
                )}
                {question.glimpse.difficultyReason && (
                  <>
                    <dt className="text-muted">{tr("Why")}</dt>
                    <dd className="text-primary">{question.glimpse.difficultyReason}</dd>
                  </>
                )}
              </dl>
            )}
          </li>
        ))}
      </ul>

      {total > 20 && (
        <div className="flex items-center justify-between gap-2 pt-2">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={page <= 1 || listLoading}
            className="rounded-md border border-strong px-3 py-1.5 text-sm disabled:opacity-40"
          >
            {tr("Previous")}
          </button>
          <span className="text-xs tabular-nums text-muted">
            {tr("Page")} {page} {tr("of")} {lastPage.toLocaleString()}
          </span>
          <button
            type="button"
            onClick={() => setPage((current) => Math.min(lastPage, current + 1))}
            disabled={page >= lastPage || listLoading}
            className="rounded-md border border-strong px-3 py-1.5 text-sm disabled:opacity-40"
          >
            {tr("Next")}
          </button>
        </div>
      )}
      </div>

      {ticked.size > 0 && (
        // Sticky inside the scrolling list, so it stays in view while ticking down a page.
        <div className="sticky bottom-0 border-t border-line bg-surface px-3 py-2">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 text-sm">
            <span className="tabular-nums text-primary">
              {ticked.size} {tr("selected")}{ticked.size >= EXPORT_MAX ? tr(' (the most one worksheet holds)') : ''}
            </span>
            <button
              type="button"
              onClick={() => setExportOpen((open) => !open)}
              aria-expanded={exportOpen}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              {tr("Export PDF")}
            </button>
            <button
              type="button"
              onClick={() => { setTicked(new Set()); setExportOpen(false); setExportResult(null); setExportError(null); }}
              className="text-xs text-secondary hover:underline"
            >
              {tr("Clear")}
            </button>
          </div>
          {exportOpen && (
            <div className="mx-auto mt-2 max-w-5xl space-y-2 border-t border-subtle pt-2 text-sm">
              <label className="block">
                <span className="text-xs text-muted">{tr("Title printed on every page")}</span>
                <input
                  value={exportTitle}
                  onChange={(e) => setExportTitle(e.target.value)}
                  maxLength={100}
                  className="mt-0.5 w-full rounded-md border border-strong bg-surface px-2 py-1.5 text-sm"
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-secondary">
                <input type="checkbox" checked={exportMarkScheme} onChange={(e) => setExportMarkScheme(e.target.checked)} />
                {tr("Add the mark schemes at the end")}
              </label>
              <label className="flex items-center gap-2 text-xs text-secondary">
                <input type="checkbox" checked={exportOnePerPage} onChange={(e) => setExportOnePerPage(e.target.checked)} />
                {tr("One question per page, with room to write")}
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={createWorksheet}
                  disabled={exportBusy}
                  className="inline-flex items-center gap-1.5 rounded-md border border-strong px-3 py-1.5 text-xs font-medium hover:bg-surface-hover disabled:opacity-60"
                >
                  {exportBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {exportBusy ? tr('Building the PDF… this can take a minute') : tr('Create PDF')}
                </button>
                {exportResult && (
                  <a
                    href={exportResult.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={exportResult.filename}
                    className="text-xs font-semibold text-accent-text hover:underline"
                  >
                    {tr("Download PDF (")}{exportResult.pages} {exportResult.pages === 1 ? tr('page') : tr('pages')})
                  </a>
                )}
              </div>
              {exportResult && (exportResult.withoutMarkScheme > 0 || exportResult.missingImages > 0 || exportResult.questions < exportResult.requested) && (
                <p className="text-xs text-muted">
                  {exportResult.withoutMarkScheme > 0 && `${exportResult.withoutMarkScheme}${tr(" question(s) have no mark scheme and say so in the PDF. ")}`}
                  {exportResult.missingImages > 0 && `${exportResult.missingImages}${tr(" image(s) could not be loaded. ")}`}
                  {exportResult.questions < exportResult.requested && `${exportResult.requested - exportResult.questions}${tr(" selected question(s) were not available. ")}`}
                </p>
              )}
              {exportResult && <p className="text-xs text-muted">{tr("The link works for an hour.")}</p>}
            </div>
          )}
          {exportError && <p className="mx-auto mt-2 max-w-5xl text-xs text-danger">{tr(exportError)}</p>}
        </div>
      )}
      </>
      )}
    </div>
  );
}
