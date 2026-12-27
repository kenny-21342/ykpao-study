'use client';
import { useTranslations } from '@/app/components/Language';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Skeleton, SkeletonRegion } from './Skeleton';
import { ArrowRight, BookOpen, ClipboardList, Library, Plus, Settings2 } from 'lucide-react';

/**
 * The learner's own subjects, on the dashboard, each one a way in.
 *
 * Course enrolment used to be reachable only from first-login onboarding and
 * a panel in Account, so after day one a student had no subject-shaped
 * entrance anywhere: every route in started from "Past Papers" and made them
 * re-pick the curriculum and subject they had already told us about. A tester
 * asked for this directly, comparing it to the subject grid on Save My Exams.
 *
 * All three ways in carry the subject. Past Papers always did, because a
 * course scope holds the board, qualification and subject code the browse
 * cascade reads from the URL. Practice and Mock exams used to open their tabs
 * unfiltered, so a student who clicked "Practice" on their Physics card landed
 * on the whole bank and picked Physics again, and "Mock exam" landed on the
 * exam list rather than the generator. Both surfaces now take a syllabus code
 * (`?subject=` on the tab), so the click means what it looks like it means.
 *
 * A course with no scope still has nothing to send; those two buttons then
 * open their tab plainly, as before.
 */

type Scope = {
  board: string;
  qualification: string;
  level: string;
  subjectCode: string;
};

/** Per-course progress toward a target grade; absent when no target is set. */
type TargetProgress = {
  status: 'on-track' | 'close' | 'at-risk' | 'insufficient-data';
  label: string;
  grade: string;
  requiredPercent: number;
  averagePercent: number | null;
  sampleCount: number;
};

const TARGET_TONE: Record<TargetProgress['status'], string> = {
  'on-track': 'border-accent-border bg-accent-subtle text-accent-text',
  close: 'border-warning-border bg-warning-subtle text-warning',
  'at-risk': 'border-danger-border bg-danger-subtle text-danger',
  // Deliberately the quietest of the four: "not enough data" is an invitation,
  // not a verdict, and colouring it like one would read as a warning.
  'insufficient-data': 'border-line bg-surface text-muted',
};

type Course = {
  id: string;
  name: string;
  subject: string;
  level: string;
  scopes: Scope[];
  targetGrade: string | null;
};

const CARD =
  'group flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 transition-colors hover:border-accent-border hover:bg-accent-subtle';

/** The browse cascade reads `curriculum` as `board|qualification`. */
function papersHref(scope: Scope | undefined): string {
  if (!scope) return '/papers';
  const params = new URLSearchParams({
    curriculum: `${scope.board}|${scope.qualification}`,
    subject: scope.subjectCode,
  });
  return `/papers?${params.toString()}`;
}

export default function CourseShortcuts({
  onOpenPractice,
  onOpenMockExams,
}: {
  onOpenPractice: (subjectCode?: string) => void;
  onOpenMockExams: (subjectCode?: string) => void;
}) {
  const tr = useTranslations();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [targets, setTargets] = useState<Record<string, TargetProgress>>({});

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/me/courses', { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data) {
          setCourses(data.context?.enrolledCourses ?? []);
          setTargets(data.targets ?? {});
        }
      })
      .catch(() => {
        // A dashboard section that cannot load its own data simply does not
        // render; it is not worth an error banner over the day's study plan.
      });
    return () => controller.abort();
  }, []);

  // Returning null while loading collapsed the section to nothing and then
  // pushed everything below it down when the fetch landed. A placeholder of
  // roughly the right height keeps the dashboard still.
  if (courses === null) {
    return (
      <SkeletonRegion
        label={tr("Loading your courses")}
        className="rounded-lg border border-line bg-surface p-5 md:p-6"
      >
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-2 h-3 w-64" />
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </SkeletonRegion>
    );
  }

  return (
    <section className="rounded-lg border border-line bg-surface p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-primary">{tr("Your courses")}</h2>
          <p className="mt-1 text-xs text-muted">
            {courses.length > 0
              ? tr('Jump straight into a subject.')
              : tr('Pick your subjects once and they will be waiting here.')}
          </p>
        </div>
        <Link
          href="/account"
          className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-xs font-semibold text-secondary transition-colors hover:border-accent-border hover:text-accent-text"
        >
          <Settings2 className="h-3.5 w-3.5" />
          {courses.length > 0 ? tr('Edit courses') : tr('Choose courses')}
        </Link>
      </div>

      {courses.length === 0 ? (
        <Link
          href="/account"
          className="mt-4 flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-surface-raised py-10 text-muted transition-colors hover:border-accent-border hover:text-accent-text"
        >
          <Plus className="h-8 w-8 opacity-40" />
          <p className="mt-3 text-sm font-medium">{tr("No subjects yet")}</p>
          <p className="mt-1 text-xs">{tr("Add the ones you are sitting to get shortcuts here.")}</p>
        </Link>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {courses.map((course) => {
            const scope = course.scopes[0];
            const progress = targets[course.id];
            return (
              <div key={course.id} className={CARD}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {/*
                      The course name, not its subject. `subject` is a grouping
                      key and several courses share one: a student taking both
                      IGCSE English First Language and Literature in English
                      saw two cards both reading "English / IGCSE", with no way
                      to tell which was which or that they weren't a duplicate.
                      It is always set, so the old `subject || name` never once
                      reached the name.
                    */}
                    <p className="truncate font-semibold text-primary" title={course.name || course.subject}>
                      {course.name || course.subject}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {course.level}
                      {course.targetGrade ? `${tr(" · target ")}${course.targetGrade}` : ''}
                    </p>
                  </div>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-subtle text-accent-text">
                    <BookOpen className="h-4.5 w-4.5" />
                  </div>
                </div>

                {/* The target, measured. A label on its own says what the
                    student wants; this says whether they are getting it, in
                    the unit the boundary is defined in. Rendered only when a
                    target is set, so a card without one is unchanged. */}
                {progress && (
                  <p className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${TARGET_TONE[progress.status]}`}>
                    {tr(progress.label)}
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <Link
                    href={papersHref(scope)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-surface px-2.5 py-1.5 text-xs font-semibold text-secondary transition-colors hover:text-accent-text"
                  >
                    <Library className="h-3.5 w-3.5" />
                    {tr("Past papers")}
                    <ArrowRight className="h-3 w-3 text-muted" />
                  </Link>
                  <button
                    onClick={() => onOpenPractice(scope?.subjectCode)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-surface px-2.5 py-1.5 text-xs font-semibold text-secondary transition-colors hover:text-accent-text"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    {tr("Practice")}
                    <ArrowRight className="h-3 w-3 text-muted" />
                  </button>
                  <button
                    onClick={() => onOpenMockExams(scope?.subjectCode)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-surface px-2.5 py-1.5 text-xs font-semibold text-secondary transition-colors hover:text-accent-text"
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    {tr("Mock exam")}
                    <ArrowRight className="h-3 w-3 text-muted" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
