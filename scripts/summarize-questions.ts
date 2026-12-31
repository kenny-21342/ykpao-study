/**
 * Write the one-line summary shown under each question in the Practice list.
 *
 *   npx tsx --env-file=.env scripts/summarize-questions.ts USER_ID [--limit N] [--subject CODE]
 *        [--batch 25] [--workers 4] [--dry] [--redo] [--shared] [--model NAME]
 *
 * --shared spends the platform's shared gateway key (SHARED_AI_*) instead of
 * USER_ID's own key; --model overrides the model either way. A failed batch is
 * retried with backoff, because the shared gateway answers 429 when busy.
 *
 * Only published question-paper rows with text, and only where `summary` is
 * null (unless --redo), so a stopped run picks up where it left off. Questions
 * go to the model in batches; each reply is a JSON object of id -> line, and a
 * line is kept only if it is one sentence of at most 120 characters. --dry
 * prints the lines instead of writing them, for a look before a long run.
 *
 * Spends tokens on USER_ID's AI access (requireTextAi) and prints the token
 * totals the provider reported, so the full run can be priced from a trial.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { chat } from '../lib/ai';
import { requireTextAi, sharedTextCredential } from '../lib/ai-credentials';

/** Asked for in the prompt; the list row truncates, with the full line on hover. */
const MAX_LEN = 110;
/** Hard ceiling for a kept line: a little over the target is still one good line. */
const KEEP_LEN = 170;
const BODY_CHARS = 1400;
/** Backoff between attempts at one batch. */
const RETRY_WAITS_MS = [15_000, 60_000, 180_000];

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] ?? null : null;
}

type Row = { id: number; subject: string; level: string | null; topics: string[] | null; body: string };

async function nextBatch(afterId: number, size: number, subject: string | null, redo: boolean): Promise<Row[]> {
  return prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT q.id, s.name AS subject, s.level, left(q."bodyMd", ${BODY_CHARS}) AS body,
           (SELECT array_agg(t.name ORDER BY t.name) FROM bank_question_topics qt
              JOIN bank_topics t ON t.id = qt."topicId"
             WHERE qt."questionId" = q.id AND t.name <> 'Retired syllabus content') AS topics
    FROM bank_questions q
    JOIN bank_papers p ON p.id = q."paperId"
    JOIN bank_subjects s ON s.id = p."subjectId"
    WHERE q.id > ${afterId} AND q.status = 'published' AND p."docType" IN ('qp', 'in')
      AND length(trim(q."bodyMd")) >= 40
      ${redo ? Prisma.empty : Prisma.sql`AND q.summary IS NULL`}
      ${subject ? Prisma.sql`AND s.code = ${subject}` : Prisma.empty}
    ORDER BY q.id
    LIMIT ${size}
  `);
}

export function buildPrompt(rows: Row[]): string {
  const items = rows.map((r) =>
    `### id ${r.id} | ${r.subject}${r.level ? ` ${r.level}` : ''}${r.topics?.length ? ` | topics: ${r.topics.join('; ')}` : ''}\n${r.body}`,
  ).join('\n\n');
  return `Below are past exam questions. For each one write a single line that tells a student what the question asks them to do, so they can decide whether to open it.

Rules for each line:
- At most ${MAX_LEN} characters, one sentence, no full stop needed.
- Name the task and the content, e.g. "Calculate the resistance of a parallel circuit and explain a lamp's brightness change".
- Cover the main sub-parts when there are several; skip boilerplate and data tables.
- Never give the answer, the marks, or the question number. Do not start with "This question".
- Plain text only: no LaTeX, no Markdown.

Reply with JSON only: an object whose keys are the ids (as strings) and whose values are the lines.

${items}`;
}

