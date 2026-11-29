/**
 * Every IB multiple-choice question is worth 1 mark. The extractor stored 0
 * for most of them (Biology, Chemistry, Physics and SEHS Paper 1: ~7,400
 * questions), so a mock built from them totalled 0. A question is
 * multiple-choice here when its mark scheme carries an answer letter -- the
 * same test the question card uses to show A-D buttons -- and the IB questions
 * that already had a mark all carry exactly 1.
 *
 *   node --env-file=.env scripts/apply-ib-mcq-marks.mjs           # count only
 *   node --env-file=.env scripts/apply-ib-mcq-marks.mjs --apply   # backs up first
 *
 * Only a 0 or missing totalMarks is touched. Previous values go to
 * backups/ib-mcq-marks-before-<ts>.json first.
 */
import { writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const apply = process.argv.includes('--apply');
const client = new pg.Client(pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL));
await client.connect();
const { rows } = await client.query(`
  SELECT DISTINCT q.id, q."totalMarks" FROM bank_questions q
    JOIN bank_mark_schemes m ON m."questionId" = q.id
    JOIN bank_papers p ON p.id = q."paperId" JOIN bank_subjects s ON s.id = p."subjectId"
   WHERE s.board = 'IB' AND m."answerLetter" IS NOT NULL AND coalesce(q."totalMarks", 0) = 0`);
console.log(`${rows.length} keyed IB questions with no mark`);
if (apply && rows.length) {
  const backup = `backups/ib-mcq-marks-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backup, JSON.stringify(rows));
  const res = await client.query(
    `UPDATE bank_questions SET "totalMarks" = 1 WHERE id = ANY($1::int[]) AND coalesce("totalMarks", 0) = 0`,
    [rows.map((r) => r.id)]);
  console.log(`set ${res.rowCount} to 1 mark; previous values in ${backup}`);
}
await client.end();
