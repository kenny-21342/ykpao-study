import { serverTranslations } from '@/lib/i18n/server';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getBankPaper } from '@/lib/bank-questions';
import BankQuestionCard from '@/app/components/BankQuestionView';
import PreviewNotice from '@/app/components/PreviewNotice';
import { PageHeader } from '@/app/components/ui';
import ScreenContextReporter from '@/app/components/ScreenContextReporter';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const tr = await serverTranslations();
  return {
    title: tr('Question bank'),
  };
}

const SESSIONS: Record<string, string> = {
  s: 'May/June',
  w: 'Oct/Nov',
  m: 'Feb/March',
};

/**
 * One paper's questions, each shown as the crop cut from the original.
 *
 * Behind the question-bank preview banner: coverage is partial, so a student
 * landing here should know this is not the finished archive.
 */
export default async function BankPaperPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const tr = await serverTranslations();
  // The crops are cut from copyrighted papers and are cohort-private, exactly
  // like the images they are served alongside.
  const user = await getSessionUser();
  if (!user) redirect('/auth/login');

  const { id } = await params;
  const paperId = Number.parseInt(id, 10);
  if (!Number.isInteger(paperId) || paperId <= 0) notFound();

  const paper = await getBankPaper(paperId);
  if (!paper) notFound();

  const session = SESSIONS[paper.session] ?? paper.session;
  const variant = paper.variant ? `${paper.paperNumber}${paper.variant}` : `${paper.paperNumber}`;

  return (
    <main className="min-h-full bg-surface-raised">
      {/* The tutor is mounted in this route's layout, so tell it which paper is
          open. Not a single question: this page lists the whole paper, and
          claiming one of them is on screen would be worse than saying none is. */}
      <ScreenContextReporter
        tab="practice"
        description={`Reading question bank paper ${paper.subject} Paper ${variant}, `
          + `${paper.board} ${paper.year} ${session}`}
        data={{ subjectCode: paper.subjectCode, questionSubject: paper.subject }}
      />
      <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-6">
        <PageHeader
          back={{ href: '/papers', label: tr('Past papers') }}
          title={`${paper.subject}${tr(" · Paper ")}${variant}`}
          description={`${paper.board} · ${paper.year} · ${session} · ${
            paper.questions.length === 1 ? tr('1 question') : `${paper.questions.length}${tr(" questions")}`
          }`}
        />

        <PreviewNotice feature="question-bank" />

        {paper.questions.length === 0 ? (
          <p className="rounded-lg border border-line bg-surface p-6 text-sm text-muted">
            {tr("No questions from this paper have been published yet.")}
          </p>
        ) : (
          <div className="space-y-4">
            {paper.questions.map((question) => (
              <BankQuestionCard key={question.id} question={question} />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
