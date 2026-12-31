'use client';
import { useTranslations } from '@/app/components/Language';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Search,
  ExternalLink,
  FileText,
  Code2,
  Tag,
  Trophy,
  CheckCircle2,
  XCircle,
  Eye,
  EyeOff,
  ChevronLeft,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { sanitizeHtml } from '@/lib/sanitize-html';
import FormattedMessage from './FormattedMessage';

type CompetitionId = 'STEP' | 'AMC8' | 'AMC10' | 'AMC12' | 'AIME';

type CompetitionMeta = {
  id: CompetitionId;
  count: number;
  solved: number;
  minYear: number | null;
  maxYear: number | null;
  years: Array<{ value: string; label: string }>;
  papers: string[];
  sections: string[];
};

type CompQuestion = {
  id: number;
  competition: CompetitionId;
  code: string;
  yearLabel: string;
  year: number | null;
  paper: string;
  number: number;
  title: string;
  body: string;
  bodyMd: string | null;
  choices: string[] | null;
  answerKey: string | null;
  hasAnswer: boolean;
  hasSolution: boolean;
  solutionMd: string | null;
  solutionImageUrl: string | null;
  hintMd: string | null;
  section: string | null;
  difficulty: number | null;
  labels: string[];
  imageUrl: string | null;
  pdfUrl: string | null;
  texUrl: string | null;
  attempt: { solved: boolean; lastAnswer: string | null; lastCorrect: boolean | null } | null;
};

const COMP_DISPLAY: Record<CompetitionId, { name: string; subtitle: string }> = {
  STEP: { name: 'STEP', subtitle: 'Cambridge Sixth Term Examination Paper (1987–2025)' },
  AMC8: { name: 'AMC 8', subtitle: 'MAA American Mathematics Competitions 8' },
  AMC10: { name: 'AMC 10', subtitle: 'MAA American Mathematics Competitions 10' },
  AMC12: { name: 'AMC 12', subtitle: 'MAA American Mathematics Competitions 12' },
  AIME: { name: 'AIME', subtitle: 'American Invitational Mathematics Examination (1983–2026)' },
};

const CHOICE_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

function formatPaperBadge(comp: CompetitionId, paper: string, tr: (s: string) => string): string {
  if (comp === 'STEP') {
    if (paper === 'S1') return tr('STEP I');
    if (paper === 'S2') return tr('STEP II');
    if (paper === 'S3') return tr('STEP III');
  }
  if (comp === 'AIME') {
    if (paper === 'I') return 'AIME I';
    if (paper === 'II') return 'AIME II';
    return 'AIME';
  }
  return paper;
}

