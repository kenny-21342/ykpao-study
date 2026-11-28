import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { requireTextAi } from '@/lib/ai-credentials';
import { checkAiAllowance, recordUsage } from '@/lib/rate-limit';
import { createPredictedPaper } from '@/lib/predicted-paper';
import { getLearnerContext, LearnerContextError } from '@/lib/learner-context';
import { MAX_EXAM_ITEMS, MAX_KEYED_EXAM_ITEMS } from '@/lib/mock-exam-limits';
import { selectBankQuestions, selectByRules, selectByTemplate, totalMarksOf } from '@/lib/mock-exam-selection';
import { currentPaperRules, needsSections } from '@/lib/paper-rules';
import { chooseTemplate, loadPaperTemplatesForCatalogCode } from '@/lib/paper-templates';
import { toBankSubjectCodes } from '@/lib/bank-questions';

export const dynamic = 'force-dynamic';

/**
 * Vercel kills an invocation at this ceiling regardless of what the request
 * is doing. This project is on Pro, where the ceiling is 300s; 60 was a
 * Hobby-era number and was never revisited.
 *
 * A plain mock exam no longer goes anywhere near that: selection is one indexed
 * query. The budget still matters for `mode: 'predicted'`, which is the one
 * path here that still calls a model.
 */
export const maxDuration = 300;

/**
 * The measured shape, drawn from the current rules' years when they are known.
 * Falls back to every year when those years hold nothing drawable -- a paper of
 * older questions beats no paper.
 */
