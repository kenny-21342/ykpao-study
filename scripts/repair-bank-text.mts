/**
 * Repair queue for transcriptions the text audit called "major".
 *
 *   node --env-file=.env --import tsx scripts/repair-bank-text.mts --limit 20              # report only
 *   node --env-file=.env --import tsx scripts/repair-bank-text.mts --limit 500 --apply
 *   ... --subject 0625 --concurrency 4 --ids ids.json --retry
 *   ... --empty --ids ids.json --apply    # published questions with NO text: transcribe from scratch
 *
 * For each published question with textAudit = 'major' (and no open
 * text_audit_major flag, unless --retry):
 *
 *  1. More than 4 strips: re-audit the current text first. The audit used to
 *     see only the first 4 strips, so "omits parts (b) and (c)" was often the
 *     auditor not seeing strips 5 and 6. A pass here records the new verdict
 *     and changes no text.
 *  2. Re-transcribe from all strips, giving the model the current text and the
 *     auditor's complaints (lib/text-audit.ts textRepairPrompt).
 *  3. Re-audit the new text. Clean or minor: the new text replaces bodyMd (the
 *     old text is written to backups/ first) and the verdict is recorded.
 *  4. Anything that still fails -- still major, figure placeholders changed,
 *     more strips than one call takes -- gets an open bank_review_flags row,
 *     issueType text_audit_major, severity low (so it never blocks publishing:
 *     a major question already shows its scan, not its text). Those are the
 *     human queue: Admin -> Question bank review -> "Text repairs".
 *
 * A model call that fails leaves the question untouched for the next run.
 * Changed question ids go to backups/text-repair-changed-*.json; re-index them
 * with: npx tsx scripts/reindex-bank.ts --all --ids <that file>
 *
 * --empty (5 Dec): 658 published questions had never been transcribed, so
 * they had no text to tag. Same path from step 2 with an empty transcription;
 * the audit still decides whether the text is kept, and a failure is queued.
 *
 * Run it on the VPS, like the audit (needs SHARED_AI_* vision credentials).
 */
import { mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import pg from 'pg';

import { sharedVisionCredential } from '../lib/ai-credentials.ts';
import { pgConfig } from '../lib/db-ssl.ts';
import { bankAssetKey } from '../lib/storage/keys.ts';
import { parseTextAudit, samePlaceholders } from '../lib/text-audit.ts';
import { auditTranscription, MAX_VISION_IMAGES, repairTranscription } from '../lib/vision.ts';

const ISSUE = 'text_audit_major';
const OLD_AUDIT_IMAGES = 4;

const args = process.argv.slice(2);
const flag = (name: string) => args.indexOf(name);
const value = (name: string) => (flag(name) >= 0 ? args[flag(name) + 1] : undefined);
const apply = args.includes('--apply');
const retry = args.includes('--retry');
const empty = args.includes('--empty');
const EMPTY_ISSUE = 'No transcription exists yet: transcribe the whole question from the image(s).';
const limit = Number(value('--limit') ?? 20);
const concurrency = Math.max(1, Math.min(12, Number(value('--concurrency') ?? 4)));
const subject = value('--subject');
const idsFile = value('--ids');
const onlyIds: number[] | null = idsFile ? (JSON.parse(readFileSync(idsFile, 'utf8')) as number[]).map(Number) : null;

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('Set DIRECT_DATABASE_URL.');
const credential = sharedVisionCredential();
if (!credential) throw new Error('No shared vision credential: set SHARED_AI_BASE_URL, SHARED_AI_API_KEY and SHARED_AI_VISION_MODEL.');

const client = new pg.Client(pgConfig(url));
await client.connect();

type Row = { id: number; paperId: number; bodyMd: string; note: string | null; code: string; year: number; rootNumber: number };
const params: unknown[] = [limit];
if (subject) params.push(subject);
const { rows: todo } = await client.query<Row>(
  `SELECT q.id, q."paperId", q."bodyMd", q."textAuditNote" AS note, s.code, p.year, q."rootNumber"
     FROM bank_questions q
     JOIN bank_papers p ON p.id = q."paperId"
     JOIN bank_subjects s ON s.id = p."subjectId"
    WHERE q.status = 'published' AND ${empty ? `length(trim(q."bodyMd")) = 0` : `q."textAudit" = 'major' AND length(trim(q."bodyMd")) > 0`}
      ${subject ? 'AND s.code = $2' : ''}
      ${onlyIds ? `AND q.id = ANY('{${onlyIds.join(',')}}'::int[])` : ''}
      ${retry ? '' : `AND NOT EXISTS (SELECT 1 FROM bank_review_flags f WHERE f."questionId" = q.id AND f."issueType" = '${ISSUE}' AND f.status = 'open')`}
    ORDER BY q.id LIMIT $1`,
  params,
);
console.log(`${todo.length} ${empty ? 'untranscribed' : 'major'} questions with ${credential.model} (${apply ? 'APPLYING' : 'report only'}, concurrency ${concurrency})`);

mkdirSync('backups', { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = join('backups', `text-repair-${stamp}.jsonl`);
const changedPath = join('backups', `text-repair-changed-${stamp}.json`);
const changed: number[] = [];
const tally = { reaudit_pass: 0, repaired: 0, queued: 0, skipped: 0 };
let tokensIn = 0;
let tokensOut = 0;

const count = (usage: { tokensIn?: number; tokensOut?: number } | null | undefined) => {
  tokensIn += usage?.tokensIn ?? 0;
  tokensOut += usage?.tokensOut ?? 0;
};

async function audit(paths: string[], text: string) {
  const out = await auditTranscription(paths, text, credential!);
  count(out?.usage);
  return out ? parseTextAudit(out.reply) : null;
}

async function record(id: number, level: string, issues: string[], bodyMd?: string) {
  if (!apply) return;
  await client.query(
    `UPDATE bank_questions SET ${bodyMd !== undefined ? '"bodyMd" = $4,' : ''} "textAudit" = $2, "textAuditNote" = $3, "textAuditedAt" = now() WHERE id = $1`,
    bodyMd !== undefined
      ? [id, level, issues.join(' | ').slice(0, 500) || null, bodyMd]
      : [id, level, issues.join(' | ').slice(0, 500) || null],
  );
  await client.query(
    `UPDATE bank_review_flags SET status = 'resolved', "reviewedBy" = 'repair-bank-text', "reviewedAt" = now(),
            "reviewNote" = 'Audit now ' || $2
      WHERE "questionId" = $1 AND "issueType" = '${ISSUE}' AND status = 'open'`,
    [id, level],
  );
}

async function queue(row: Row, reason: string, issues: string[], attempt?: string) {
  tally.queued += 1;
  const message = `${reason}${issues.length ? `: ${issues.join(' | ')}` : ''}`.slice(0, 1000);
  console.log(`  queue  ${row.code} ${row.year} Q${row.rootNumber} (#${row.id}) ${message.slice(0, 160)}`);
  if (!apply) return;
  const evidence = JSON.stringify({ issues, attempt: attempt?.slice(0, 8000) ?? null });
  const { rowCount } = await client.query(
    `UPDATE bank_review_flags SET message = $2, evidence = $3
      WHERE "questionId" = $1 AND "issueType" = '${ISSUE}' AND status = 'open'`,
    [row.id, message, evidence],
  );
  if (!rowCount) {
    await client.query(
      `INSERT INTO bank_review_flags ("questionId", "paperId", "issueType", severity, message, evidence)
       VALUES ($1, $2, '${ISSUE}', 'low', $3, $4)`,
      [row.id, row.paperId, message, evidence],
    );
  }
}

async function one(row: Row) {
  const { rows } = await client.query<{ sha256: string }>(
    `SELECT a.sha256 FROM bank_question_strips s JOIN bank_assets a ON a.id = s."assetId"
      WHERE s."questionId" = $1 ORDER BY s.ordering`,
    [row.id],
  );
  const paths = rows.map((r) => bankAssetKey(r.sha256)).filter((k): k is string => Boolean(k)).map((k) => `/${k}`);
  let issues = empty ? [EMPTY_ISSUE] : (row.note ?? '').split(' | ').map((i) => i.trim()).filter(Boolean);
  if (paths.length === 0) return queue(row, 'No source strip to check against', issues);

  if (!empty && paths.length > OLD_AUDIT_IMAGES) {
    const verdict = await audit(paths, row.bodyMd);
    if (!verdict) { tally.skipped += 1; return; }
    if (verdict.level !== 'major') {
      tally.reaudit_pass += 1;
      console.log(`  pass   ${row.code} ${row.year} Q${row.rootNumber} (#${row.id}) re-audit with all ${paths.length} strips: ${verdict.level}`);
      return record(row.id, verdict.level, verdict.issues);
    }
    issues = verdict.issues;
  }
  if (paths.length > MAX_VISION_IMAGES) {
    return queue(row, `${paths.length} strips, more than one call takes (${MAX_VISION_IMAGES})`, issues);
  }

  const repaired = await repairTranscription(paths, row.bodyMd, issues, credential!);
  count(repaired?.usage);
  if (!repaired) { tally.skipped += 1; return; }
  if (!samePlaceholders(row.bodyMd, repaired.text)) {
    return queue(row, 'Repair changed the figure placeholders, so it was not kept', issues, repaired.text);
  }
  const verdict = await audit(paths, repaired.text);
  if (!verdict) { tally.skipped += 1; return; }
  if (verdict.level === 'major') {
    return queue(row, 'Still major after an automatic repair', verdict.issues, repaired.text);
  }
  tally.repaired += 1;
  console.log(`  fixed  ${row.code} ${row.year} Q${row.rootNumber} (#${row.id}) now ${verdict.level}`);
  if (apply) {
    appendFileSync(backupPath, `${JSON.stringify({ id: row.id, before: row.bodyMd, beforeNote: row.note, after: repaired.text, audit: verdict })}\n`);
    await record(row.id, verdict.level, verdict.issues, repaired.text);
    changed.push(row.id);
    writeFileSync(changedPath, JSON.stringify(changed));
  }
}

const started = Date.now();
let next = 0;
let done = 0;
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (next < todo.length) {
      const row = todo[next++];
      try {
        await one(row);
      } catch (error) {
        tally.skipped += 1;
        console.warn(`  #${row.id} failed: ${(error as Error).message.slice(0, 160)}`);
      }
      done += 1;
      if (done % 25 === 0) console.log(`  ${done}/${todo.length}  ${JSON.stringify(tally)}`);
    }
  }),
);

console.log(`\ndone in ${((Date.now() - started) / 1000).toFixed(0)}s: ${JSON.stringify(tally)}`);
console.log(`tokens: ${tokensIn.toLocaleString()} in, ${tokensOut.toLocaleString()} out`);
if (changed.length) console.log(`old text: ${backupPath}\nchanged ids: ${changedPath}\nre-index: npx tsx scripts/reindex-bank.ts --all --ids ${changedPath}`);
await client.end();
