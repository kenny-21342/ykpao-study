"use client";
import { LanguagePicker, useTranslations } from '@/app/components/Language';

import { useState, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import { useRouter } from 'next/navigation';
import GuestPreview, { GuestActions, GuestMaterials, GuestPapers, guestStats, type GuestAnswers } from './GuestPreview';
import ThemeToggle from './ThemeToggle';
import {
  parseRoute,
  resolveRoute,
  routeToQuery,
  type MainTab,
  type PracticeMode,
  type RoutedTab,
  type StudyCoachView,
} from './routing';
import AppSidebar, { SidebarScrim, useSidebarChrome } from './AppSidebar';
import FloatingAIAssistant from './FloatingAIAssistant';
import OnboardingWizard from './OnboardingWizard';
import ProductTour from './ProductTour';
import QuestionsDatabase from './QuestionsDatabase';
import BankPractice from './BankPractice';
import MockExams from './MockExams';
import { isFeaturePreview } from '@/lib/feature-readiness';
import DiscussionBoard from './DiscussionBoard';
import NotificationBell from './NotificationBell';
import StudyCoach from './StudyCoach';
import MaterialsHub from './MaterialsHub';
import DailyChallenge from './DailyChallenge';
import TodaysTen from './TodaysTen';
import CourseShortcuts from '@/app/components/CourseShortcuts';
import AnnouncementBanner from './AnnouncementBanner';
import AiKeyPrompt from './AiKeyPrompt';
import { StatRow, StatTile } from './ui';
import { ScreenContextProvider, useScreenContext } from './ScreenContext';
import { Database, Sparkles, BookMarked, PanelLeftClose, PanelLeft, ClipboardList, Library, Brain, ArrowRight, Layers3, Menu } from 'lucide-react';

type DashboardStats = {
  questionsAnswered: number;
  accuracy: number;
  studyStreak: number;
  hoursStudied: number;
  noteCount: number;
  thisWeek: number;
  lastWeek: number;
  weekDelta: number;
  nudges: Array<{ type: 'reviews' | 'stalled' | 'corpus'; count: number; label: string; action: 'review' | 'plan' | 'practice' }>;
};

type ActivityItem = {
  subject: string;
  questions: number;
  /** null when nothing in the group is marked — written answers with no key. */
  accuracy: number | null;
  time: string;
  timeLabel: string;
};

type LearningOverview = {
  todayTasks: Array<{
    id: string;
    title: string;
    subject: string;
    topic: string;
    durationMinutes: number;
    status: string;
    dueAt: string;
    questionId: number | null;
    taskType: string;
  }>;
  overdueTasks: Array<{
    id: string;
    title: string;
    subject: string;
    topic: string;
    durationMinutes: number;
    status: string;
    dueAt: string;
    questionId: number | null;
    taskType: string;
  }>;
  dueReviews: number;
  adaptiveQueue: Array<{
    questionId: number;
    subject: string;
    topic: string;
    title: string;
    reason: string;
    kind: string;
    marks?: number;
    code?: string;
  }>;
  summary: {
    topicsStarted: number;
    topicsMastered: number;
    tasksDue: number;
    activeReviews: number;
  };
  latestExam: { id: string; title: string; score: number | null; totalMarks: number; submittedAt: string | null } | null;
};

const formatStat = (value: number | undefined, suffix = '') => {
  if (value === undefined) return '...';
  return `${new Intl.NumberFormat('en-US').format(value)}${suffix}`;
};

const formatRelativeActivityTime = (iso: string, locale: string) => {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.max(0, Math.floor(diff / 60000));
  if (locale !== 'en') {
    const time = new Intl.RelativeTimeFormat(locale);
    if (m < 60) return time.format(-m, 'minute');
    if (m < 1440) return time.format(-Math.floor(m / 60), 'hour');
    return time.format(-Math.floor(m / 1440), 'day');
  }
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};

export default function SmartEduPlatform({ guest }: { guest: boolean }) {
  const tr = useTranslations();
  const { data: session, status } = useSession();
  const [activeTab, setActiveTab] = useState<MainTab>('dashboard');
  const [pendingQuestionId, setPendingQuestionId] = useState<number | null>(null);
  // Separate from `pendingQuestionId`: that one is a legacy text-bank id and
  // routes to QuestionsDatabase. Bank ids are a different sequence entirely.
  const [pendingBankQuestionId, setPendingBankQuestionId] = useState<number | null>(null);
  // The syllabus code a course card asked for, handed to Practice or Mock
  // exams once and cleared, so re-picking the subject by hand afterwards is
  // not undone on the next render.
  const [pendingSubjectCode, setPendingSubjectCode] = useState<string | null>(null);
  const [pendingTopic, setPendingTopic] = useState<string | null>(null);
  const [studyStartView, setStudyStartView] = useState<StudyCoachView>('today');
  const [practiceStartMode, setPracticeStartMode] = useState<PracticeMode>('browse');
  const [isAIAssistantOpen, setIsAIAssistantOpen] = useState(false);
  const [learningOverview, setLearningOverview] = useState<LearningOverview | null>(null);

  // Below `lg` the sidebar is an off-canvas drawer rather than a column, so it
  // needs its own open/closed state independent of the desktop collapse.
  // Declared before `openRoute`, which closes the drawer on navigation.
  //
  // Shared with /papers through `useSidebarChrome`, so a student who collapses
  // the sidebar here still finds it collapsed after opening Past Papers.
  const {
    collapsed: sidebarCollapsed,
    collapsedPreference: isMainSidebarCollapsed,
    toggleCollapsed,
    mobileOpen: isMobileNavOpen,
    openMobile,
    closeMobile,
  } = useSidebarChrome();

  /**
   * Apply a destination to state without touching history. Used on mount,
   * where the URL is already the destination, and on popstate, where pushing
   * again would trap Back in a loop.
   */
  const applyRoute = useCallback((route: RoutedTab) => {
    if (route.tab === 'study') {
      setStudyStartView(route.studyView ?? 'today');
      setPendingQuestionId(null);
    } else if (route.tab === 'practice') {
      setPracticeStartMode(route.practiceMode ?? (route.questionId ? 'practice' : 'browse'));
      setPendingQuestionId(route.questionId ?? null);
      setPendingSubjectCode(route.subjectCode ?? null);
      setPendingTopic(route.topic ?? null);
      // Only one of the two can be pending: the practice tab renders
      // QuestionsDatabase when a legacy id is set and BankPractice otherwise,
      // so leaving a stale legacy id here would swallow the bank route.
      if (route.bankQuestionId) setPendingBankQuestionId(route.bankQuestionId);
    } else if (route.tab === 'mock-exams') {
      setPendingQuestionId(null);
      setPendingSubjectCode(route.subjectCode ?? null);
    } else {
      setPendingQuestionId(null);
    }
    setActiveTab(route.tab);
    // Navigating from the drawer should dismiss it, or the destination stays
    // hidden behind the overlay on a phone.
    closeMobile();
  }, [closeMobile]);

  /**
   * The navigating version, used by every control a student can click. The
   * tabs are still tab state rather than routes, but each move now leaves a
   * history entry, so Back returns to the previous tab instead of leaving the
   * site, and the address bar names what is actually on screen.
   *
   * Raw history.pushState rather than useRouter: `app/page.tsx` is a server
   * component, so useSearchParams would force a Suspense boundary around every
   * tab click, and router.push would re-run the server render for a change
   * that is purely client state.
   */
  const openRoute = useCallback((route: RoutedTab) => {
    applyRoute(route);
    const query = routeToQuery(route);
    const next = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.pushState(null, '', next);
    }
  }, [applyRoute]);

  useEffect(() => {
    const onPopState = () => {
      const route = parseRoute(window.location.search);
      applyRoute(route ?? { tab: 'dashboard' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyRoute]);

  // While the question bank is a preview, the dashboard stops *recommending*
  // it: every "here is something to go and do" control points at Past Papers,
  // which is complete, instead. The Practice entrance in the sidebar stays —
  // this changes what the dashboard suggests, not what is reachable.
  const bankIsPreview = isFeaturePreview('question-bank');
  const router = useRouter();
  /*
   * Takes an optional syllabus code, so this cannot be used as a bare
   * `onClick` -- React would pass the MouseEvent in as the subject. `tsc`
   * catches that, and the two call sites that are click handlers wrap it.
   */
  /*
   * Memoised because BankPractice's filter fetch depends on it: a fresh arrow
   * each render would re-run that fetch on every keystroke anywhere in the
   * shell.
   */
  const clearPendingSubject = useCallback(() => {
    setPendingSubjectCode(null);
    setPendingTopic(null);
  }, []);

  const openPracticeOrPapers = useCallback((subjectCode?: string) => {
    if (bankIsPreview) {
      closeMobile();
      // Past Papers browses by curriculum, not by a bare syllabus code, so a
      // code cannot be forwarded here. The course card's own Past papers link
      // carries the full scope and is the filtered way in while the bank is
      // in preview.
      router.push('/papers');
      return;
    }
    openRoute({ tab: 'practice', practiceMode: 'browse', subjectCode: subjectCode ?? null });
  }, [bankIsPreview, router, openRoute, closeMobile]);
  // Memoised because it is a dependency of the dashboard-focus memo below; a
  // fresh object each render would recompute that on every keystroke.
  const practiceShortcut = useMemo(
    () => (bankIsPreview
      ? { label: tr('Past Papers'), icon: Library, action: () => openPracticeOrPapers() }
      : { label: tr('Practice'), icon: Database, action: () => openPracticeOrPapers() }),
    [bankIsPreview, openPracticeOrPapers, tr],
  );

  // Escape closes the mobile navigation drawer.
  useEffect(() => {
    if (!isMobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileNavOpen, closeMobile]);

  useEffect(() => {
    const openAIAssistant = () => setIsAIAssistantOpen(true);
    const navigateFromAI = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string; questionId?: number; view?: StudyCoachView }>).detail;
      const route = resolveRoute(detail?.tab ?? null);
      if (!route) return;
      setIsAIAssistantOpen(false);
      if (route.tab === 'study') {
        openRoute({ tab: 'study', studyView: detail?.view ?? route.studyView ?? 'today' });
        return;
      }
      if (route.tab === 'practice') {
        openRoute({
          tab: 'practice',
          questionId: detail?.questionId ?? route.questionId ?? null,
          practiceMode: detail?.questionId ? 'practice' : 'browse',
        });
        return;
      }
      openRoute(route);
    };
    window.addEventListener('open-ai-assistant', openAIAssistant);
    window.addEventListener('ai-navigate', navigateFromAI);
    return () => {
      window.removeEventListener('open-ai-assistant', openAIAssistant);
      window.removeEventListener('ai-navigate', navigateFromAI);
    };
  }, [openRoute]);

  const user = session?.user;
  const isAuthenticated = !guest && status === 'authenticated';
  /**
   * NextAuth reports 'loading' until it has resolved the session, and treating
   * that as signed-out is how a signed-in student is shown "Sign in to save
   * your progress", called "Student", and offered Sign In / Create Account for
   * the first seconds of every load. It is what made a working Google login
   * look broken. Anything that says "you are signed out" has to wait for this.
   */
  const isSessionLoading = !guest && status === 'loading';
  const preview = !isAuthenticated && !isSessionLoading;
  // User-customizable background image (fetched from /api/account via session).
  const [bgImage, setBgImage] = useState<string | null>(null);

  // Onboarding wizard — show once for users who haven't completed it.
  const [showOnboarding, setShowOnboarding] = useState(false);
  // The walkthrough runs after onboarding, never beside it: two overlays at
  // once is what makes a first visit feel like a fight. Accounts that predate
  // the feature were stamped done by the migration, so this stays false.
  const [showTour, setShowTour] = useState(false);
  // Bumped to force a dashboard refresh (e.g. after onboarding completes).
  const [refreshTick, setRefreshTick] = useState(0);

  const [personalStats, setStats] = useState<DashboardStats | null>(null);
  const [personalError, setStatsError] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>([]);

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    let cancelled = false;
    Promise.all([
      fetch('/api/dashboard').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/learning/overview').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/onboarding').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([data, overview, onb]) => {
      if (cancelled) return;
      // `/api/dashboard` failing used to be indistinguishable from a brand-new
      // account: the tiles stayed on their zero defaults and the activity list
      // stayed empty, so a student with months of work was quietly told they
      // had none. The other two degrade honestly on their own -- an absent
      // overview hides its panel rather than emptying it, and an absent
      // onboarding answer simply does not raise the wizard -- but this one has
      // a zero state that looks like real data, so it has to say so.
      setStatsError(data ? null : tr('Your progress could not be loaded just now.'));
      if (data) {
        setStats({
          questionsAnswered: data.questionsAnswered ?? 0,
          accuracy: data.accuracy ?? 0,
          studyStreak: data.studyStreak ?? 0,
          hoursStudied: data.hoursStudied ?? 0,
          noteCount: data.noteCount ?? 0,
          thisWeek: data.thisWeek ?? 0,
          lastWeek: data.lastWeek ?? 0,
          weekDelta: data.weekDelta ?? 0,
          nudges: Array.isArray(data.nudges) ? data.nudges : [],
        });
        setActivity(Array.isArray(data.recentActivity)
          ? data.recentActivity.map((item: Omit<ActivityItem, 'timeLabel'>) => ({
              ...item,
              timeLabel: formatRelativeActivityTime(item.time, tr.locale),
            }))
          : []);
      }
      if (overview) {
        setLearningOverview(overview);
      }
      if (onb && onb.onboarded === false) {
        setShowOnboarding(true);
      } else if (onb && onb.tourCompleted === false) {
        setShowTour(true);
      }
    });
    return () => { cancelled = true; };
  }, [isAuthenticated, refreshTick, tr]);

  // Allow child components (e.g. NotificationBell) to switch tabs without
  // prop drilling a setter through the whole tree.
  // Passes an optional threadId/entityId so discussions can auto-open it.
  const [pendingThreadId, setPendingThreadId] = useState<string | null>(null);
  useEffect(() => {
    const onOpenDiscussions = (e: Event) => {
      openRoute({ tab: 'discussions' });
      const detail = (e as CustomEvent).detail;
      if (detail?.threadId) {
        setPendingThreadId(detail.threadId);
      }
    };
    const onOpenNotes = () => openRoute({ tab: 'materials' });
    // The heatmap's "practise these" button dispatched this and nothing had
    // ever listened, because the component was imported by no file at all.
    const onOpenWeaknessPractice = (e: Event) => {
      const questionId = (e as CustomEvent).detail?.questionId;
      openRoute({
        tab: 'practice',
        practiceMode: 'practice',
        questionId: typeof questionId === 'number' ? questionId : null,
      });
    };
    window.addEventListener('open-discussions', onOpenDiscussions as EventListener);
    window.addEventListener('open-notes', onOpenNotes as EventListener);
    window.addEventListener('open-weakness-practice', onOpenWeaknessPractice as EventListener);
    return () => {
      window.removeEventListener('open-discussions', onOpenDiscussions as EventListener);
      window.removeEventListener('open-notes', onOpenNotes as EventListener);
      window.removeEventListener('open-weakness-practice', onOpenWeaknessPractice as EventListener);
    };
  }, [openRoute]);

  // Fetch the user's custom background image (if any) once authenticated.
  useEffect(() => {
    if (!isAuthenticated) return;

    let cancelled = false;
    fetch('/api/account')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setBgImage(d?.user?.bgImage ?? null);
      })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [isAuthenticated]);

  const visibleBgImage = isAuthenticated ? bgImage : null;

  // Read URL parameters synchronously on mount rather than inside a deferred
  // timer. The old `setTimeout(…, 0)` ran after the first paint, so a sidebar
  // click that landed before the timer fired was immediately overwritten —
  // making the first click after page load appear to be swallowed.
  //
  // useLayoutEffect, not useEffect: it still runs after hydration (so there is
  // no server/client mismatch) but flushes in the same task as the commit,
  // before the browser can deliver any click, keeping that window at zero.
  //
  // The setState-in-effect rule is suppressed on purpose: this is a one-time
  // hydration initialization from an external system (the URL), and it cannot
  // move into a state initializer without breaking server-rendered markup.
  useLayoutEffect(() => {
    const params = new URLSearchParams(window.location.search);

    // app/admin/layout.tsx redirects here with
    // ?admin=forbidden when a non-admin reaches an admin route. Nothing used
    // to read it, so those users were silently bounced to the dashboard with
    // no idea why the link they clicked did nothing.
    if (params.get('admin') === 'forbidden') {
      toast.error(tr('You need administrator access to open that page.'));
      const cleaned = new URLSearchParams(window.location.search);
      cleaned.delete('admin');
      const query = cleaned.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}`,
      );
    }

    // applyRoute, not openRoute: the URL already *is* this destination, so
    // pushing it again would put a duplicate entry in front of wherever the
    // student came from.
    const route = parseRoute(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration init, see block comment above
    if (route) applyRoute(route);
  }, [applyRoute, tr]);

  useEffect(() => {
    if (window.location.pathname === '/' && window.location.hash === '#announcements') {
      window.location.replace('/announcements');
    }
  }, []);

  const stats = isAuthenticated ? personalStats : null;
  const statsError = isAuthenticated ? personalError : null;
  const recentActivity = isAuthenticated ? activity : [];
  const [guestAnswers, setGuestAnswers] = useState<GuestAnswers>({});

  /**
   * Four figures for the header row. They were four bordered cards, each with
   * its own accent colour and a tinted icon square -- four colours for four
   * things that mean the same kind of thing, and four of the eleven-odd boxes
   * a student met on first load. StatTile carries no border and no icon.
   */
  const statCards: Array<{
    label: string;
    value: string;
    hint?: string;
    delta?: { value: string; direction: 'up' | 'down' | 'flat' };
  }> = preview ? guestStats : [
    {
      label: tr('Answered'),
      value: formatStat(stats?.questionsAnswered),
      delta: stats
        ? {
            value: `${stats.weekDelta >= 0 ? '+' : ''}${stats.weekDelta}${tr('% this week')}`,
            direction: stats.weekDelta > 0 ? 'up' : stats.weekDelta < 0 ? 'down' : 'flat',
          }
        : undefined,
      hint: stats ? undefined : tr('Loading practice history'),
    },
    {
      label: tr('Accuracy'),
      value: formatStat(stats?.accuracy, '%'),
      hint: stats
        ? stats.accuracy >= 80
          ? tr('Great work')
          : stats.accuracy > 0
            ? tr('Keep practicing')
            : tr('Start a session')
        : tr('Loading graded attempts'),
    },
    {
      label: tr('Streak'),
      value: stats ? `${formatStat(stats.studyStreak)} ${tr("days")}` : '...',
      hint: stats
        ? stats.studyStreak > 0 ? tr('Keep it going') : tr('Study today to start')
        : tr('Loading activity days'),
    },
    {
      label: tr('Hours studied'),
      value: stats ? `${formatStat(stats.hoursStudied)}${tr("h")}` : '...',
      hint: stats
        ? stats.hoursStudied > 0
          ? `${stats.noteCount}${tr(" note")}${stats.noteCount === 1 || tr.locale !== 'en' ? '' : 's'}${tr(" written")}`
          : tr('Log a session')
        : tr('Loading study sessions'),
    },
  ];

  const dashboardFocus = useMemo(() => {
    if (!isAuthenticated) {
      return {
        title: tr('Practise with real IGCSE questions'),
        body: tr('Check your answer instantly. Sign in to save your progress.'),
        primaryLabel: tr('Open practice'),
        primaryAction: () => openRoute({ tab: 'practice' }),
        shortcuts: [
          { label: tr('Practice'), icon: Database, action: () => openRoute({ tab: 'practice' }) },
          { label: tr('Past Papers'), icon: Library, action: () => router.push('/papers') },
          { label: tr('Mock exams'), icon: ClipboardList, action: () => openRoute({ tab: 'mock-exams' }) },
          { label: tr('Materials'), icon: Layers3, action: () => openRoute({ tab: 'materials' }) },
        ],
      };
    }

    const dueReviews = learningOverview?.dueReviews ?? 0;
    const overdueTask = learningOverview?.overdueTasks[0] ?? null;
    const todayTask = learningOverview?.todayTasks[0] ?? null;
    const nextQuestion = learningOverview?.adaptiveQueue[0] ?? null;

    if (dueReviews > 0) {
      return {
        title: tr('Review due cards'),
        body: `${dueReviews}${tr(" review item")}${dueReviews === 1 || tr.locale !== 'en' ? '' : 's'}${tr(" are waiting.")}`,
        primaryLabel: tr('Open review'),
        primaryAction: () => openRoute({ tab: 'study', studyView: 'review' }),
        shortcuts: [
          { label: tr('Study'), icon: Brain, action: () => openRoute({ tab: 'study', studyView: 'today' }) },
          practiceShortcut,
          { label: tr('Materials'), icon: Layers3, action: () => openRoute({ tab: 'materials' }) },
          { label: tr('Mock exams'), icon: ClipboardList, action: () => openRoute({ tab: 'mock-exams' }) },
        ],
      };
    }

    if (overdueTask || todayTask) {
      const task = overdueTask ?? todayTask;
      return {
        title: overdueTask ? tr('Finish an overdue task') : tr('Continue today\'s plan'),
        body: `${task?.title} · ${task?.subject} · ${task?.durationMinutes}${tr(" min")}`,
        primaryLabel: tr('Open study'),
        primaryAction: () => openRoute({ tab: 'study', studyView: 'today' }),
        shortcuts: [
          { label: tr('Study'), icon: Brain, action: () => openRoute({ tab: 'study', studyView: 'today' }) },
          practiceShortcut,
          { label: tr('Materials'), icon: Layers3, action: () => openRoute({ tab: 'materials' }) },
          { label: tr('Mock exams'), icon: ClipboardList, action: () => openRoute({ tab: 'mock-exams' }) },
        ],
      };
    }

    // Skipped while the bank is a preview: making a half-extracted question the
    // single headline next step is the strongest recommendation the dashboard
    // makes, and the one least worth making right now.
    if (nextQuestion && !bankIsPreview) {
      return {
        title: tr('Practice your weakest topic'),
        body: `${nextQuestion.topic} · ${nextQuestion.subject}`,
        primaryLabel: tr('Open question'),
        primaryAction: () => openRoute({ tab: 'practice', questionId: nextQuestion.questionId, practiceMode: 'practice' }),
        shortcuts: [
          { label: tr('Study'), icon: Brain, action: () => openRoute({ tab: 'study', studyView: 'plan' }) },
          practiceShortcut,
          { label: tr('Materials'), icon: Layers3, action: () => openRoute({ tab: 'materials' }) },
          { label: tr('Mock exams'), icon: ClipboardList, action: () => openRoute({ tab: 'mock-exams' }) },
        ],
      };
    }

    return {
      title: tr('Choose a starting point'),
      body: tr('Plan, practice, review, or open your materials.'),
      primaryLabel: tr('Open study'),
      primaryAction: () => openRoute({ tab: 'study', studyView: 'today' }),
      shortcuts: [
        { label: tr('Study'), icon: Brain, action: () => openRoute({ tab: 'study', studyView: 'today' }) },
        practiceShortcut,
        { label: tr('Materials'), icon: Layers3, action: () => openRoute({ tab: 'materials' }) },
        { label: tr('Mock exams'), icon: ClipboardList, action: () => openRoute({ tab: 'mock-exams' }) },
      ],
    };
  }, [isAuthenticated, learningOverview?.dueReviews, learningOverview?.overdueTasks, learningOverview?.todayTasks, learningOverview?.adaptiveQueue, bankIsPreview, tr, practiceShortcut, openRoute, router]);

  // Collapsing is a desktop-only affordance. While the mobile drawer is open
  // it is always shown expanded, so the labels don't stay `sr-only` inside a
  // full-width drawer just because the user collapsed it on a larger screen.

  return (
    <ScreenContextProvider>
    <TabContextSync activeTab={activeTab} />
    {/* h-dvh, not h-screen: on mobile browsers h-screen ignores the dynamic
        toolbars and the bottom of the app gets clipped. */}
    <div className="relative isolate flex h-dvh text-primary transition-colors overflow-hidden">
      {/* Background image layer (user-customizable, behind the glass shell) */}
      {visibleBgImage ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={visibleBgImage}
            alt=""
            className="fixed inset-0 w-full h-full object-cover -z-10 pointer-events-none"
            style={{ filter: 'saturate(1.1)' }}
          />
          {/* Scrim in the theme's own canvas colour, so text keeps its
              contrast whatever the picture is. It was a fixed 30% white in
              light mode: over a dark wallpaper the dark headings and grey
              labels sat on near-black and could not be read. */}
          <div className="fixed inset-0 -z-10 bg-canvas/70" />
        </>
      ) : (
        <div className="fixed inset-0 -z-10 bg-canvas" />
      )}

      <SidebarScrim open={isMobileNavOpen} onClose={() => closeMobile()} />

      <AppSidebar
        guest={preview}
        active={activeTab}
        collapsed={sidebarCollapsed}
        mobileOpen={isMobileNavOpen}
        onCloseMobile={() => closeMobile()}
        onNavigate={(tab) => openRoute({ tab })}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden">

        {/*
          * The app bar, on every screen, and the last thing wearing raw
          * Tailwind colours: `bg-white/50 dark:bg-gray-900/40` over
          * `border-white/30`, with a 2xl blur and a saturation boost. Three
          * problems at once -- outside the token system, so it did not move
          * with the theme; a different treatment from the two other chrome
          * headers; and frosted glass, which is the most dated template
          * signature on the site.
          *
          * It stays translucent, because a student can set a background photo
          * and a solid bar would crop it. `AppChrome` already had the tokened
          * version of exactly this, so this is now the same bar in all three
          * places rather than a third interpretation.
          */}
        {/* relative z-30: the blur makes this bar its own stacking context, so
            the notifications menu inside it can only rise above the page if
            the bar itself does. Without it, any later translucent panel in
            the page painted over the open menu. */}
        <header className="relative z-30 flex items-center justify-between px-2 sm:px-6 py-4 border-b border-line bg-surface/80 backdrop-blur-xl">
          <div className="flex items-center gap-1 sm:gap-3">
            {/* Mobile: open the navigation drawer. */}
            <button
              onClick={() => openMobile()}
              className="p-2 hover:bg-surface-hover rounded-md transition-colors lg:hidden"
              aria-label={tr("Open navigation")}
              aria-expanded={isMobileNavOpen}
            >
              <Menu className="w-5 h-5 text-secondary" />
            </button>

            {/* Desktop: collapse the sidebar to icons. */}
            <button
              onClick={toggleCollapsed}
              className="hidden p-2 hover:bg-surface-hover rounded-md transition-colors lg:block"
              aria-label={isMainSidebarCollapsed ? tr('Expand sidebar') : tr('Collapse sidebar')}
              title={isMainSidebarCollapsed ? tr('Show sidebar') : tr('Hide sidebar')}
            >
              {isMainSidebarCollapsed ? (
                <PanelLeft className="w-5 h-5 text-secondary" />
              ) : (
                <PanelLeftClose className="w-5 h-5 text-secondary" />
              )}
            </button>

            {/*
              * No title here. Every view renders its own heading directly
              * below this bar, so a title in the bar said the same word twice
              * at two sizes -- and on Mock Exams and Discussions it was a
              * literal repeat, with two `h1`s on the page. The sidebar marks
              * where you are; the bar carries navigation and actions.
              */}
          </div>
          <div className="flex items-center gap-1 sm:gap-3">
            {isAuthenticated && <button
              onClick={() => setIsAIAssistantOpen(!isAIAssistantOpen)}
              className={`p-2.5 rounded-lg transition-all duration-200 ${
                isAIAssistantOpen
                  ? 'bg-accent text-white'
                  : 'text-secondary hover:bg-surface-hover'
              }`}
              title={tr("AI Tutor")} aria-label={tr("AI Tutor")} data-tour="ai-tutor"
            >
              <Sparkles className="w-5 h-5" />
            </button>}
            <LanguagePicker />
            <ThemeToggle />
            {preview && <GuestActions />}
            {isAuthenticated && <NotificationBell />}
          </div>
        </header>

        {/* Main Workspace */}
        <div className="flex-1 overflow-hidden">

        {/* VIEW 0: Dashboard */}
        {activeTab === 'dashboard' && (
          <main className="h-full overflow-y-auto p-6 md:p-8">
            <div className="mx-auto max-w-7xl space-y-6">
              {/* Over a wallpaper the greeting and figures get a near-opaque
                  surface like the cards below (no blur: it also made a
                  stacking context); on the plain canvas they stay borderless. */}
              <div
                className={
                  visibleBgImage
                    ? 'space-y-6 rounded-lg border border-line bg-surface/90 p-5 md:p-6'
                    : 'space-y-6'
                }
              >
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  {/* The page's own h1, now that the bar no longer carries
                      one. A greeting rather than the word "Dashboard": the
                      sidebar already says which view this is. */}
                  <h1 className="text-3xl font-bold text-primary">
                    {/* "Back" only once there is something to come back to:
                        a first visit (nothing answered, no activity) is a
                        welcome, not a return. */}
                    {preview ? tr('Welcome to YKPao Study') : `${stats && stats.questionsAnswered === 0 && activity.length === 0 ? tr('Welcome') : tr('Welcome back')}${
                      isSessionLoading ? '' : `${tr.locale === 'en' ? ', ' : '，'}${user?.name?.split(' ')[0] ?? tr('Student')}`
                    }${tr.locale === 'en' ? '!' : '！'}`}
                  </h1>
                  <p className="mt-1 text-sm text-secondary">{preview ? tr('Available without an account') : tr('One next step, then the next.')}</p>
                </div>
              </div>

              {/* The figures, borderless, in the header rather than as four
                  separate cards below it. */}
              <StatRow>
                {statCards.map((card) => (
                  <StatTile
                    key={card.label}
                    label={card.label}
                    value={card.value}
                    hint={tr(card.hint)}
                    delta={card.delta}
                  />
                ))}
              </StatRow>
              </div>

              {/* One notice slot. These were three stacked banners plus a
                  pill row -- an announcement, a stats-failure warning and the
                  AI-key card could all be on screen at once, above the thing
                  the student came to do. Highest priority wins; the others
                  wait. The stats error goes first because it says the figures
                  directly above it are wrong. */}
              {statsError ? (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning-border bg-warning-subtle px-4 py-3 text-sm text-warning">
                  <span>{tr(statsError)} {tr("The figures above are not your real totals.")}</span>
                  <button
                    type="button"
                    onClick={() => setRefreshTick((n) => n + 1)}
                    className="font-semibold underline underline-offset-2"
                  >
                    {tr("Try again")}
                  </button>
                </div>
              ) : isAuthenticated && (
                <>
                  <AnnouncementBanner />
                  <AiKeyPrompt />
                </>
              )}

              <section className="rounded-lg border border-line bg-surface p-5 md:p-6">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
                  <div className="max-w-2xl">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">{tr("Next step")}</p>
                    <h2 className="mt-2 text-2xl font-bold text-primary">
                      {isSessionLoading ? tr('Getting your dashboard ready…') : dashboardFocus.title}
                    </h2>
                    <p className="mt-2 text-sm text-secondary">
                      {isSessionLoading ? tr('One moment.') : dashboardFocus.body}
                    </p>
                    {/* The pill row that used to sit here said the same three
                        things as the nudge buttons at the foot of this card --
                        "13 reviews due" appeared as the body line above, as a
                        pill, and as a nudge, all in one card. The pills were
                        the only one of the three that could not be clicked, so
                        they are the ones that went. */}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {isSessionLoading ? null : (
                      <button
                        onClick={dashboardFocus.primaryAction}
                        className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg transition-colors hover:bg-accent-hover"
                      >
                        {dashboardFocus.primaryLabel}
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {(isSessionLoading ? [] : dashboardFocus.shortcuts).map((shortcut) => {
                    const Icon = shortcut.icon;
                    return (
                      <button
                        key={shortcut.label}
                        onClick={shortcut.action}
                        className="inline-flex items-center justify-between gap-3 rounded-lg border border-line bg-surface-raised px-4 py-3 text-left text-sm font-semibold text-secondary transition-colors hover:border-accent-border hover:bg-accent-subtle"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Icon className="h-4 w-4 text-accent-text" />
                          {tr(shortcut.label)}
                        </span>
                        <ArrowRight className="h-4 w-4 text-muted" />
                      </button>
                    );
                  })}
                </div>
                {stats?.nudges && stats.nudges.length > 0 && (
                  <div
                    className="mt-4 flex flex-wrap gap-2 border-t border-subtle pt-4"
                    aria-label={tr("Study updates")}
                  >
                    {stats.nudges.map((nudge) => (
                      <button
                        key={nudge.type}
                        onClick={() =>
                          nudge.action === 'review'
                            ? openRoute({ tab: 'study', studyView: 'review' })
                            : nudge.action === 'plan'
                              ? openRoute({ tab: 'study', studyView: 'plan' })
                              : openPracticeOrPapers()
                        }
                        className="inline-flex min-h-9 items-center gap-2 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-secondary transition-colors hover:border-accent-border hover:bg-accent-subtle"
                      >
                        {tr(nudge.label)}
                        <ArrowRight className="h-3.5 w-3.5 text-muted" />
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {isAuthenticated && (
                <CourseShortcuts
                  onOpenPractice={openPracticeOrPapers}
                  onOpenMockExams={(subjectCode) =>
                    openRoute({ tab: 'mock-exams', subjectCode: subjectCode ?? null })}
                />
              )}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(320px,0.9fr)]">
                {preview ? (
                  <>
                    <GuestPapers />
                    <GuestMaterials />
                  </>
                ) : (
                  <>
                    <section className="rounded-lg border border-line bg-surface p-6">
                      <div className="mb-5 flex items-center justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-bold text-primary">{tr("Recent activity")}</h2>
                          <p className="mt-1 text-xs text-muted">{tr("Keep the streak moving from here.")}</p>
                        </div>
                        <button
                          onClick={() => openPracticeOrPapers()}
                          className="inline-flex items-center gap-2 text-sm font-medium text-accent-text hover:text-accent-text"
                        >
                          {tr(practiceShortcut.label)}
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="space-y-3">
                        {recentActivity.length === 0 ? (
                          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-surface-raised py-12 text-muted">
                            <BookMarked className="h-10 w-10 opacity-40" />
                            <p className="mt-3 text-sm font-medium">{tr("No activity yet")}</p>
                            <p className="mt-1 text-xs">{bankIsPreview ? tr('Open a past paper to get started.') : tr('Answer a few questions to fill this in.')}</p>
                          </div>
                        ) : (
                          recentActivity.map((a, idx) => (
                            <button
                              key={idx}
                              onClick={() => openRoute({ tab: 'practice', practiceMode: 'browse' })}
                              className="flex w-full items-center justify-between gap-4 rounded-lg border border-line bg-surface-raised px-4 py-3 text-left transition-colors hover:border-accent-border hover:bg-accent-subtle"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface-raised text-secondary">
                                  <BookMarked className="h-5 w-5" />
                                </div>
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-primary">{a.subject}</p>
                                  <p className="truncate text-sm text-secondary">{a.questions} {tr("question")}{a.questions === 1 || tr.locale !== 'en' ? '' : 's'}{a.accuracy === null ? tr(' · not marked yet') : ` · ${a.accuracy}${tr("% accuracy")}`}</p>
                                </div>
                              </div>
                              <span className="text-xs text-muted">{a.timeLabel}</span>
                            </button>
                          ))
                        )}
                      </div>
                    </section>

                    <div className="space-y-6">
                      {isAuthenticated && (
                        <TodaysTen
                          onOpenQuestion={(bankQuestionId) =>
                            openRoute({ tab: 'practice', bankQuestionId, practiceMode: 'practice' })}
                        />
                      )}
                      {isAuthenticated && <DailyChallenge />}
                    </div>
                  </>
                )}
              </div>
            </div>
          </main>
        )}

        {preview && activeTab !== 'dashboard' && (activeTab === 'practice'
          ? <GuestPreview tab="practice" answers={guestAnswers} onAnswer={setGuestAnswers} />
          : <GuestPreview key={activeTab} tab={activeTab} />
        )}

        {isAuthenticated && <>
        {/* VIEW 1: Study */}
        {activeTab === 'study' && (
          <StudyCoach
            initialView={studyStartView}
            onOpenQuestion={(questionId) => {
              openRoute({ tab: 'practice', questionId, practiceMode: 'practice' });
            }}
            onOpenBankQuestion={(bankQuestionId) => {
              openRoute({ tab: 'practice', bankQuestionId, practiceMode: 'practice' });
            }}
            onOpenMockExams={() => openRoute({ tab: 'mock-exams' })}
          />
        )}

        {/* VIEW 2: Practice
          *
          * Browsing goes to the crop-first bank: 67,873 published questions
          * shown as the page they were printed on, against 5,133 transcribed
          * ones. A crop is also the faithful artefact — a transcription drops
          * the diagrams, tables and notation a past paper is largely made of.
          *
          * A deep link still opens the old browser, because the id in it
          * belongs to the text bank and means nothing to the crop bank. The
          * two are the same corpus but not the same rows, so a link cannot be
          * translated by pointing it at a different table. */}
        {activeTab === 'practice' && (
          pendingQuestionId ? (
            <QuestionsDatabase
              initialQuestionId={pendingQuestionId}
              initialMode={practiceStartMode}
              onQuestionOpened={() => setPendingQuestionId(null)}
            />
          ) : (
            <BankPractice
              initialQuestionId={pendingBankQuestionId}
              initialSubjectCode={pendingSubjectCode}
              initialTopic={pendingTopic}
              onSubjectApplied={clearPendingSubject}
              onQuestionOpened={() => setPendingBankQuestionId(null)}
            />
          )
        )}

        {/* VIEW 3: Materials */}
        {activeTab === 'materials' && <MaterialsHub />}

        {/* VIEW 4: Mock Exams */}
        {activeTab === 'mock-exams' && (
          <MockExams
            onPractiseTopic={(subjectCode, topic) =>
              openRoute({ tab: 'practice', subjectCode, topic, practiceMode: 'browse' })
            }
            // Keyed on the subject so a second course card re-mounts the
            // generator on the new subject rather than leaving the first one
            // on screen: the requested code is only read on mount.
            //
            // Deliberately no `onSubjectApplied` here, unlike Practice. It
            // would null the code, which would change the key, which would
            // remount straight back to the exam list. Nothing needs clearing:
            // `applyRoute` already sets the code to null for any arrival at
            // this tab that did not name a subject.
            key={pendingSubjectCode ?? 'all'}
            initialSubjectCode={pendingSubjectCode}
          />
        )}

        {/* VIEW 5: Discussion Board */}
        {activeTab === 'discussions' && (
          <DiscussionBoard
            pendingThreadId={pendingThreadId}
            onThreadOpened={() => setPendingThreadId(null)}
          />
        )}

        </>}
        </div>
      </div>

      {/* Floating AI Assistant */}
      {isAuthenticated && <FloatingAIAssistant
        isOpen={isAIAssistantOpen}
        onClose={() => setIsAIAssistantOpen(false)}
      />}

      {/* First-login onboarding wizard */}
      {isAuthenticated && showOnboarding && (
        <OnboardingWizard
          onComplete={() => {
            setShowOnboarding(false);
            // Straight into the walkthrough: the wizard has just asked which
            // subjects they take, and this is the moment to show them where
            // those subjects live.
            setShowTour(true);
            // Re-fetch dashboard now that the user has enrolled in courses.
            setRefreshTick((n) => n + 1);
          }}
        />
      )}

      {/* Guided walkthrough of the shell, once per account. */}
      {isAuthenticated && showTour && !showOnboarding && <ProductTour onFinish={() => setShowTour(false)} />}
    </div>
    </ScreenContextProvider>
  );
}

// The "Preview" chip on a sidebar entry whose feature is not finished. Hidden
// when the sidebar is collapsed, where there is no room for it and the title
// attribute is the only affordance anyway.
// Tiny invisible component that syncs the active tab into ScreenContext.
// Must live inside <ScreenContextProvider> to use the hook.
function TabContextSync({ activeTab }: { activeTab: MainTab }) {
  const screenCtx = useScreenContext();
  useEffect(() => {
    const labels: Record<string, string> = {
      dashboard: 'Dashboard — guided study overview',
      study: 'Study — plan, review, and mastery',
      practice: 'Practice — question bank and worked answers',
      materials: 'Materials — the school resource library',
      'mock-exams': 'Mock Exams',
      discussions: 'Discussion Board',
    };
    screenCtx.update({ tab: activeTab, description: labels[activeTab] ?? activeTab });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);
  return null;
}