export default function CompetitionVault() {
  const tr = useTranslations();

  const [metaList, setMetaList] = useState<CompetitionMeta[]>([]);
  const [competition, setCompetition] = useState<CompetitionId>('STEP');
  const [q, setQ] = useState('');
  const [paper, setPaper] = useState('');
  const [year, setYear] = useState('');
  const [section, setSection] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'unsolved' | 'solved' | 'attempted'>('');
  const [hasSolutionOnly, setHasSolutionOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [questions, setQuestions] = useState<CompQuestion[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<CompQuestion | null>(null);

  // Interactive practice state for the selected question
  const [chosenChoice, setChosenChoice] = useState<string>('');
  const [aimeInput, setAimeInput] = useState<string>('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{
    isCorrect: boolean | null;
    answerKey: string | null;
    solutionMd: string | null;
    solutionImageUrl: string | null;
  } | null>(null);
  const [showSolution, setShowSolution] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const res = await fetch('/api/step?meta=1');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.competitions)) {
        setMetaList(data.competitions);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadMeta);
  }, [loadMeta]);

  const activeMeta = metaList.find((m) => m.id === competition) ?? null;

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        competition,
        page: String(page),
        limit: '40',
      });
      if (q.trim()) params.set('q', q.trim());
      if (paper) params.set('paper', paper);
      if (year) params.set('year', year);
      if (section) params.set('section', section);
      if (difficulty) params.set('difficulty', difficulty);
      if (statusFilter) params.set('status', statusFilter);
      if (hasSolutionOnly) params.set('hasSolution', '1');

      const res = await fetch(`/api/step?${params.toString()}`);
      if (!res.ok) {
        setQuestions([]);
        setTotal(0);
        return;
      }
      const data = await res.json();
      setQuestions(data.questions ?? []);
      setTotal(data.total ?? 0);
      setTotalPages(data.totalPages ?? 1);
    } finally {
      setLoading(false);
    }
  }, [competition, q, paper, year, section, difficulty, statusFilter, hasSolutionOnly, page]);

  useEffect(() => {
    const t = setTimeout(() => void fetchQuestions(), q ? 200 : 0);
    return () => clearTimeout(t);
  }, [fetchQuestions, q]);

  const switchCompetition = (next: CompetitionId) => {
    setCompetition(next);
    setPaper('');
    setYear('');
    setSection('');
    setDifficulty('');
    setStatusFilter('');
    setHasSolutionOnly(false);
    setQ('');
    setPage(1);
    setSelected(null);
    setResult(null);
    setShowSolution(false);
  };

  const selectQuestion = (item: CompQuestion) => {
    setSelected(item);
    setChosenChoice(item.attempt?.lastAnswer ?? '');
    setAimeInput(item.competition === 'AIME' ? (item.attempt?.lastAnswer ?? '') : '');
    setResult(
      item.attempt?.solved && item.answerKey
        ? {
            isCorrect: true,
            answerKey: item.answerKey,
            solutionMd: item.solutionMd,
            solutionImageUrl: item.solutionImageUrl,
          }
        : null,
    );
    setShowSolution(false);
  };

  const submitAnswer = async (answerOverride?: string) => {
    if (!selected) return;
    const raw =
      answerOverride ?? (selected.competition === 'AIME' ? aimeInput : chosenChoice);
    if (!raw.trim()) return;
    setChecking(true);
    try {
      const res = await fetch('/api/step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: selected.id, userAnswer: raw }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setResult({
        isCorrect: data.isCorrect ?? null,
        answerKey: data.answerKey ?? null,
        solutionMd: data.solutionMd ?? selected.solutionMd,
        solutionImageUrl: data.solutionImageUrl ?? selected.solutionImageUrl,
      });
      // Update question's solved badge locally + refresh meta counts
      setQuestions((prev) =>
        prev.map((item) =>
          item.id === selected.id
            ? {
                ...item,
                answerKey: data.isCorrect ? data.answerKey : item.answerKey,
                attempt: {
                  solved: Boolean(item.attempt?.solved || data.isCorrect === true),
                  lastAnswer: data.userAnswer ?? raw,
                  lastCorrect: data.isCorrect ?? null,
                },
              }
            : item,
        ),
      );
      if (data.isCorrect) void loadMeta();
    } finally {
      setChecking(false);
    }
  };

  const revealAnswerAndSolution = async () => {
    if (!selected) return;
    if (showSolution) {
      setShowSolution(false);
      return;
    }
    if (result?.answerKey !== undefined && (result.solutionMd || !selected.hasSolution)) {
      setShowSolution(true);
      return;
    }
    setChecking(true);
    try {
      const res = await fetch('/api/step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: selected.id, reveal: true }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setResult((prev) => ({
        isCorrect: prev?.isCorrect ?? null,
        answerKey: data.answerKey ?? null,
        solutionMd: data.solutionMd ?? selected.solutionMd,
        solutionImageUrl: data.solutionImageUrl ?? selected.solutionImageUrl,
      }));
      setShowSolution(true);
    } finally {
      setChecking(false);
    }
  };

  const isAmc = competition === 'AMC8' || competition === 'AMC10' || competition === 'AMC12';
  const isAime = competition === 'AIME';
  const isStep = competition === 'STEP';
  const selectedIdx = selected ? questions.findIndex((item) => item.id === selected.id) : -1;
  const hasPrevInPage = selectedIdx > 0;
  const hasNextInPage = selectedIdx >= 0 && selectedIdx < questions.length - 1;

  return (
    <div className="h-full flex flex-col bg-surface-raised">
      {/* Competition switcher tabs */}
      <div className="bg-surface border-b border-line px-4 md:px-6 pt-3 pb-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(metaList.length > 0 ? metaList.map((m) => m.id) : (['STEP', 'AMC8', 'AMC10', 'AMC12', 'AIME'] as CompetitionId[])).map((compId) => {
              const m = metaList.find((x) => x.id === compId);
              const active = competition === compId;
              return (
                <button
                  key={compId}
                  onClick={() => switchCompetition(compId)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-accent text-white shadow-xs'
                      : 'bg-surface-raised text-secondary hover:text-primary border border-line'
                  }`}
                >
                  <Trophy className={`w-3.5 h-3.5 ${active ? 'text-white' : 'text-warning'}`} />
                  <span>{COMP_DISPLAY[compId]?.name ?? compId}</span>
                  {m && (
                    <span className={`text-[11px] font-mono ${active ? 'text-white/80' : 'text-muted'}`}>
                      {m.count.toLocaleString()}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 text-xs text-muted">
            {activeMeta && activeMeta.solved > 0 && (
              <span className="inline-flex items-center gap-1 text-accent-text font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {activeMeta.solved} {tr('solved')}
              </span>
            )}
            {isStep && (
              <Link
                href="/papers?curriculum=STEP%7CSTEP%20Mathematics"
                className="inline-flex items-center gap-1 text-accent-text hover:underline font-medium"
              >
                <FileText className="w-3.5 h-3.5" />
                {tr('Browse full STEP PDFs')}
              </Link>
            )}
          </div>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder={
                isStep
                  ? tr('Search STEP code or topic (e.g. 24-S2, integration, vectors)…')
                  : tr('Search problem text, year, or topic (e.g. prime, triangle, 2024)…')
              }
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded-md bg-surface-raised border border-line text-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
            />
          </div>

          {activeMeta && activeMeta.papers.length > 1 && (
            <select
              value={paper}
              onChange={(e) => {
                setPaper(e.target.value);
                setPage(1);
              }}
              className="text-sm px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-primary"
            >
              <option value="">{tr('All papers')}</option>
              {activeMeta.papers.map((p) => (
                <option key={p} value={p}>
                  {formatPaperBadge(competition, p, tr)}
                </option>
              ))}
            </select>
          )}

          {activeMeta && activeMeta.years.length > 0 && (
            <select
              value={year}
              onChange={(e) => {
                setYear(e.target.value);
                setPage(1);
              }}
              className="text-sm px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-primary"
            >
              <option value="">{tr('All years')}</option>
              {activeMeta.years.map((y) => (
                <option key={y.value} value={y.value}>
                  {y.label}
                </option>
              ))}
            </select>
          )}

          {activeMeta && activeMeta.sections.length > 0 && (
            <select
              value={section}
              onChange={(e) => {
                setSection(e.target.value);
                setPage(1);
              }}
              className="text-sm px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-primary"
            >
              <option value="">{tr('All topics')}</option>
              {activeMeta.sections.map((s) => (
                <option key={s} value={s}>
                  {tr(s)}
                </option>
              ))}
            </select>
          )}

          {!isStep && (
            <select
              value={difficulty}
              onChange={(e) => {
                setDifficulty(e.target.value);
                setPage(1);
              }}
              className="text-sm px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-primary"
            >
              <option value="">{tr('All difficulties')}</option>
              <option value="1">{tr('Level 1 (Intro)')}</option>
              <option value="2">{tr('Level 2 (Early)')}</option>
              <option value="3">{tr('Level 3 (Medium)')}</option>
              <option value="4">{tr('Level 4 (Hard)')}</option>
              <option value="5">{tr('Level 5 (Challenge)')}</option>
            </select>
          )}

          {!isStep && (
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as '' | 'unsolved' | 'solved' | 'attempted');
                setPage(1);
              }}
              aria-label={tr('Filter by completion status')}
              className="text-sm px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-primary"
            >
              <option value="">{tr('All statuses')}</option>
              <option value="unsolved">{tr('Unsolved')}</option>
              <option value="solved">{tr('Solved')}</option>
              <option value="attempted">{tr('Attempted')}</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => {
              setHasSolutionOnly((v) => !v);
              setPage(1);
            }}
            aria-pressed={hasSolutionOnly}
            className={`text-sm px-2.5 py-1.5 rounded-md border transition-colors ${
              hasSolutionOnly
                ? 'bg-accent-subtle text-accent-text border-accent-border font-medium'
                : 'bg-surface-raised text-secondary border-line hover:text-primary'
            }`}
          >
            {isStep ? tr('Has mark scheme') : tr('Has solution')}
          </button>

          <span className="text-xs text-muted ml-auto">
            {total.toLocaleString()} {tr('questions')}
          </span>
        </div>
      </div>

      {/* Split view: list left, detail right */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left list */}
        <div
          className={`${
            selected ? 'hidden md:block md:w-96 md:shrink-0' : 'w-full'
          } overflow-y-auto border-r border-line bg-surface`}
        >
          {loading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="w-4 h-4 animate-spin" />
              {tr('Loading questions…')}
            </div>
          ) : questions.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">
              {tr('No questions match these filters.')}
            </div>
          ) : (
            <ul className="divide-y divide-subtle">
              {questions.map((item) => {
                const isSelected = selected?.id === item.id;
                const solved = item.attempt?.solved === true;
                const attemptedOnly = Boolean(item.attempt && !solved);
                return (
                  <li
                    key={item.id}
                    onClick={() => selectQuestion(item)}
                    className={`px-4 py-3 cursor-pointer transition-colors ${
                      isSelected ? 'bg-accent-subtle' : 'hover:bg-surface-hover'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {solved && (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-accent-text" />
                        )}
                        {attemptedOnly && (
                          <XCircle className="w-3.5 h-3.5 shrink-0 text-warning" />
                        )}
                        <span className="font-mono font-semibold text-sm text-primary truncate">
                          {item.code}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.hasSolution && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-accent-subtle text-accent-text font-medium">
                            {isStep ? tr('MS') : tr('Sol')}
                          </span>
                        )}
                        {item.difficulty && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-raised text-muted font-mono">
                            L{item.difficulty}
                          </span>
                        )}
                        <span className="text-[11px] px-1.5 py-0.5 rounded-sm bg-surface-raised text-secondary">
                          {formatPaperBadge(item.competition, item.paper, tr)}
                        </span>
                      </div>
                    </div>
                    {!isStep && item.bodyMd && (
                      <p className="mt-1 text-xs text-secondary line-clamp-2">
                        {item.bodyMd.replace(/\$+/g, '').slice(0, 140)}
                      </p>
                    )}
                    {item.labels.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {item.labels.slice(0, 3).map((l, i) => (
                          <span
                            key={i}
                            className="text-[11px] px-1.5 py-0.5 rounded-sm bg-surface-raised text-muted"
                          >
                            {l}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 py-3 text-xs text-muted border-t border-subtle">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-2.5 py-1 rounded-sm border border-line disabled:opacity-40"
              >
                {tr('Prev')}
              </button>
              <span>
                {tr('Page')} {page} / {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="px-2.5 py-1 rounded-sm border border-line disabled:opacity-40"
              >
                {tr('Next')}
              </button>
            </div>
          )}
        </div>

        {/* Right detail pane */}
        {selected && (
          <div className="flex-1 overflow-y-auto bg-surface p-5 md:p-7">
            <div className="max-w-3xl mx-auto space-y-5">
              {/* Top header */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <button
                    onClick={() => setSelected(null)}
                    className="md:hidden inline-flex items-center gap-1 text-xs text-accent-text mb-2"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> {tr('Back to list')}
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xl font-bold font-mono text-primary">
                      {selected.title || selected.code}
                    </h3>
                    <span className="text-xs px-2 py-0.5 rounded-sm bg-surface-raised text-secondary font-medium">
                      {formatPaperBadge(selected.competition, selected.paper, tr)}
                    </span>
                    {selected.year && (
                      <span className="text-xs px-2 py-0.5 rounded-sm bg-surface-raised text-muted font-mono">
                        {selected.year}
                      </span>
                    )}
                    {selected.difficulty && (
                      <span className="text-xs px-2 py-0.5 rounded-sm bg-warning-subtle text-warning border border-warning-border font-medium">
                        {tr('Difficulty')} {selected.difficulty}/5
                      </span>
                    )}
                  </div>
                  {selected.labels.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selected.labels.map((l, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-surface-raised text-secondary"
                        >
                          <Tag className="w-2.5 h-2.5" /> {l}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedIdx >= 0 && (
                    <>
                      <button
                        type="button"
                        disabled={!hasPrevInPage}
                        onClick={() => hasPrevInPage && selectQuestion(questions[selectedIdx - 1])}
                        className="rounded-md border border-strong px-2 py-1 text-xs text-secondary hover:bg-surface-hover disabled:opacity-40"
                        aria-label={tr('Previous question')}
                      >
                        ← {tr('Prev')}
                      </button>
                      <button
                        type="button"
                        disabled={!hasNextInPage}
                        onClick={() => hasNextInPage && selectQuestion(questions[selectedIdx + 1])}
                        className="rounded-md border border-strong px-2 py-1 text-xs text-secondary hover:bg-surface-hover disabled:opacity-40"
                        aria-label={tr('Next question')}
                      >
                        {tr('Next')} →
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => setSelected(null)}
                    className="hidden md:block text-muted hover:text-secondary p-1"
                    aria-label={tr('Close')}
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Problem statement */}
              <div className="rounded-lg border border-line bg-surface-raised/40 p-5">
                {selected.imageUrl ? (
                  <div className="space-y-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={selected.imageUrl}
                      alt={selected.code}
                      className="max-w-full h-auto rounded-md border border-line dark:brightness-95"
                    />
                    <div className="flex justify-end">
                      <a
                        href={selected.imageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-muted hover:text-accent-text"
                      >
                        {tr('Open full size')} <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ) : selected.bodyMd ? (
                  <div className="prose dark:prose-invert max-w-none text-primary leading-relaxed">
                    <FormattedMessage content={selected.bodyMd} />
                  </div>
                ) : selected.body ? (
                  <div
                    className="prose dark:prose-invert max-w-none text-primary"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(selected.body) }}
                  />
                ) : null}
              </div>

              {/* Interactive AMC 5-choice selector */}
              {isAmc && selected.hasAnswer && (
                <div className="space-y-3">
                  {Array.isArray(selected.choices) && selected.choices.length === 5 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {selected.choices.map((choiceText, idx) => {
                        const letter = CHOICE_LETTERS[idx];
                        const isChosen = chosenChoice === letter;
                        const isAnswer = result?.answerKey === letter;
                        let style =
                          'border-line bg-surface hover:border-accent text-primary';
                        if (result?.answerKey) {
                          if (isAnswer) {
                            style =
                              'border-accent-border bg-accent-subtle text-accent-text';
                          } else if (isChosen && result.isCorrect === false) {
                            style =
                              'border-danger-border bg-danger-subtle text-danger';
                          }
                        } else if (isChosen) {
                          style = 'border-2 border-accent bg-accent-subtle text-primary';
                        }
                        return (
                          <button
                            key={letter}
                            type="button"
                            onClick={() => setChosenChoice(letter)}
                            className={`flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-all ${style}`}
                          >
                            <span className="font-mono font-bold shrink-0 mt-0.5">
                              ({letter})
                            </span>
                            <span className="min-w-0 flex-1">
                              <FormattedMessage content={choiceText} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    /* Fallback letter buttons when choices are inline in the problem stem */
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted mr-1">{tr('Select answer:')}</span>
                      {CHOICE_LETTERS.map((letter) => {
                        const isChosen = chosenChoice === letter;
                        const isAnswer = result?.answerKey === letter;
                        return (
                          <button
                            key={letter}
                            type="button"
                            onClick={() => setChosenChoice(letter)}
                            className={`w-10 h-10 rounded-md font-mono font-semibold text-sm border transition-colors ${
                              result?.answerKey && isAnswer
                                ? 'border-accent-border bg-accent-subtle text-accent-text'
                                : isChosen
                                  ? 'border-accent bg-accent text-white'
                                  : 'border-line bg-surface text-primary hover:border-accent'
                            }`}
                          >
                            {letter}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={!chosenChoice || checking}
                      onClick={() => void submitAnswer()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40"
                    >
                      {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      {tr('Check Answer')}
                    </button>

                    <button
                      type="button"
                      disabled={checking}
                      onClick={() => void revealAnswerAndSolution()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-strong px-3.5 py-2 text-sm text-secondary hover:bg-surface-hover"
                    >
                      {showSolution ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      {showSolution ? tr('Hide Solution') : tr('Show Answer & Solution')}
                    </button>
                  </div>
                </div>
              )}

              {/* Interactive AIME integer answer input (000-999) */}
              {isAime && selected.hasAnswer && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={3}
                      value={aimeInput}
                      onChange={(e) => setAimeInput(e.target.value.replace(/\D/g, '').slice(0, 3))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void submitAnswer();
                      }}
                      placeholder="000–999"
                      className="w-32 px-3 py-2 text-center font-mono text-base tracking-widest rounded-md bg-surface-raised border border-line text-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                    />
                    <button
                      type="button"
                      disabled={!aimeInput.trim() || checking}
                      onClick={() => void submitAnswer()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40"
                    >
                      {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      {tr('Check Answer')}
                    </button>
                    <button
                      type="button"
                      disabled={checking}
                      onClick={() => void revealAnswerAndSolution()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-strong px-3.5 py-2 text-sm text-secondary hover:bg-surface-hover"
                    >
                      {showSolution ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      {showSolution ? tr('Hide Solution') : tr('Show Answer & Solution')}
                    </button>
                  </div>
                </div>
              )}

              {/* STEP mark scheme reveal button (for STEP questions with cropped MS images) */}
              {isStep && selected.hasSolution && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void revealAnswerAndSolution()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-strong px-3.5 py-2 text-sm text-secondary hover:bg-surface-hover"
                  >
                    {showSolution ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    {showSolution ? tr('Hide Mark Scheme') : tr('Show Mark Scheme')}
                  </button>
                </div>
              )}

              {/* Grading feedback banner */}
              {result && result.isCorrect !== null && (
                <div
                  className={`flex items-center gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium ${
                    result.isCorrect
                      ? 'border-accent-border bg-accent-subtle text-accent-text'
                      : 'border-danger-border bg-danger-subtle text-danger'
                  }`}
                >
                  {result.isCorrect ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        {tr('Correct!')} ({tr('Answer')}: <span className="font-mono">{result.answerKey}</span>)
                      </span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {tr('Not quite.')} {tr('Correct answer')}:{' '}
                        <span className="font-mono font-bold">{result.answerKey}</span>
                      </span>
                    </>
                  )}
                </div>
              )}

              {/* Solution reveal panel */}
              {showSolution && (
                <div className="rounded-lg border border-line bg-surface-raised p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-primary">
                      {isStep && result?.solutionImageUrl ? tr('Mark Scheme') : tr('Worked Solution')}
                    </h4>
                    <div className="flex items-center gap-2">
                      {result?.solutionImageUrl && (
                        <a
                          href={result.solutionImageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline"
                        >
                          {tr('Open full size')} <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {result?.answerKey && (
                        <span className="text-xs font-mono px-2 py-0.5 rounded-sm bg-accent-subtle text-accent-text border border-accent-border font-semibold">
                          {tr('Answer')}: {result.answerKey}
                        </span>
                      )}
                    </div>
                  </div>
                  {result?.solutionImageUrl ? (
                    <div className="space-y-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={result.solutionImageUrl}
                        alt={`${selected.code} mark scheme`}
                        className="max-w-full h-auto rounded-md border border-line dark:brightness-95"
                      />
                    </div>
                  ) : result?.solutionMd ? (
                    <div className="prose dark:prose-invert max-w-none text-sm text-primary leading-relaxed">
                      <FormattedMessage content={result.solutionMd} />
                    </div>
                  ) : (
                    <p className="text-xs text-muted">
                      {tr('No written walkthrough stored for this problem yet.')}
                    </p>
                  )}
                </div>
              )}

              {/* Source links */}
              {(selected.pdfUrl || selected.texUrl || isStep) && (
                <div className="pt-4 border-t border-subtle flex flex-wrap items-center gap-4 text-xs text-muted">
                  {selected.pdfUrl && (
                    <a
                      href={selected.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:text-accent-text"
                    >
                      <FileText className="w-3.5 h-3.5" /> {tr('Full paper / source')}{' '}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {selected.texUrl && (
                    <a
                      href={selected.texUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:text-accent-text"
                    >
                      <Code2 className="w-3.5 h-3.5" /> {tr('TeX source')}{' '}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {isStep && (
                    <Link
                      href="/papers?curriculum=STEP%7CSTEP%20Mathematics"
                      className="inline-flex items-center gap-1 hover:text-accent-text"
                    >
                      <FileText className="w-3.5 h-3.5" /> {tr('STEP Past Papers & Mark Schemes')}
                    </Link>
                  )}
                  <span className="ml-auto opacity-60">
                    {COMP_DISPLAY[selected.competition]?.name ?? selected.competition}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