/** Keep a line only if it is one short plain sentence. */
export function cleanLine(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const line = raw.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (line.length < 8 || line.length > KEEP_LEN) return null;
  if (/^this question/i.test(line) || /\$|\\\(|\*\*/.test(line)) return null;
  return line;
}

async function main() {
  const [userId] = process.argv.slice(2);
  if (!userId || userId.startsWith('--')) throw new Error('usage: USER_ID [--limit N] [--subject CODE] [--batch 25] [--workers 4] [--dry] [--redo]');
  const limit = Number(arg('--limit') ?? Infinity);
  const subject = arg('--subject');
  const batchSize = Number(arg('--batch') ?? 25);
  const workers = Number(arg('--workers') ?? 4);
  const dry = process.argv.includes('--dry');
  const redo = process.argv.includes('--redo');

  let credential;
  if (process.argv.includes('--shared')) {
    const shared = sharedTextCredential();
    if (!shared) throw new Error('no shared AI key configured (SHARED_AI_API_KEY)');
    credential = shared;
  } else {
    const access = await requireTextAi(userId);
    if (!access.ok) throw new Error(access.error);
    credential = access.credential;
  }
  const modelOverride = arg('--model');
  if (modelOverride) credential = { ...credential, model: modelOverride };

  let cursor = 0;
  let taken = 0;
  let written = 0;
  let rejected = 0;
  let failedBatches = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  const started = Date.now();
  // One cursor shared by all workers; each claim is synchronous after the await.
  let claiming: Promise<void> = Promise.resolve();
  const claim = async (): Promise<Row[]> => {
    let rows: Row[] = [];
    const turn = claiming.then(async () => {
      if (taken >= limit) return;
      rows = await nextBatch(cursor, Math.min(batchSize, limit - taken), subject, redo);
      if (rows.length) cursor = rows[rows.length - 1].id;
      taken += rows.length;
    });
    claiming = turn.catch(() => undefined);
    await turn;
    return rows;
  };

  const worker = async () => {
    for (;;) {
      const rows = await claim();
      if (rows.length === 0) return;
      try {
        let reply = '';
        for (let attempt = 0; ; attempt += 1) {
          try {
            reply = await chat([{ role: 'user', content: buildPrompt(rows) }], {
              credential, temperature: 0.2, maxTokens: 60 * rows.length + 200, noThinking: true,
              jsonResponse: true, budgetMs: 180_000,
              onUsage: (u) => { promptTokens += u.promptTokens; completionTokens += u.completionTokens; },
            });
            break;
          } catch (error) {
            // An empty balance will not refill by waiting; anything else (429, timeout) might.
            if (attempt >= RETRY_WAITS_MS.length || /\(402\)/.test((error as Error).message)) throw error;
            await new Promise((resolve) => setTimeout(resolve, RETRY_WAITS_MS[attempt]));
          }
        }
        const parsed = JSON.parse(reply.replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<string, unknown>;
        const lines: Array<[number, string]> = [];
        for (const r of rows) {
          const line = cleanLine(parsed[String(r.id)]);
          if (line) lines.push([r.id, line]);
          else {
            rejected += 1;
            if (dry) console.log(`${r.id}\tREJECTED: ${JSON.stringify(parsed[String(r.id)] ?? null).slice(0, 200)}`);
          }
        }
        if (dry) {
          for (const [id, line] of lines) console.log(`${id}\t${line}`);
        } else if (lines.length) {
          await prisma.$executeRaw(Prisma.sql`
            UPDATE bank_questions q SET summary = v.line
            FROM (VALUES ${Prisma.join(lines.map(([id, line]) => Prisma.sql`(${id}::int, ${line}::text)`))}) AS v(id, line)
            WHERE q.id = v.id
          `);
        }
        written += lines.length;
      } catch (error) {
        failedBatches += 1;
        console.error(`batch from id ${rows[0].id} failed: ${(error as Error).message.slice(0, 160)}`);
      }
      if (taken % (batchSize * 20) < batchSize) {
        const mins = (Date.now() - started) / 60_000;
        console.log(`${taken} taken, ${written} written, ${rejected} rejected, ${failedBatches} failed batches, ` +
          `${promptTokens} in / ${completionTokens} out tokens, ${mins.toFixed(1)} min`);
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  console.log(`DONE: ${taken} taken, ${written} ${dry ? 'drafted (dry run, nothing written)' : 'written'}, ` +
    `${rejected} rejected, ${failedBatches} failed batches; tokens ${promptTokens} in / ${completionTokens} out; ` +
    `model ${credential.model}; ${((Date.now() - started) / 60_000).toFixed(1)} min`);
  await prisma.$disconnect();
}

if (process.argv[1]?.endsWith('summarize-questions.ts')) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
