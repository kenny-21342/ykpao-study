import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { chatJSON } from '@/lib/ai';
import { forInteractive, requireTextAi } from '@/lib/ai-credentials';
import { getSessionUser } from '@/lib/auth';
import { subjectNameForCode } from '@/lib/course-catalog';
import { buildCustomPaperPrompt, CUSTOM_PROMPT_MAX, readCustomPaperReply } from '@/lib/custom-paper';
import { loadCustomPaper } from '@/lib/custom-paper-pool';
import { reportError } from '@/lib/error-reporting';
import { checkAiAllowance, recordUsage } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

const Body = z.object({
  subjectCode: z.string().trim().min(1).max(80),
  level: z.string().max(20).nullish(),
  request: z.string().trim().min(2).max(CUSTOM_PROMPT_MAX),
});

/**
 * Turn "calculus, Paper 2 and Paper 3 combined" into the form's own settings.
 *
 * The model only fills in the controls. It never picks or writes a question,
 * and the student sees what it understood before anything is built.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: `Describe the paper in up to ${CUSTOM_PROMPT_MAX} characters.` }, { status: 400 });
  }

  const access = await requireTextAi(user.id);
  if (!access.ok) {
    return NextResponse.json({ error: access.error, reason: access.reason, aiDisabled: true }, { status: access.status });
  }
  const allowance = await checkAiAllowance(user.id, { source: access.source });
  if (!allowance.allowed) return NextResponse.json({ error: allowance.message }, { status: 429 });

  const { subjectCode, request } = parsed.data;
  const credential = forInteractive(access.credential);
  const served = { model: credential.model };
  try {
    let { options } = await loadCustomPaper({ userId: user.id, subjectCode, level: parsed.data.level });
    const prompt = buildCustomPaperPrompt(subjectNameForCode(subjectCode) ?? subjectCode, options, request);
    const usage: { current: { promptTokens: number; completionTokens: number } | null } = { current: null };
    const reply = await chatJSON([{ role: 'user', content: prompt }], {
      credential, temperature: 0, maxTokens: 1500, noThinking: true, budgetMs: 30_000,
      onUsage: (u) => { usage.current = u; },
      onModel: (model) => { served.model = model; },
    });
    await recordUsage({
      userId: user.id,
      feature: 'mock-exam-interpret',
      tokensIn: usage.current?.promptTokens ?? Math.ceil(prompt.length / 4),
      tokensOut: usage.current?.completionTokens ?? 150,
      model: served.model,
    });

    let settings = readCustomPaperReply(options, reply);
    if (settings.level && settings.level !== options.level) {
      // They named the other level, whose papers and topics differ: read the
      // same reply's papers against that level, and keep only topics it has.
      const other = await loadCustomPaper({ userId: user.id, subjectCode, level: settings.level });
      const available = new Set(other.options.groups.flatMap((group) => group.topics));
      const papers = readCustomPaperReply(other.options, reply).paperNumbers;
      settings = { ...settings, paperNumbers: papers, topics: settings.topics.filter((topic) => available.has(topic)) };
      options = other.options;
    }
    return NextResponse.json({ settings: { ...settings, level: settings.level ?? options.level }, options });
  } catch (error) {
    await recordUsage({ userId: user.id, feature: 'mock-exam-interpret:error', model: served.model });
    await reportError(error, { routePath: '/api/mock-exams/custom/interpret', source: 'route' });
    return NextResponse.json(
      { error: 'The AI could not read that just now. Try again, or set the paper up below.' },
      { status: 502 },
    );
  }
}