async function selectByTemplateInEra(
  subjectCodes: string[],
  template: Parameters<typeof selectByTemplate>[0]['template'],
  era: Parameters<typeof selectByTemplate>[0]['era'],
) {
  const inEra = await selectByTemplate({ subjectCodes, template, era });
  return inEra.length > 0 || !era ? inEra : selectByTemplate({ subjectCodes, template });
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await req.json()) ?? {};
    const {
      subjectCode,
      courseId,
      topics = [],
      totalMarks = 50,
      durationMinutes = 90,
      difficulty = 'mixed',
      questionCount,
      title,
      mode = 'mock',
      paperNumber,
      level: requestedLevel,
    } = body as {
      subjectCode?: string;
      courseId?: string;
      topics?: string[];
      totalMarks?: number;
      durationMinutes?: number;
      difficulty?: string;
      questionCount?: number;
      title?: string;
      mode?: 'mock' | 'predicted';
      paperNumber?: number;
      /** The level of the paper card the student picked ("HL"); wins over the active course's. */
      level?: string;
    };

    let learnerContext;
    try {
      learnerContext = await getLearnerContext({ userId: user.id, explicitCourseId: courseId, legacySubjectCode: subjectCode, prompt: `${title ?? ''} ${topics.join(' ')} mock exam` });
    } catch (error) {
      if (error instanceof LearnerContextError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
    if (learnerContext.clarificationRequired) {
      return NextResponse.json({ error: 'Choose a course before generating the exam.', clarificationRequired: true, eligibleCourses: learnerContext.eligibleCourses }, { status: 409 });
    }
    const resolvedSubjectCode = learnerContext.activeCourse?.scopes.find((scope) => !subjectCode || scope.subjectCode === subjectCode)?.subjectCode
      ?? learnerContext.activeCourse?.scopes[0]?.subjectCode;
    if (!resolvedSubjectCode) return NextResponse.json({ error: 'The selected course needs a curriculum mapping before an exam can be generated.' }, { status: 409 });

    const subject = await prisma.subject.findUnique({ where: { code: resolvedSubjectCode } });
    if (!subject) {
      return NextResponse.json({ error: `Unknown subject code: ${resolvedSubjectCode}` }, { status: 404 });
    }

    const bankSubjectCodes = toBankSubjectCodes([resolvedSubjectCode]);

    /**
     * Shape the paper after a real one when the student asked for a format.
     *
     * `paperNumber` is the request saying "give me a Paper 4", and a Paper 4
     * is nine questions of about eight marks in that order -- not whatever
     * adds up to the mark total. `lib/paper-templates.ts` measures that shape
     * from the sixty-eight real Paper 4s already in the corpus.
     *
     * Falling back rather than failing is deliberate: a subject with fewer
     * than three extracted papers has no measurable shape, and packing to a
     * mark total is a worse paper, not a broken one. The response says which
     * happened so the client does not have to claim a structure it did not
     * get.
     *
     * Resolved here, before the branch, because **both** kinds of paper need
     * it. It used to sit inside the plain-mock path, so a predicted paper took
     * the client's numbers instead of the board's -- see the predicted branch.
     */
    const templates = paperNumber === undefined || paperNumber === null
      ? null
      : await loadPaperTemplatesForCatalogCode(bankSubjectCodes[0] ?? resolvedSubjectCode);
    const template = templates
      ? chooseTemplate(templates.templates, {
          // The card the student clicked names its level; an IB subject offers
          // HL and SL papers side by side, and the course's level only decides
          // when the request does not say.
          level: (typeof requestedLevel === 'string' && requestedLevel.trim()) || learnerContext.activeCourse?.level,
          paperNumber,
        })
      : null;

    /**
     * The rules printed on the real paper's cover, for the years it has been
     * sat in its current form -- "Answer one question", "Section B: answer two
     * questions". Without them a choice paper became an all-compulsory one: IB
     * Economics HL Paper 1 came out as three 25-mark essays, 75 marks, where the
     * real paper asks for one. See `lib/paper-rules-shape.ts`.
     */
    const rulesEra = template && templates
      ? currentPaperRules(templates.bankCode, template.level, template.paperNumber)
      : null;

    /**
     * The real paper's own name and clock, where the board publishes them.
     *
     * The duration used to be whatever the client sent, defaulting to 90
     * minutes, which put a 90-minute clock on a Paper 1 that is sat in 45.
     * Pacing is most of what a mock is for, so a wrong clock undoes the point
     * of shaping the paper at all. The client's value is still used when no
     * paper was named, or for the papers the board times nothing -- Cambridge
     * coursework and every IB Language A paper.
     */
    const official = template?.official ?? null;
    const examDuration = official?.minutes ?? durationMinutes;
    const paperLabel = template
      ? `Paper ${template.paperNumber}${official?.name ? ` \u2014 ${official.name}` : ''}`
      : null;

    /**
     * The board's own mark total, where a named paper has one.
     *
     * `template.totalMarks` is already the official figure: `applyOfficialFormat`
     * rescales the measured ladder onto it, and drops the template entirely
     * when the shape cannot carry it. So a named paper is the board's total and
     * an unnamed one is whatever the student asked for.
     */
    const examTotalMarks = template?.totalMarks ?? totalMarks;

    if (mode === 'predicted') {
      // Only the predicted paper still asks a model to do anything, so only it
      // needs a credential. A plain mock exam is a database query now, and
      // gating it on AI access would refuse a paper we can build for free.
      const access = await requireTextAi(user.id);
      if (!access.ok) {
        return NextResponse.json(
          { error: access.error, reason: access.reason, aiDisabled: true },
          { status: access.status }
        );
      }

      const allowance = await checkAiAllowance(user.id, { source: access.source });
      if (!allowance.allowed) {
        return NextResponse.json({ error: allowance.message }, { status: 429 });
      }

      // The model call can take minutes when the provider is busy. A response
      // that stays silent that long is dropped by the proxies many students
      // browse through (the browser then reports a bare "Failed to fetch"), so
      // answer at once and keep the connection warm with whitespace, which JSON
      // ignores, until the paper is ready. The status is therefore always 200
      // from here; a failure arrives as { error } in the body and the client
      // checks for it. Every refusal that can be decided up front (credential,
      // allowance) was already returned above with its real status.
      const encoder = new TextEncoder();
      const resolvedCourse = learnerContext.activeCourse;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(' '));
          const beat = setInterval(() => {
            try { controller.enqueue(encoder.encode(' ')); } catch { /* client went away */ }
          }, 8_000);
          try {
            const predicted = await createPredictedPaper({
              userId: user.id,
              credential: access.credential,
              subjectCode: resolvedSubjectCode,
              topics,
              // The board's figures when a paper was named, not the client's.
              // A predicted Physics Paper 3 is 80 marks in 1h15m; this used to send
              // the form's untouched defaults and build a 50-mark, 90-minute paper
              // under a heading promising the syllabus total.
              totalMarks: examTotalMarks,
              durationMinutes: examDuration,
              difficulty,
              questionCount,
              title,
              paperNumber,
            });
            await recordUsage({
              userId: user.id,
              feature: 'mock-exam-generate',
              // The provider's own counts where it reports them. The flat 1500 that
              // used to sit here booked no input tokens at all, so a predicted paper
              // over a large candidate catalogue -- by far the biggest prompt the app
              // sends -- was recorded as costing nothing.
              tokensIn: predicted.usage?.promptTokens,
              tokensOut: predicted.usage?.completionTokens ?? 1500,
              model: access.credential.model,
            });

            controller.enqueue(encoder.encode(JSON.stringify({
              exam: predicted.exam,
              prediction: predicted.prediction,
              resolvedCourse,
            })));
          } catch (error) {
            console.error('Predicted paper generation failed:', error);
            controller.enqueue(encoder.encode(JSON.stringify({
              error: error instanceof Error ? error.message : 'Failed to generate mock exam',
            })));
          } finally {
            clearInterval(beat);
            controller.close();
          }
        },
      });
      return new Response(stream, {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          // no-transform stops the proxy's compressor from holding the heartbeat back.
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    // Selection is a query, not a model call.
    //
    // It reads `bank_questions` -- the crop-first corpus the pipeline fills --
    // rather than the legacy `past_paper_questions` table, which holds a few
    // dozen rows for three subjects and none for the rest. That alone is what
    // made five of eight enrolled subjects answer "No questions available for
    // this subject in the bank" while thousands sat in the bank.
    //
    // Because there is no provider in the path any more, the paper is finished
    // before this route answers: no `generating` state, no `after()`, no client
    // poll, and no way for a slow completion to strand a paper in `failed`.
    // Let the mark target decide how many questions a paper holds, and cap the
    // count only where a cap is actually needed.
    //
    // This used to guess `totalMarks / 6`, which assumes a six-mark structured
    // question. Most of this bank is one-mark multiple choice, so a 50-mark
    // request became eight items -- and eight marks. The mark target is the
    // thing the student asked for; the item count is downstream of it.
    const requestedCount =
      typeof questionCount === 'number' && Number.isFinite(questionCount)
        ? Math.round(questionCount)
        : MAX_KEYED_EXAM_ITEMS;
    const targetCount = Math.max(1, Math.min(MAX_KEYED_EXAM_ITEMS, requestedCount));


    // Section by section under the cover's rules where they could be read and
    // followed; otherwise the measured shape, still limited to the current
    // rules' years when those are known.
    const sectioned = template && rulesEra && needsSections(rulesEra)
      ? await selectByRules({
          subjectCodes: bankSubjectCodes,
          level: template.level,
          paperNumber: template.paperNumber,
          era: rulesEra,
          mcq: template.style === 'mcq',
        })
      : null;
    const selected = sectioned
      ? sectioned.questions
      : template
      ? await selectByTemplateInEra(bankSubjectCodes, template, rulesEra)
      : await selectBankQuestions({
          subjectCodes: bankSubjectCodes,
          targetMarks: totalMarks,
          maxItems: targetCount,
          // Only questions needing a model constrain the invocation.
          maxUnkeyedItems: MAX_EXAM_ITEMS,
        });

    if (selected.length === 0) {
      return NextResponse.json(
        {
          error:
            `No questions with a mark scheme are available for ${subject.name} yet. ` +
            'Try another subject, or browse the question bank directly.',
        },
        { status: 404 }
      );
    }

    // A choice section counts only the questions it asks for, so the paper's
    // total is the sections' totals, not the sum of everything printed.
    const paperMarks = sectioned
      ? sectioned.sections.reduce((sum, section) => sum + section.marks, 0)
      : totalMarksOf(selected);
    const choiceNote = sectioned?.sections.some((section) => section.answer !== 'all')
      ? ` ${sectioned.sections.map((section) => section.instruction).join(' ')}`
      : '';

    const sectionOf = new Map(sectioned?.questions.map((question) => [question.id, question.sectionTitle]) ?? []);

    const exam = await prisma.mockExam.create({
      data: {
        userId: user.id,
        title: title || (paperLabel
          ? `${subject.name} ${paperLabel}`
          : `${subject.name} Mock Exam`),
        // The selected marks, not the official total: `fillSlots` matches each
        // slot as closely as the corpus allows, so saying 80 when the questions
        // come to 78 would be the same kind of untruth this set out to fix.
        description:
          `${selected.length} questions from past ${subject.name} papers, ` +
          `${paperMarks} marks`
          + (official?.minutes ? `, ${official.minutes} minutes` : '') + '.' + choiceNote,
        subjectCode: subject.code,
        durationMinutes: examDuration,
        totalMarks: paperMarks,
        sections: sectioned ? sectioned.sections : undefined,
        topics,
        difficulty,
        // Finished on creation. Nothing runs after this point, so there is no
        // window in which the paper exists without its questions.
        status: 'generated',
        items: {
          create: selected.map((question, order) => ({
            bankQuestionId: question.id,
            sectionTitle: sectionOf.get(question.id) ?? 'Section A',
            order,
          })),
        },
      },
      include: { items: true },
    });

    return NextResponse.json({ exam, resolvedCourse: learnerContext.activeCourse });
  } catch (error) {
    console.error('Mock exam generation failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate mock exam' },
      { status: 500 }
    );
  }
}
